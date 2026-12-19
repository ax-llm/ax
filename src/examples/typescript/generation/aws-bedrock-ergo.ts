// ax-example:start
// title: TypeScript Amazon Ergo via Bedrock HTTP
// group: generation
// description: Uses Amazon Ergo through the Bedrock Responses deployment profile with a bearer token.
// provider: amazon-bedrock-responses
// env: AWS_BEARER_TOKEN_BEDROCK
// level: beginner
// order: 61
// ax-example:end
import { ai } from '@ax-llm/ax';

const bedrock = ai({
  name: 'amazon-bedrock-responses',
  apiKey: process.env.AWS_BEARER_TOKEN_BEDROCK!,
  apiURL: `https://bedrock-runtime.${process.env.AWS_REGION ?? 'us-west-2'}.amazonaws.com/openai/v1`,
  config: { model: 'global.amazon.ergo-1.0', maxTokens: 8192, stream: false },
});

const result = await bedrock.chat({
  chatPrompt: [{ role: 'user', content: 'Explain how a rainbow forms.' }],
});
console.log(result);
