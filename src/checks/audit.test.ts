import { describe, expect, it } from "vitest";
import { audit, parseAuditJson } from "./audit.js";
import { context, fakeExec, tempProject } from "./test-helpers.js";

const counts = (c: Partial<Record<"info" | "low" | "moderate" | "high" | "critical", number>>) => ({
  info: 0,
  low: 0,
  moderate: 0,
  high: 0,
  critical: 0,
  total: Object.values(c).reduce((a, b) => a + b, 0),
  ...c,
});

// Shaped like real `npm audit --json` output (report version 2), trimmed.
const REPORT = JSON.stringify({
  auditReportVersion: 2,
  vulnerabilities: {
    lodash: {
      name: "lodash",
      severity: "high",
      isDirect: true,
      via: [
        { source: 1106913, title: "Command Injection in lodash", severity: "high" },
        { source: 1106920, title: "Prototype Pollution in lodash", severity: "high" },
      ],
      fixAvailable: true,
    },
    "some-wrapper": { name: "some-wrapper", severity: "moderate", isDirect: false, via: ["lodash"], fixAvailable: false },
  },
  metadata: { vulnerabilities: counts({ high: 1, moderate: 1 }) },
});

describe("parseAuditJson", () => {
  it("lists vulnerable packages, most severe first, with advisory titles or the dependency at fault", () => {
    const r = parseAuditJson(REPORT);
    expect(r.kind === "report" && r.packages.map((p) => p.text)).toEqual([
      "lodash (high, direct): Command Injection in lodash; Prototype Pollution in lodash. fix available",
      "some-wrapper (moderate): via lodash. no fix available",
    ]);
  });

  it("shows two advisory titles per package and counts the rest", () => {
    const via = ["A", "B", "C", "D"].map((title) => ({ title }));
    const report = JSON.stringify({
      vulnerabilities: { x: { name: "x", severity: "high", isDirect: false, via, fixAvailable: true } },
      metadata: { vulnerabilities: counts({ high: 1 }) },
    });
    const r = parseAuditJson(report);
    expect(r.kind === "report" && r.packages[0]!.text).toBe("x (high): A; B (+2 more advisories). fix available");
  });

  it("recognises npm's own errors, e.g. no network", () => {
    expect(parseAuditJson(JSON.stringify({ error: { code: "ENOTFOUND", summary: "request to registry failed" } }))).toEqual({
      kind: "npm-error",
      message: "request to registry failed",
    });
  });

  it("rejects output that isn't an audit report", () => {
    expect(parseAuditJson("npm ERR!")).toEqual({ kind: "unreadable" });
    expect(parseAuditJson("{}")).toEqual({ kind: "unreadable" });
  });
});

describe("audit check", () => {
  const project = () => tempProject({ "package-lock.json": "{}" });

  it("skips without an npm lockfile", async () => {
    expect((await audit.run(context(tempProject({ "yarn.lock": "" }), fakeExec({}).exec))).status).toBe("skipped");
  });

  it("fails only on findings at or above the configured level, and ignores the exit code", async () => {
    const fake = fakeExec({ exitCode: 1, stdout: REPORT });
    const high = await audit.run(context(project(), fake.exec, { auditLevel: "high" }));
    expect(high).toMatchObject({ status: "fail", summary: "1 high, 1 moderate (this PR doesn't change dependencies)." });
    expect(high.details).toHaveLength(1);

    const critical = await audit.run(context(project(), fake.exec, { auditLevel: "critical" }));
    expect(critical).toMatchObject({ status: "pass", details: [] });
  });

  it("says when the PR changes dependencies", async () => {
    const clean = JSON.stringify({ auditReportVersion: 2, vulnerabilities: {}, metadata: { vulnerabilities: counts({}) } });
    const r = await audit.run(context(project(), fakeExec({ stdout: clean }).exec, { changedFiles: ["package.json"] }));
    expect(r).toMatchObject({ status: "pass", summary: "No known vulnerabilities (this PR changes dependencies)." });
  });

  it("reports npm failures as errors", async () => {
    const stdout = JSON.stringify({ error: { code: "ENOTFOUND", summary: "request to registry failed" } });
    const r = await audit.run(context(project(), fakeExec({ exitCode: 1, stdout }).exec));
    expect(r).toMatchObject({ status: "error", summary: "npm audit failed: request to registry failed" });
  });
});
