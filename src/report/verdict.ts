import { SEVERITY_RANK } from "../rules/types.js";
import type { Report } from "./types.js";

/**
 * What blocks the PR: failing checks, and rule findings at or above --fail-on.
 *
 * Deliberately not blocking:
 * - LLM risks: the model can be wrong, and a build that fails on its opinion can't be trusted.
 * - Checks with status "error" or "skipped": they say nothing about the PR's code.
 */
export function blockingReasons(report: Report): string[] {
  const reasons: string[] = [];
  if (report.checks !== "disabled") {
    for (const c of report.checks.filter((c) => c.status === "fail")) reasons.push(`${c.name} failed`);
  }
  const { failOn } = report;
  if (failOn !== "none") {
    const blocking = report.rules.findings.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[failOn]);
    if (blocking.length > 0) reasons.push(`${blocking.length} heuristic finding(s) at ${failOn} level or above`);
  }
  return reasons;
}
