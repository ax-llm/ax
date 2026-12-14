import type { AxChatResponse, AxModelUsage } from '../../ai/types.js';
import { mergeFunctionCalls } from '../../ai/util.js';
import { validateChatResponseFunctionCalls } from '../../ai/validate.js';
import type { AxAIMemory } from '../../mem/types.js';
import {
  type AxStreamingAssertion,
  assertStreamingAssertions,
} from '../asserts.js';
import { hasDecisionFields } from '../decision.js';
import { ValidationError } from '../errors.js';
import { streamingExtractValues, streamValues } from '../extract.js';
import {
  type AxFieldProcessor,
  processStreamingFieldProcessors,
} from '../fieldProcessor.js';
import type { AxSignature } from '../sig.js';
import type { AsyncGenDeltaOut, AxGenOut } from '../types.js';
import { finalizeStreamingResponse } from './finalize.js';
import {
  createStructuredDelta,
  getOrCreateStructuredAccumulator,
  parseStructuredPartial,
  prepareStructuredPartialValues,
  validateStructuredPartialValues,
} from './structuredDelta.js';
import type {
  InternalAxGenState,
  ProcessStreamingResponseArgs,
} from './types.js';
import { collectResultCitations, pushAndLogUsage } from './usage.js';

export async function* processStreamingResponse<OUT extends AxGenOut>({
  res,
  usage,
  states,
  debug,
  stepContext,
  ...args
}: ProcessStreamingResponseArgs): AsyncGenDeltaOut<OUT> {
  const skipEarlyFail =
    (args.ai.getFeatures().functionCot ?? false) &&
    args.functions !== undefined &&
    args.functions.length > 0;

  let lastChunkUsage: AxModelUsage | undefined;
  const aggregatedCitations: NonNullable<AxModelUsage['citations']> = [];

  const reader = res.getReader();
  let completed = false;
  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        completed = true;
        break;
      }
      const v = value;
      if (v.modelUsage) {
        lastChunkUsage = v.modelUsage;
      }

      aggregatedCitations.push(...collectResultCitations(v.results));
      if (hasDecisionFields(args.signature.getOutputFields())) {
        for (const state of states) {
          const native = v.results.find(
            (r) => r.index === state.index
          )?.decisionContext;
          state.decisionContext =
            native ??
            (state.decisionContext?.provenance.source === 'native'
              ? state.decisionContext
              : {
                  provenance: {
                    source: 'elicited',
                    provider: v.modelUsage?.ai ?? args.ai.getName(),
                    model:
                      v.modelUsage?.model ??
                      state.decisionContext?.provenance.model ??
                      String(
                        args.model ?? args.ai.getLastUsedChatModel?.() ?? ''
                      ),
                  },
                });
        }
      }

      for (const result of v.results) {
        if (result.finishReason === 'error') {
          throw new Error('Streaming response failed');
        }
        // Terminal status often arrives in a separate, content-free delta.
        if (
          (!result.content || result.content === '') &&
          (!result.thought || result.thought === '') &&
          (!result.thoughtBlocks || result.thoughtBlocks.length === 0) &&
          (!result.functionCalls || result.functionCalls.length === 0) &&
          !result.phase &&
          result.finishReason !== 'length'
        ) {
          continue;
        }

        const state = states[result.index];
        if (!state) {
          throw new Error(`No state found for result (index: ${result.index})`);
        }

        yield* processStreamingResult<OUT>({
          ...args,
          result,
          skipEarlyFail,
          state,
        });
      }
    }
  } catch (error) {
    if (!completed) {
      for (const state of states) state.streamCutOff = true;
      try {
        await reader.cancel(error);
      } catch {}
    }
    throw error;
  } finally {
    reader.releaseLock();
  }

  // Every sample's merged calls go through the checks a forward response gets
  // in AxMemory.addResponse before any function runs, so a call without a
  // name (or id, type or function object) fails the same way in both.
  if (!args.signatureToolCallingManager) {
    for (const state of states) {
      if (state.functionCalls?.length) {
        validateChatResponseFunctionCalls(state.functionCalls, state.index);
      }
    }
  }

  for (const state of states) {
    yield* finalizeStreamingResponse<OUT>({
      ...args,
      state,
      debug,
      stepContext,
    });
  }

  pushAndLogUsage({
    ai: args.ai,
    usage,
    modelUsage: lastChunkUsage,
    citations: aggregatedCitations,
    debug,
    logger: args.logger,
    debugPromptMetrics: args.debugPromptMetrics,
  });
}

type ProcessStreamingResultArgs = Readonly<{
  result: AxChatResponse['results'][number];
  // Without memory the result is only extracted: a chat session's partial
  // responses are recorded by the session and the final pass.
  mem?: AxAIMemory;
  sessionId?: string;
  strictMode?: boolean;
  skipEarlyFail: boolean;
  treatAllFieldsOptional?: boolean;
  state: InternalAxGenState;
  signature: AxSignature;
  streamingFieldProcessors: AxFieldProcessor[];
  thoughtFieldName: string;
  streamingAsserts: AxStreamingAssertion[];
  parseJsonStringFields: boolean;
  strictStructuredJson: boolean;
}>;

/**
 * Streams one partial result of a chat session's response with the same
 * extraction as a plain stream, on that response's own state, so its deltas
 * match a plain stream of the same chunks. Memory and streaming field
 * processors are left to the session and the final pass.
 */
export async function* processSessionPartialResult<OUT extends AxGenOut>(
  args: Omit<ProcessStreamingResultArgs, 'mem' | 'streamingFieldProcessors'>
): AsyncGenDeltaOut<OUT> {
  yield* processStreamingResult<OUT>({ ...args, streamingFieldProcessors: [] });
}

async function* processStreamingResult<OUT extends AxGenOut>({
  result,
  mem,
  sessionId,
  strictMode,
  skipEarlyFail,
  treatAllFieldsOptional,
  state,
  signature,
  streamingFieldProcessors,
  thoughtFieldName,
  streamingAsserts,
  parseJsonStringFields,
  strictStructuredJson,
}: ProcessStreamingResultArgs): AsyncGenDeltaOut<OUT> {
  if (result.thought && result.thought.length > 0) {
    state.values[thoughtFieldName] =
      (state.values[thoughtFieldName] ?? '') + result.thought;
    yield {
      index: result.index,
      delta: { [thoughtFieldName]: result.thought } as Partial<OUT>,
    };
  }

  if (result.functionCalls && result.functionCalls.length > 0) {
    mergeFunctionCalls(state.functionCalls, result.functionCalls);
    if (result.content) state.content += result.content;
    mem?.updateResult(
      {
        name: result.name,
        content: state.content || undefined,
        functionCalls: state.functionCalls,
        thoughtBlocks: result.thoughtBlocks,
        phase: result.phase,
        delta: result.functionCalls?.[0]?.function?.params as string,
        index: result.index,
      },
      sessionId
    );
  } else if (result.content && result.content.length > 0) {
    state.content += result.content;
    mem?.updateResult(
      {
        name: result.name,
        content: state.content,
        thoughtBlocks: result.thoughtBlocks,
        phase: result.phase,
        delta: result.content,
        index: result.index,
      },
      sessionId
    );

    if (result.finishReason === 'length') {
      throw new Error(
        `Max tokens reached before completion\nContent: ${state.content}`
      );
    }

    if (hasDecisionFields(signature.getOutputFields())) return;

    if (signature.hasComplexFields() || strictStructuredJson) {
      const accumulator = getOrCreateStructuredAccumulator(state);
      const parsed = parseStructuredPartial(state.content, accumulator);
      if (parsed) {
        let prepared: Record<string, unknown> | undefined;
        try {
          prepared = prepareStructuredPartialValues(
            signature,
            parsed.values,
            parseJsonStringFields
          );
          if (prepared) {
            validateStructuredPartialValues(
              signature,
              prepared,
              parsed.partialMarker
            );
          }
        } catch (e) {
          if (parsed.partialMarker && e instanceof ValidationError) {
            return;
          }
          throw e;
        }

        if (prepared) {
          const { delta, fullValues } = createStructuredDelta<OUT>({
            signature,
            parsedValues: prepared,
            previousValues: state.values,
            partialMarker: parsed.partialMarker,
          });
          Object.assign(state.values, fullValues);

          if (Object.keys(delta).length > 0) {
            yield {
              index: result.index,
              delta,
            };
          }
        }
      }
      // Complex fields use structured JSON (or the function-call fallback),
      // so prompt extraction must not re-parse the same content and emit a
      // second, independently tracked set of array deltas.
      return;
    }

    const skip = streamingExtractValues(
      signature,
      state.values,
      state.xstate,
      state.content,
      {
        strictMode,
        skipEarlyFail,
        treatAllFieldsOptional,
      }
    );

    if (skip) {
      return;
    }

    if (streamingAsserts.length !== 0) {
      await assertStreamingAssertions(
        streamingAsserts,
        state.xstate,
        state.content
      );
    }

    if (streamingFieldProcessors.length !== 0 && mem) {
      state.pendingFeedback ??= [];
      await processStreamingFieldProcessors(
        streamingFieldProcessors,
        state.content,
        state.xstate,
        mem,
        state.values,
        sessionId,
        false,
        state.pendingFeedback
      );
    }

    yield* streamValues<OUT>(
      signature,
      state.content,
      state.values as Record<string, OUT>,
      state.xstate,
      result.index
    );
  } else if (result.thought && result.thought.length > 0) {
    mem?.updateResult(
      {
        name: result.name,
        content: state.content,
        delta: '',
        index: result.index,
        thought: result.thought,
        thoughtBlocks: result.thoughtBlocks,
        phase: result.phase,
      },
      sessionId
    );
  } else if (result.thoughtBlocks && result.thoughtBlocks.length > 0) {
    mem?.updateResult(
      {
        name: result.name,
        content: state.content,
        delta: '',
        index: result.index,
        thoughtBlocks: result.thoughtBlocks,
        phase: result.phase,
      },
      sessionId
    );
  } else if (result.phase) {
    mem?.updateResult({ index: result.index, phase: result.phase }, sessionId);
  }

  if (result.finishReason === 'length') {
    throw new Error(
      `Max tokens reached before completion\nContent: ${state.content}`
    );
  }
}
