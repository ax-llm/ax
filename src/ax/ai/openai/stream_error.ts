import {
  AxAIServiceAuthenticationError,
  type AxAIServiceError,
  AxAIServiceResponseError,
  AxAIServiceStatusError,
  AxTokenLimitError,
  isTokenLimitResponseBody,
} from '../../util/apicall.js';
import type { AxAIOpenAIStreamError } from './chat_types.js';

/** A `code` names the failure more precisely than its `type`, so it wins. */
const statusByCode: Readonly<Record<string, number>> = {
  context_length_exceeded: 400,
  model_not_found: 404,
  rate_limit_exceeded: 429,
  slow_down: 429,
  insufficient_quota: 429,
  server_error: 500,
  server_is_overloaded: 503,
};

const statusByType: Readonly<Record<string, number>> = {
  invalid_request_error: 400,
  authentication_error: 401,
  permission_error: 403,
  not_found_error: 404,
  rate_limit_error: 429,
  insufficient_quota: 429,
  server_error: 500,
  service_unavailable_error: 503,
  overloaded_error: 529,
};

const lookup = (
  table: Readonly<Record<string, number>>,
  key: unknown
): number | undefined =>
  typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined;

/**
 * The HTTP status an OpenAI error object corresponds to, or undefined when it
 * names no failure Ax knows. OpenAI-compatible gateways put the upstream HTTP
 * status itself in `code`.
 */
export function openAIStreamErrorStatus(
  error: Readonly<AxAIOpenAIStreamError> | string
): number | undefined {
  if (typeof error === 'string') return undefined;
  const numeric = Number(error.code ?? Number.NaN);
  if (Number.isInteger(numeric) && numeric >= 400 && numeric <= 599) {
    return numeric;
  }
  return lookup(statusByCode, error.code) ?? lookup(statusByType, error.type);
}

/**
 * Maps the `{"error": ...}` frame a provider sends inside an HTTP-200 stream to
 * the error class the same failure has as an HTTP response, so retries and the
 * balancer treat both alike. An error with no known status keeps the provider's
 * message: the same client does not retry it, but AxBalancer fails over on it,
 * as on any AxAIServiceResponseError. The URL and request aren't in scope here.
 */
export function mapOpenAIStreamError(
  error: Readonly<AxAIOpenAIStreamError> | string
): AxAIServiceError {
  const body = { error };
  const fields = typeof error === 'string' ? { message: error } : error;
  const message =
    typeof fields.message === 'string' && fields.message.length > 0
      ? fields.message
      : JSON.stringify(error);
  const label = [fields.code, fields.type].find(
    (v) => typeof v === 'string' && v.length > 0 && Number.isNaN(Number(v))
  );
  const text = label ? `${label}: ${message}` : message;

  const status = openAIStreamErrorStatus(error);
  if (status === undefined) {
    return new AxAIServiceResponseError(text, '', undefined, body);
  }
  if (status === 401 || status === 403) {
    return new AxAIServiceAuthenticationError('', undefined, body);
  }
  if (status === 400 && isTokenLimitResponseBody(body)) {
    return new AxTokenLimitError(status, text, '', undefined, body);
  }
  return new AxAIServiceStatusError(status, text, '', undefined, body);
}

const warned = new WeakSet<object>();

/**
 * console.warn the raw error, once per frame: a frame that is retried never
 * reaches the caller, and one whose retries run out is read twice.
 */
export function warnOpenAIStreamError(
  frame: Readonly<{ error?: unknown }>
): void {
  if (warned.has(frame)) return;
  warned.add(frame);
  console.warn(
    `OpenAI-compatible stream sent an error: ${JSON.stringify(frame.error)}`
  );
}
