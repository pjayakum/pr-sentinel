import type { DiffFile } from "../input/diff-parser.js";

export type Severity = "info" | "warning" | "error";

/** Highest first; used for sorting and for `--fail-on`. */
export const SEVERITY_RANK: Record<Severity, number> = { error: 3, warning: 2, info: 1 };

export interface Finding {
  ruleId: string;
  severity: Severity;
  /** Path of the file in the new version. */
  file: string;
  /** Line number in the new version of the file, when the finding is tied to a line. */
  line?: number;
  /** What was seen. */
  message: string;
  /** What to do about it. */
  suggestion?: string;
  /** The offending line, trimmed, with any secrets masked. */
  snippet?: string;
}

export interface RuleContext {
  /** Text files that still exist after the PR (binary and deleted files are filtered out). */
  files: DiffFile[];
}

export interface Rule {
  id: string;
  title: string;
  /** One or two sentences; the README's rule table is built from these. */
  description: string;
  /** Default severity; a rule may use a different one for a particular finding. */
  severity: Severity;
  /** Pure: no I/O, no global state. Same diff in, same findings out. */
  check(ctx: RuleContext): Finding[];
}
