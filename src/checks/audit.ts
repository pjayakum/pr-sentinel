import { hasFile, result, runFailure, tail } from "./project.js";
import type { Check, CheckContext } from "./types.js";

const NAME = "npm audit";
const LEVELS = ["info", "low", "moderate", "high", "critical"] as const;
type Level = (typeof LEVELS)[number];

/**
 * Checks the whole dependency tree against the npm advisory database. Note what that means
 * for a PR review: it reports vulnerabilities that may well predate the PR, so the summary
 * says whether the PR touched dependencies at all.
 */
export const audit: Check = {
  name: NAME,
  async run(ctx) {
    // npm audit reads the lockfile; without one it would have to resolve the tree itself.
    if (!hasFile(ctx.cwd, "package-lock.json", "npm-shrinkwrap.json")) {
      return result(NAME, "skipped", "No package-lock.json (npm audit only supports npm lockfiles).");
    }

    const r = await ctx.exec("npm", ["audit", "--json"], { cwd: ctx.cwd, timeoutMs: ctx.timeoutMs });
    const failure = runFailure(r, ctx.timeoutMs);
    if (failure) return result(NAME, "error", `npm audit ${failure}.`, tail(r.stderr, 10));

    // npm audit exits non-zero whenever it finds anything, so the exit code says little:
    // the JSON report is the source of truth.
    const report = parseAuditJson(r.stdout);
    if (report.kind === "unreadable") {
      return result(NAME, "error", "npm audit gave no readable report.", tail(r.stdout + r.stderr, 10));
    }
    if (report.kind === "npm-error") return result(NAME, "error", `npm audit failed: ${report.message}`);

    const atOrAbove = report.packages.filter((p) => rank(p.severity) >= rank(ctx.auditLevel));
    const counts = LEVELS.filter((l) => report.counts[l] > 0)
      .reverse()
      .map((l) => `${report.counts[l]} ${l}`)
      .join(", ");
    const summary = `${counts || "No known vulnerabilities"}${dependencyNote(ctx)}.`;
    return result(
      NAME,
      atOrAbove.length > 0 ? "fail" : "pass",
      summary,
      atOrAbove.map((p) => p.text),
    );
  },
};

function rank(level: Level): number {
  return LEVELS.indexOf(level);
}

function dependencyNote(ctx: CheckContext): string {
  const touched = ctx.changedFiles.some((f) => /(?:^|\/)(?:package\.json|package-lock\.json|npm-shrinkwrap\.json)$/.test(f));
  return touched ? " (this PR changes dependencies)" : " (this PR doesn't change dependencies)";
}

interface AuditVulnerability {
  name: string;
  severity: Level;
  isDirect: boolean;
  /** Advisory objects, or names of the vulnerable packages this one depends on. */
  via: (string | { title?: string })[];
  fixAvailable: boolean | object;
}

export type AuditReport =
  | { kind: "report"; counts: Record<Level, number>; packages: { severity: Level; text: string }[] }
  | { kind: "npm-error"; message: string }
  | { kind: "unreadable" };

interface AuditJson {
  error?: { summary?: string; code?: string };
  metadata?: { vulnerabilities?: Record<Level, number> };
  vulnerabilities?: Record<string, AuditVulnerability>;
}

/** Parses `npm audit --json` (report version 2, npm 7 and later). */
export function parseAuditJson(stdout: string): AuditReport {
  let json: AuditJson;
  try {
    // A cast, not a check: the fields read below are each guarded for absence.
    json = JSON.parse(stdout) as AuditJson;
  } catch {
    return { kind: "unreadable" };
  }
  // e.g. no network: { "error": { "code": "ENOTFOUND", "summary": "request to … failed" } }
  if (json.error) return { kind: "npm-error", message: json.error.summary ?? json.error.code ?? "unknown error" };
  const counts = json.metadata?.vulnerabilities;
  if (!counts) return { kind: "unreadable" };

  const packages = Object.values(json.vulnerabilities ?? {})
    .sort((a, b) => rank(b.severity) - rank(a.severity) || a.name.localeCompare(b.name))
    .map((v) => {
      const titles = [
        ...new Set(v.via.filter((x): x is { title: string } => typeof x === "object" && !!x.title).map((x) => x.title)),
      ];
      // Two advisory titles are enough to judge; the rest are counted, to keep one line per package.
      const shown = titles.slice(0, 2).join("; ") + (titles.length > 2 ? ` (+${titles.length - 2} more advisories)` : "");
      // A string in `via` means the problem is in a dependency of this package.
      const cause = titles.length > 0 ? shown : `via ${v.via.filter((x) => typeof x === "string").join(", ")}`;
      const fix = v.fixAvailable ? "fix available" : "no fix available";
      return { severity: v.severity, text: `${v.name} (${v.severity}${v.isDirect ? ", direct" : ""}): ${cause}. ${fix}` };
    });
  return { kind: "report", counts, packages };
}
