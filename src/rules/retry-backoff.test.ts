import { describe, expect, it } from "vitest";
import { retryBackoff } from "./retry-backoff.js";
import { added, ctx, fileDiff } from "./test-helpers.js";

const check = (...diffs: string[]) => retryBackoff.check(ctx(...diffs));

describe("retry-backoff", () => {
  it("reports once per file, at the first outbound call", () => {
    const findings = check(added("src/a.ts", "const x = 1;", "await fetch(a);", "await fetch(b);"));
    expect(findings).toEqual([expect.objectContaining({ file: "src/a.ts", line: 2, severity: "info" })]);
  });

  it("is satisfied by a retry helper anywhere in the file's visible lines", () => {
    expect(check(fileDiff("src/a.ts", [" import pRetry from 'p-retry';", "+await pRetry(() => fetch(a));"]))).toEqual([]);
  });

  it("is satisfied by a backoff mention", () => {
    expect(check(added("src/a.ts", "const delay = backoffMs(attempt);", "await fetch(a);"))).toEqual([]);
  });

  it("ignores files without outbound calls", () => {
    expect(check(added("src/a.ts", "const x = compute();"))).toEqual([]);
  });

  it("ignores outbound calls that were only kept as context, not added", () => {
    expect(check(fileDiff("src/a.ts", [" await fetch(a);", "+const y = 2;"]))).toEqual([]);
  });
});
