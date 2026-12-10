import type { CheckResult } from "../checks/types.js";
import type { LlmOutcome } from "../llm/review.js";
import type { RuleRunResult } from "../rules/engine.js";
import type { Severity } from "../rules/types.js";

/** Everything a run produced. Rendering (markdown) and the exit code are both derived from this. */
export interface Report {
  input: {
    source: "github" | "local";
    title: string;
    url?: string;
    headSha?: string;
  };
  diffStats: { files: number; additions: number; deletions: number };
  /** "disabled" when run with --no-checks. */
  checks: CheckResult[] | "disabled";
  rules: RuleRunResult;
  llm: LlmOutcome | { status: "skipped"; reason: string };
  /** Caveats about this run that a reader must know, e.g. checks ran against a different commit. */
  notes: string[];
  /** Rule findings at or above this severity block the PR; "none" means they never do. */
  failOn: Severity | "none";
}
