import type { DiffFile } from "../input/diff-parser.js";
import { LlmError, type LlmClient, type LlmErrorKind, type Provider } from "./client.js";
import { buildPrompt, type PromptInput } from "./prompt.js";
import { LlmReviewSchema, type LlmReview } from "./schema.js";

/** About 100k tokens of diff: room for big PRs while keeping cost and latency bounded. */
export const DEFAULT_MAX_DIFF_CHARS = 400_000;

export type LlmOutcome =
  | {
      status: "ok";
      review: LlmReview;
      provider: Provider;
      /** The model that answered (after any fallback). */
      model: string;
      /** The model asked for; differs from `model` when the provider fell back to another. */
      requestedModel: string;
      /** Files the model was not shown, to fit the size limit. */
      omittedFiles: string[];
      /** File or line references the model made that don't exist in the diff; they were removed. */
      ungroundedRefs: number;
    }
  | { status: "error"; kind: LlmErrorKind; reason: string; provider: Provider; model: string };

export async function runLlmReview(
  client: LlmClient,
  input: Omit<PromptInput, "maxDiffChars"> & { maxDiffChars?: number },
): Promise<LlmOutcome> {
  const prompt = buildPrompt({ ...input, maxDiffChars: input.maxDiffChars ?? DEFAULT_MAX_DIFF_CHARS });
  const failed = (kind: LlmErrorKind, reason: string): LlmOutcome => ({
    status: "error",
    kind,
    reason,
    provider: client.provider,
    model: client.model,
  });

  let answer;
  try {
    answer = await client.complete(prompt.system, prompt.user);
  } catch (err) {
    if (err instanceof LlmError) return failed(err.kind, err.message);
    return failed("unavailable", err instanceof Error ? err.message : String(err));
  }

  // Structured outputs make a schema-shaped answer very likely, not certain. This is the one
  // gate both providers' answers pass through, so what reaches the report is always valid.
  const parsed = LlmReviewSchema.safeParse(answer.data);
  if (!parsed.success) {
    const where = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    return failed("invalid_output", `The answer didn't match the review schema (${where.join("; ")}).`);
  }

  const { review, ungroundedRefs } = groundReferences(parsed.data, input.files);
  return {
    status: "ok",
    review,
    provider: client.provider,
    model: answer.model,
    requestedModel: client.model,
    omittedFiles: prompt.omittedFiles,
    ungroundedRefs,
  };
}

/**
 * Zod checks the answer's shape, not its truth. This checks one thing we can verify: that
 * each file and line a risk points at is really in the diff. A reference that isn't (a
 * hallucinated path, a line outside the shown hunks) is removed rather than shown as fact;
 * the risk itself stays, since its explanation may still be useful.
 */
export function groundReferences(review: LlmReview, files: DiffFile[]): { review: LlmReview; ungroundedRefs: number } {
  const linesByFile = new Map<string, Set<number>>();
  for (const f of files) {
    const lines = new Set(f.hunks.flatMap((h) => h.lines.flatMap((l) => (l.newLine === undefined ? [] : [l.newLine]))));
    linesByFile.set(f.path, lines);
    if (f.oldPath && f.oldPath !== f.path) linesByFile.set(f.oldPath, lines);
  }

  let ungroundedRefs = 0;
  const risks = review.risks.map((risk) => {
    if (risk.file === null) return risk;
    const lines = linesByFile.get(risk.file);
    if (!lines) {
      ungroundedRefs++;
      return { ...risk, file: null, line: null };
    }
    if (risk.line !== null && !lines.has(risk.line)) {
      ungroundedRefs++;
      return { ...risk, line: null };
    }
    return risk;
  });
  return { review: { ...review, risks }, ungroundedRefs };
}
