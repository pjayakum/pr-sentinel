import { describe, expect, it } from "vitest";
import { runChecks } from "./index.js";
import { context, fakeExec } from "./test-helpers.js";
import type { Check } from "./types.js";

describe("runChecks", () => {
  it("runs checks in order, times them, and turns a crash into an error result", async () => {
    const order: string[] = [];
    const ok: Check = {
      name: "ok",
      run: async () => {
        order.push("ok");
        await new Promise((r) => setTimeout(r, 20));
        return { name: "ok", status: "pass", summary: "fine", details: [], durationMs: 0 };
      },
    };
    const crashing: Check = {
      name: "crashing",
      run: async () => {
        order.push("crashing");
        throw new Error("boom");
      },
    };

    const results = await runChecks(context("/nowhere", fakeExec({}).exec), [crashing, ok]);
    expect(order).toEqual(["crashing", "ok"]);
    expect(results[0]).toMatchObject({ name: "crashing", status: "error", summary: "Check crashed: boom" });
    expect(results[1]!.durationMs).toBeGreaterThanOrEqual(15);
  });
});
