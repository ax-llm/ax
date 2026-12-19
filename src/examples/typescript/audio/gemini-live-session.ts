// ax-example:start
// title: TypeScript Gemini Live Conversation
// group: audio
// description: Opens a persistent Gemini Live 1 session and receives spoken audio.
// provider: google-gemini
// env: GOOGLE_API_KEY, GOOGLE_APIKEY
// level: intermediate
// order: 25
// ax-example:end
import { writeFileSync } from 'node:fs';
import { AxAIGoogleGeminiModel, ai } from '@ax-llm/ax';

const apiKey = process.env.GOOGLE_API_KEY ?? process.env.GOOGLE_APIKEY;
if (!apiKey) throw new Error('Set GOOGLE_API_KEY or GOOGLE_APIKEY.');

const llm = ai({
  name: 'google-gemini',
  apiKey,
  config: { model: AxAIGoogleGeminiModel.GeminiLive1 },
});
const session = await llm.openRealtimeSession(
  {
    systemInstruction: 'Give a short spoken answer.',
    thinkingLevel: 'minimal',
  },
  { abortSignal: AbortSignal.timeout(60_000) }
);
const chunks: Buffer[] = [];
try {
  session.sendText('What is a neutron star?');
  for await (const event of session.events()) {
    if (event.type === 'audio') chunks.push(Buffer.from(event.data, 'base64'));
    if (
      event.type === 'transcript' &&
      event.phase === 'delta' &&
      !event.interim
    ) {
      process.stdout.write(event.text ?? '');
    }
    if (event.type === 'status' && event.status === 'idle' && chunks.length) {
      await session.complete();
    }
  }
  // Raw signed, little-endian 24 kHz mono PCM.
  writeFileSync('gemini-live.pcm', Buffer.concat(chunks));
} finally {
  session.close();
}
