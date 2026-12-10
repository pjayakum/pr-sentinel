import type { LlmReview } from "./schema.js";

export const VALID_REVIEW: LlmReview = {
  summary: "Adds an orders endpoint that calls the payments service.",
  risks: [
    {
      title: "Payments call has no timeout",
      severity: "high",
      category: "resilience",
      file: "src/orders.ts",
      line: 2,
      explanation: "fetch() is called without an abort signal.",
      suggestion: "Pass signal: AbortSignal.timeout(5000).",
    },
  ],
  testingGaps: ["No test for the payments service being down."],
  confidence: "medium",
};

export interface RecordedRequest {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

/**
 * A fetch replacement for the SDKs: records each request and answers with a canned JSON
 * response, so provider code is tested end to end without network access or cost.
 */
export function fakeFetch(status: number, body: unknown) {
  const requests: RecordedRequest[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    requests.push({
      url: input instanceof Request ? input.url : input.toString(),
      headers: new Headers(init?.headers),
      body: JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>,
    });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  return { fetch, requests };
}
