/**
 * The seam between pr-sentinel and an LLM provider. review.ts only talks to this interface,
 * so providers are interchangeable and tests can use a fake without network access.
 */
export interface LlmClient {
  provider: Provider;
  /** The model requested. The model that actually answered is in LlmAnswer.model. */
  model: string;
  /**
   * Sends one prompt and returns the parsed JSON answer, unvalidated: validation is the
   * caller's job, the same way for every provider. Throws LlmError on any failure.
   */
  complete(system: string, user: string): Promise<LlmAnswer>;
}

export type Provider = "anthropic" | "openai";

export interface LlmAnswer {
  data: unknown;
  /** Which model produced the answer; may differ from the one requested after a fallback. */
  model: string;
}

/**
 * What went wrong, as a category the report and exit code can act on.
 * auth/rate_limit/timeout/unavailable are about the provider or our setup; refusal,
 * truncated and invalid_output are about this particular answer.
 */
export type LlmErrorKind = "auth" | "rate_limit" | "timeout" | "unavailable" | "refusal" | "truncated" | "invalid_output";

export class LlmError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "LlmError";
  }
}

export const DEFAULT_MODELS: Record<Provider, string> = {
  anthropic: "claude-opus-5-5",
  // OpenAI's docs recommend it as the starting model for coding work (checked 2026-12-09).
  openai: "gpt-6.2-astra",
};

/** Per request. Reviews at high effort can take minutes; the SDKs also retry on top of this. */
export const REQUEST_TIMEOUT_MS = 5 * 60_000;
/** Retries the SDKs make on connection errors, 408/409/429 and 5xx, with exponential backoff. */
export const MAX_RETRIES = 2;
export const MAX_OUTPUT_TOKENS = 16_000;

/**
 * The model's answer text as JSON. The SDKs' own parse() helpers are not used: they throw
 * on bad JSON before we can look at why generation stopped, which would report a truncated
 * answer as an outage. Schema validation happens afterwards, in review.ts, for both providers.
 */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new LlmError("invalid_output", "The answer was not valid JSON.");
  }
}
