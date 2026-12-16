---
aliases: ["/products/models/"]
title: Models
weight: 1
primitive: ai()
responsibility: Choose an AI model for text, images, voice or video.
headline: Switch models. Keep your function.
description: Connect OpenAI, Claude, Gemini, and local models through ai(). Read photos and video, work with speech, and keep the same typed contract as you switch models.
question: Which model feature would help?
inputLabel: Customer request
resultLabel: One way to handle it
choices:
  - label: Voice
    input: "A customer leaves a voicemail about a broken headset."
    result: OpenAI transcription
    why: Turn speech into text, then process it like an email.
  - label: Long policy
    input: "Hundreds of customers ask about the same 80-page policy."
    result: Gemini caching
    why: Save the policy once and reuse it for each question.
  - label: Complex case
    input: "The store and the manufacturer give different warranty dates."
    result: Claude reasoning
    why: Give the model more time to compare both warranties.
diagram: provider-router
alt: A single AI client connects the same program to different provider APIs.
lesson: Keep the provider controls you need
snippet: provider
codeHeading: Connect a provider
api: ai
examples: generation
test: Run the same set of tickets through two clients. Compare valid answers, median latency and cost per correct answer. Include retries in the total.
reading: Ax provider guide
reference: /typescript/concepts/llms/
next: generation
guide:
  why: "A voice note and an email can share the same ticket extractor. Give each channel the input handling it needs, then send the resulting text through one program. You can change the model for a single channel without touching the code that routes orders."
  build: "Add voice to an email queue"
  steps:
    - title: "Start with one text contract."
      body: "Define the fields your queue reads with `ax()`. Save a handful of messages and the expected fields, including at least one missing order number."
    - title: "Adapt the input at the edge."
      body: "Choose a client with transcription support for recordings. Pass the transcript into the same `extract.forward()` call as the email text. Keep the original audio reference for disputed transcriptions."
    - title: "Compare interchangeable clients."
      body: "Pass a second client to the extractor. Record whether the order number survived both steps and how long the whole request took. A cheap transcription that drops digits can cost you a second support call."
  experiment: "When does a separate transcription step pay off?"
  setup: "Imagine 100 tickets. A text call costs 1¢ and transcribing a voice note adds 4¢. A single model that handles either format costs 2¢ per ticket. Change the mix of voice notes and emails."
  insight: "The two routes break even at 25 voice notes. In production, compare cost per correctly routed ticket and include retries. These prices are illustrative."
  related: "generation"
  link: "Define the shared extractor"
---
## Providers and models

Set `name` to the provider profile and `config.model` to the model ID on that endpoint. Pass the client to `ax()`, `agent()`, or `flow()` when you run the program. Keep the signature fixed when comparing models that support the same inputs and outputs.

| Provider or deployment | Ax profile | Model IDs to try |
| --- | --- | --- |
| OpenAI | `openai`, `openai-responses` | `gpt-6-luna`, `gpt-6.1-sol` |
| Anthropic | `anthropic` | `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5` |
| Google Gemini | `google-gemini` | `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.8-flash`, `gemini-3.8-live` |
| DeepSeek | `deepseek`, `deepseek-responses` | `deepseek-flash`, `deepseek-v4-pro` |
| Meta | `meta` | `muse-spark-1.3`, `muse-image-1.0`, `muse-voice-transcribe-1.0` |
| xAI | `grok` | `grok-4.6`, `grok-voice-think-fast-1.0` |
| Mistral, Cohere, Reka | `mistral`, `cohere`, `reka` | `mistral-small-latest`, `embed-multilingual-v3.0`, `reka-core` |
| Decision models | `typesafe`, `openai-decisions`, `google-gemini-decisions` | `jev-latest`, `gpt-6-luna`, `gemini-decision-1` |
| Gateways and managed deployments | `openrouter`, `amazon-bedrock`, `azure-openai`, `vertex-ai`, and [more](#all-provider-profiles) | Use the gateway model ID, inference profile, or deployment name |
| Local and self-hosted endpoints | `llama-cpp`, `ollama`, `lm-studio`, `vllm`, `openai-compatible`, and [more](#all-provider-profiles) | Use the model ID served by your endpoint |

[See all provider profiles](#all-provider-profiles) · [Connect a provider in your language](#code) · [Try the ticket demo](#demo)

Try Gemini 4 Neon for coding and reasoning. Run the same examples with Carbon
when you want to compare results on harder inputs. Both require paid access in
the Gemini Developer API. Existing Argon apps can keep their model ID there
while Google routes requests to Carbon. [Gemini 4 settings and examples](/typescript/subsystems/ai/#gemini-hydrogen)

For an app’s model picker, use the bundled catalog. It includes model IDs, pricing metadata, supported thinking levels, and service tiers. Dynamic profiles can have empty model lists. Get the available IDs from the deployment or gateway for those profiles.

```typescript
import { axGetSupportedAIModels } from '@ax-llm/ax';

const providers = axGetSupportedAIModels({ type: ['text', 'audio', 'image'] });
const gemini = providers.find(({ name }) => name === 'google-gemini');
console.table(gemini?.models.map(({ name, capabilities }) => ({
  model: name,
  thinking: capabilities.thinkingLevels.join(', '),
  tiers: capabilities.serviceTiers.join(', '),
})));
```

## Media recipes

### Extract fields from an image

Send a JPEG or PNG as an `image` input. The signature can return typed fields alongside a description. This example reads a JPEG and describes the main subject.

```typescript
import { readFileSync } from 'node:fs';
import { AxAIGoogleGeminiModel, ai, ax } from '@ax-llm/ax';

const gemini = ai({
  name: 'google-gemini',
  apiKey: process.env.GOOGLE_API_KEY!,
  config: { model: AxAIGoogleGeminiModel.Gemini4Hydrogen },
});
const inspect = ax('photo:image -> subject:string, description:string');

console.log(await inspect.forward(gemini, {
  photo: { mimeType: 'image/jpeg', data: readFileSync('photo.jpg', 'base64') },
}));
```

### Analyze an MP4 or PDF

Use a `file` field for recorded video or documents. Gemini accepts a short MP4 inline. For a larger clip, upload it with [Google’s Files API](https://aistudio.google.com/docs/video-understanding#upload-video), wait until the upload is active, and pass `{ mimeType: 'video/mp4', fileUri }`. For a PDF, use `application/pdf` and ask a question about the document.

```typescript
import { readFileSync } from 'node:fs';
import { AxAIGoogleGeminiModel, ai, ax } from '@ax-llm/ax';

const gemini = ai({
  name: 'google-gemini',
  apiKey: process.env.GOOGLE_API_KEY!,
  config: { model: AxAIGoogleGeminiModel.Gemini4Hydrogen },
});
const watch = ax('clip:file, question:string -> answer:string');

console.log(await watch.forward(gemini, {
  clip: { mimeType: 'video/mp4', data: readFileSync('clip.mp4', 'base64') },
  question: 'What happens in the clip? Include timestamps for the key events.',
}));
```

Run the [image and video example](/typescript/examples/generation/#gemini-image-and-video-understanding) from an Ax checkout. It uses the bundled JPEG by default. Append the path to an MP4 to analyze your own clip.

```bash
npm run example -- typescript src/examples/typescript/generation/gemini-media.ts
```

### Transcribe recordings and synthesize speech

Use `transcribe()` for speech-to-text and `speak()` for text-to-speech. Pass the transcript to the same signature you use for text input. Use an `audio` input on a direct `ax()` program when the model needs to hear the recording itself.

```typescript
import { readFileSync, writeFileSync } from 'node:fs';
import { ai } from '@ax-llm/ax';

const voice = ai({ name: 'google-gemini', apiKey: process.env.GOOGLE_API_KEY! });
const transcript = await voice.transcribe({
  audio: { data: readFileSync('message.wav', 'base64'), format: 'wav' },
});
const reply = await voice.speak({
  text: `I heard: ${transcript.text}`,
  voice: 'Kore',
});
writeFileSync('reply.wav', Buffer.from(reply.data, 'base64'));
```

See [runnable audio examples](/typescript/examples/audio/) and [audio signatures and voices](/typescript/skills/ax-audio/).

### Realtime voice and live cameras

Ax supports conversational audio through Gemini Live, OpenAI Realtime, and Grok Voice. This Gemini Live turn returns speech and its transcript from a text prompt.

```typescript
import { writeFileSync } from 'node:fs';
import { ai, axAIGoogleGeminiLiveAudioDefaultConfig } from '@ax-llm/ax';

const live = ai({
  name: 'google-gemini',
  apiKey: process.env.GOOGLE_API_KEY!,
  config: axAIGoogleGeminiLiveAudioDefaultConfig(),
});
const reply = await live.chat({
  chatPrompt: [{ role: 'user', content: 'Say hello in one short sentence.' }],
}, { stream: false });
if ('results' in reply) {
  const answer = reply.results[0];
  console.log(answer?.content);
  if (answer?.audio?.data) {
    writeFileSync('reply.pcm', Buffer.from(answer.audio.data, 'base64'));
  }
}
```

The file contains raw 24 kHz mono PCM16 audio.

For occasional camera snapshots, send JPEGs through the image recipe. For an ongoing microphone, camera, or screen-share session, use the [Gemini Live SDK](https://aistudio.google.com/docs/live-api) to stream frames and audio over a persistent connection. Ax’s Gemini Live adapter handles one conversational audio turn per `chat()` call.

### Generate an image

Send a prompt to a model with image output, such as Meta’s Muse Image. Generated images arrive in `results[].images`. You can also send reference images in the chat input for editing.

```typescript
import { AxAIMetaModel, ai } from '@ax-llm/ax';

const muse = ai({
  name: 'meta',
  apiKey: process.env.MODEL_API_KEY!,
  config: { model: AxAIMetaModel.MuseImage10 },
});
const reply = await muse.chat({
  chatPrompt: [{ role: 'user', content: 'A solar sailboat at sunrise' }],
}, { stream: false });
if ('results' in reply) console.log(reply.results[0]?.images?.[0]?.mimeType);
```

## Model controls and deployment

| What you need | How Ax handles it |
| --- | --- |
| Stream typed results and call tools | Iterate over `streamingForward()` for partial fields. Add `fn()` tools and use native structured output on compatible models. [Generation guide](/building-blocks/generation/) |
| Route or fail over between models | Give interchangeable models the same alias. `AxBalancer` can learn latency and failure rates and pick a route within your cost and deadline settings. [Routing and balancing](/typescript/concepts/llms/#routing-and-balancing) |
| Tune reasoning, caching, and inference cost | Set `thinkingTokenBudget` for supported reasoning models, reuse stable context with prompt caching, and use `serviceTier: 'flex'` for latency-tolerant work on supported profiles. [Provider controls](/typescript/subsystems/ai/) |
| Build semantic search | Call `embed({ texts })` on an embedding-capable client and index the vectors. Configure the embedding model separately from the chat model. [Embeddings](/typescript/concepts/llms/#embeddings) |
| Route on measured confidence | Opt in to a decision provider for boolean, class, or rubric outputs. Keep confidence and evidence for review thresholds. [Decision models](/building-blocks/decisions/) |
| Measure usage and latency | Inspect token usage and cost, and export tracing through OpenTelemetry. Compare the same workload across providers. [Telemetry](/typescript/concepts/telemetry/) |

To run a model on your machine, start its server and set `AX_LOCAL_MODEL` to the model ID it exposes. This example connects to llama.cpp on port 8080.

```typescript
import { ai, ax } from '@ax-llm/ax';

const local = ai({
  name: 'llama-cpp',
  apiURL: 'http://localhost:8080/v1',
  config: { model: process.env.AX_LOCAL_MODEL! },
});
const summarize = ax('ticket:string -> summary:string');
console.log(await summarize.forward(local, { ticket: 'Order 481 arrived cracked.' }));
```

## All provider profiles

These are the named deployment profiles from Ax’s provider registry. Check the [deployment profile matrix](/typescript/subsystems/ai/#deployment-profile-matrix) for endpoints, authentication, and capabilities. Use `openai-compatible` with `apiURL` for an unlisted OpenAI-compatible server.

{{< ai-provider-directory >}}

In TypeScript and JavaScript, you can also run a model in the browser using [Chrome Built-in AI](/typescript/subsystems/ai/#common-patterns) (`chrome-ai`) or a host-created WebLLM engine (`webllm`).
