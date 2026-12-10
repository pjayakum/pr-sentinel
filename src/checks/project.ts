import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CommandResult } from "./run-command.js";
import { MAX_DETAILS, type CheckResult, type CheckStatus } from "./types.js";

/**
 * The project's own installed copy of a tool, or undefined if it isn't installed.
 * Deliberately not `npx`: npx may download a package, which would be slow, network-dependent
 * and would run code the project never chose.
 */
export function localBin(cwd: string, name: string): string | undefined {
  const bin = join(cwd, "node_modules", ".bin", process.platform === "win32" ? `${name}.cmd` : name);
  return existsSync(bin) ? bin : undefined;
}

export function hasFile(cwd: string, ...names: string[]): boolean {
  return names.some((n) => existsSync(join(cwd, n)));
}

export interface PackageJson {
  scripts?: Record<string, string>;
}

export function readPackageJson(cwd: string): PackageJson | undefined {
  try {
    return JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")) as PackageJson;
  } catch {
    return undefined;
  }
}

/** A check's result. durationMs is filled in by runChecks, which does the timing for every check. */
export function result(name: string, status: CheckStatus, summary: string, details: string[] = []): CheckResult {
  const capped =
    details.length > MAX_DETAILS ? [...details.slice(0, MAX_DETAILS), `…and ${details.length - MAX_DETAILS} more`] : details;
  return { name, status, summary, details: capped, durationMs: 0 };
}

/** The last `n` non-empty lines of some output, for when a tool's output can't be parsed. */
export function tail(text: string, n: number): string[] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .slice(-n);
}

/**
 * Describes why a command gave no usable answer, or undefined if it ran to completion.
 * Shared so every check reports timeouts and missing binaries the same way.
 */
export function runFailure(r: CommandResult, timeoutMs: number): string | undefined {
  if (r.spawnError !== undefined) return `could not start: ${r.spawnError}`;
  if (r.timedOut) return `timed out after ${Math.round(timeoutMs / 1000)}s`;
  if (r.exitCode === null) return "was killed before finishing";
  return undefined;
}
