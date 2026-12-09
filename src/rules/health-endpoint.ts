import type { Rule } from "./types.js";
import { addedCodeLines, findingAt, isProductionCode, newSideLines } from "./util.js";

/** Signs the PR creates an HTTP server. */
const SERVER = [
  /\bexpress\s*\(\s*\)/,
  /\bfastify\s*\(/,
  /\bnew\s+(?:Koa|Hono)\s*\(/,
  /\bcreateServer\s*\(/,
  /\b(?:app|server)\.listen\s*\(/,
];

/** A health-style route: "/health", "/healthz", "/livez", "/readyz", "/ping", or Nest's @Get('health'). */
const HEALTH_ROUTE = /["'`]\/(?:health\w*|livez|readyz|ready|live|ping)\b|["'`]health(?:z|check)?["'`]/i;

export const healthEndpoint: Rule = {
  id: "health-endpoint",
  title: "New server without a health endpoint",
  description:
    "Flags PRs that add an HTTP server (express, fastify, Koa, Hono, http.createServer, .listen) when no health or " +
    "readiness route appears anywhere in the diff. It can't see routes that already exist outside the diff.",
  severity: "info",
  check({ files }) {
    const codeFiles = files.filter((f) => isProductionCode(f.path));
    // The route may be added in a different file from the server, so search the whole diff.
    if (codeFiles.some((f) => newSideLines(f).some((l) => HEALTH_ROUTE.test(l.content)))) return [];

    for (const file of codeFiles) {
      const server = addedCodeLines(file).find(({ line }) => SERVER.some((p) => p.test(line.content)));
      if (!server) continue;
      // One finding is enough: the service needs one health endpoint, not one per file.
      return [
        findingAt(healthEndpoint, file.path, server.line, {
          message: "This PR adds an HTTP server, and no health or readiness route appears in the diff.",
          suggestion:
            "Add a cheap liveness route (e.g. GET /healthz) and, if the service has dependencies, a readiness route that checks them, so orchestrators and load balancers can route around failures.",
        }),
      ];
    }
    return [];
  },
};
