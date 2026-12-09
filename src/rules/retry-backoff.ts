import { outboundClient } from "./outbound.js";
import type { Finding, Rule } from "./types.js";
import { addedCodeLines, findingAt, isProductionCode, newSideLines } from "./util.js";

const RETRY_HINT = /retry|retries|backoff|p-retry|async-retry|exponential/i;

export const retryBackoff: Rule = {
  id: "retry-backoff",
  title: "Outbound calls with no visible retry or backoff",
  description:
    "Flags files that add outbound HTTP calls when nothing in the file's visible lines mentions retry or backoff. " +
    "The weakest rule: retries are often configured elsewhere, so it is informational only.",
  severity: "info",
  check({ files }) {
    const findings: Finding[] = [];
    for (const file of files.filter((f) => isProductionCode(f.path))) {
      const firstCall = addedCodeLines(file).find(({ line }) => outboundClient(line.content));
      if (!firstCall) continue;
      if (newSideLines(file).some((l) => RETRY_HINT.test(l.content))) continue;
      // One finding per file: the point is the file's policy, not each call.
      findings.push(
        findingAt(retryBackoff, file.path, firstCall.line, {
          message: "Outbound calls added here, with no retry or backoff visible in this file's diff.",
          suggestion:
            "Retry transient failures (timeouts, 429, 5xx) with exponential backoff and jitter, and only for idempotent requests.",
        }),
      );
    }
    return findings;
  },
};
