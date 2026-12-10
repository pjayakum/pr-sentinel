import { hasFile, localBin, result, runFailure, tail } from "./project.js";
import type { Check } from "./types.js";

const NAME = "TypeScript";

/** "src/a.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'." */
const LOCATED = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/;
/** "error TS5083: Cannot read file 'tsconfig.base.json'." (config-level errors have no location) */
const UNLOCATED = /^error (TS\d+): (.*)$/;

/**
 * Type-checks the whole project, unlike ESLint: a change in one file can break types in
 * another, so checking only the changed files would miss exactly the errors that matter.
 */
export const tsc: Check = {
  name: NAME,
  async run(ctx) {
    if (!hasFile(ctx.cwd, "tsconfig.json")) return result(NAME, "skipped", "No tsconfig.json found.");
    const bin = localBin(ctx.cwd, "tsc");
    if (!bin) return result(NAME, "skipped", "TypeScript is not installed in this project.");

    const r = await ctx.exec(bin, ["--noEmit", "-p", "tsconfig.json", "--pretty", "false"], {
      cwd: ctx.cwd,
      timeoutMs: ctx.timeoutMs,
    });
    const failure = runFailure(r, ctx.timeoutMs);
    if (failure) return result(NAME, "error", `tsc ${failure}.`, tail(r.stderr, 10));
    if (r.exitCode === 0) return result(NAME, "pass", "No type errors.");

    const errors = parseTscOutput(r.stdout, ctx.changedFiles);
    if (errors.length === 0) {
      // Non-zero exit but nothing we recognise: report what tsc said rather than guess.
      return result(NAME, "error", `tsc exited with code ${r.exitCode} and no recognisable errors.`, tail(r.stdout + r.stderr, 10));
    }
    const inChanged = errors.filter((e) => e.inChangedFile).length;
    return result(
      NAME,
      "fail",
      `${errors.length} type error(s), ${inChanged} in files this PR changed.`,
      errors.map((e) => e.text),
    );
  },
};

export interface TscError {
  text: string;
  inChangedFile: boolean;
}

/** Errors in the PR's own files come first: they are the likeliest to be the PR's doing. */
export function parseTscOutput(stdout: string, changedFiles: string[]): TscError[] {
  const changed = new Set(changedFiles);
  const errors: TscError[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const located = LOCATED.exec(line);
    if (located) {
      const [, file, row, col, code, message] = located;
      errors.push({ text: `${file}:${row}:${col} ${code} ${message}`, inChangedFile: changed.has(file!) });
      continue;
    }
    const unlocated = UNLOCATED.exec(line);
    if (unlocated) errors.push({ text: `${unlocated[1]} ${unlocated[2]}`, inChangedFile: false });
    // Other lines are continuations of a multi-line message; the first line is enough.
  }
  return errors.sort((a, b) => Number(b.inChangedFile) - Number(a.inChangedFile));
}
