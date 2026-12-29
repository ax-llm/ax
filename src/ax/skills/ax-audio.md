---
name: ax-audio
description: This skill helps an LLM generate correct audio code with @ax-llm/ax. Use when the user asks about ai.transcribe(), ai.speak(), signature audio inputs or outputs, agent audio behavior, .chat() conversational audio, OpenAI audio or realtime models, Gemini Live native audio, Grok Voice Agent models, voices, formats, transcripts, or how audio fits with structured outputs.
version: "__VERSION__"
---

# Audio I/O Codegen Rules (@ax-llm/ax)

Use this skill for audio in Ax. Pick the smallest audio surface that matches the job:

- Use `ai.transcribe(...)` for batch speech-to-text.
- Use `ai.speak(...)` for batch text-to-speech.
- Use `speech:audio` signature outputs for structured programs that should return synthesized audio artifacts.
- Use `.chat()` audio config for conversational or realtime audio turns.

## Core Rules

- Input `:audio` is an audio input value: `{ data, format?, mimeType?, sampleRate?, channels? }`.
- Output `:audio` is a scripted audio artifact. The model returns plain text for that field; Ax synthesizes it after structured output parsing.
- Output audio JSON schema is model-facing `string`, not a binary object.
- Agents transcribe input audio fields before planner/executor/responder stages by default, so agent stages see text instead of base64 audio.
- Realtime and conversational audio still use `.chat()` and `modelConfig.audio`.
- Batch signature audio artifacts use forward-time `speech` options, not `modelConfig.audio`.

## Direct Batch APIs

```typescript
import { ai } from '@ax-llm/ax';

const llm = ai({ name: 'openai', apiKey: process.env.OPENAI_APIKEY! });

const transcript = await llm.transcribe({
  audio: { data: base64Wav, format: 'wav' },
  language: 'en',
  prompt: 'Product support call',
});

const speech = await llm.speak({
  text: transcript.text,
  voice: 'alloy',
});

console.log(transcript.text);
console.log(speech.data);
console.log(speech.transcript);
```

Providers without the requested batch audio capability throw `AxMediaNotSupportedError`.

OpenAI `speak()` uses `gpt-realtime-2.1-mini` with the `alloy`
voice and returns mono 24 kHz WAV by default. Use `format: 'pcm16'` (or
`'pcm'`) for raw samples. The Realtime path takes a WebSocket constructor with
header support. In TypeScript, pass `options.webSocket` if the runtime does not
supply one. Install `axllm[realtime]` for Python, enable the `realtime` feature
for Rust, or build with `AXLLM_ENABLE_REALTIME=ON` for C++.
When you request MP3, AAC, FLAC, Opus, or the `fable`, `nova`, or `onyx` voices
without a model override, Ax uses `gpt-audio-1.5` through Chat Completions.
Explicit legacy TTS models use `/audio/speech` until
their January 6, 2027 shutdown. Realtime supports speed values from 0.25 to
1.5. The Chat Completions path passes speech speed as a model instruction.

OpenAI `transcribe()` defaults to `gpt-transcribe`
(`AxAIOpenAIModel.GPTTranscribe`). Use `responseFormat: 'json'` or `'text'`.
Mistral's `speak()` defaults to `voxtral-mini-tts-2603` and sends the voice as
`voice_id`.

### Gemini Batch Audio

Gemini's `speak()` defaults to `gemini-3.8-flash-tts` (`gemini-3.8-flash-lite-tts`
is the cheaper tier) and `transcribe()` to the dedicated `gemini-3.5-transcribe`
model. Pick one of Gemini's prebuilt voices, such as `Kore`, `Puck`, or
`Charon`. Gemini takes no output format, so the returned mime type sets the
label: 3.8 TTS returns WAV, while earlier TTS models return raw 24 kHz PCM,
reported as `pcm16` with `sampleRate` and `channels`.

```typescript
import { ai, AxAIGoogleGeminiModel } from '@ax-llm/ax';

const gemini = ai({ name: 'google-gemini', apiKey: process.env.GOOGLE_APIKEY! });

const speech = await gemini.speak({
  text: 'Your order has shipped.',
  model: AxAIGoogleGeminiModel.Gemini38FlashLiteTTS,
  voice: 'Puck',
});

const heard = await gemini.transcribe({
  audio: { data: speech.data, format: speech.format },
});
console.log(speech.format, heard.text);
```

## Signature Audio Artifacts

```typescript
import { ai, ax } from '@ax-llm/ax';

const llm = ai({ name: 'openai', apiKey: process.env.OPENAI_APIKEY! });
const say = ax('question:string -> speech:audio, summary:string');

const result = await say.forward(
  llm,
  { question: 'Explain retries in one sentence.' },
  {
    speech: {
      speak: { voice: 'alloy', format: 'mp3' },
      fields: {
        speech: { voice: 'alloy' },
      },
    },
  }
);

console.log(result.summary);
console.log(result.speech.data);
console.log(result.speech.mimeType);
console.log(result.speech.transcript);
```

The model emits a text script for `speech`; Ax replaces it with `AxChatAudioOutput` after result selection. If the field already contains an audio artifact with `{ data }` or `{ id }`, Ax leaves it alone.

An audio input given as a string, or as an audio object with a string `transcript` (such as `result.speech` above, passed to the next program), reaches the model as text: the transcript. An audio object without a transcript is sent as an audio part with its `format` (`wav` when it has none) and `data`.

## Agent Audio Inputs

```typescript
import { agent, ai } from '@ax-llm/ax';

const llm = ai({ name: 'openai', apiKey: process.env.OPENAI_APIKEY! });

const voiceAgent = agent(
  'recording:audio, question:string -> speech:audio, summary:string',
  {
    agentIdentity: {
      name: 'Voice Assistant',
      description: 'Answers spoken requests with spoken and written output',
    },
    contextFields: [],
  }
);

const result = await voiceAgent.forward(
  llm,
  {
    recording: { data: base64Wav, format: 'wav' },
    question: 'What should I do next?',
  },
  {
    speech: {
      transcribe: { model: 'gpt-transcribe' },
      speak: { voice: 'alloy', format: 'mp3' },
    },
  }
);

console.log(result.summary);
console.log(result.speech.data);
```

The agent runtime transcribes `recording` first and passes the transcript through the internal agent stages. Use direct `ax(...)` or `.chat()` when you specifically want native audio understanding in the model call.

## Conversational `.chat()` Audio

Use `modelConfig.audio` for conversational audio turns where audio is part of the chat response instead of a structured signature field.

```typescript
const res = await llm.chat({
  chatPrompt: [{ role: 'user', content: 'Say hello out loud.' }],
  modelConfig: {
    audio: { output: { enabled: true, voice: 'alloy', format: 'wav' } },
  },
});

if (!('results' in res)) throw new Error('Expected a non-streaming chat response');
console.log(res.results[0]?.content);
console.log(res.results[0]?.audio?.data);
console.log(res.results[0]?.audio?.transcript);
```

## Config Shape

```typescript
type AxAudioFormat =
  | 'wav'
  | 'mp3'
  | 'flac'
  | 'opus'
  | 'aac'
  | 'pcm16'
  | 'pcm'
  | 'ogg'
  | 'raw'
  | 'mulaw'
  | 'ulaw'
  | 'alaw';

type AxSpeechConfig = {
  transcribe?: {
    model?: string;
    language?: string;
    prompt?: string;
  };
  speak?: {
    model?: string;
    voice?: string;
    format?: AxAudioFormat;
  };
  fields?: Record<
    string,
    {
      model?: string;
      voice?: string;
      format?: AxAudioFormat;
    }
  >;
};
```

## OpenAI Defaults

Use `axAIOpenAIAudioDefaultConfig()` for OpenAI request-based audio chat:

- model: `gpt-audio-mini`
- output enabled
- voice: `alloy`
- output format: `wav`
- transcript enabled
- streaming disabled by default
- audio input formats: `wav`, `mp3`
- audio output formats: `wav`, `mp3`, `flac`, `opus`, `aac`, `pcm16`

```typescript
import { ai, axAIOpenAIAudioDefaultConfig } from '@ax-llm/ax';

const openai = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY!,
  config: axAIOpenAIAudioDefaultConfig(),
});

const res = await openai.chat({
  chatPrompt: [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'What is in this recording?' },
        { type: 'audio', data: base64Wav, format: 'wav' },
      ],
    },
  ],
});

if (!('results' in res)) throw new Error('Expected a non-streaming chat response');
console.log(res.results[0]?.content);
console.log(res.results[0]?.audio?.data);
```

Use `axAIOpenAIRealtimeDefaultConfig()` for OpenAI realtime speech-to-speech
(`gpt-realtime-2.1` and `gpt-realtime-2.1-mini` are newer reasoning models on
the same Realtime endpoint):

- model: `gpt-realtime-2`
- output enabled
- voice: `marin`
- output format: `pcm16`
- input default: `audio/pcm`, mono, 24000 Hz
- turn timeout: `30000`
- streaming disabled by default

Use `axAIOpenAIRealtimeTranscriptionDefaultConfig()` for realtime transcript deltas:

- model: `gpt-realtime-whisper`
- input default: `audio/pcm`, mono, 24000 Hz
- output audio disabled; transcript text is returned on `content`

Realtime models use a one-turn WebSocket call under `.chat()`. In Node, pass a WebSocket constructor through request options:

```typescript
import WebSocket from 'ws';
import { ai, axAIOpenAIRealtimeDefaultConfig } from '@ax-llm/ax';

const openai = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY!,
  config: axAIOpenAIRealtimeDefaultConfig(),
});

const stream = await openai.chat(
  {
    chatPrompt: [{ role: 'user', content: 'Say hello out loud.' }],
  },
  { stream: true, webSocket: WebSocket }
);
```

For follow-up turns, keep the assistant audio reference in history:

```typescript
await openai.chat({
  chatPrompt: [
    { role: 'assistant', audio: { id: previousAudioId } },
    { role: 'user', content: 'Repeat that more slowly.' },
  ],
});
```

## Gemini Live Defaults

Use `axAIGoogleGeminiLiveAudioDefaultConfig()` for Gemini native audio. Gemini
3.8 Live accepts no thinking settings; for reasoning, use
`gemini-3.8-live-extended-thinking`, which requires a thinking level (Ax sends
`medium` unless `thinkingTokenBudget` asks otherwise).

- model: `gemini-3.8-live`
- output enabled
- voice: `Kore`
- output format: `pcm16`
- output sample rate: `24000`
- input default: `audio/pcm;rate=16000`, mono
- transcript enabled
- turn timeout: `30000`
- streaming disabled by default

```typescript
import { ai, axAIGoogleGeminiLiveAudioDefaultConfig } from '@ax-llm/ax';

const gemini = ai({
  name: 'google-gemini',
  apiKey: process.env.GOOGLE_APIKEY!,
  config: axAIGoogleGeminiLiveAudioDefaultConfig(),
});

const res = await gemini.chat({
  chatPrompt: [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Answer this spoken question.' },
        {
          type: 'audio',
          data: base64Pcm16,
          format: 'pcm16',
          sampleRate: 16000,
          channels: 1,
        },
      ],
    },
  ],
});

if (!('results' in res)) throw new Error('Expected a non-streaming chat response');
console.log(res.results[0]?.content);
console.log(res.results[0]?.audio?.data);
```

Gemini Live 1 (`gemini-live-1`) is an opt-in model for this existing audio
configuration. Keep the Gemini 3.8 Live default for existing apps.

For continuous audio and video, TypeScript supports `llm.openRealtimeSession()`
on `gemini-live-1` and `gemini-live-duplex-1`. Send base64 16 kHz mono PCM with
`session.sendAudio()` and 1 FPS JPEG frames with `session.sendVideo()`. Read
`session.events()` concurrently for 24 kHz PCM audio, transcripts, tool calls,
usage, and connection status. Return asynchronous tool results with
`session.submitToolResult(call.id, result)`. Live 1 supports `sendText()`;
Duplex accepts text as `initialContext` at setup and uses low, medium, or
high thinking. Call `await session.complete()` to receive final usage and
end the interaction. For browser WebRTC, provision scoped credentials with
`llm.createRealtimeSessionToken()` on the server, then pass the credentials
and `webRTC: { mediaStream, onTrack }` to `openRealtimeSession()` on the
client. Live 1 usage may be incremental or cumulative, as indicated by the
event's `cumulative` flag. Duplex duration usage is cumulative.

The generated Python, Go, Java, Rust, and C++ SDKs also support Live 1 and
Duplex 1 over persistent WebSocket sessions. Use the language's
`open_realtime_session` and `next_event` equivalents. Their session setup
uses snake-case fields such as `initial_context` and `thinking_level`.
Browser WebRTC uses the TypeScript API above.

Gemini Live uses a one-turn WebSocket call under `.chat()`. It expects PCM input for native audio turns; use `format: 'pcm16'` or `mimeType: 'audio/pcm;rate=16000'`.

`content` is the transcript of what the model said. Native audio models can also send thought summaries, even without `showThoughts`; those arrive in `thought`. When a model acknowledges the request before it thinks, `.chat()` waits for the answer, and `content` and `audio` hold both utterances.

## Grok Voice Defaults

Use `axAIGrokVoiceDefaultConfig()` for xAI Grok Voice Agent:

- model: `grok-voice-think-fast-1.0`
- output enabled
- voice: `eve`
- output format: `pcm16`
- output sample rate: `24000`
- input default: `audio/pcm`, mono, 24000 Hz
- transcript enabled
- turn timeout: `30000`
- streaming disabled by default

```typescript
import WebSocket from 'ws';
import { ai, axAIGrokVoiceDefaultConfig } from '@ax-llm/ax';

const grok = ai({
  name: 'grok',
  apiKey: process.env.GROK_API_KEY!,
  config: axAIGrokVoiceDefaultConfig(),
});

const res = await grok.chat(
  {
    chatPrompt: [{ role: 'user', content: 'Say hello out loud.' }],
  },
  { webSocket: WebSocket }
);

if (!('results' in res)) throw new Error('Expected a non-streaming chat response');
console.log(res.results[0]?.content);
console.log(res.results[0]?.audio?.data);
```

Grok Voice uses a one-turn WebSocket call under `.chat()`. It expects PCM input for spoken input turns; use `format: 'pcm16'` or `mimeType: 'audio/pcm'`.

## Meta Muse Voice

Use the `meta` profile for both Muse Voice surfaces. Batch transcription stays
on `transcribe()` and can request endpointing mode, language bias, keywords,
partial behavior, audio progress, and a caller session ID:

```typescript
import { ai, AxAIMetaModel } from '@ax-llm/ax';

const meta = ai({
  name: 'meta',
  apiKey: process.env.MODEL_API_KEY!,
});

const transcript = await meta.transcribe({
  model: AxAIMetaModel.MuseVoiceTranscribe10,
  audio: { data: base64Wav, format: 'wav' },
  mode: 'diarization',
  languageBias: ['en', 'es'],
  keywords: ['Ax'],
  partialMode: 'delta',
  emitAudioProgress: true,
});

console.log(transcript.text, transcript.segments, transcript.sessionId);
```

For realtime transcription, select `muse-voice-transcribe-1.0`, pass PCM16
audio through streaming `chat()`, and provide a WebSocket implementation on
runtimes that need one. Ax folds cumulative or delta partials, overlapping
turns, speaker labels, progress events, errors, and graceful `endStream`
completion into ordinary streaming chat results. Muse Voice is speech-to-text
only; it does not synthesize audio.

Meta partials can revise or remove earlier words. For live captions, replace the
snapshot for each result `id` with `result.transcript.text`; `isFinal` marks a
final snapshot (`is_final` in generated languages). Do not concatenate partial
snapshots. `content` contains each finalized turn exactly once, in speech-start
order, and can be accumulated normally. Sending PCM and receiving partials run
concurrently; cancelling a stream stops pending audio transmission.

Declare the sample rate and channel count on audio items or in `audio.input`;
when both are present, they must agree. Meta requires mono PCM16 at 16 or 24 kHz.
A normal connection close succeeds only after the audio upload and `endStream`;
an earlier close is reported as an error.

## Streaming Audio

OpenAI audio chat, OpenAI Realtime, Gemini Live, and Grok Voice default to non-streaming. Meta's Responses profile defaults to streaming. Pass `{ stream: true }` explicitly when consuming audio or transcription deltas.

```typescript
const stream = await llm.chat(
  {
    chatPrompt: [{ role: 'user', content: 'Say hello.' }],
  },
  { stream: true }
);

for await (const chunk of stream) {
  const audio = chunk.results[0]?.audio;
  if (audio?.isDelta) {
    playAudioChunk(audio.data);
  }
}
```

## Structured Outputs

Use signature audio outputs for structured speech artifacts:

```typescript
const gen = ax('question:string -> answer:string, speech:audio');
```

Use `.chat()` audio when the response itself is a conversational audio turn. Do not combine `.chat()` audio output with provider-native structured response formats unless that provider explicitly supports the combination.
