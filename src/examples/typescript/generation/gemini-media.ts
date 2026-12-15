// ax-example:start
// title: Gemini Image and Video Understanding
// group: generation
// description: Describe the bundled JPEG or pass a short MP4 path to ask Gemini for timestamped events.
// provider: google-gemini
// env: GOOGLE_API_KEY, GOOGLE_APIKEY
// level: intermediate
// ax-example:end
import { readFileSync } from 'node:fs';
import { AxAIGoogleGeminiModel, ai, ax } from '@ax-llm/ax';

const apiKey = process.env.GOOGLE_API_KEY ?? process.env.GOOGLE_APIKEY;
if (!apiKey) throw new Error('Set GOOGLE_API_KEY to run this example.');

const gemini = ai({
  name: 'google-gemini',
  apiKey,
  config: { model: AxAIGoogleGeminiModel.Gemini4Hydrogen },
});

const clipPath = process.argv[2];
if (clipPath) {
  const watch = ax('clip:file, question:string -> answer:string');
  const result = await watch.forward(gemini, {
    clip: { mimeType: 'video/mp4', data: readFileSync(clipPath, 'base64') },
    question:
      'What happens in the clip? Include timestamps for the key events.',
  });
  console.log(result);
} else {
  const inspect = ax('photo:image -> subject:string, description:string');
  const result = await inspect.forward(gemini, {
    photo: {
      mimeType: 'image/jpeg',
      data: readFileSync(
        new URL('../../assets/kitten.jpeg', import.meta.url),
        'base64'
      ),
    },
  });
  console.log(result);
}
