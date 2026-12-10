import { describe, expect, it } from "vitest";
import { eslint, parseEslintJson } from "./eslint.js";
import { context, FAKE_BIN, fakeExec, tempProject } from "./test-helpers.js";

// Trimmed from real `eslint --format json` output (ESLint 10).
const SAMPLE = (cwd: string) =>
  JSON.stringify([
    {
      filePath: `${cwd}/node_modules/lodash/lodash.js`,
      messages: [{ ruleId: null, fatal: false, severity: 1, message: "File ignored by default because it is located under the node_modules directory." }],
      errorCount: 0,
      warningCount: 1,
    },
    {
      filePath: `${cwd}/src/b.js`,
      messages: [
        { ruleId: "prefer-const", severity: 1, message: "'y' is never reassigned.", line: 3, column: 5 },
        { ruleId: "no-unused-vars", severity: 2, message: "'unused' is assigned a value but never used.", line: 1, column: 7 },
      ],
      errorCount: 1,
      warningCount: 1,
    },
  ]);

describe("parseEslintJson", () => {
  it("lists errors before warnings, with paths relative to the project, ignoring 'file ignored' notices", () => {
    expect(parseEslintJson(SAMPLE("/repo"), "/repo")).toEqual({
      errors: 1,
      warnings: 1,
      details: [
        "src/b.js:1:7 error no-unused-vars 'unused' is assigned a value but never used.",
        "src/b.js:3:5 warning prefer-const 'y' is never reassigned.",
      ],
    });
  });

  it("returns undefined for output that isn't ESLint JSON", () => {
    expect(parseEslintJson("Oops! Something went wrong!", "/repo")).toBeUndefined();
    expect(parseEslintJson("{}", "/repo")).toBeUndefined();
  });
});

describe("eslint check", () => {
  const project = (extra: Record<string, string> = {}) =>
    tempProject({ "node_modules/.bin/eslint": FAKE_BIN, "eslint.config.js": "export default [];", "src/b.js": "", ...extra });

  it("skips when ESLint isn't installed or has no config", async () => {
    const { exec } = fakeExec({});
    expect((await eslint.run(context(tempProject({}), exec))).summary).toMatch(/not installed/);
    const noConfig = tempProject({ "node_modules/.bin/eslint": FAKE_BIN });
    expect((await eslint.run(context(noConfig, exec, { changedFiles: ["a.ts"] }))).summary).toMatch(/No ESLint config/);
  });

  it("lints only changed JS/TS files that still exist", async () => {
    const cwd = project();
    const fake = fakeExec({ exitCode: 0, stdout: "[]" });
    const r = await eslint.run(context(cwd, fake.exec, { changedFiles: ["src/b.js", "README.md", "src/deleted.ts"] }));
    expect(fake.calls[0]!.args).toEqual(["--format", "json", "./src/b.js"]);
    expect(r).toMatchObject({ status: "pass", summary: "0 error(s), 0 warning(s) in 1 changed file(s)" });
  });

  it("skips when no lintable files changed", async () => {
    const r = await eslint.run(context(project(), fakeExec({}).exec, { changedFiles: ["README.md"] }));
    expect(r.status).toBe("skipped");
  });

  it("fails on lint errors", async () => {
    const cwd = project();
    const r = await eslint.run(context(cwd, fakeExec({ exitCode: 1, stdout: SAMPLE(cwd) }).exec, { changedFiles: ["src/b.js"] }));
    expect(r.status).toBe("fail");
    expect(r.details).toHaveLength(2);
  });

  it("reports ESLint's own failure (exit 2) as an error, not a failed PR", async () => {
    const fake = fakeExec({ exitCode: 2, stdout: "", stderr: "Oops! Something went wrong!\nCannot find module 'x'" });
    const r = await eslint.run(context(project(), fake.exec, { changedFiles: ["src/b.js"] }));
    expect(r).toMatchObject({ status: "error", details: ["Oops! Something went wrong!", "Cannot find module 'x'"] });
  });

  it("reports a timeout as an error", async () => {
    const r = await eslint.run(context(project(), fakeExec({ exitCode: null, timedOut: true }).exec, { changedFiles: ["src/b.js"] }));
    expect(r).toMatchObject({ status: "error", summary: "ESLint timed out after 1s." });
  });
});
