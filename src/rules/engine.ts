import type { DiffFile } from "../input/diff-parser.js";
import { SEVERITY_RANK, type Finding, type Rule } from "./types.js";

export interface RuleError {
  ruleId: string;
  message: string;
}

export interface RuleRunResult {
  findings: Finding[];
  /**
   * Rules that threw. Kept apart from findings: a bug in pr-sentinel says nothing about the
   * PR, so it must not fail the PR's check, but the report must show the rule didn't run.
   */
  errors: RuleError[];
}

export function runRules(files: DiffFile[], rules: readonly Rule[]): RuleRunResult {
  // Binary files have no lines, and a deleted file's lines can't introduce new problems.
  const ctx = { files: files.filter((f) => !f.isBinary && f.newPath !== null) };
  const findings: Finding[] = [];
  const errors: RuleError[] = [];

  for (const rule of rules) {
    try {
      findings.push(...rule.check(ctx));
    } catch (err) {
      errors.push({ ruleId: rule.id, message: err instanceof Error ? err.message : String(err) });
    }
  }

  // Most severe first, then by location, so the report reads top-down by importance.
  findings.sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      a.file.localeCompare(b.file) ||
      (a.line ?? 0) - (b.line ?? 0),
  );
  return { findings, errors };
}
