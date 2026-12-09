/**
 * The executor's append prompt layout (`promptLayout: 'append'`).
 *
 * The first turn renders the prompt as the fresh layout does. Each later turn
 * sends the previous turn's prompt exactly as it went out, the reply the turn
 * used as an assistant message, and one user message with what is new: the
 * turn's result, then every input field whose value changed since the model
 * last saw it. Turn N's prompt is therefore turn N-1's prompt plus its reply
 * plus more, which a trainer can train as one sequence and a provider can
 * serve from its prompt cache.
 *
 * What the fresh layout re-renders each turn is handled like this:
 *
 * - The action log is not repeated: every entry a turn added follows the
 *   reply that produced it, and the log is never compacted in the prompt.
 * - Guidance, live runtime state, discovered docs, loaded skills, memories and
 *   any other input are shown again only when their value changed: the part
 *   added at the end when the new value extends the one shown, the whole
 *   value otherwise.
 * - The summarized actor log (restore notice and checkpoint summary) and the
 *   context-pressure hint appear on the first turn only; checkpoint
 *   summaries are off for the executor, as no later turn could show one.
 * - The system prompt is the first turn's.
 * - A reply that came as a function call cannot be followed by a user
 *   message, so the turn after it renders afresh and a new sequence starts.
 *   So does a turn whose reply the agent never used.
 *
 * The IR mirrors this in `@agent_append_prompt_*` (ir/axcore/agent.axir).
 */

import type { AxChatRequest } from '../../ai/types.js';
import type { AxModelCall } from '../../dsp/modelCallRecorder.js';
import type { ActionLogEntry } from '../contextManager.js';
import { renderFullActionReplayEntry } from '../contextManager.js';
import type { AxAgentPromptLayout } from './agentOptimizeTypes.js';

/** Validates `promptLayout`; unset means `'fresh'`. */
export function resolvePromptLayout(value: unknown): AxAgentPromptLayout {
  if (value === undefined || value === null) return 'fresh';
  if (value === 'fresh' || value === 'append') return value;
  throw new Error(
    `promptLayout must be 'fresh' or 'append', got ${JSON.stringify(value)}`
  );
}

/**
 * Fields an appended turn never shows again: the action log (each result
 * follows its reply instead), and the summarized log and context pressure,
 * which describe the fresh layout's prompt.
 */
const NOT_REPEATED = new Set([
  'actionLog',
  'summarizedActorLog',
  'contextPressure',
]);

/** Shown when a turn adds nothing at all. */
const NOTHING_NEW = '(no new output)';

export type AppendPromptState = {
  /**
   * The previous turn's prompt followed by its reply, or undefined when the
   * next turn renders afresh.
   */
  messages?: AxChatRequest['chatPrompt'];
  /** Each input field's value as the model last saw it. */
  shown: Record<string, string>;
  /** The current turn's results, as the action log renders them. */
  results: string[];
};

export function newAppendPromptState(): AppendPromptState {
  return { shown: {}, results: [] };
}

/** A field value as text: strings as they are, anything else as JSON. */
function fieldText(value: unknown): string {
  if (value === undefined || value === null) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** Remembers the values a freshly rendered turn showed. */
export function noteFreshValues(
  state: AppendPromptState,
  values: Readonly<Record<string, unknown>>
): void {
  state.shown = {};
  for (const [name, value] of Object.entries(values)) {
    const text = fieldText(value);
    if (text) state.shown[name] = text;
  }
}

/**
 * A turn's action-log entry as the next prompt shows it: the fresh layout's
 * rendering without the code block, since the reply before it holds the code.
 */
export function appendResultText(entry: Readonly<ActionLogEntry>): string {
  const full = renderFullActionReplayEntry(entry);
  const head = `\`\`\`javascript\n${entry.code}\n\`\`\`\n`;
  return full.startsWith(head) ? full.slice(head.length) : full;
}

/**
 * After a turn that the next prompt continues from: every action-log entry
 * the turn added, in order, becomes one of the next message's results. The
 * model sees all of it, as the fresh layout's action log would show it.
 */
export function noteTurnResults(
  state: AppendPromptState,
  entries: readonly Readonly<ActionLogEntry>[],
  turnStart: number
): void {
  if (state.messages === undefined) return;
  for (const entry of entries.slice(turnStart)) {
    state.results.push(appendResultText(entry));
  }
}

/**
 * The user message that follows the previous reply: the turn's results, then
 * each input field (in signature order) whose value changed since the model
 * last saw it.
 */
export function appendObservation(
  state: AppendPromptState,
  values: Readonly<Record<string, unknown>>,
  fields: readonly { name: string; title: string }[]
): string {
  const sections = [...state.results];
  state.results = [];
  for (const field of fields) {
    if (NOT_REPEATED.has(field.name)) continue;
    const text = fieldText(values[field.name]);
    if (!text) continue;
    const before = state.shown[field.name] ?? '';
    if (text === before) continue;
    state.shown[field.name] = text;
    const delta =
      before && text.startsWith(before)
        ? text.slice(before.length).trim()
        : text;
    if (delta) sections.push(`${field.title}: ${delta}`);
  }
  return sections.length > 0 ? sections.join('\n\n') : NOTHING_NEW;
}

/**
 * After a turn: the next prompt continues from the call whose reply the turn
 * used. Without one, or when that reply came as a function call, the next turn
 * renders afresh.
 */
export function continueAppendPrompt(
  state: AppendPromptState,
  used: Readonly<AxModelCall> | undefined
): void {
  if (!used || (used.functionCalls?.length ?? 0) > 0) {
    state.messages = undefined;
    state.results = [];
    return;
  }
  state.messages = [
    ...used.messages.map((message) => {
      if (message.role !== 'assistant') return message;
      const { cache: _cache, ...rest } = message as typeof message & {
        cache?: boolean;
      };
      return rest as typeof message;
    }),
    { role: 'assistant', content: used.reply },
  ];
}
