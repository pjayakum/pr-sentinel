import { outboundClient } from "./outbound.js";
import type { Finding, Rule } from "./types.js";
import { addedCodeLines, findingAt, isProductionCode, newSideWindow } from "./util.js";

/** How far below the call to look for its options object. */
const WINDOW = 10;
const TIMEOUT_HINT = /\btimeout\b|\bsignal\b|AbortSignal|AbortController/i;

export const httpTimeout: Rule = {
  id: "http-timeout",
  title: "Outbound HTTP call without a timeout",
  description:
    "Flags added fetch/axios/got/node:http calls with no timeout or abort signal within the next few lines. " +
    "Without one, a slow dependency can hold requests open indefinitely.",
  severity: "warning",
  check({ files }) {
    const findings: Finding[] = [];
    for (const file of files.filter((f) => isProductionCode(f.path))) {
      for (const { hunk, index, line } of addedCodeLines(file)) {
        const client = outboundClient(line.content);
        if (!client) continue;
        if (newSideWindow(hunk, index, WINDOW).some((l) => TIMEOUT_HINT.test(l.content))) continue;
        findings.push(
          findingAt(httpTimeout, file.path, line, {
            message: `${client} call with no timeout or abort signal nearby.`,
            suggestion:
              client === "fetch"
                ? "Pass `signal: AbortSignal.timeout(ms)`."
                : "Set a `timeout` option, or configure one on the client instance.",
          }),
        );
      }
    }
    return findings;
  },
};
