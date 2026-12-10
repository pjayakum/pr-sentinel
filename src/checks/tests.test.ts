import { describe, expect, it } from "vitest";
import { context, fakeExec, tempProject } from "./test-helpers.js";
import { packageManager, tests, testSummary } from "./tests.js";

const pkg = (test?: string) => JSON.stringify({ name: "p", scripts: test === undefined ? {} : { test } });

describe("testSummary", () => {
  it.each([
    ["vitest", " Test Files  1 failed | 7 passed (8)\n      Tests  1 failed | 56 passed (57)\n", "Tests 1 failed | 56 passed (57)"],
    ["jest", "Tests:       1 failed, 5 passed, 6 total\nTime: 1s", "Tests: 1 failed, 5 passed, 6 total"],
    ["mocha", "  5 passing (20ms)\n  1 failing\n", "5 passing (20ms) 1 failing"],
    ["node --test", "# tests 6\n# pass 5\n# fail 1\n", "# pass 5, # fail 1"],
  ])("recognises %s output", (_runner, output, expected) => {
    expect(testSummary(output)).toBe(expected);
  });

  it("returns undefined for unknown output", () => {
    expect(testSummary("all good")).toBeUndefined();
  });
});

describe("packageManager", () => {
  it("follows the lockfile", () => {
    expect(packageManager(tempProject({ "pnpm-lock.yaml": "" }))).toBe("pnpm");
    expect(packageManager(tempProject({ "yarn.lock": "" }))).toBe("yarn");
    expect(packageManager(tempProject({}))).toBe("npm");
  });
});

describe("tests check", () => {
  it("skips without a test script, or with npm init's placeholder", async () => {
    const { exec } = fakeExec({});
    expect((await tests.run(context(tempProject({ "package.json": pkg() }), exec))).status).toBe("skipped");
    const placeholder = pkg('echo "Error: no test specified" && exit 1');
    expect((await tests.run(context(tempProject({ "package.json": placeholder }), exec))).status).toBe("skipped");
  });

  it("passes on exit 0, using the runner's summary line", async () => {
    const fake = fakeExec({ exitCode: 0, stdout: "      Tests  57 passed (57)\n" });
    const r = await tests.run(context(tempProject({ "package.json": pkg("vitest run") }), fake.exec));
    expect(fake.calls[0]).toEqual({ command: "npm", args: ["test"] });
    expect(r).toMatchObject({ status: "pass", summary: "Tests 57 passed (57)" });
  });

  it("fails on a non-zero exit and keeps the end of the output", async () => {
    const r = await tests.run(
      context(tempProject({ "package.json": pkg("node --test") }), fakeExec({ exitCode: 1, stdout: "not ok 1 - adds\n# pass 0\n# fail 1\n" }).exec),
    );
    expect(r).toMatchObject({ status: "fail", summary: "# pass 0, # fail 1" });
    expect(r.details).toContain("not ok 1 - adds");
  });

  it("uses the test timeout, not the general one", async () => {
    const r = await tests.run(
      context(tempProject({ "package.json": pkg("jest") }), fakeExec({ exitCode: null, timedOut: true }).exec, { testTimeoutMs: 600_000 }),
    );
    expect(r).toMatchObject({ status: "error", summary: "`npm test` timed out after 600s." });
  });
});
