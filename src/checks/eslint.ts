import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { hasFile, localBin, result, runFailure, tail } from "./project.js";
import type { Check } from "./types.js";

const NAME = "ESLint";
const CONFIG_FILES = [
  "eslint.config.js",
  "eslint.config.mjs",
  "eslint.config.cjs",
  "eslint.config.ts",
  "eslint.config.mts",
  "eslint.config.cts",
  // Legacy (eslintrc) configs, still used by ESLint 8 projects.
  ".eslintrc.js",
  ".eslintrc.cjs",
  ".eslintrc.json",
  ".eslintrc.yml",
  ".eslintrc.yaml",
  ".eslintrc",
];
const LINTABLE = /\.[cm]?[jt]sx?$/;

/**
 * Lints only the files the PR changed: the question is "did this PR add lint problems",
 * not "does the project have old ones".
 */
export const eslint: Check = {
  name: NAME,
  async run(ctx) {
    const bin = localBin(ctx.cwd, "eslint");
    if (!bin) return result(NAME, "skipped", "ESLint is not installed in this project.");
    if (!hasFile(ctx.cwd, ...CONFIG_FILES)) return result(NAME, "skipped", "No ESLint config file found.");

    // ESLint aborts the whole run if any path doesn't exist, so pass only files on disk.
    const files = ctx.changedFiles.filter((f) => LINTABLE.test(f) && existsSync(join(ctx.cwd, f)));
    if (files.length === 0) return result(NAME, "skipped", "No changed JavaScript or TypeScript files to lint.");

    // "./" keeps a file name starting with "-" from being read as an option.
    const r = await ctx.exec(bin, ["--format", "json", ...files.map((f) => `./${f}`)], {
      cwd: ctx.cwd,
      timeoutMs: ctx.timeoutMs,
    });
    const failure = runFailure(r, ctx.timeoutMs);
    if (failure) return result(NAME, "error", `ESLint ${failure}.`, tail(r.stderr, 10));

    // Exit codes: 0 clean, 1 lint errors, 2 ESLint itself failed (bad config, crash).
    const report = parseEslintJson(r.stdout, ctx.cwd);
    if (!report || r.exitCode === 2) {
      return result(NAME, "error", `ESLint exited with code ${r.exitCode} without a usable report.`, tail(r.stderr, 10));
    }

    const counts = `${report.errors} error(s), ${report.warnings} warning(s) in ${files.length} changed file(s)`;
    return result(NAME, report.errors > 0 ? "fail" : "pass", counts, report.details);
  },
};

interface EslintFileResult {
  filePath: string;
  messages: { ruleId: string | null; severity: 1 | 2; message: string; line?: number; column?: number }[];
}

export interface EslintSummary {
  errors: number;
  warnings: number;
  /** Errors first, then warnings: "src/a.ts:3:7 error no-unused-vars 'x' is assigned…" */
  details: string[];
}

/** Parses `eslint --format json` output; undefined if it isn't that format. */
export function parseEslintJson(stdout: string, cwd: string): EslintSummary | undefined {
  let files: EslintFileResult[];
  try {
    files = JSON.parse(stdout) as EslintFileResult[];
    if (!Array.isArray(files)) return undefined;
  } catch {
    return undefined;
  }

  const lines: { severity: 1 | 2; text: string }[] = [];
  for (const file of files) {
    for (const m of file.messages) {
      // "File ignored because…" isn't a problem in the code: the project's config excludes the file.
      if (m.ruleId === null && m.message.startsWith("File ignored")) continue;
      const where = `${relative(cwd, file.filePath)}:${m.line ?? 0}:${m.column ?? 0}`;
      const level = m.severity === 2 ? "error" : "warning";
      lines.push({ severity: m.severity, text: `${where} ${level} ${m.ruleId ?? "parse"} ${m.message}` });
    }
  }
  lines.sort((a, b) => b.severity - a.severity);
  return {
    errors: lines.filter((l) => l.severity === 2).length,
    warnings: lines.filter((l) => l.severity === 1).length,
    details: lines.map((l) => l.text),
  };
}
