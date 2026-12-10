import { describe, expect, it } from "vitest";
import { httpTimeout } from "./http-timeout.js";
import { added, ctx, fileDiff } from "./test-helpers.js";

const check = (...diffs: string[]) => httpTimeout.check(ctx(...diffs));

describe("http-timeout", () => {
  it("flags fetch without a signal", () => {
    const findings = check(added("src/a.ts", "const res = await fetch(url);"));
    expect(findings).toEqual([
      expect.objectContaining({ ruleId: "http-timeout", file: "src/a.ts", line: 1, severity: "warning" }),
    ]);
    expect(findings[0]!.suggestion).toContain("AbortSignal.timeout");
  });

  it("accepts fetch with AbortSignal.timeout on a later line", () => {
    expect(
      check(added("src/a.ts", "const res = await fetch(url, {", "  method: 'POST',", "  signal: AbortSignal.timeout(5000),", "});")),
    ).toEqual([]);
  });

  it("flags axios calls and accepts ones with a timeout option", () => {
    const findings = check(
      added("src/a.ts", "await axios.get(url);", "", "", "", "", "", "", "", "", "", "", "await axios.post(url, body, { timeout: 3000 });"),
    );
    expect(findings.map((f) => f.line)).toEqual([1]);
  });

  it("flags axios.create without a timeout, since instances inherit it", () => {
    expect(check(added("src/client.ts", "export const api = axios.create({ baseURL });"))).toHaveLength(1);
  });

  it("counts a timeout on an unchanged context line", () => {
    expect(check(fileDiff("src/a.ts", ["+const r = await got(url, {", " timeout: { request: 2000 },", " });"]))).toEqual([]);
  });

  it("ignores method calls named fetch and function definitions", () => {
    expect(check(added("src/a.ts", "cache.fetch(key);", "async function fetch(url) {}", "prefetch(x);"))).toEqual([]);
  });

  it("skips test files and test helper modules", () => {
    expect(
      check(
        added("test/api.test.ts", "await fetch(url);"),
        added("src/__tests__/x.ts", "await fetch(url);"),
        added("src/llm/test-helpers.ts", "await fetch(url);"),
      ),
    ).toEqual([]);
  });

  it("ignores 'fetch(' inside a string, but not a call taking a template string", () => {
    expect(check(added("src/a.ts", 'throw new Error("fetch() failed for " + id);'))).toEqual([]);
    expect(check(added("src/a.ts", "const r = await fetch(`${base}/orders`);"))).toHaveLength(1);
  });

  it("ignores comments and non-code files", () => {
    expect(check(added("src/a.ts", "// fetch(url) is fine here"), added("README.md", "await fetch(url);"))).toEqual([]);
  });
});
