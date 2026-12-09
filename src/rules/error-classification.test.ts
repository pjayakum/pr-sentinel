import { describe, expect, it } from "vitest";
import { errorClassification } from "./error-classification.js";
import { added, ctx } from "./test-helpers.js";

const check = (...diffs: string[]) => errorClassification.check(ctx(...diffs));

describe("error-classification", () => {
  it("flags an empty catch block as a warning, even without outbound calls", () => {
    const findings = check(added("src/a.ts", "try {", "  parse(x);", "} catch {}"));
    expect(findings).toEqual([expect.objectContaining({ line: 3, severity: "warning" })]);
    expect(findings[0]!.message).toContain("swallowed");
  });

  it("accepts an empty catch whose comment explains the ignore", () => {
    expect(check(added("src/a.ts", "await fetch(u);", "try { f(); } catch {", "  // Storage may be blocked; nothing depends on it.", "}"))).toEqual(
      [],
    );
  });

  it("skips test files", () => {
    expect(check(added("src/a.test.ts", "try { f(); } catch {}"))).toEqual([]);
  });

  it("flags a catch-all handler in a file that makes outbound calls", () => {
    const findings = check(
      added("src/a.ts", "try {", "  await fetch(url, { signal });", "} catch (err) {", "  logger.error(err);", "  throw err;", "}"),
    );
    expect(findings).toEqual([expect.objectContaining({ line: 3, severity: "info" })]);
  });

  it("accepts handlers that look at the error's status, code or type", () => {
    for (const handler of [
      "if (err.status === 429) return retry();",
      "if (err instanceof TimeoutError) {}",
      "switch (err?.code) {}",
      "if (axios.isAxiosError(err)) {}",
    ]) {
      expect(check(added("src/a.ts", "await fetch(u);", "try { g(); } catch (err) {", `  ${handler}`, "  throw err;", "}"))).toEqual(
        [],
      );
    }
  });

  it("does not mistake setting a response status for classifying the error", () => {
    const findings = check(added("src/a.ts", "await fetch(u);", "try { g(); } catch (err) {", "  res.status(500).send('failed');", "}"));
    expect(findings).toEqual([expect.objectContaining({ line: 2, severity: "info" })]);
  });

  it("cannot classify in a catch without a binding", () => {
    expect(check(added("src/a.ts", "await fetch(u);", "try { g(); } catch {", "  return null;", "}"))).toHaveLength(1);
  });

  it("does not flag non-empty catch-alls in files without outbound calls", () => {
    expect(check(added("src/a.ts", "try { parse(x); } catch (e) {", "  return null;", "}"))).toEqual([]);
  });

  it("skips catch blocks whose end the diff doesn't show", () => {
    expect(check(added("src/a.ts", "await fetch(u);", "try { g(); } catch (e) {", "  log(e);"))).toEqual([]);
  });
});
