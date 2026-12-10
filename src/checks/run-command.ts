import { spawn } from "node:child_process";

export interface CommandResult {
  /** null when the process was killed or never started. */
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Set when the process could not be started at all (e.g. the binary doesn't exist). */
  spawnError?: string;
  durationMs: number;
}

export interface RunOptions {
  cwd: string;
  timeoutMs: number;
  /** Bytes kept per stream; output beyond this is dropped and marked as truncated. */
  maxOutputBytes?: number;
}

/** The function checks use to run a program. Tests replace it with a fake. */
export type CommandRunner = (command: string, args: string[], opts: RunOptions) => Promise<CommandResult>;

const DEFAULT_MAX_OUTPUT = 2 * 1024 * 1024;
/** After SIGTERM, how long a timed-out process gets to exit before SIGKILL. */
const KILL_GRACE_MS = 2000;

/**
 * Runs a program without a shell (arguments are passed as-is, so file names can't inject
 * shell syntax), with a hard timeout and bounded memory for its output.
 */
export const runCommand: CommandRunner = (command, args, opts) => {
  const started = Date.now();
  const maxBytes = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;

  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: opts.cwd,
      // Plain output: no colours or progress bars to strip, and tools behave as in CI.
      env: { ...process.env, CI: "1", FORCE_COLOR: "0", NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      // Own process group, so a timeout can kill the whole tree: `npm test` starts the
      // test runner as a child, and killing only npm would leave the runner going.
      detached: process.platform !== "win32",
    });

    const stdout = new BoundedBuffer(maxBytes);
    const stderr = new BoundedBuffer(maxBytes);
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));

    let timedOut = false;
    let killTimer: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid, "SIGTERM");
      killTimer = setTimeout(() => killTree(child.pid, "SIGKILL"), KILL_GRACE_MS);
    }, opts.timeoutMs);

    const finish = (exitCode: number | null, spawnError?: string) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      resolve({
        exitCode,
        stdout: stdout.text(),
        stderr: stderr.text(),
        timedOut,
        ...(spawnError !== undefined && { spawnError }),
        durationMs: Date.now() - started,
      });
    };

    // "error" fires instead of "close" when the program can't be started (ENOENT, EACCES).
    child.on("error", (err) => finish(null, err.message));
    child.on("close", (code) => finish(code));
  });
};

function killTree(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) return;
  try {
    // A negative pid signals the whole process group (POSIX only).
    process.kill(process.platform === "win32" ? pid : -pid, signal);
  } catch {
    // Already exited between the timeout firing and the kill: nothing to do.
  }
}

/** Collects a stream's output up to a byte limit, so a chatty process can't exhaust memory. */
class BoundedBuffer {
  private chunks: Buffer[] = [];
  private size = 0;
  private dropped = 0;

  constructor(private readonly limit: number) {}

  push(chunk: Buffer): void {
    const room = this.limit - this.size;
    if (room <= 0) {
      this.dropped += chunk.length;
      return;
    }
    const kept = chunk.length <= room ? chunk : chunk.subarray(0, room);
    this.chunks.push(kept);
    this.size += kept.length;
    this.dropped += chunk.length - kept.length;
  }

  text(): string {
    const text = Buffer.concat(this.chunks).toString("utf8");
    return this.dropped > 0 ? `${text}\n[pr-sentinel: ${this.dropped} more bytes of output dropped]` : text;
  }
}
