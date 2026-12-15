import { agent } from '../agent/index.js';
import type { AxAIService } from '../ai/types.js';
import { optimize } from '../dsp/optimize.js';
import { axApplyExecutionPlan } from './executionPlan.js';
import { flow } from './flow.js';

declare const ai: AxAIService;
const source = flow({ signature: 'question:string -> answer:string' })
  .node('reply', 'question:string -> answer:string')
  .executeFields('reply', { question: 'question' })
  .returnsNode('reply');
const createProgram = () =>
  agent('question:string -> answer:string', { directResponse: 'off' });
const bindings = { revision: 'v1', models: { small: ai } };
const common = {
  ...bindings,
  ai,
  replaySafe: true as const,
  examples: [{ input: { question: 'test' } }],
  validationExamples: [{ input: { question: 'other' } }],
  constraints: { minQuality: 1 },
  budget: { maxEvaluations: 10 },
  objective: 'tokens' as const,
};
const result = await optimize(source, {
  ...common,
  metric: (prediction, row) => {
    // @ts-expect-error output names come from the source program
    prediction.summary;
    return Number(prediction.answer === row.expected?.answer);
  },
});
const selected = axApplyExecutionPlan(source, result.plan!, bindings);
const _answer: string = (await selected.forward(ai, { question: 'hello' }))
  .answer;
// @ts-expect-error required inputs remain required
await selected.forward(ai, {});
await optimize(createProgram(), {
  ...common,
  createProgram,
  metric: (out) => Number(out.answer.length > 0),
});
