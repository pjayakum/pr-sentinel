import { describe, expect, it } from "vitest";
import { context, FAKE_BIN, fakeExec, tempProject } from "./test-helpers.js";
import { parseTscOutput, tsc } from "./tsc.js";

// Real `tsc --pretty false` output (TypeScript 7), plus a config-level error and a continuation line.
const OUTPUT = [
  "src/other.ts(4,1): error TS2304: Cannot find name 'foo'.",
  "src/a.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.",
  "  The expected type comes from property 'x'.",
  "error TS5083: Cannot read file 'tsconfig.base.json'.",
].join("\n");

describe("parseTscOutput", () => {
  it("parses located and unlocated errors, PR files first, skipping continuation lines", () => {
    expect(parseTscOutput(OUTPUT, ["src/a.ts"])).toEqual([
      { text: "src/a.ts:1:7 TS2322 Type 'string' is not assignable to type 'number'.", inChangedFile: true },
      { text: "src/other.ts:4:1 TS2304 Cannot find name 'foo'.", inChangedFile: false },
      { text: "TS5083 Cannot read file 'tsconfig.base.json'.", inChangedFile: false },
    ]);
  });
});

describe("tsc check", () => {
  const project = () => tempProject({ "tsconfig.json": "{}", "node_modules/.bin/tsc": FAKE_BIN });

  it("skips projects without tsconfig.json or a local TypeScript", async () => {
    expect((await tsc.run(context(tempProject({}), fakeExec({}).exec))).status).toBe("skipped");
    expect((await tsc.run(context(tempProject({ "tsconfig.json": "{}" }), fakeExec({}).exec))).summary).toMatch(/not installed/);
  });

  it("type-checks the whole project without emitting", async () => {
    const fake = fakeExec({ exitCode: 0 });
    const r = await tsc.run(context(project(), fake.exec));
    expect(fake.calls[0]!.args).toEqual(["--noEmit", "-p", "tsconfig.json", "--pretty", "false"]);
    expect(r.status).toBe("pass");
  });

  it("fails with a count of errors and how many are in the PR's files", async () => {
    const r = await tsc.run(context(project(), fakeExec({ exitCode: 2, stdout: OUTPUT }).exec, { changedFiles: ["src/a.ts"] }));
    expect(r).toMatchObject({ status: "fail", summary: "3 type error(s), 1 in files this PR changed." });
  });

  it("reports a non-zero exit with no recognisable errors as an error", async () => {
    const r = await tsc.run(context(project(), fakeExec({ exitCode: 1, stdout: "something odd" }).exec));
    expect(r).toMatchObject({ status: "error", details: ["something odd"] });
  });
});
