// ax-example:start
// title: Gemini with a Vertex API Key
// group: generation
// description: Calls Gemini on Vertex using a Google Cloud API key tied to the project.
// provider: google-gemini
// env: GOOGLE_VERTEX_API_KEY, GOOGLE_CLOUD_PROJECT
// level: intermediate
// ax-example:end
import { AxAIGoogleGeminiModel, ai, ax } from '@ax-llm/ax';

const apiKey = process.env.GOOGLE_VERTEX_API_KEY;
const projectId = process.env.GOOGLE_CLOUD_PROJECT;
if (!apiKey || !projectId) {
  throw new Error('Set GOOGLE_VERTEX_API_KEY and GOOGLE_CLOUD_PROJECT.');
}

const llm = ai({
  name: 'google-gemini',
  apiKey,
  projectId,
  region: 'global',
  vertexAuth: 'api-key',
  config: { model: AxAIGoogleGeminiModel.Gemini35Flash },
});

const explain = ax('question -> answer');
const result = await explain.forward(llm, {
  question: 'Why does batching improve inference throughput?',
});
console.log(result.answer);
