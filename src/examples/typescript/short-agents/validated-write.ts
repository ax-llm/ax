// ax-example:start
// title: Validate a Write Before Filing
// group: short-agents
// description: Check that malformed reports never reach a handler, then let Luna file one report against an in-memory ledger.
// provider: openai
// env: OPENAI_API_KEY
// level: intermediate
// order: 36
// ax-example:end
import { AxAIOpenAIModel, agent, ai, f, fn } from '@ax-llm/ax';

const luna = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_API_KEY!,
  config: { model: AxAIOpenAIModel.GPT6Luna },
});

const invoice = { ref: 'INV-732', total: 480 };
const filed: string[] = [];
const file = fn('file')
  .namespace('ledger')
  .description(
    'File one report using the invoice reference and integer total in cents.'
  )
  .arg('ref', f.string().min(1))
  .arg('total', f.number().min(0))
  .handler(({ ref, total }) => {
    // Only the application knows which invoice and amount belong together.
    if (ref !== invoice.ref || total !== invoice.total)
      throw new Error('Check the reference and total against the invoice.');
    if (filed.length) throw new Error('Invoice already filed.');
    filed.push(ref);
    return { filed: ref };
  })
  .build();

const reviewer = agent('task:string -> receipt:string', {
  functions: [file],
  functionDiscovery: false,
});
let rejected = false;
try {
  await reviewer.test('await ledger.file({ ref: 732, total: NaN })');
} catch (error) {
  if (
    !(error instanceof Error) ||
    !error.message.includes('ledger.file was not called')
  )
    throw error;
  rejected = true;
}
if (!rejected || filed.length)
  throw new Error('Malformed report reached the handler.');

const result = await reviewer.forward(luna, {
  task: `File invoice ${invoice.ref} for ${invoice.total} cents exactly once. Return the filed reference.`,
});
if (filed.length !== 1 || filed[0] !== invoice.ref)
  throw new Error('Expected exactly one matching report.');
console.log(result);
