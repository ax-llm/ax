// ax-example:start
// title: Classify a Batch of Tickets With an Optional Decision Model
// group: long-agents
// description: Compare Luna alone with --with-jev for batch decisions. Add --review to have Luna recheck uncertain labels. Jev requires TYPESAFE_API_KEY.
// provider: openai, typesafe
// env: OPENAI_API_KEY
// level: intermediate
// order: 75
// ax-example:end
import { deepStrictEqual } from 'node:assert';
import { AxAIOpenAIModel, agent, ai } from '@ax-llm/ax';

const { OPENAI_API_KEY, TYPESAFE_API_KEY } = process.env;
if (!OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY.');
const luna = ai({
  name: 'openai',
  apiKey: OPENAI_API_KEY,
  config: { model: AxAIOpenAIModel.GPT6Luna, maxTokens: 4096 },
});

function optionalDecisions() {
  if (!process.argv.includes('--with-jev')) return undefined;
  if (!TYPESAFE_API_KEY)
    throw new Error('Set TYPESAFE_API_KEY for --with-jev.');
  return {
    ai: ai({ name: 'typesafe', apiKey: TYPESAFE_API_KEY }),
    // Tune the threshold on your own labeled records before using it.
    reviewBelow: process.argv.includes('--review') ? 0.95 : undefined,
  };
}

const tickets = [
  'We received the logs and our engineer still needs to investigate.',
  'The buyer confirmed the refund arrived. We closed the case.',
  'We need the customer to send their order number before we can start.',
  'A ticket was created. No details were recorded.',
  'The customer already uploaded the document. Billing must verify it.',
  'The buyer withdrew the request. No follow-up needed.',
  'Engineering is waiting only for the customer to reproduce the issue.',
  'The customer asks us to correct an invoice today.',
];

const decisionOptions = optionalDecisions();
const triage = agent('task:string, tickets:json -> owners:string[]', {
  contextFields: ['tickets'],
  decisionOptions,
  maxSubAgentCalls: 4,
});

const task = [
  'For each ticket in inputs.tickets, who owes the next action?',
  'Use team for work we owe, customer if only the buyer owes work, done for resolved cases, and unknown for missing evidence.',
  decisionOptions
    ? 'Use llmDecide once with all tickets and those four choices.'
    : '',
  'Return the exact labels in ticket order.',
].join(' ');

const start = performance.now();
const { owners } = await triage.forward(luna, { task, tickets });
console.log({ owners, elapsedMs: Math.round(performance.now() - start) });
deepStrictEqual(owners, [
  'team',
  'done',
  'customer',
  'unknown',
  'team',
  'done',
  'customer',
  'team',
]);
