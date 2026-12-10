import { describe, expect, it } from "vitest";
import { runCommand } from "./run-command.js";

// Real processes, using the Node binary running the tests, so these work on any machine.
const node = process.execPath;
const opts = { cwd: process.cwd(), timeoutMs: 10_000 };

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0); // signal 0 only checks the process exists
    return true;
  } catch {
    return false;
  }
}

describe("runCommand", () => {
  it("captures stdout, stderr and the exit code", async () => {
    const r = await runCommand(node, ["-e", "console.log('out'); console.error('err'); process.exit(3)"], opts);
    expect(r).toMatchObject({ exitCode: 3, timedOut: false });
    expect(r.stdout.trim()).toBe("out");
    expect(r.stderr.trim()).toBe("err");
  });

  it("passes arguments without a shell, so shell syntax stays literal", async () => {
    const r = await runCommand(node, ["-e", "console.log(process.argv[1])", "$(echo hacked); rm -rf x"], opts);
    expect(r.stdout.trim()).toBe("$(echo hacked); rm -rf x");
  });

  it("reports a program that can't be started instead of throwing", async () => {
    const r = await runCommand("pr-sentinel-no-such-binary", [], opts);
    expect(r.exitCode).toBeNull();
    expect(r.spawnError).toMatch(/ENOENT/);
  });

  it("caps captured output and says how much was dropped", async () => {
    const r = await runCommand(node, ["-e", "process.stdout.write('x'.repeat(5000))"], { ...opts, maxOutputBytes: 100 });
    expect(r.stdout.startsWith("x".repeat(100) + "\n")).toBe(true);
    expect(r.stdout).toContain("4900 more bytes of output dropped");
  });

  it.skipIf(process.platform === "win32")("on timeout, kills the process and its children", async () => {
    // The parent starts a long-running child, prints the child's pid, then waits forever,
    // the way `npm test` starts a test runner.
    const script = `
      const { spawn } = require("node:child_process");
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      console.log(child.pid);
      setInterval(() => {}, 1000);
    `;
    const r = await runCommand(node, ["-e", script], { ...opts, timeoutMs: 500 });
    expect(r.timedOut).toBe(true);
    const childPid = Number(r.stdout.trim());
    expect(childPid).toBeGreaterThan(0);
    // Give the OS a moment to deliver the signal to the grandchild.
    await new Promise((res) => setTimeout(res, 200));
    expect(isAlive(childPid)).toBe(false);
  });
});
