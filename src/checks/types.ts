import type { CommandRunner } from "./run-command.js";

/**
 * pass:    the tool ran and found nothing.
 * fail:    the tool ran and found problems (the PR's problem).
 * skipped: the check doesn't apply here (no tsconfig, no test script, tool not installed).
 * error:   the tool couldn't give an answer (timeout, crash, unreadable output, no network).
 *          This is pr-sentinel's or the environment's problem, not a verdict on the PR.
 */
export type CheckStatus = "pass" | "fail" | "skipped" | "error";

export interface CheckResult {
  name: string;
  status: CheckStatus;
  /** One line for the report's summary table. */
  summary: string;
  /** Individual problems, e.g. "src/a.ts:10:5 no-undef 'foo' is not defined." Capped in length. */
  details: string[];
  durationMs: number;
}

export interface CheckContext {
  /** The project's root: where package.json is and where tools run. */
  cwd: string;
  /** Files the PR adds or modifies, relative to cwd. Deleted files are not included. */
  changedFiles: string[];
  timeoutMs: number;
  /** The test suite usually needs longer than the other checks. */
  testTimeoutMs: number;
  /** npm audit findings at or above this level fail the check. */
  auditLevel: "low" | "moderate" | "high" | "critical";
  exec: CommandRunner;
}

export interface Check {
  name: string;
  run(ctx: CheckContext): Promise<CheckResult>;
}

/** Details beyond this many are summarised as "…and N more", to keep the report readable. */
export const MAX_DETAILS = 20;
