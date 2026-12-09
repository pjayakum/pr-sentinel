import { errorClassification } from "./error-classification.js";
import { hardcodedSecrets } from "./hardcoded-secrets.js";
import { healthEndpoint } from "./health-endpoint.js";
import { httpTimeout } from "./http-timeout.js";
import { retryBackoff } from "./retry-backoff.js";
import type { Rule } from "./types.js";
import { unhandledRejection } from "./unhandled-rejection.js";

/** Every rule pr-sentinel runs. Adding a rule = one new module + one line here. */
export const rules: readonly Rule[] = [
  hardcodedSecrets,
  httpTimeout,
  retryBackoff,
  errorClassification,
  unhandledRejection,
  healthEndpoint,
];

export { runRules, type RuleError, type RuleRunResult } from "./engine.js";
export { redactSecrets } from "./hardcoded-secrets.js";
export type { Finding, Rule, RuleContext, Severity } from "./types.js";
