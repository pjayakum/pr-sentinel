import { z } from "zod";

/**
 * The one contract for the LLM's answer, whichever provider produced it. Each provider's
 * SDK also uses it to constrain generation (structured outputs), and we validate against it
 * again ourselves, so neither SDK's helper has the final say.
 *
 * Shape rules that keep it valid for both providers' structured-output modes:
 * - every field is required; "may be absent" is expressed as nullable, not optional
 *   (OpenAI's strict mode requires all properties to be listed as required);
 * - no length or number constraints (neither provider enforces them during generation).
 */
export const RiskSchema = z.object({
  title: z.string().describe("A short name for the risk, e.g. 'Payment call has no timeout'."),
  severity: z.enum(["low", "medium", "high"]),
  category: z.enum(["resilience", "security", "correctness", "performance", "maintainability", "testing", "other"]),
  file: z.string().nullable().describe("Path of the file the risk is in, exactly as it appears in the diff, or null."),
  line: z.number().int().nullable().describe("Line number in the new file, from the diff's line numbers, or null."),
  explanation: z.string().describe("Why this is a risk, citing what the diff shows."),
  suggestion: z.string(),
});

export const LlmReviewSchema = z.object({
  summary: z.string().describe("What the PR changes and why, in 2-4 sentences."),
  risks: z.array(RiskSchema).describe("Most serious first. Empty if none were found."),
  testingGaps: z.array(z.string()).describe("Behaviour the PR changes that its tests don't appear to cover."),
  confidence: z
    .enum(["low", "medium", "high"])
    .describe("How confident the review is overall; low if the diff was truncated or lacks context."),
});

export type Risk = z.infer<typeof RiskSchema>;
export type LlmReview = z.infer<typeof LlmReviewSchema>;
