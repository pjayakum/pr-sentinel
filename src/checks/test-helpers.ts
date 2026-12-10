import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { CommandResult, CommandRunner } from "./run-command.js";
import type { CheckContext } from "./types.js";

/** A throwaway project directory containing the given files. */
export function tempProject(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "pr-sentinel-test-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

/** A fake bin entry, so `localBin` finds the tool. It is never executed: tests use fakeExec. */
export const FAKE_BIN = "#!/bin/sh\n";

export interface FakeExec {
  exec: CommandRunner;
  calls: { command: string; args: string[] }[];
}

/** A CommandRunner that records calls and returns a canned result instead of running anything. */
export function fakeExec(result: Partial<CommandResult>): FakeExec {
  const calls: FakeExec["calls"] = [];
  const exec: CommandRunner = async (command, args) => {
    calls.push({ command, args });
    return { exitCode: 0, stdout: "", stderr: "", timedOut: false, durationMs: 1, ...result };
  };
  return { exec, calls };
}

export function context(cwd: string, exec: CommandRunner, overrides: Partial<CheckContext> = {}): CheckContext {
  return {
    cwd,
    changedFiles: [],
    timeoutMs: 1000,
    testTimeoutMs: 1000,
    auditLevel: "high",
    exec,
    ...overrides,
  };
}
