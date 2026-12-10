import type { Report } from "./types.js";

/** A report with nothing in it; tests override what they care about. */
export function emptyReport(overrides: Partial<Report> = {}): Report {
  return {
    input: { source: "local", title: "Local changes on feature since main" },
    diffStats: { files: 1, additions: 3, deletions: 1 },
    checks: [],
    rules: { findings: [], errors: [] },
    llm: { status: "skipped", reason: "disabled with `--llm none`." },
    notes: [],
    failOn: "error",
    ...overrides,
  };
}
