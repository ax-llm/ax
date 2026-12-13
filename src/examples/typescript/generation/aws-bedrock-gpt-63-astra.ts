// ax-example:start
// title: Native JSON Schema with GPT-6.3 Astra on AWS Bedrock
// group: generation
// description: Extracts typed fields from text using GPT-6.3 Astra and Bedrock Converse.
// provider: aws-bedrock
// env: AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION
// level: intermediate
// order: 61
// ax-example:end
import { AxAIBedrock, AxAIBedrockModel } from '@ax-llm/ax-ai-aws-bedrock';

const ai = new AxAIBedrock({
  gptRegion: process.env.AWS_REGION ?? 'us-west-2',
  config: { model: AxAIBedrockModel.Gpt63Astra, maxTokens: 1024 },
});

const result = await ai.chat(
  {
    chatPrompt: [
      {
        role: 'user',
        content: 'Extract the city and country from Vancouver, Canada.',
      },
    ],
    responseFormat: {
      type: 'json_schema',
      schema: {
        type: 'object',
        properties: { city: { type: 'string' }, country: { type: 'string' } },
        required: ['city', 'country'],
        additionalProperties: false,
      },
    },
  },
  { stream: false, thinkingTokenBudget: 'minimal' }
);

if (result instanceof ReadableStream) {
  throw new Error('Expected a non-streaming response.');
}
console.log(result.results[0]?.content);
