import { audit } from "./audit.js";
import { eslint } from "./eslint.js";
import { tests } from "./tests.js";
import { tsc } from "./tsc.js";
import type { Check, CheckContext, CheckResult } from "./types.js";

export const checks: readonly Check[] = [eslint, tsc, tests, audit];

/**
 * Runs checks one after another, not in parallel: the test suite and tsc both use a lot of
 * CPU, and competing for it would make timings noisy and timeouts more likely.
 * A check that throws becomes an "error" result; the other checks still run.
 */
export async function runChecks(ctx: CheckContext, list: readonly Check[] = checks): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (const check of list) {
    const started = Date.now();
    let r: CheckResult;
    try {
      r = await check.run(ctx);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      r = { name: check.name, status: "error", summary: `Check crashed: ${message}`, details: [], durationMs: 0 };
    }
    results.push({ ...r, durationMs: Date.now() - started });
  }
  return results;
}

export { runCommand, type CommandResult, type CommandRunner } from "./run-command.js";
export type { Check, CheckContext, CheckResult, CheckStatus } from "./types.js";
