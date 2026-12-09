import { describe, expect, it } from "vitest";
import { healthEndpoint } from "./health-endpoint.js";
import { added, ctx, fileDiff } from "./test-helpers.js";

const check = (...diffs: string[]) => healthEndpoint.check(ctx(...diffs));

describe("health-endpoint", () => {
  it("flags a new express server with no health route, once", () => {
    const findings = check(added("src/server.ts", "const app = express();", "app.get('/users', list);", "app.listen(3000);"));
    expect(findings).toEqual([expect.objectContaining({ file: "src/server.ts", line: 1, severity: "info" })]);
  });

  it("accepts a health route added in a different file", () => {
    expect(
      check(added("src/server.ts", "const app = express();"), added("src/routes/health.ts", "router.get('/healthz', (_req, res) => res.send('ok'));")),
    ).toEqual([]);
  });

  it("accepts a health route that already exists in the visible context", () => {
    expect(check(fileDiff("src/server.ts", [" app.get('/health', ok);", "+server.listen(port);"]))).toEqual([]);
  });

  it("recognises other frameworks and Nest-style decorators", () => {
    expect(check(added("src/a.ts", "const app = fastify({ logger: true });"))).toHaveLength(1);
    expect(check(added("src/a.ts", "const server = http.createServer(handler);"))).toHaveLength(1);
    expect(check(added("src/a.ts", "const app = new Hono();", "@Get('health')"))).toEqual([]);
  });

  it("ignores PRs that don't add a server", () => {
    expect(check(added("src/a.ts", "app.get('/users', list);"))).toEqual([]);
  });

  it("does not treat words like 'healthy' in a string as a route", () => {
    expect(check(added("src/a.ts", "const app = express();", "log('service is healthy');"))).toHaveLength(1);
  });
});
