// ax-example:start
// title: Preload the Right Context for Luna
// group: long-agents
// description: Select a guide, memory and ledger tool docs before the first turn. Use --with-jev or --with-openai-decisions to try one optional selector.
// provider: openai, typesafe
// env: OPENAI_API_KEY
// level: intermediate
// order: 75
// ax-example:end
import { AxAIOpenAIModel, agent, ai, f, fn } from '@ax-llm/ax';

const { OPENAI_API_KEY, TYPESAFE_API_KEY } = process.env;
if (!OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY.');
const luna = ai({
  name: 'openai',
  apiKey: OPENAI_API_KEY,
  config: { model: AxAIOpenAIModel.GPT6Luna },
});
const jev = process.argv.includes('--with-jev');
const openai = process.argv.includes('--with-openai-decisions');
if (jev && openai) throw new Error('Choose one selector.');
if (jev && !TYPESAFE_API_KEY)
  throw new Error('Set TYPESAFE_API_KEY for --with-jev.');
const selector =
  jev && TYPESAFE_API_KEY
    ? ai({ name: 'typesafe', apiKey: TYPESAFE_API_KEY })
    : openai
      ? ai({
          name: 'openai-decisions',
          apiKey: OPENAI_API_KEY,
          config: { model: AxAIOpenAIModel.GPT6Luna },
        })
      : undefined;
const settlement = agent('task:string -> amount:number', {
  decisionOptions: selector ? { ai: selector } : undefined,
  skillsCatalog: [
    {
      id: 'settlement',
      name: 'Settlement formula',
      description: 'Compute a live settlement.',
      content:
        'Multiply units by three, then subtract the account credit once.',
    },
  ],
  memoriesCatalog: [
    { id: 'birch-credit', content: 'Birch has a credit of 23.' },
    { id: 'maple-credit', content: 'Maple has a credit of 41.' },
  ],
  functionDiscovery: true,
  functions: [
    {
      namespace: 'ledger',
      title: 'Account ledger',
      description: 'Use live entries for current settlements.',
      functions: [
        fn('read')
          .description('Read a live entry by reference.')
          .arg('ref', f.string())
          .returnsField('units', f.number())
          .resultPolicy('data')
          .handler(({ ref }) => {
            if (ref !== 'X41') throw new Error('Unknown reference.');
            return { units: 13 };
          })
          .build(),
        fn('estimate')
          .description('Estimate future units.')
          .handler(() => ({ units: 20 }))
          .build(),
      ],
    },
  ],
  onContextEvent(event) {
    if (event.kind === 'context_selection') console.log(event);
  },
});
const result = await settlement.forward(luna, {
  task: 'Compute the current Birch settlement for ledger entry X41 using the settlement formula guide and the account credit from memory.',
});
console.log(result); // 13 × 3 − 23 = 16
