// ax-example:start
// title: Gemini 4 Neon
// group: generation
// description: Uses the paid Gemini 4 Neon model with a thinking level and an output limit.
// provider: google-gemini
// env: GOOGLE_APIKEY, GOOGLE_API_KEY
// level: beginner
// order: 52
// ax-example:end
import { AxAIGoogleGeminiModel, ai, ax } from '@ax-llm/ax';

const apiKey = process.env.GOOGLE_APIKEY || process.env.GOOGLE_API_KEY;
if (!apiKey) throw new Error('Set GOOGLE_APIKEY or GOOGLE_API_KEY.');

const llm = ai({
  name: 'google-gemini',
  apiKey,
  config: { model: AxAIGoogleGeminiModel.Gemini4Neon, maxTokens: 4096 },
});
const explain = ax('question -> answer');
const result = await explain.forward(
  llm,
  { question: 'Why does batching improve throughput in model inference?' },
  // Use 'highest' for Neon's xhigh level. 'low' keeps this example quick.
  { thinkingTokenBudget: 'low' }
);
console.log(result.answer);
