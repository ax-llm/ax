// ax-example:start
// title: Gemini 4 Neon
// group: generation
// description: Try Gemini 4 Neon or set AX_GEMINI_MODEL to gemini-4-carbon to compare the same prompt.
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
  config: {
    model:
      (process.env.AX_GEMINI_MODEL as AxAIGoogleGeminiModel | undefined) ||
      AxAIGoogleGeminiModel.Gemini4Neon,
    maxTokens: 4096,
  },
});
const explain = ax('question -> answer');
const result = await explain.forward(
  llm,
  { question: 'Why does batching improve throughput in model inference?' },
  { thinkingTokenBudget: 'low' }
);
console.log(result.answer);
