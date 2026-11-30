/**
 * Recovery for an agent model call whose reply could not be used because it
 * was cut off at the output limit.
 *
 * A reply that spends its whole output allowance (often on reasoning) arrives
 * either with no usable content — the generator reports "Max tokens reached
 * before completion" — or with a truncated tool-call payload that no longer
 * parses ("Invalid function arguments"). Nothing ran, so asking again is safe;
 * without it one such reply ends the whole run. The actor stages retry with a
 * note added to the action log (`forwardWithCutOffRetry`). The responder has
 * no action log, so it asks again unchanged (`retryCutOffReply`,
 * `streamWithCutOffRetry`).
 */

/** Extra model calls one stage call may spend on an unusable reply. */
export const MAX_CUT_OFF_REPLY_RETRIES = 3;

/** Appended to the action log from the second retry on. */
export const CUT_OFF_REPLY_NOTE =
  '[NOTE: Your last reply could not be used: it was cut off at the output limit or was incomplete, so nothing ran. Think briefly and return a shorter, complete step now; continue the rest on later turns.]';

const CUT_OFF_REPLY_PATTERN =
  /Max tokens reached before completion|Invalid function arguments/;

/** True when a generation failed because the model reply was truncated. */
export function isCutOffReplyError(error: unknown): boolean {
  let current: unknown = error;
  // Generation errors wrap the original failure; inspect the short cause chain.
  for (let depth = 0; current !== undefined && depth < 6; depth++) {
    const message =
      current instanceof Error
        ? current.message
        : typeof current === 'string'
          ? current
          : '';
    if (CUT_OFF_REPLY_PATTERN.test(message)) return true;
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}

/**
 * Runs one model call, calling again while the reply is cut off, up to
 * `MAX_CUT_OFF_REPLY_RETRIES` extra times. `attempt` starts at 0. Any other
 * failure, and a reply that stays unusable after every retry, is rethrown.
 */
export async function retryCutOffReply<T>(
  call: (attempt: number) => Promise<T>
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call(attempt);
    } catch (error) {
      if (attempt >= MAX_CUT_OFF_REPLY_RETRIES || !isCutOffReplyError(error)) {
        throw error;
      }
    }
  }
}

/**
 * Runs one actor model call. When the reply is cut off, asks again: once
 * unchanged, then with a short note telling the model what happened. Any other
 * failure, and a reply that stays unusable after every retry, is rethrown.
 */
export async function forwardWithCutOffRetry<T>(
  forward: (actionLogText: string) => Promise<T>,
  actionLogText: string
): Promise<T> {
  return retryCutOffReply((attempt) =>
    forward(
      attempt >= 2 ? `${actionLogText}\n\n${CUT_OFF_REPLY_NOTE}` : actionLogText
    )
  );
}

/**
 * Streaming form of `retryCutOffReply`. A cut-off reply may already have
 * streamed part of its answer, so each retry continues the version numbers
 * after the last one sent. Consumers drop deltas from older versions, the same
 * as for the generator's own retries, so the partial answer is replaced rather
 * than joined to the new one.
 */
export async function* streamWithCutOffRetry<T extends { version: number }>(
  stream: (attempt: number) => AsyncIterable<T>
): AsyncGenerator<T, void, unknown> {
  let offset = 0;
  let lastVersion = -1;
  for (let attempt = 0; ; attempt++) {
    try {
      for await (const delta of stream(attempt)) {
        const out =
          offset === 0 ? delta : { ...delta, version: delta.version + offset };
        lastVersion = Math.max(lastVersion, out.version);
        yield out;
      }
      return;
    } catch (error) {
      if (attempt >= MAX_CUT_OFF_REPLY_RETRIES || !isCutOffReplyError(error)) {
        throw error;
      }
      offset = lastVersion + 1;
    }
  }
}
