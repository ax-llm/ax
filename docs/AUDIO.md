# Audio APIs

<img align="right" src="../media/axcee-listening.png" width="112" alt="The Ax mascot dancing in headphones">

Ax treats audio as three related paths:

- Direct batch APIs: `ai.transcribe({ audio })` and `ai.speak({ text })`.
- Conversational audio: `.chat()` with request/response audio for providers that expose realtime or audio chat models.
- Signature audio artifacts: `speech:audio` outputs are model-facing strings. The model writes the script, then Ax calls `ai.speak(...)` and returns an audio artifact.

```ts
const say = ax('question:string -> speech:audio, summary:string');

const res = await say.forward(llm, { question: 'Greet the team.' }, {
  speech: {
    transcribe: { model: 'gpt-4o-mini-transcribe' },
    speak: { model: 'gpt-4o-mini-tts', voice: 'alloy', format: 'mp3' },
    fields: {
      speech: { voice: 'alloy' },
    },
  },
});

console.log(res.speech.data);
console.log(res.speech.transcript);
```

## Direct APIs

`ai.transcribe(...)` accepts `{ audio, model?, language?, prompt? }`, where `audio` is `{ data, format?, mimeType? }`. Providers with richer transcription protocols can also use `mode`, `languageBias`, `keywords`, `partialMode`, `emitAudioProgress`, and `sessionId`; returned turns remain normalized as `segments` with optional speaker labels.

`ai.speak(...)` accepts `{ text, model?, voice?, format? }` and returns `{ data, format?, mimeType?, transcript? }`.

Providers without a compatible batch endpoint throw `AxMediaNotSupportedError`.

Runnable examples:

- `src/examples/audio-chat.ts voice` streams realtime audio chunks, saves a WAV, and plays it when a local player is available.
- `src/examples/audio-chat.ts transcribe` streams `presentation.wav` into realtime transcription and prints transcript deltas.

## Signatures

Input `:audio` remains a media input:

```ts
const transcriber = ax('recording:audio -> transcript:string');
```

Output `:audio` is a synthesized artifact:

```ts
const narrator = ax('article:string -> narration:audio, summary:string');
```

For JSON schema and structured outputs, audio outputs are exposed to the model as strings. Ax never asks the model to put base64 audio into JSON.

## Agents

Agents transcribe top-level audio input fields before the distiller, executor, and responder stages run. The agent sees stable text, which keeps tool calls, memories, and structured output predictable.

Native audio understanding remains available through direct `ax()` and `.chat()` calls when you intentionally want the model to receive the audio bytes.

## Continuous Gemini Live sessions

The existing Gemini 3.8 Live audio preset remains the default. Set
`config.model` to `AxAIGoogleGeminiModel.GeminiLive1` to opt into Live 1
with the existing one-turn audio chat configuration.

For ongoing conversations with Live 1 and Live Duplex 1, use
`llm.openRealtimeSession()` in TypeScript. The session stays connected across
speech, camera frames, and asynchronous tool calls.

```ts
import { ai, AxAIGoogleGeminiModel } from '@ax-llm/ax';

const llm = ai({
  name: 'google-gemini',
  apiKey: process.env.GOOGLE_API_KEY!,
  config: { model: AxAIGoogleGeminiModel.GeminiLive1 },
});

const session = await llm.openRealtimeSession({
  systemInstruction: 'Help the user with short spoken answers.',
  thinkingLevel: 'minimal',
});

session.sendText('What can you help me with?');

// Concurrently, send base64 PCM microphone chunks with session.sendAudio()
// and JPEG camera or screen frames with session.sendVideo().
for await (const event of session.events()) {
  if (event.type === 'audio') {
    // Play 24 kHz PCM data using your application's audio player.
  }
  if (event.type === 'status' && event.status === 'idle') {
    await session.complete();
  }
}
```

Select `AxAIGoogleGeminiModel.GeminiLiveDuplex1` for overlapping speech and
continuous visual input. It requires an audio stream at 16 kHz mono PCM, one
JPEG frame per second when using video, and low, medium, or high thinking.
It accepts text as `initialContext` before the conversation. Live 1 also
accepts text during a conversation. The session automatically sends zero-PCM
silence during pauses on a Duplex WebSocket connection. Applications should
continuously consume audio and transcripts, keep playback buffering short,
and call `complete()` to receive final usage and release the connection.

For browser WebRTC, create the temporary credentials on your server with
`llm.createRealtimeSessionToken(config)`, then pass the credentials and your
local media stream to `openRealtimeSession({ credentials, webRTC })` in the
browser. Its `webRTC.onTrack` callback receives remote audio tracks. Initialize
the browser's Ax client with the returned short-lived `credentials.authToken`
as its API key. Duplex requires a local audio track even during silence.
Browser media capture and playback remain application-owned.

Realtime tool calls appear as `tool.call` events. Execute the corresponding
function asynchronously and call `submitToolResult(call.id, result)`.
Live 1 usage events can contain incremental token counts or cumulative
connection totals. Use the event's `cumulative` flag to distinguish them.
Ax reports token deltas to the global usage observer during each connection.
Duplex usage events are cumulative and include duration counters for
per-second billing. A `reconnect` event indicates that the app should attach
to the same interaction again using its saved credentials after the connection
ends. Live 1 token totals can restart after reattaching. Reconcile Duplex
duration snapshots by interaction ID. The new Live Interactions transport
uses the Gemini Developer API.

See the [Live Interactions guide](https://aistudio.google.com/docs/live-api/live-interactions)
for the realtime protocol and
[Duplex guide](https://aistudio.google.com/docs/live-api/duplex) for continuous
audio and video behavior.

## Generated Packages

All three audio paths work in the five generated ports (Python, Go, Rust, Java, C++), not just TypeScript:

- **Batch STT/TTS** — `transcribe()` and `speak()` go over the real multipart-upload and binary-response HTTP paths.
- **Conversational audio** — `.chat()` accepts `input_audio` content parts.
- **Realtime voice** — streamed over a WebSocket. Realtime-capable models route transparently through `chat()`, or you can call the productized `realtime_chat()` driver directly (Go: `RealtimeChat`).

For a continuous Gemini Live 1 or Live Duplex 1 interaction, use
`open_realtime_session` in Python, Rust, and C++, `openRealtimeSession` in
Java, or `OpenRealtimeSession` in Go. Each runtime sends base64 PCM and JPEG
frames over WebSocket and exposes the next normalized audio, transcript, tool,
usage, or status event with its `next_event` equivalent. Read events on
one consumer while sending media or returning tool results. Live 1 accepts
interleaved text. Duplex accepts text in `initial_context` and supplies its
own idle PCM while awaiting microphone frames.

With no supplied credentials, the client creates an interaction and mints a
scoped token through the Gemini Developer API. Save the scoped credentials
if the application needs to reattach on a reconnect event. Usage events carry
the provider counters and a `cumulative` flag, plus `token_delta` when a
Live 1 update adds tokens. Duplex duration snapshots can be reconciled by
interaction ID. Graceful completion drains events through the terminal
acknowledgement. Use `close` or the language's resource scope to detach.

The socket transport is an opt-in dependency per language: Python `pip install axllm[realtime]` (websocket-client), Rust `cargo add axllm --features realtime` (tungstenite), C++ `-DAXLLM_ENABLE_REALTIME=ON` (IXWebSocket via FetchContent); Go needs Go 1.23+ and pulls `github.com/coder/websocket` automatically; Java uses the JDK's built-in WebSocket with no extra dependency. Each port ships an offline `realtime_audio_turn` example that drives a full turn through a scripted transport — see the package README for the per-language snippet.

## Provider Notes

Current public provider docs change quickly; verify production pricing before committing volume.

| Provider | Batch STT | Batch TTS | Notes |
|---|---:|---:|---|
| OpenAI | Yes | Yes | Audio API supports `/audio/transcriptions` and `/audio/speech`; pricing lists `gpt-4o-mini-transcribe` and `gpt-4o-mini-tts`. |
| xAI | Yes | Yes | Voice APIs expose `/v1/stt` and `/v1/tts`; public docs list REST STT at `$0.10/hr` and TTS at `$15/1M characters`. |
| Gemini | Yes | Yes | Both use `generateContent`. `transcribe()` defaults to `gemini-3.5-transcribe` and `speak()` to `gemini-3.8-flash-tts`, which returns WAV; earlier TTS models return raw 24 kHz PCM, labelled `pcm16`. |
| Mistral | Yes | Yes | Voxtral transcription uses `/v1/audio/transcriptions`; Voxtral TTS uses `/v1/audio/speech`. |
| Meta | Yes | No | Muse Voice uses `/v1/asr/transcribe` for files and the existing streaming `chat()` transport for realtime PCM16 transcription, diarization, endpointing, biasing, and turn-level timestamps. |

Official references:

- [OpenAI audio guide](https://platform.openai.com/docs/guides/audio)
- [OpenAI pricing](https://platform.openai.com/docs/pricing/)
- [xAI voice APIs](https://docs.x.ai/docs/guides/voice)
- [Mistral audio transcriptions](https://docs.mistral.ai/api/endpoint/audio/transcriptions)
- [Mistral audio speech](https://docs.mistral.ai/api/endpoint/audio/speech)
- [Gemini audio understanding](https://ai.google.dev/gemini-api/docs/audio)
- [Gemini TTS](https://docs.cloud.google.com/text-to-speech/docs/gemini-tts)
- [Meta Muse Voice Transcribe](https://dev.meta.ai/docs/speech-to-text)

Meta streaming captions are replacement snapshots on `result.transcript.text`,
keyed by result `id`; `isFinal` (`is_final` in generated languages) identifies a
final snapshot. Partials may revise earlier words and must not be concatenated.
The normal `content` stream contains finalized turns once, in speech-start order.
Audio upload and transcript reception run concurrently.
