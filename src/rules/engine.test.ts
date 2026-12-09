import { describe, expect, it } from "vitest";
import { parseDiff } from "../input/diff-parser.js";
import { runRules } from "./engine.js";
import { rules } from "./index.js";
import { added } from "./test-helpers.js";
import type { Rule } from "./types.js";

const files = (...diffs: string[]) => parseDiff(diffs.join(""));

const fixedRule = (id: string, findings: ReturnType<Rule["check"]>): Rule => ({
  id,
  title: id,
  description: id,
  severity: "info",
  check: () => findings,
});

describe("runRules", () => {
  it("collects findings from every rule, most severe first, then by file and line", () => {
    const result = runRules(files(added("a.ts", "x")), [
      fixedRule("one", [
        { ruleId: "one", severity: "info", file: "b.ts", line: 1, message: "i" },
        { ruleId: "one", severity: "warning", file: "b.ts", line: 9, message: "w2" },
      ]),
      fixedRule("two", [
        { ruleId: "two", severity: "warning", file: "a.ts", line: 5, message: "w1" },
        { ruleId: "two", severity: "error", file: "z.ts", message: "e" },
      ]),
    ]);
    expect(result.findings.map((f) => f.message)).toEqual(["e", "w1", "w2", "i"]);
    expect(result.errors).toEqual([]);
  });

  it("records a rule that throws as an error and keeps running the others", () => {
    const broken: Rule = { ...fixedRule("broken", []), check: () => { throw new Error("boom"); } };
    const result = runRules(files(added("a.ts", "x")), [broken, fixedRule("ok", [{ ruleId: "ok", severity: "info", file: "a.ts", message: "m" }])]);
    expect(result.errors).toEqual([{ ruleId: "broken", message: "boom" }]);
    expect(result.findings).toHaveLength(1);
  });

  it("does not pass binary or deleted files to rules", () => {
    const seen: string[] = [];
    const spy: Rule = { ...fixedRule("spy", []), check: (ctx) => (ctx.files.forEach((f) => seen.push(f.path)), []) };
    const diff = [
      "diff --git a/kept.ts b/kept.ts", "--- a/kept.ts", "+++ b/kept.ts", "@@ -1 +1 @@", "-a", "+b",
      "diff --git a/gone.ts b/gone.ts", "deleted file mode 100644", "--- a/gone.ts", "+++ /dev/null", "@@ -1 +0,0 @@", "-x",
      "diff --git a/img.png b/img.png", "Binary files a/img.png and b/img.png differ", "",
    ].join("\n");
    runRules(parseDiff(diff), [spy]);
    expect(seen).toEqual(["kept.ts"]);
  });
});

describe("rule registry", () => {
  it("has unique ids and a description for every rule", () => {
    const ids = rules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of rules) expect(r.description.length).toBeGreaterThan(20);
  });

  it("runs all rules together on a realistic diff", () => {
    const { findings, errors } = runRules(
      files(
        added(
          "src/server.ts",
          "const app = express();",
          "app.get('/orders', async (req, res) => {",
          "  try {",
          "    const r = await fetch(`${PAYMENTS_URL}/status`);",
          "    res.json(await r.json());",
          "  } catch (err) {",
          "    res.status(500).send('failed');",
          "  }",
          "});",
          "loadConfig().then(apply);",
          'const DATABASE_URL = "postgres://admin:pa55word@db:5432/orders";',
          "app.listen(3000);",
        ),
      ),
      rules,
    );
    expect(errors).toEqual([]);
    expect(findings.map((f) => `${f.severity} ${f.ruleId}:${f.line}`)).toEqual([
      "error hardcoded-secrets:11",
      "warning http-timeout:4",
      "warning unhandled-rejection:10",
      "info health-endpoint:1",
      "info retry-backoff:4",
      "info error-classification:6",
    ]);
  });
});
