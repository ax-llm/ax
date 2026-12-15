// ax-example:start
// title: Search for an execution plan
// group: flows
// description: Evaluate two models across independent ticket checks and validate the best assignment on separate requests.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: advanced
// order: 48
// ax-example:end
import {
  AxAIOpenAIModel,
  ai,
  axApplyExecutionPlan,
  flow,
  optimize,
} from '@ax-llm/ax';

const apiKey = process.env.OPENAI_API_KEY ?? process.env.OPENAI_APIKEY;
if (!apiKey) throw new Error('Set OPENAI_API_KEY to run this example.');
const primary = ai({
  name: 'openai',
  apiKey,
  config: { model: AxAIOpenAIModel.GPT6Astra, maxTokens: 512 },
});
const bindings = {
  revision: 'returns-v1',
  models: {
    luna: ai({
      name: 'openai',
      apiKey,
      config: { model: AxAIOpenAIModel.GPT6Luna, maxTokens: 512 },
    }),
  },
};
const returns = flow({
  signature: 'ticket:string -> damaged:boolean, refund:boolean',
})
  .node(
    'condition',
    'ticket:string -> damaged:boolean "Does the item have physical damage?"'
  )
  .node(
    'request',
    'ticket:string -> refund:boolean "Is the user asking for a refund?"'
  )
  .executeFields('condition', { ticket: 'ticket' })
  .executeFields('request', { ticket: 'ticket' })
  .returns((s) => ({ ...s.conditionResult, ...s.requestResult }));

function example(ticket: string, damaged: boolean, refund: boolean) {
  return { input: { ticket }, expected: { damaged, refund } };
}
const result = await optimize(returns, {
  ...bindings,
  ai: primary,
  replaySafe: true,
  examples: [
    example('My mug is broken. Please refund me.', true, true),
    example('The shirt is fine but too small. I want a refund.', false, true),
    example('The screen cracked on delivery. Please replace it.', true, false),
    example('Can I exchange the blue shirt for red?', false, false),
  ],
  validationExamples: [
    example('The plate arrived chipped. Send another please.', true, false),
    example('Wrong size, please give me my money back.', false, true),
  ],
  metric: (answer, { expected }) =>
    Number(
      answer.damaged === expected?.damaged && answer.refund === expected?.refund
    ),
  objective: 'latency',
  constraints: {
    minQuality: 1,
    maxQualityRegression: 0,
    requiredPaths: ['root/condition', 'root/request'],
  },
  budget: { maxEvaluations: 20 },
});

console.log(result.status, result.training, result.validation);
if (result.plan) {
  console.log(result.plan.physical);
  const selected = axApplyExecutionPlan(returns, result.plan, bindings);
  console.log(
    await selected.forward(primary, {
      ticket: 'The lens is cracked. Can I exchange it?',
    })
  );
}
