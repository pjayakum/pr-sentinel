import type { Octokit } from "@octokit/rest";
import { isAbsolute, relative, resolve } from "node:path";
import { runChecks } from "./checks/index.js";
import type { CommandRunner } from "./checks/run-command.js";
import type { Check, CheckContext, CheckResult } from "./checks/types.js";
import { parseDiff, type DiffFile } from "./input/diff-parser.js";
import { fetchPullRequest, parsePrUrl } from "./input/github.js";
import { diffFromFile, gitInfo, localDiff } from "./input/local.js";
import { InputError, type ReviewInput } from "./input/types.js";
import { LlmError, type LlmClient, type Provider } from "./llm/client.js";
import { runLlmReview } from "./llm/review.js";
import type { Report } from "./report/types.js";
import { rules, runRules } from "./rules/index.js";
import type { Severity } from "./rules/types.js";

export interface ReviewOptions {
  /** One of the three inputs: a GitHub PR URL, a diff file ("-" for stdin), or neither (local branch vs base). */
  prUrl?: string;
  diffFile?: string;
  base: string;
  /** Where the project is: checks run here, and local diffs are taken here. */
  cwd: string;
  llm: Provider | "none";
  model?: string;
  runChecks: boolean;
  auditLevel: CheckContext["auditLevel"];
  timeoutMs: number;
  testTimeoutMs: number;
  failOn: Severity | "none";
}

/** Everything with side effects, passed in so tests can replace it. */
export interface Dependencies {
  exec: CommandRunner;
  octokit: () => Octokit;
  llmClient: (provider: Provider, model?: string) => LlmClient;
  checks?: readonly Check[];
  log?: (message: string) => void;
}

export async function review(opts: ReviewOptions, deps: Dependencies): Promise<Report> {
  const log = deps.log ?? (() => {});
  const notes: string[] = [];

  log("reading the diff");
  const input = await readInput(opts, deps);
  const files = parseDiff(input.diffText);
  if (files.length === 0 && input.diffText.trim() !== "") {
    throw new InputError("The input isn't a git-style diff (no 'diff --git' headers found).");
  }
  if (files.length === 0) notes.push("The diff is empty: there is nothing to review.");

  let checks: CheckResult[] | "disabled" = "disabled";
  if (opts.runChecks) {
    log("running checks (lint, types, tests, audit)");
    const git = await gitInfo(deps.exec, opts.cwd);
    notes.push(...checkoutNotes(input, opts, git?.head));
    checks = await runChecks(
      {
        cwd: opts.cwd,
        changedFiles: changedPathsFrom(files, git?.root ?? opts.cwd, opts.cwd),
        timeoutMs: opts.timeoutMs,
        testTimeoutMs: opts.testTimeoutMs,
        auditLevel: opts.auditLevel,
        exec: deps.exec,
      },
      deps.checks,
    );
  }

  log("applying heuristic rules");
  const ruleResult = runRules(files, rules);

  let llm: Report["llm"];
  if (opts.llm === "none") {
    llm = { status: "skipped", reason: "disabled with `--llm none`." };
  } else {
    log(`asking ${opts.llm} for a review`);
    llm = await askLlm(opts.llm, opts.model, deps, {
      title: input.title,
      body: input.body,
      files,
      checks: checks === "disabled" ? [] : checks,
      findings: ruleResult.findings,
    });
  }

  return {
    input: {
      source: input.source,
      title: input.title,
      ...(input.url !== undefined && { url: input.url }),
      ...(input.headSha !== undefined && { headSha: input.headSha }),
    },
    diffStats: diffStats(files),
    checks,
    rules: ruleResult,
    llm,
    notes,
    failOn: opts.failOn,
  };
}

function readInput(opts: ReviewOptions, deps: Dependencies): Promise<ReviewInput> | ReviewInput {
  if (opts.prUrl && opts.diffFile) throw new InputError("Give either a PR URL or --diff, not both.");
  if (opts.prUrl) return fetchPullRequest(deps.octokit(), parsePrUrl(opts.prUrl));
  if (opts.diffFile) return diffFromFile(opts.diffFile);
  return localDiff(deps.exec, opts.cwd, opts.base);
}

/**
 * Checks run against the files in cwd, which may not be the code under review. Say so,
 * rather than present lint and test results for one commit as if they were for another.
 */
function checkoutNotes(input: ReviewInput, opts: ReviewOptions, localHead: string | undefined): string[] {
  if (opts.diffFile) {
    return [`Checks ran against the working tree in ${opts.cwd}, which may not match the diff file.`];
  }
  if (input.source === "github" && input.headSha) {
    if (!localHead) return [`Checks ran in ${opts.cwd}, which is not a git repository, so they may not reflect this PR's code.`];
    if (localHead !== input.headSha) {
      return [
        `Checks ran against local commit ${localHead.slice(0, 7)}, but the PR's head is ${input.headSha.slice(0, 7)}. ` +
          "Check out the PR's head commit for check results that match the diff.",
      ];
    }
  }
  return [];
}

/**
 * Diff paths are relative to the repository root; checks run in cwd, which may be a
 * subdirectory (a package in a monorepo). Re-express each path relative to cwd and drop
 * files outside it.
 */
export function changedPathsFrom(files: DiffFile[], repoRoot: string, cwd: string): string[] {
  return files.flatMap((f) => {
    if (f.newPath === null) return [];
    const rel = relative(cwd, resolve(repoRoot, f.newPath));
    return rel.startsWith("..") || isAbsolute(rel) ? [] : [rel];
  });
}

async function askLlm(
  provider: Provider,
  model: string | undefined,
  deps: Dependencies,
  input: Parameters<typeof runLlmReview>[1],
): Promise<Report["llm"]> {
  let client: LlmClient;
  try {
    client = deps.llmClient(provider, model);
  } catch (err) {
    // e.g. no API key: the review still has value without the LLM section.
    const kind = err instanceof LlmError ? err.kind : "unavailable";
    return { status: "error", kind, reason: err instanceof Error ? err.message : String(err), provider, model: model ?? "default" };
  }
  return runLlmReview(client, input);
}

function diffStats(files: DiffFile[]): Report["diffStats"] {
  let additions = 0;
  let deletions = 0;
  for (const line of files.flatMap((f) => f.hunks.flatMap((h) => h.lines))) {
    if (line.kind === "add") additions++;
    if (line.kind === "del") deletions++;
  }
  return { files: files.length, additions, deletions };
}
