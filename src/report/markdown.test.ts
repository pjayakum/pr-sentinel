import { describe, expect, it } from "vitest";
import { VALID_REVIEW } from "../llm/test-helpers.js";
import { code, MARKER, renderMarkdown, text } from "./markdown.js";
import { emptyReport } from "./test-helpers.js";

describe("text", () => {
  it("makes outside text inert: one line, no HTML, no images, no mentions, table-safe", () => {
    expect(text("a | b\n<img src=x onerror=alert(1)>\n![t](https://track.example/p.png) cc @alice")).toBe(
      "a \\| b &lt;img src=x onerror=alert(1)&gt; !\\[t](https://track.example/p.png) cc @​alice",
    );
  });
});

describe("code", () => {
  it("wraps text in a code span that its own backticks can't close", () => {
    expect(code("x = 1")).toBe("`x = 1`");
    expect(code("a `b` c")).toBe("``a `b` c``");
    expect(code("`edge`")).toBe("`` `edge` ``");
  });

  it("escapes pipes so code inside a table cell doesn't split the cell", () => {
    expect(code("a || b")).toBe("`a \\|\\| b`");
  });
});

describe("renderMarkdown", () => {
  it("starts with the marker used to find the comment again", () => {
    expect(renderMarkdown(emptyReport()).startsWith(MARKER)).toBe(true);
  });

  it("leads with the verdict, and lists notes about this run", () => {
    const md = renderMarkdown(
      emptyReport({
        checks: [{ name: "ESLint", status: "fail", summary: "2 error(s)", details: ["src/a.ts:1:1 error no-undef 'x'"], durationMs: 1500 }],
        notes: ["Checks ran against local commit abc1234, but the PR's head is def5678."],
      }),
    );
    expect(md).toContain("**❌ Blocking:** ESLint failed.");
    expect(md).toContain("> ⚠️ Checks ran against local commit abc1234");
    expect(md).toContain("| ESLint | ❌ fail | 2 error(s) | 1.5s |");
    expect(md).toContain("<details><summary>ESLint: details</summary>");
  });

  it("shows findings with location, snippet and suggestion, and rules that crashed", () => {
    const md = renderMarkdown(
      emptyReport({
        rules: {
          findings: [
            {
              ruleId: "http-timeout",
              severity: "warning",
              file: "src/a.ts",
              line: 4,
              message: "fetch call with no timeout.",
              snippet: "await fetch(url)",
              suggestion: "Pass a signal.",
            },
          ],
          errors: [{ ruleId: "health-endpoint", message: "boom" }],
        },
      }),
    );
    expect(md).toContain("| 🟠 warning | `http-timeout` | `src/a.ts:4` | fetch call with no timeout.<br>`await fetch(url)`<br>*Pass a signal.* |");
    expect(md).toContain("These rules crashed and did not run: `health-endpoint` (boom)");
  });

  it("renders the LLM review with its caveats, and says when a fallback model answered", () => {
    const md = renderMarkdown(
      emptyReport({
        llm: {
          status: "ok",
          review: VALID_REVIEW,
          provider: "anthropic",
          model: "claude-opus-4-8",
          requestedModel: "claude-opus-5-5",
          omittedFiles: ["big.ts"],
          ungroundedRefs: 2,
        },
      }),
    );
    expect(md).toContain("### LLM review <sub>anthropic · `claude-opus-4-8` · confidence: medium</sub>");
    expect(md).toContain("Answered by `claude-opus-4-8` instead of `claude-opus-5-5`");
    expect(md).toContain("1. **[high] Payments call has no timeout** · resilience · `src/orders.ts:2`");
    expect(md).toContain("The model did not see these files (size limit): `big.ts`.");
    expect(md).toContain("2 file/line reference(s) not found in the diff were removed.");
  });

  it("explains an LLM failure instead of leaving the section out", () => {
    const md = renderMarkdown(
      emptyReport({ llm: { status: "error", kind: "auth", reason: "No API key.", provider: "openai", model: "gpt-6.2-astra" } }),
    );
    expect(md).toContain("⚠️ Not available (auth): No API key.");
  });

  it("neutralises markdown an LLM might return", () => {
    const sneaky = { ...VALID_REVIEW, summary: "Fine. <img src=https://x.example/t.png> @everyone" };
    const md = renderMarkdown(
      emptyReport({
        llm: { status: "ok", review: sneaky, provider: "openai", model: "m", requestedModel: "m", omittedFiles: [], ungroundedRefs: 0 },
      }),
    );
    expect(md).not.toContain("<img");
    expect(md).not.toMatch(/@everyone/);
  });
});
