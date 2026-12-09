import { describe, expect, it } from "vitest";
import { unhandledRejection } from "./unhandled-rejection.js";
import { added, ctx } from "./test-helpers.js";

const check = (...diffs: string[]) => unhandledRejection.check(ctx(...diffs));

describe("unhandled-rejection", () => {
  it("flags a floating .then() chain", () => {
    expect(check(added("src/a.ts", "function f() {", "  load().then((x) => use(x));", "}"))).toEqual([
      expect.objectContaining({ line: 2, severity: "warning" }),
    ]);
  });

  it("reports a multi-line chain once, at its first .then", () => {
    const findings = check(added("src/a.ts", "function f() {", "  load()", "    .then((r) => r.json())", "    .then(save);", "}"));
    expect(findings.map((f) => f.line)).toEqual([3]);
  });

  it("accepts chains that end in .catch, even on a later line", () => {
    expect(check(added("src/a.ts", "load()", "  .then(save)", "  .catch(report);"))).toEqual([]);
  });

  it("accepts promises that are awaited, returned or assigned", () => {
    expect(
      check(
        added(
          "src/a.ts",
          "async function f() {",
          "  await load().then(save);",
          "  return load().then(save);",
          "}",
          "const p = load().then(save);",
          "this.ready = load()",
          "  .then(save);",
        ),
      ),
    ).toEqual([]);
  });

  it("flags async Promise executors", () => {
    const findings = check(added("src/a.ts", "return new Promise(async (resolve) => {", "  resolve(await x());", "});"));
    expect(findings).toEqual([expect.objectContaining({ line: 1 })]);
    expect(findings[0]!.message).toContain("executor");
  });

  it("ignores comments", () => {
    expect(check(added("src/a.ts", "// load().then(save)"))).toEqual([]);
  });
});
