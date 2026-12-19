// ax-example:start
// title: Gemini Helium
// group: generation
// description: Uses Gemini Helium with its minimal thinking level and an explicit output limit.
// provider: google-gemini
// env: GOOGLE_APIKEY, GOOGLE_API_KEY
// level: beginner
// order: 53
// ax-example:end
import { AxAIGoogleGeminiModel, ai, ax } from '@ax-llm/ax';

const apiKey = process.env.GOOGLE_APIKEY || process.env.GOOGLE_API_KEY;
if (!apiKey) throw new Error('Set GOOGLE_APIKEY or GOOGLE_API_KEY.');

const llm = ai({
  name: 'google-gemini',
  apiKey,
  config: { model: AxAIGoogleGeminiModel.GeminiHelium, maxTokens: 4096 },
});

const explain = ax('question -> answer');
const result = await explain.forward(
  llm,
  { question: 'Why does a hash table usually provide fast lookups?' },
  { thinkingTokenBudget: 'minimal' }
);
console.log(result.answer);
