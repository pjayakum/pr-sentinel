/**
 * Recognises outbound HTTP calls on a single line of code. Shared by the http-timeout,
 * retry-backoff and error-classification rules so they agree on what "an outbound call" is.
 *
 * Deliberately narrow: only well-known clients called by name. A call through an instance
 * (`api.get(...)` where `api = axios.create(...)`) is not recognised; the axios.create call
 * itself is, which is where such an instance's timeout would be configured.
 */
const OUTBOUND_CALLS: { client: string; pattern: RegExp }[] = [
  // Not preceded by "." or an identifier character, so `cache.fetch(` and `prefetch(` don't match.
  { client: "fetch", pattern: /(?<![\w$.])fetch\s*\(/ },
  { client: "axios", pattern: /\baxios(?:\.(?:get|post|put|patch|delete|head|options|request|create))?\s*\(/ },
  { client: "got", pattern: /(?<![\w$.])got(?:\.(?:get|post|put|patch|delete|head|extend))?\s*\(/ },
  { client: "node:http", pattern: /\bhttps?\.(?:request|get)\s*\(/ },
];

/** A quoted string on one line: "…", '…' or `…`, allowing escaped quotes inside. */
const STRING_LITERAL = /(["'`])(?:\\.|(?!\1).)*\1/g;

/** The client name if the line makes an outbound call, otherwise undefined. */
export function outboundClient(content: string): string | undefined {
  // Empty string contents first, so `"fetch() failed"` in a message isn't taken for a call.
  // `fetch(\`${base}/x\`)` still matches: the call is outside the string.
  const code = content.replace(STRING_LITERAL, '""');
  // `function fetch(` / `async fetch(` define a function or method rather than calling one.
  if (/\b(?:function|async)\s+fetch\s*\(/.test(code)) return undefined;
  return OUTBOUND_CALLS.find(({ pattern }) => pattern.test(code))?.client;
}
