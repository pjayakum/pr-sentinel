import { describe, expect, it } from "vitest";
import { anthropicClient } from "./anthropic.js";
import { LlmError } from "./client.js";
import { fakeFetch, VALID_REVIEW } from "./test-helpers.js";

const message = (overrides: Record<string, unknown> = {}) => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-opus-5-5",
  content: [{ type: "text", text: JSON.stringify(VALID_REVIEW) }],
  stop_reason: "end_turn",
  stop_sequence: null,
  stop_details: null,
  usage: { input_tokens: 100, output_tokens: 50 },
  ...overrides,
});

const client = (fake: ReturnType<typeof fakeFetch>) =>
  anthropicClient("claude-opus-5-5", { apiKey: "test-key", fetch: fake.fetch, maxRetries: 0 });

async function failure(promise: Promise<unknown>): Promise<LlmError> {
  const err = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LlmError);
  return err as LlmError;
}

describe("anthropicClient", () => {
  it("sends a structured-output request with server-side fallback, and returns the parsed answer", async () => {
    const fake = fakeFetch(200, message());
    const answer = await client(fake).complete("system text", "user text");

    expect(answer).toEqual({ data: VALID_REVIEW, model: "claude-opus-5-5" });
    const { body, headers } = fake.requests[0]!;
    expect(headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(body).toMatchObject({
      model: "claude-opus-5-5",
      system: "system text",
      messages: [{ role: "user", content: "user text" }],
      fallbacks: "default",
      output_config: { effort: "high", format: { type: "json_schema" } },
    });
  });

  it("reports the model that actually answered after a fallback", async () => {
    const answer = await client(fakeFetch(200, message({ model: "claude-opus-4-8" }))).complete("s", "u");
    expect(answer.model).toBe("claude-opus-4-8");
  });

  it("turns a refusal into an LlmError instead of reading the content", async () => {
    const refused = message({
      content: [],
      stop_reason: "refusal",
      stop_details: { type: "refusal", category: "cyber", explanation: null },
    });
    const err = await failure(client(fakeFetch(200, refused)).complete("s", "u"));
    expect(err.kind).toBe("refusal");
    expect(err.message).toContain("cyber");
  });

  it("reports text that isn't JSON as invalid output", async () => {
    const prose = message({ content: [{ type: "text", text: "Looks good to me!" }] });
    expect((await failure(client(fakeFetch(200, prose)).complete("s", "u"))).kind).toBe("invalid_output");
  });

  it("reports a truncated answer as truncated, not as an outage", async () => {
    const cut = message({ content: [{ type: "text", text: '{"summary": "Adds' }], stop_reason: "max_tokens" });
    expect((await failure(client(fakeFetch(200, cut)).complete("s", "u"))).kind).toBe("truncated");
  });

  it.each([
    [401, "auth"],
    [429, "rate_limit"],
    [500, "unavailable"],
  ])("classifies HTTP %i as %s", async (status, kind) => {
    const fake = fakeFetch(status, { type: "error", error: { type: "error", message: "nope" } });
    expect((await failure(client(fake).complete("s", "u"))).kind).toBe(kind);
  });
});
