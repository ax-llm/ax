// ax-example:start
// title: TypeScript Grok Responses
// group: generation
// description: Uses Grok 4.7 through the Responses deployment profile.
// provider: grok-responses
// env: XAI_API_KEY
// level: beginner
// order: 62
// ax-example:end
import { ai } from '@ax-llm/ax';

const grok = ai({
  name: 'grok-responses',
  apiKey: process.env.XAI_API_KEY!,
  config: { model: 'grok-4.7', stream: false },
});

const result = await grok.chat({
  chatPrompt: [{ role: 'user', content: 'Explain how a rainbow forms.' }],
});
console.log(result);
