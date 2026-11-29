// ax-example:start
// title: Multimodal Tool Result
// group: generation
// description: Returns an image from a plain Ax tool and asks Gemini to describe it.
// provider: google-gemini
// env: GOOGLE_APIKEY, GOOGLE_API_KEY
// level: intermediate
// ax-example:end
import { readFile } from 'node:fs/promises';
import {
  AxAIGoogleGeminiModel,
  type AxFunctionResultContent,
  ai,
  ax,
  fn,
} from '@ax-llm/ax';

const apiKey = process.env.GOOGLE_APIKEY || process.env.GOOGLE_API_KEY;
if (!apiKey) throw new Error('Set GOOGLE_APIKEY or GOOGLE_API_KEY.');

const llm = ai({
  name: 'google-gemini',
  apiKey,
  config: { model: AxAIGoogleGeminiModel.Gemini4Hydrogen },
});
const getSampleImage = fn('getSampleImage')
  .description('Return the sample image for visual inspection')
  .handler(async (): Promise<AxFunctionResultContent> => {
    const image = await readFile(
      new URL('../../assets/decision-shapes.png', import.meta.url)
    );
    return [
      { type: 'image', mimeType: 'image/png', image: image.toString('base64') },
    ];
  })
  .build();

const describe = ax('question -> answer', { functions: [getSampleImage] });
const result = await describe.forward(llm, {
  question:
    'Call getSampleImage and describe the colors and shapes in the image.',
});
console.log(result.answer);
