import { assertAssertions } from '../asserts.js';
import { decodeDecisionValues, hasDecisionFields } from '../decision.js';
import { ValidationError } from '../errors.js';
import { extractValues } from '../extract.js';
import { processFieldProcessors } from '../fieldProcessor.js';
import { parseFunctionCalls, processFunctions } from '../functions.js';
import type { AsyncGenDeltaOut, AxGenOut, DeltaOut } from '../types.js';
import { parseStructuredFinal, selectOutputFields } from './structuredDelta.js';
import type { ProcessResponseBaseArgs } from './types.js';
import { collectResultCitations, pushAndLogUsage } from './usage.js';

export async function* processResponse<OUT extends AxGenOut>({
  ai,
  res,
  mem,
  sessionId,
  traceId,
  traceContext,
  tracer,
  functions,
  span,
  strictMode,
  states,
  usage,
  excludeContentFromTrace,
  asserts,
  fieldProcessors,
  thoughtFieldName,
  signature,
  parseJsonStringFields,
  strictStructuredJson,
  debugPromptMetrics,
  functionResultFormatter,
  logger,
  debug,
  signatureToolCallingManager,
  stopFunctionNames,
  disableMemoryCleanup,
  stepContext,
  abortSignal,
  onFunctionCall,
  mcpExecutionContext,
  eventContext,
  control,
  executionPath,
}: ProcessResponseBaseArgs): AsyncGenDeltaOut<OUT> {
  const results = res.results ?? [];
  const treatAllFieldsOptional = signatureToolCallingManager !== undefined;

  mem.addResponse(results, sessionId);

  pushAndLogUsage({
    ai,
    usage,
    modelUsage: res.modelUsage,
    citations: collectResultCitations(results),
    debug,
    logger,
    debugPromptMetrics,
  });

  // Each sample's answer, which an exhausted-retries error reports.
  for (const result of results) {
    const state = states[result.index];
    if (state) {
      state.content = result.content ?? '';
    }
  }

  for (const result of results) {
    const state = states[result.index];

    if (!state) {
      throw new Error(`No state found for result (index: ${result.index})`);
    }

    let promptToolStep = false;
    if (signatureToolCallingManager && result.content) {
      if (result.thought && result.thought.length > 0) {
        state.values[thoughtFieldName] = result.thought;
      }

      extractCutOffAware(result, (content) =>
        extractValues(signature, state.values, content, {
          strictMode,
          treatAllFieldsOptional,
        })
      );

      const promptFuncs = await signatureToolCallingManager.processResults(
        state.values
      );

      const functionCalls = promptFuncs?.map((fc) => ({
        id: fc.id,
        type: 'function' as const,
        function: { name: fc.name, params: fc.args },
      }));

      if (functionCalls && functionCalls.length > 0) {
        promptToolStep = true;
        mem.updateResult(
          {
            name: result.name,
            content: result.content,
            functionCalls,
            index: result.index,
          },
          sessionId
        );
      }
    }

    if (result.thought && result.thought.length > 0) {
      state.values[thoughtFieldName] = result.thought;
    }

    state.decisionContext = result.decisionContext ?? {
      provenance: {
        source: 'elicited',
        provider: res.modelUsage?.ai ?? ai.getName(),
        model:
          res.modelUsage?.model ?? String(ai.getLastUsedChatModel?.() ?? ''),
      },
    };

    if (result.functionCalls?.length) {
      const funcs = parseFunctionCalls(ai, result.functionCalls, state.values);
      if (funcs && funcs.length > 0) {
        if (!functions) {
          throw new Error('Functions are not defined');
        }

        let fx: Set<string> | undefined;
        try {
          fx = await processFunctions({
            ai,
            functionList: functions,
            functionCalls: funcs,
            mem,
            sessionId,
            traceId,
            traceContext,
            tracer,
            span,
            excludeContentFromTrace,
            index: result.index,
            functionResultFormatter,
            logger,
            debug,
            stopFunctionNames,
            step: stepContext,
            abortSignal,
            onFunctionCall,
            mcpExecutionContext,
            eventContext,
            control,
            executionPath,
          });
        } catch (e) {
          mem.addRequest(
            [
              {
                role: 'user' as const,
                content:
                  'The previous tool call failed. Fix arguments and try again, ensuring required fields match schema.',
              },
            ],
            sessionId
          );
          mem.addTag('correction', sessionId);
          throw e;
        }

        state.functionsExecuted = new Set([...state.functionsExecuted, ...fx]);
      }
    } else if (result.content) {
      // A reply cut off at the token limit whose content does not parse is
      // reported as cut off, not retried as a validation error.
      extractCutOffAware(result, (content) => {
        if (signature.hasComplexFields() || strictStructuredJson) {
          try {
            const json = parseStructuredFinal(
              signature,
              content,
              parseJsonStringFields,
              strictStructuredJson
            );
            Object.assign(state.values, selectOutputFields(signature, json));
          } catch (e) {
            if (e instanceof SyntaxError) {
              if (strictStructuredJson) {
                throw new ValidationError(
                  'Structured output must be one JSON object with no prose or Markdown fences.'
                );
              }
              extractValues(signature, state.values, content, {
                strictMode,
                treatAllFieldsOptional,
              });
            } else if (e instanceof ValidationError) {
              throw e;
            } else {
              throw e;
            }
          }
        } else {
          extractValues(signature, state.values, content, {
            strictMode,
            treatAllFieldsOptional,
          });
        }
      });
    }

    if (
      hasDecisionFields(signature.getOutputFields()) &&
      !result.functionCalls?.length &&
      !promptToolStep
    )
      decodeDecisionValues(
        signature.getOutputFields(),
        state.values,
        state.decisionContext
      );

    if (!disableMemoryCleanup) {
      mem.removeByTag('correction', sessionId);
      mem.removeByTag('error', sessionId);
    }

    // Field processors and asserts check the answer, so, as in a stream, they
    // skip a step that calls tools and has no answer yet.
    const toolStep = promptToolStep || (result.functionCalls?.length ?? 0) > 0;

    if (fieldProcessors.length && !toolStep) {
      await processFieldProcessors(
        fieldProcessors,
        state.values,
        mem,
        sessionId
      );
    }

    if (asserts.length && !toolStep) {
      await assertAssertions(asserts, state.values);
    }

    if (result.finishReason === 'length') {
      throw maxTokensError(result.content);
    }
  }

  const values = states.map((s) => s.values);

  for (const v of values) {
    for (const field of signature.getOutputFields()) {
      if (field.isInternal) {
        delete v[field.name];
      }
    }
  }

  const outputFields = signature.getOutputFields();
  const deltas: DeltaOut<OUT>[] = values.map((v, index) => {
    const delta: Record<string, unknown> = {};
    for (const field of outputFields) {
      if (field.isInternal) {
        continue;
      }
      delta[field.name] = v[field.name];
    }
    if (v[thoughtFieldName] !== undefined) {
      delta[thoughtFieldName] = v[thoughtFieldName];
    }
    return { index, delta: delta as Partial<OUT> };
  });

  for (const delta of deltas) {
    yield delta;
  }
}

function maxTokensError(content: string | undefined): Error {
  return new Error(`Max tokens reached before completion\nContent: ${content}`);
}

/**
 * Runs the extraction of a reply's content. When the reply was cut off at the
 * token limit and its content does not parse, the reply is reported as cut
 * off ("Max tokens reached before completion"), the same as an empty cut-off
 * reply, rather than as a validation error the generator would correct. A
 * cut-off reply whose content parses is left to the token-limit check after
 * the field processors and assertions.
 */
function extractCutOffAware(
  result: { content?: string; finishReason?: string },
  extract: (content: string) => void
): void {
  try {
    extract(result.content ?? '');
  } catch (e) {
    if (result.finishReason === 'length') {
      throw maxTokensError(result.content);
    }
    throw e;
  }
}
