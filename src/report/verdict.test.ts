import { describe, expect, it } from "vitest";
import type { CheckResult } from "../checks/types.js";
import type { Finding } from "../rules/types.js";
import { VALID_REVIEW } from "../llm/test-helpers.js";
import { emptyReport } from "./test-helpers.js";
import { blockingReasons } from "./verdict.js";

const check = (name: string, status: CheckResult["status"]): CheckResult => ({ name, status, summary: "", details: [], durationMs: 0 });
const finding = (severity: Finding["severity"]): Finding => ({ ruleId: "r", severity, file: "a.ts", message: "m" });

describe("blockingReasons", () => {
  it("blocks on failing checks, but not on checks that errored or were skipped", () => {
    const report = emptyReport({ checks: [check("ESLint", "fail"), check("npm audit", "error"), check("Tests", "skipped")] });
    expect(blockingReasons(report)).toEqual(["ESLint failed"]);
  });

  it("blocks on findings at or above --fail-on", () => {
    const rules = { findings: [finding("warning"), finding("info")], errors: [] };
    expect(blockingReasons(emptyReport({ rules, failOn: "error" }))).toEqual([]);
    expect(blockingReasons(emptyReport({ rules, failOn: "warning" }))).toEqual(["1 heuristic finding(s) at warning level or above"]);
    expect(blockingReasons(emptyReport({ rules, failOn: "info" }))).toEqual(["2 heuristic finding(s) at info level or above"]);
    expect(blockingReasons(emptyReport({ rules: { findings: [finding("error")], errors: [] }, failOn: "none" }))).toEqual([]);
  });

  it("never blocks on the LLM's risks, however severe", () => {
    const llm = {
      status: "ok" as const,
      review: { ...VALID_REVIEW, risks: [{ ...VALID_REVIEW.risks[0]!, severity: "high" as const }] },
      provider: "anthropic" as const,
      model: "claude-opus-5-5",
      requestedModel: "claude-opus-5-5",
      omittedFiles: [],
      ungroundedRefs: 0,
    };
    expect(blockingReasons(emptyReport({ llm }))).toEqual([]);
  });
});
