import { readFileSync } from "node:fs";
import type { CommandRunner } from "../checks/run-command.js";
import { InputError, type ReviewInput } from "./types.js";

const GIT_TIMEOUT_MS = 60_000;

async function git(exec: CommandRunner, cwd: string, args: string[]): Promise<string> {
  const r = await exec("git", args, { cwd, timeoutMs: GIT_TIMEOUT_MS });
  if (r.spawnError !== undefined) throw new InputError(`Couldn't run git: ${r.spawnError}`);
  if (r.exitCode !== 0) throw new InputError(`git ${args[0]} failed: ${r.stderr.trim() || `exit code ${r.exitCode}`}`);
  return r.stdout;
}

/**
 * The changes on the current branch since it left `base`, including uncommitted ones:
 * the diff runs from the merge-base to the working tree. That's what a PR from this branch
 * would show, and it's the same code the checks run against. (Untracked files are not
 * included; `git add -N` makes them show up.)
 */
export async function localDiff(exec: CommandRunner, cwd: string, base: string): Promise<ReviewInput> {
  const mergeBase = (await git(exec, cwd, ["merge-base", base, "HEAD"])).trim();
  const diffText = await git(exec, cwd, [
    "diff",
    // Fixed output whatever the user's git config says: no colour, no external diff tool,
    // and the a/ b/ prefixes the parser expects (diff.noprefix would remove them).
    "--no-color",
    "--no-ext-diff",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    mergeBase,
  ]);
  const headSha = (await git(exec, cwd, ["rev-parse", "HEAD"])).trim();
  const branch = (await git(exec, cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  return { source: "local", title: `Local changes on ${branch} since ${base}`, body: "", diffText, headSha };
}

/** A diff from a file, or from standard input when the path is "-". */
export function diffFromFile(path: string): ReviewInput {
  try {
    const diffText = readFileSync(path === "-" ? 0 : path, "utf8");
    return { source: "local", title: path === "-" ? "Diff from standard input" : `Diff from ${path}`, body: "", diffText };
  } catch (err) {
    throw new InputError(`Couldn't read diff ${path}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
}

/** The repository's root and current commit, or undefined outside a git repository. */
export async function gitInfo(exec: CommandRunner, cwd: string): Promise<{ root: string; head: string } | undefined> {
  try {
    const root = (await git(exec, cwd, ["rev-parse", "--show-toplevel"])).trim();
    const head = (await git(exec, cwd, ["rev-parse", "HEAD"])).trim();
    return { root, head };
  } catch {
    return undefined;
  }
}
