// Offline example. The usage figures and answers are simulated.
import {
  AxMockAIService,
  axApplyExecutionPlan,
  flow,
  optimize,
} from '@ax-llm/ax';

function scripted(small: boolean) {
  return new AxMockAIService<string>({
    features: { streaming: false, functions: false },
    chatResponse: async (req) => {
      const extended = JSON.stringify(req.chatPrompt).includes('investigation');
      const totalTokens = small ? 10 : 40;
      return {
        results: [
          {
            index: 0,
            content:
              extended && !small ? 'Queue: specialist' : 'Queue: support',
          },
        ],
        modelUsage: {
          ai: 'offline',
          model: small ? 'small' : 'primary',
          tokens: {
            promptTokens: totalTokens - 1,
            completionTokens: 1,
            totalTokens,
          },
        },
      };
    },
  });
}

const triage = flow({ signature: 'ticket:string -> queue:string' })
  .node('classify', 'ticket:string -> queue:string')
  .executeFields('classify', { ticket: 'ticket' })
  .returnsNode('classify');

const ai = scripted(false);
const bindings = {
  revision: 'triage-v1',
  models: { small: scripted(true) },
  features: ({ ticket }: { ticket: string }) => ({ length: ticket.length }),
};
function example(ticket: string, queue: string) {
  return { input: { ticket }, expected: { queue } };
}

const result = await optimize(triage, {
  ...bindings,
  ai,
  replaySafe: true,
  examples: [
    example('Reset', 'support'),
    example('Refund status', 'support'),
    example('Billing investigation for duplicate charges', 'specialist'),
    example(
      'Missing transfer investigation across multiple accounts',
      'specialist'
    ),
  ],
  validationExamples: [
    example('New card', 'support'),
    example('Billing investigation for a missing transfer', 'specialist'),
  ],
  metric: (prediction, row) => Number(prediction.queue === row.expected?.queue),
  objective: 'tokens',
  constraints: { minQuality: 1, maxQualityRegression: 0 },
  budget: { maxEvaluations: 12 },
});

const router = result.plan?.physical.router;
if (!router || !result.plan || !result.validation?.selected)
  throw new Error('Expected a validated policy for these fixtures');
const saved = JSON.stringify(result.plan);
const selected = axApplyExecutionPlan(triage, JSON.parse(saved), bindings);
const tickets = [];
for (const ticket of [
  'Refund',
  'Missing transfer investigation from last month',
  'Help',
]) {
  let model: string | undefined;
  let tokens: number | undefined;
  const answer = await selected.forward(
    ai,
    { ticket },
    {
      onRun(report) {
        model = report.usage[0]?.model;
        tokens = report.usage[0]?.tokens?.totalTokens;
      },
    }
  );
  tickets.push({
    ticket,
    length: ticket.length,
    queue: answer.queue,
    model,
    tokens,
  });
}

const demo = {
  min: router.min,
  max: router.max,
  threshold: router.threshold,
  baseline: result.validation.baseline.tokens,
  selected: result.validation.selected.tokens,
  cases: result.validation.selected.cases,
  quality: result.validation.selected.quality,
  tickets,
};
if (process.argv.includes('--json')) console.log(JSON.stringify(demo));
else {
  console.log(result.status, result.validation);
  console.dir(result.plan.physical, { depth: null });
  console.table(tickets);
}
