import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCommand } from "../checks/run-command.js";
import { parseDiff } from "./diff-parser.js";
import { gitInfo, localDiff } from "./local.js";

/** A real git repository: main with one file, and a feature branch with a commit and an uncommitted edit. */
function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), "pr-sentinel-git-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  // A user setting that would break parsing if we didn't override it.
  git("config", "diff.noprefix", "true");
  writeFileSync(join(dir, "a.ts"), "const a = 1;\n");
  git("add", ".");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "feature");
  writeFileSync(join(dir, "b.ts"), "await fetch(url);\n");
  git("add", ".");
  git("commit", "-q", "-m", "feature");
  writeFileSync(join(dir, "a.ts"), "const a = 2;\n"); // uncommitted
  return dir;
}

describe("localDiff", () => {
  it("diffs from the merge-base to the working tree, despite diff.noprefix", async () => {
    const dir = repo();
    const input = await localDiff(runCommand, dir, "main");
    expect(input.title).toBe("Local changes on feature since main");
    const files = parseDiff(input.diffText);
    expect(files.map((f) => `${f.status} ${f.path}`).sort()).toEqual(["added b.ts", "modified a.ts"]);
  });

  it("explains a bad base ref", async () => {
    await expect(localDiff(runCommand, repo(), "no-such-branch")).rejects.toThrow(/git merge-base failed/);
  });
});

describe("gitInfo", () => {
  it("returns the root and HEAD inside a repo, and undefined outside one", async () => {
    const dir = repo();
    const info = await gitInfo(runCommand, dir);
    expect(info?.head).toMatch(/^[0-9a-f]{40}$/);
    expect(await gitInfo(runCommand, mkdtempSync(join(tmpdir(), "not-git-")))).toBeUndefined();
  });
});
