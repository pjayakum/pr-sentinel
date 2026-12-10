import { hasFile, readPackageJson, result, runFailure, tail } from "./project.js";
import type { Check } from "./types.js";

const NAME = "Tests";
/** What `npm init` puts in the test script: a placeholder, not a test suite. */
const NPM_PLACEHOLDER = /no test specified/;

/**
 * Summary lines printed by common test runners. Output formats differ too much to parse
 * fully, so we only pick out the runner's own summary and otherwise trust the exit code.
 */
const SUMMARY_LINES = [
  /^\s*Tests\s+.*\d+ (?:passed|failed).*$/m, // vitest: "Tests  1 failed | 56 passed (57)"
  /^\s*Tests:\s+.*\d+ total.*$/m, // jest:   "Tests:       1 failed, 5 passed, 6 total"
  /^\s*\d+ passing.*(?:\n\s*\d+ failing.*)?/m, // mocha: "5 passing (20ms)\n  1 failing"
  /^[#ℹ] (?:pass|fail) \d+$/gm, // node --test: "# pass 5" / "# fail 1"
];

export const tests: Check = {
  name: NAME,
  async run(ctx) {
    const script = readPackageJson(ctx.cwd)?.scripts?.test;
    if (!script || NPM_PLACEHOLDER.test(script)) return result(NAME, "skipped", "No test script in package.json.");

    const pm = packageManager(ctx.cwd);
    const r = await ctx.exec(pm, ["test"], { cwd: ctx.cwd, timeoutMs: ctx.testTimeoutMs });
    const output = `${r.stdout}\n${r.stderr}`;
    const failure = runFailure(r, ctx.testTimeoutMs);
    if (failure) return result(NAME, "error", `\`${pm} test\` ${failure}.`, tail(output, 30));

    const summary = testSummary(output);
    if (r.exitCode === 0) return result(NAME, "pass", summary ?? "Test script passed.");
    return result(NAME, "fail", summary ?? `Test script failed with exit code ${r.exitCode}.`, tail(output, 30));
  },
};

/** Use the package manager the project uses, judging by its lockfile. */
export function packageManager(cwd: string): "npm" | "pnpm" | "yarn" {
  if (hasFile(cwd, "pnpm-lock.yaml")) return "pnpm";
  if (hasFile(cwd, "yarn.lock")) return "yarn";
  return "npm";
}

/** The runner's own one-line summary, if we recognise the runner. */
export function testSummary(output: string): string | undefined {
  for (const pattern of SUMMARY_LINES) {
    const matches = output.match(pattern);
    if (matches) return matches.map((m) => m.trim().replace(/\s+/g, " ")).join(", ");
  }
  return undefined;
}
