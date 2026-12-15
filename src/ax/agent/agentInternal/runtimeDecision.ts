import type { AxAIService } from '../../ai/types.js';
import type { AxBooleanEvidence, AxClassEvidence } from '../../dsp/decision.js';
import { AxGen } from '../../dsp/generate.js';
import { f } from '../../dsp/sig.js';
import type { AxProgramForwardOptions } from '../../dsp/types.js';
import { AxAIServiceAbortedError } from '../../util/apicall.js';
import { takeSubquerySlot } from './runtimeExecutionLlmQuery.js';
import type { AxAgentOptions, AxLlmQueryBudgetState } from './types.js';

type DecisionOptions = NonNullable<AxAgentOptions['decisionOptions']>;
type Decision = string | boolean;
type Evidence = AxBooleanEvidence | AxClassEvidence;
const maxBatchSize = 64;

export function validateDecisionOptions(options: DecisionOptions) {
  if (typeof options?.ai?.chat !== 'function')
    throw new Error('decisionOptions.ai must be an AI service.');
  const { batchSize = maxBatchSize, reviewBelow } = options;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > maxBatchSize)
    throw new Error(
      'decisionOptions.batchSize must be an integer from 1 to 64.'
    );
  if (
    reviewBelow !== undefined &&
    (!Number.isFinite(reviewBelow) || reviewBelow < 0 || reviewBelow > 1)
  )
    throw new Error('decisionOptions.reviewBelow must be between 0 and 1.');
}

function parseChoices(choices: unknown) {
  if (choices === undefined) return;
  const definitions =
    !Array.isArray(choices) && choices && typeof choices === 'object'
      ? (choices as Record<string, string>)
      : undefined;
  const labels: string[] = Array.isArray(choices)
    ? Array.from(choices)
    : Object.keys(definitions ?? {});
  const nonblank = (s: unknown) => typeof s === 'string' && s.trim().length > 0;
  if (
    labels.length < 2 ||
    labels.length > 255 ||
    new Set(labels).size !== labels.length ||
    !labels.every(nonblank) ||
    (definitions && !Object.values(definitions).every(nonblank))
  )
    throw new Error(
      'llmDecide choices must be 2–255 distinct labels or a map of labels to definitions.'
    );
  return { labels, definitions };
}

function isDecision(value: unknown, labels?: string[]): value is Decision {
  return labels
    ? typeof value === 'string' && labels.includes(value)
    : typeof value === 'boolean';
}

function confidence(evidence: Evidence): number {
  if (evidence.confidence !== undefined) return evidence.confidence;
  if ('probability' in evidence)
    return evidence.value ? evidence.probability : 1 - evidence.probability;
  return evidence.probabilities[evidence.value]!;
}

/** Only the question and the selected records cross the service boundary.
 * Use generated keys, never caller-provided IDs or provider response order. */
export function buildDecisionBinding(
  { ai, reviewBelow = 0, batchSize = maxBatchSize }: DecisionOptions,
  stageAI: Readonly<AxAIService> | undefined,
  budget: AxLlmQueryBudgetState,
  parent: Readonly<AxProgramForwardOptions<string>>,
  signal?: AbortSignal
) {
  return async (request: {
    items: unknown[];
    question: string;
    choices?: unknown;
  }): Promise<Decision[]> => {
    if (
      !Array.isArray(request?.items) ||
      typeof request.question !== 'string' ||
      !request.question.trim()
    )
      throw new Error(
        'llmDecide expects { items: [...], question: "...", choices? }.'
      );
    const { items, question } = request;
    const choices = parseChoices(request.choices);
    const results: Decision[] = [];
    const checkCancelled = () => {
      if (signal?.aborted)
        throw new AxAIServiceAbortedError('llmDecide', String(signal.reason));
    };

    const run = async (indices: number[], reviewing: boolean) => {
      checkCancelled();
      const service = reviewing ? stageAI : ai;
      if (!service)
        throw new Error('llmDecide review requires a primary AI service.');
      const builder = f()
        .input('question', f.string())
        .input('records', f.json());
      const records: Record<string, unknown> = {};
      const evidence = reviewBelow > 0 && !reviewing;
      for (const i of indices) {
        const key = `row${i}`;
        records[key] = items[i];
        const instruction = `Apply the question to ${key} only.`;
        if (choices) {
          const field = f.class(choices.labels, instruction);
          const described = choices.definitions
            ? field.describeValues(choices.definitions)
            : field;
          builder.output(
            `${key}Decision`,
            evidence ? described.withEvidence() : described
          );
        } else {
          const field = f.boolean(instruction);
          builder.output(
            `${key}Decision`,
            evidence ? field.withEvidence() : field
          );
        }
      }

      const program = new AxGen(builder.build());
      const exhausted = takeSubquerySlot(budget);
      if (exhausted) throw new Error(exhausted);
      // These are isolated typed generations. Keep run controls and tracing,
      // without forwarding actor tools, messages or model-specific overrides.
      const output: Record<string, Decision | Evidence> = await program.forward(
        service,
        { question, records },
        {
          control: parent.control,
          usageContext: parent.usageContext,
          traceContext: parent.traceContext,
          tracer: parent.tracer,
          meter: parent.meter,
          excludeContentFromTrace: parent.excludeContentFromTrace,
          executionPath: `${parent.executionPath ?? 'root'}/llmDecide/${budget.localUsed}${reviewing ? '/review' : ''}`,
          abortSignal: signal,
          stream: false,
          ...(reviewing
            ? { model: parent.model, modelConfig: parent.modelConfig }
            : {}),
        }
      );
      checkCancelled();
      const uncertain: number[] = [];
      for (const i of indices) {
        const answer = output[`row${i}Decision`];
        const detail =
          answer && typeof answer === 'object' ? answer : undefined;
        const value = detail ? detail.value : answer;
        if (evidence && !detail)
          throw new Error(`Missing llmDecide evidence for row${i}`);
        if (!isDecision(value, choices?.labels))
          throw new Error(`Missing or invalid llmDecide result for row${i}`);
        results[i] = value;
        if (detail && confidence(detail) < reviewBelow) uncertain.push(i);
      }
      return uncertain;
    };

    // Missing rows otherwise disappear during JSON serialization, leaving
    // an output field that asks the model to classify a nonexistent row.
    for (const item of items) {
      if (
        item === undefined ||
        (typeof item === 'number' && !Number.isFinite(item))
      )
        throw new Error('llmDecide items must be JSON values.');
    }
    for (let start = 0; start < items.length; start += batchSize) {
      const indices = Array.from(
        { length: Math.min(batchSize, items.length - start) },
        (_, i) => start + i
      );
      const uncertain = await run(indices, false);
      if (uncertain.length) await run(uncertain, true);
    }
    return results;
  };
}
