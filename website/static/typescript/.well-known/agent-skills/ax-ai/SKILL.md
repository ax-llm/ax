---
name: ax-ai
description: This skill helps an LLM generate correct AI provider setup and configuration code using @ax-llm/ax. Use when the user asks about ai(), providers, models, routing, adaptive balancing, presets, embeddings, batch audio with ai.transcribe() or ai.speak(), extended thinking, context caching, or mentions OpenAI/Anthropic/Google/Azure/DeepSeek/Baseten/Meta/Mistral/Cohere/Reka/Grok/Typesafe/Jev with @ax-llm/ax.
version: "25.6.16"
---

# AI Provider Codegen Rules (@ax-llm/ax)

Use this skill to generate AI provider setup, configuration, and chat code. Prefer short, modern, copyable patterns. Do not write tutorial prose unless the user explicitly asks for explanation.

## Quick Setup

```typescript
import { ai } from '@ax-llm/ax';

const openai = ai({ name: 'openai', apiKey: 'sk-...' });
const claude = ai({ name: 'anthropic', apiKey: 'sk-ant-...' });
const gemini = ai({ name: 'google-gemini', apiKey: 'AIza...' });
const azure = ai({ name: 'azure-openai', apiKey: 'your-key', resourceName: 'your-resource', deploymentName: 'gpt-5-4-mini' });
const deepseek = ai({ name: 'deepseek', apiKey: 'sk-...' });
const mistral = ai({ name: 'mistral', apiKey: 'your-key' });
const cohere = ai({ name: 'cohere', apiKey: 'your-key' });
const custom = ai({
  name: 'openai-compatible',
  apiKey: process.env.PROVIDER_API_KEY,
  apiURL: 'https://example.com/v1',
  config: { model: 'provider/model-name' },
});
const reka = ai({ name: 'reka', apiKey: 'your-key' });
const grok = ai({ name: 'grok', apiKey: 'your-key' });
```

`name` selects a deployment profile; `config.model` selects a model inside that
deployment. Never infer provider behavior from a model ID. For example,
`name: 'together'` with a `deepseek-ai/...` model uses Together's profile rules,
not DeepSeek's native request shape.

Use `axAIProfiles()` to discover the complete named catalog and
`axGetAIProfile(name)` to inspect endpoint requirements, authentication,
operations, capabilities, model rules, sources, and review dates. Use
`name: 'openai-compatible'` plus `apiURL` for an unlisted custom endpoint;
unknown names are errors.

Profile-only branded classes were removed in the major-version migration. Use
`ai({ name: ... })` for Azure OpenAI, Cohere, DeepSeek, DeepSeek Responses,
Mistral, Reka, and Grok. Retained low-level classes represent genuine
transports/runtimes only; legacy model enum and catalog exports remain usable.

For the hosted OpenAI API, check the
[model shutdown schedule](https://developers.openai.com/api/docs/deprecations)
when pinning a model. The Chat Completions and Responses enums show published
shutdown dates. The TypeScript `axAIOpenAIFastConfig()` preset uses
`gpt-6-luna` with reasoning disabled, so function tools work on Chat Completions.

For Amazon Ergo 1.0 or hosted Grok 4.7, use `amazon-bedrock` (Chat Completions)
or `amazon-bedrock-responses` with a regional Bedrock `/openai/v1` API URL and
`AWS_BEARER_TOKEN_BEDROCK`. Example model IDs are `global.amazon.ergo-1.0` and
`global.xai.grok-4.7`. These HTTP profiles work without the AWS SDK.
For direct xAI, Ax automatically routes current text models such as
`grok-4.7` to `grok-responses` with encrypted reasoning replay; use `grok-chat`
for the legacy Chat Completions protocol. Reka uses the `reka` profile, including
`reka-flash-3` for reasoning and native structured output.

For Amazon Bedrock's OpenAI Chat Completions deployment profile, verified GPT-6
Sol/Luna, GPT-6 Astra, GPT-6.1 Sol, and GPT-5.6 Sol IDs (including geographic
prefixes) support native JSON Schema and mapped thinking budgets. These models
accept the Standard service tier; unsupported Flex/Priority requests fail locally.
Astra and GPT-6.1 Sol require reasoning and reject function tools on this profile.
Sol/Luna and GPT-5.6 Sol require explicit `thinkingTokenBudget: 'none'` (or
`config.reasoningEffort: 'none'`) for function tools. Use `name: 'openai-responses'`
with the same Bedrock base URL when reasoning and tools are both required.
For complex signatures, AxGen uses native schema output by default, so output alone does not
need to disable reasoning. GPT-OSS and unknown-model defaults are unchanged.

## Typesafe / Jev (TypeScript)

Use the [ax-typesafe skill](https://github.com/ax-llm/ax/blob/main/src/ax/skills/ax-typesafe.md)
for Jev question design, rich criteria, native scoring, transport settings, and
hybrid examples. The two interfaces serve different output contracts:

| Need | Interface |
|---|---|
| Required boolean/class/rubric score outputs through Ax signatures | `ai({ name: 'typesafe', apiKey, trueThreshold: 0.9 })` and `ax(...).forward()` |
| Explicit provider request shapes or structured state/criteria | `typesafe({ apiKey }).systemOne({ state, questions })` |

Use `.withEvidence()` on boolean/class fields or `f.score(levels).withEvidence()`
to retain probabilities, native scores, and confidence through normal AxGen
outputs. The string forms use `(evidence)`. See the
[decision evidence guide](references/ax-typesafe.md#decision-evidence-and-reranking) for
result shapes, provenance, and reranking with both Jev and OpenAI Decisions.

Both default to `jev-latest`. Set the adapter's model with `config.model`; set
native defaults with `model`. Native `listModels()` retrieves the provider's
catalog without changing configured Ax model aliases.

Boolean conversion uses `noul >= trueThreshold`; the default is `0.5`, and the
finite threshold must be in `[0, 1]`. It applies to all booleans on that provider
instance, is never sent to the server, and does not affect native probabilities.
Choice preserves the selected label without an automatic confidence cutoff.

Value descriptions from `boolean(true "...", false "...")` and
`class "support, billing"(support "...", billing "...")` become native criteria.
The same annotations render as readable descriptions for conventional providers.
The [signature skill](https://github.com/ax-llm/ax/blob/main/src/ax/skills/ax-signature.md)
covers the string and fluent `.describeValues(...)` forms.

Numeric outputs, including bounded numbers, are unsupported; scoring uses
explicit `score` rubrics in signatures. Freeform text, optional/array/nested outputs, media,
tools, and sampling controls are also unsupported. Ax sends its normal prompt
as state. Use a separate generative program for prose or tools.

Typesafe-only balancers retain schema-required generation. Mixed pools select
Typesafe only when the actual request already contains a supported schema.
Incompatible requests are excluded from fallbacks even with degradation enabled.
Usage and raw adapter answers remain in the existing usage and chat-log APIs.
Python, Java, C++, Go, and Rust also implement these interfaces. Each generated
package includes a Typesafe/Jev skill with its native API syntax.

## Renewable Credentials

Use `credentialProvider` for expiring bearer tokens. The callback runs for each
request attempt and receives `{ profile, operation, method, url }`. Fresh
headers override static authentication headers.

```typescript
const vertex = ai({
  name: 'vertex-ai',
  apiURL: process.env.VERTEX_AI_API_URL!,
  config: { model: 'google/gemma-4-26b-a4b-it-maas' },
  credentialProvider: async ({ operation, url }) => ({
    Authorization: `Bearer ${await tokenSource.fresh({ operation, url })}`,
  }),
});
```

- Authentication-required profiles accept `apiKey` or `credentialProvider`.
- The hook covers chat, stream, embeddings, Responses, transcription, speech,
  and retry attempts. A hook error stops before transport.
- Do not expect an automatic replay after a completed 401 or 403; generation
  requests are not safely idempotent.
- Keep ADC or cloud-SDK dependencies in the host. Ax core only owns the neutral
  callback contract.

Vertex capability rules are model-aware. Documented Gemini MaaS IDs prefer
native schema. The exact `google/gemma-4-26b-a4b-it-maas` rule prefers
`json_object`, excludes native schema, defaults thinking to `max`, writes
`chat_template_kwargs.enable_thinking`, and extracts/replays
`reasoning_content`. Unknown Vertex models remain conservative.

<!-- axir-nonportable:start webllm -->
WebLLM is browser-only and requires a host-created WebLLM engine. The host
loads or reloads models with WebLLM APIs such as `CreateMLCEngine(...)`; Ax
only forwards chat requests to that loaded engine. Do not present WebLLM as a
portable AxIR provider or a server-side default.

```typescript
import { ai, AxAIWebLLMModel } from '@ax-llm/ax';

const engine = await CreateMLCEngine(AxAIWebLLMModel.Llama32_3B_Instruct);
const llm = ai({
  name: 'webllm',
  engine,
  config: {
    model: AxAIWebLLMModel.Llama32_3B_Instruct,
    stream: false,
    supportsFunctions: false,
  },
});
```
<!-- axir-nonportable:end webllm -->

<!-- axir-nonportable:start chrome-ai -->
### Chrome Built-in AI (TypeScript/JavaScript only)

The `chrome-ai` provider calls Chrome's browser `LanguageModel` API and runs
Gemini Nano locally without an API key. It is available only to the
TypeScript/JavaScript package inside Chrome, not to Node.js or the generated
Python, Java, C++, Go, and Rust packages. It has a browser-only AxIR exemption;
do not add it to portable provider catalogs or migration backlogs.

```typescript
import { ai, ax } from '@ax-llm/ax';

const llm = ai({ name: 'chrome-ai' });
const program = ax('question -> answer');
// Call from a user interaction in a supported Chrome browser.
const result = await program.forward(llm, { question: 'What is 2+2?' });
```

The default uses Chrome's sampling settings. Chrome extensions can specify
`temperature` and `topK` together; when only one is supplied, Ax obtains the
other from `LanguageModel.params()`. An incomplete pair without defaults fails
before session creation. Web pages do not support these legacy numeric settings.
Streaming chunks contain successive text and are passed through unchanged.
Ax releases each session on completion, cancellation, or failure. The adapter
supports native JSON Schema output and text conversations, with no tools or
embeddings. For a runnable browser demo, build Ax and open
`src/examples/chrome-ai-chat.html` through a local web server.
<!-- axir-nonportable:end chrome-ai -->

## Model Presets

```typescript
import { ai, AxAIGoogleGeminiModel } from '@ax-llm/ax';

const gemini = ai({
  name: 'google-gemini',
  apiKey: process.env.GOOGLE_APIKEY!,
  config: { model: AxAIGoogleGeminiModel.Gemini38Flash },
  models: [
    { key: 'tiny', model: AxAIGoogleGeminiModel.Gemini35FlashLite, description: 'Fast + cheap', modelConfig: { maxTokens: 1024 } },
    { key: 'simple', model: AxAIGoogleGeminiModel.Gemini38Flash, description: 'Balanced' },
  ],
});

await gemini.chat({ model: 'tiny', chatPrompt: [{ role: 'user', content: 'Hi' }] });
```

`config.model` names the provider's default model. Use preset keys such as
`'tiny'` or `'simple'` in per-call `model` overrides; preset settings belong in
`modelConfig`.

## Model Catalog

Current model choices include GPT-6.3 Astra and GPT-6.1 Terra, Claude Fable 5.2,
Gemini 4 Carbon and Neon, Gemini Helium, DeepSeek Flash, Mistral 5 Nano and
Flash (public preview), Mistral Large 4 and Small 4, Cohere Command A Plus and
Embed v4, Meta Muse Wonder and Ember, Amazon Ergo 1.0, Grok 4.7, and Reka Flash 3.
Use the provider model enums or catalog helpers to obtain exact IDs and metadata.


```typescript
import { axGetSupportedAIModels } from '@ax-llm/ax';

const providers = axGetSupportedAIModels();
const openai = providers.find((provider) => provider.name === 'openai');
console.log(openai?.models[0]?.promptTokenCostPer1M);
console.log(openai?.capabilities.serviceTiers);

const reasoningModel = openai?.models.find(
  (model) => model.capabilities.thinkingLevels.includes('high')
);
console.log(reasoningModel?.capabilities.thinkingLevels);

const textProviders = axGetSupportedAIModels({ type: 'text' });
const embeddingProviders = axGetSupportedAIModels({ type: 'embeddings' });
```

Use `axGetSupportedAIModels()` to build provider/model selectors before creating an `ai(...)` instance. It returns bundled static metadata: provider names, display names, default models, raw `AxModelInfo` pricing/details, model type (`'text'`, `'embeddings'`, `'code'`, `'audio'`, or `'image'`), operation availability, provider-training data use, and normalized capabilities for thinking, thoughts, structured outputs, audio, image output, temperature, top-p, portable thinking levels, and verified service tiers. Provider capabilities describe the default deployment profile; each static model also carries its resolved `capabilities.thinkingLevels` and `capabilities.serviceTiers`. Portable thinking levels can collapse onto the same provider-native value. `serviceTiers` lists verified explicit tiers; `serviceTier: 'auto'` remains available as the provider-delegated policy.

Provider groups and models are sorted cheapest to most expensive based on bundled input + output token pricing; unpriced models sort last. Dynamic profiles remain useful even when `models` is empty because their provider-level capability metadata is still returned.

Filter with `{ type: 'all' | 'text' | 'embeddings' | 'code' | 'audio' | 'image' }` or an array of those values. The `'text'` filter includes code-capable models; use `'code'` to show only code-first models.

Dynamic providers such as Azure OpenAI deployments are marked with `isDynamic: true` and may have an empty or static-limited model list.

The same AxIR-backed catalog is public in every generated package: Python
`get_supported_ai_models()`, Java `Ax.getSupportedAIModels()`, C++
`get_supported_ai_models()`, Go `GetSupportedAIModels(...)`, and Rust
`get_supported_ai_models()` (with `get_supported_ai_models_with_options(...)`
for filters). It includes the named OpenAI-compatible profiles accepted by
`ai(...)`, including `azure-openai`, `openrouter`, `together`, `fireworks`, and
the explicit `openai-compatible` fallback. These entries are usually dynamic,
so inspect provider-level `capabilities` even when `models` is empty.

## Portable Inference Service Tiers

Use the shared `serviceTier` option with `auto`, `standard`, `flex`, or
`priority`. Set it per call, as an instance option, or on a model-key preset;
the narrower setting wins. `auto` delegates to the provider and is omitted
when that provider has no explicit auto value. Ax rejects unsupported explicit
tiers before transport.

```typescript
import { ai, AxAIGoogleGeminiModel } from '@ax-llm/ax';

const gemini = ai({
  name: 'google-gemini',
  apiKey: process.env.GOOGLE_APIKEY!,
  config: { model: AxAIGoogleGeminiModel.Gemini35Flash },
});

const response = await gemini.chat(
  { chatPrompt: [{ role: 'user', content: 'Run this when capacity is free.' }] },
  { serviceTier: 'flex' },
);
```

Inspect `ai.getFeatures(model).serviceTiers` for the verified tiers on a named
profile or exact model. Named OpenAI, Gemini, Azure, Bedrock, Mistral, Groq,
OpenRouter, DeepInfra, Cerebras, Grok, Databricks, and Fireworks profiles map
the portable value to their provider dialect. Exact `modelInfo.supported`
metadata can opt a conservative custom deployment into a tier.

The applied provider value is normalized into
`response.modelUsage.tokens.serviceTier`; aliases such as `default`,
`on_demand`, and `performance` become `standard` or `priority`. Add
`serviceTierPricing.flex` or `.priority` to `AxModelInfo` when tier pricing
differs, and cost estimates will use the tier that actually served the request.
Gemini service tiers remain GenerateContent-only: Vertex AI and Gemini Live
reject explicit tiers. Anthropic `speed: 'fast'` remains a separate API.

## Routing And Balancing

Choose the primitive by responsibility:

- `AxMultiServiceRouter` combines model lists and dispatches the model key the caller already selected. It does not select a model.
- `AxProviderRouter` selects a provider by request capability and may degrade unsupported media through configured processors. When the selected provider supports images natively, each image remains an image object with its payload, MIME type, detail level, cache and optimization hints, alt text, and ordering with surrounding text intact.
- `AxBalancer` without a strategy orders equivalent services once with a comparator, retries transient provider failures, and fails over in that order.
- `AxBalancer` with `strategy.type: 'adaptive'` selects among services exposing the same logical model aliases using learned provider reliability, successful latency, and estimated cost.

In TypeScript, `capabilities.requiresAudioOutput` or
`modelConfig.audio.output.enabled` requires a service with
`media.audio.output.supported`. Audio input and output are separate requirements.
Balancer output formats come only from children that support output; compatibility
reports count requested input and output independently.
Generated provider routers expose the same independent counts through
`get_compatibility_report` (Python, C++, Rust), `GetCompatibilityReport` (Go),
and `getCompatibilityReport` (Java). Reports include ranked provider names,
scores, missing/supported capabilities, and a summary for request-compatible
providers.

Adaptive balancing is operational routing, not semantic prompt-to-model routing. Every provider model behind an alias must be an acceptable substitute for that application. Keep quality evaluation and content-aware model selection outside the balancer.

```typescript
import { AxBalancer, AxInMemoryBalancerStatsStore } from '@ax-llm/ax';

const statsStore = new AxInMemoryBalancerStatsStore();
const routeKeys = new Map<string, string>([
  [openai.getId(), 'openai-primary'],
  [anthropic.getId(), 'anthropic-primary'],
]);

const llm = AxBalancer.create([openai, anthropic] as const, {
  strategy: {
    type: 'adaptive',
    deadlineMs: 6_000,
    badOutcomeCost: 0.02,
    expectedTokens: { promptTokens: 1_200, completionTokens: 300 },
    namespace: 'support-v1',
    routeKey: (service) => {
      const key = routeKeys.get(service.getId());
      if (!key) throw new Error('Missing stable route key.');
      return key;
    },
    slice: ({ options }) =>
      options?.customLabels?.workflow ?? 'default-workflow',
    statsStore,
    onRoutingEvent: (event) => telemetry.emit('llm.route', event),
  },
});
```

The score is estimated request cost plus `badOutcomeCost` times the probability of provider failure or missing `deadlineMs`. `badOutcomeCost` and estimated cost must use the same currency or unit. By default, cost uses `expectedTokens`, the route's concrete model mapping, and `getEstimatedCost()`; missing catalog pricing contributes zero, while `estimateCost` can supply application pricing. Failures use an EWMA; successful latency is modeled in log space with a Normal-Inverse-Gamma posterior, and Thompson sampling supplies the deadline risk. Capability filtering still runs before ranking.

Rules:

- Reuse the in-memory store across balancers in one process. For multiple processes, implement `AxBalancerStatsStore` with Redis or an application database; its `observe()` operation must be atomic.
- A custom store requires stable, unique `routeKey` values. Stats are partitioned by `namespace`, `slice`, logical model, and route.
- `statsStore` is decision state. `onRoutingEvent` is best-effort telemetry and must not be used as the authoritative routing state.
- Routing events contain scores, route metadata, and sanitized failure categories, never prompts, responses, or raw provider errors.
- Adaptive mode attempts each candidate once. Provider-client retries remain controlled by `AxAIServiceOptions.retry`.
- Streaming can fail over before the first emitted chunk. A mid-stream transient failure is learned but cannot be replayed after partial output; caller cancellation is not recorded.
- Adaptive selection applies to chat. Embedding, transcription, and speech keep existing balancer behavior.

See the [adaptive balancer example](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/typescript/generation/adaptive-balancer.ts) for complete provider setup.

## Generated Runtime Cancellation

Generated Python, Java, C++, and Rust packages expose a reusable `AxCancellationToken`; Go keeps its idiomatic `context.Context` API. Pass the token/context to chat, streaming, embeddings, transcription, speech, or `AxGen`/`AxAgent`/`AxFlow` forwarding. The same cancellation propagates through provider routers, multi-service routing, balancers, retries, and cancellation-aware custom transports.

Cancellation is thread-safe, one-shot, and first-reason-wins. It stops before a new transport attempt, wakes retry backoff, and terminates an active stream at the next blocking-I/O boundary. The surfaced error is always the non-retryable `AxAIServiceAbortedError`, so routers and balancers must not retry or fail over. Existing methods remain available; use the added cancellation variants/options when cancellation is needed. Realtime WebSocket turns retain their separate lifecycle.

## Chat

```typescript
const res = await llm.chat({
  chatPrompt: [
    { role: 'system', content: 'You are concise.' },
    { role: 'user', content: 'Write a haiku about the ocean.' },
  ],
});
if (!('results' in res)) throw new Error('Expected a non-streaming chat response');
console.log(res.results[0]?.content);
```

## Meta Muse

Use `meta` for the Responses API (the recommended default), `meta-chat` for
Chat Completions, or `meta-messages` for Anthropic-compatible Messages. All
three use `MODEL_API_KEY`; `muse-spark-1.3` is the default model.

```typescript
import { ai, AxAIMetaModel } from '@ax-llm/ax';

const muse = ai({
  name: 'meta',
  apiKey: process.env.MODEL_API_KEY!,
  config: { model: AxAIMetaModel.MuseSpark13 },
});

const result = await muse.chat({
  chatPrompt: [{ role: 'user', content: 'Summarize the attached brief.' }],
});
```

`thinkingTokenBudget: 'highest'` maps to Meta `xhigh`; `none` is rejected.
Responses reasoning IDs, summaries, encrypted content, and message phases
are retained in Ax chat memory so stateless multi-turn replay works.
Streaming Ax programs also retain the final-answer phase. Responses failure
events raise errors; token-limited streams are not accepted as completed
program output.
Generated Responses clients retain parallel tool calls and their provider call
IDs, and completion events do not repeat text or arguments already streamed.
Assistant turns containing only generated images or encrypted reasoning can
be replayed without adding placeholder text.

All three Spark profiles support function-based structured output. When Ax
selects its internal `__axOutput` tool, the profiles require that sole tool
using the protocol's unnamed required choice. Explicit caller-named choices
remain unsupported, including a caller naming `__axOutput` directly.

Use `muse-image-1.0` through the same `chat()` method. Text and reference images
belong in normal chat content, and generated images arrive in
`result.results[0].images`. Muse Image rejects ordinary function tools. Use
`transcribe()` for Muse Voice batch audio and streaming `chat()` with PCM16 for
realtime transcription; Ax adds no Meta-specific service methods.

Muse Glimmer is self-hosted. Point Ax's `vllm`, `llama-cpp`, `ollama`, or
`lm-studio` profile at the server you operate. Ax does not download, serve, or
manage Glimmer weights.

## Batch Audio

Use `ai.transcribe(...)` for batch speech-to-text and `ai.speak(...)` for batch text-to-speech. These are separate from conversational `.chat()` audio config.

```typescript
const transcript = await llm.transcribe({
  audio: { data: base64Wav, format: 'wav' },
  model: 'gpt-transcribe',
  language: 'en',
});

const speech = await llm.speak({
  text: transcript.text,
  voice: 'alloy',
});

console.log(transcript.text);
console.log(speech.data);
```

Gemini's defaults are `gemini-3.8-flash-tts` for `speak()` and the dedicated
`gemini-3.5-transcribe` model for `transcribe()`. Gemini takes no output
format, so the returned mime type sets the label: 3.8 TTS returns WAV, while
earlier TTS models return raw 24 kHz PCM, reported as `pcm16` with its
`sampleRate` and `channels`.

```typescript
const gemini = ai({ name: 'google-gemini', apiKey: process.env.GOOGLE_APIKEY! });
const speech = await gemini.speak({ text: 'Hello from Ax.', voice: 'Kore' });
const heard = await gemini.transcribe({
  audio: { data: speech.data, format: speech.format },
});
```

Providers without the requested audio endpoint throw `AxMediaNotSupportedError`. Use `speech` forward options for signature audio artifacts and `modelConfig.audio` for conversational chat audio.

## Common Options

- `stream` (boolean): enable SSE; true by default
- `thinkingTokenBudget`: `'minimal'` | `'low'` | `'medium'` | `'high'` | `'highest'` | `'none'`
- `showThoughts`: include thoughts in output
- `functionCallMode`: `'auto'` | `'native'` | `'prompt'`
- `debug`, `logger`, `tracer`, `rateLimiter`, `timeout`
- `timeout`, `fetch` and `corsProxy` given to one `chat()` or `embed()` call override the service's own
- `timeout` is in milliseconds and bounds the wait for the response headers: a request whose response has not started in time fails with `AxAIServiceTimeoutError`, and a stream that has started runs on

An OpenAI-compatible provider can send an `{"error": ...}` frame inside a
Chat Completions stream that started with HTTP 200. TypeScript and the generated
SDKs use the same classification for these frames. A known code takes precedence
over the error type, and numeric codes can supply the HTTP status directly.
Failures surface as `AxAIServiceStatusError`, `AxTokenLimitError`,
`AxAIServiceAuthenticationError`, or `AxAIServiceResponseError` when the
provider sends an unrecognized error. The generated SDKs retain the provider's
`error` object in the native response payload. In TypeScript, a status error
keeps it at `error.responseBody.responseBody.error`.

A first-frame status listed in `retry.retryableStatusCodes` can reopen the
stream while retry attempts remain. Once content has been delivered, a later
error goes to the caller with its classified type and status.

## Sampling Parameters

Each provider starts from its own defaults: `temperature: 0` for OpenAI Chat,
Anthropic and Gemini, and `temperature: 0.7` with `topP: 1` for
`openai-responses`. Model info lists the sampling parameters a model rejects
(`notSupported`: `temperature`, `topP`, `topK`, `presencePenalty`,
`frequencyPenalty`):

- A provider default for such a parameter is never sent.
- An explicit value is sent when the model accepts it for that request, and
  otherwise dropped with a one-time `console.warn` naming the setting and the
  model. Explicit values come from the AI's `config`, a model key's
  `modelConfig`, or the request's `modelConfig`.
- Models whose info sets `supported.temperatureOne` still take an explicit
  `temperature: 1`: every OpenAI model below, and the Anthropic models that
  deprecated sampling.
- GPT-5.1 to 5.4 take sampling while they don't reason, which is their
  default. GPT-5.5 and 5.6 take it only with reasoning effort `none`
  (`thinkingTokenBudget: 'none'`, or `reasoningEffort: 'none'` in the
  config). gpt-5, gpt-5-mini, gpt-5-nano and the o-series never take it; the
  o-series still get `maxTokens` and `n`.
- A profile without model info (`azure-openai`, `openai-compatible`, ...)
  uses OpenAI's info for an exact o-series model name.
- Anthropic: Opus 4.7 and later, Opus 5, Fable 5 and Sonnet 5 deprecated
  sampling, so they take only `temperature: 1` (no `topP` or `topK`). The
  other Claude models take every value with thinking off; while thinking,
  only `temperature: 1`, `topP` of 0.95 or above, and no `topK`. They reject
  `temperature` and `topP` together (`notSupported.temperatureWithTopP`): an
  explicit `topP` goes alone in place of the default temperature, and an
  explicit `temperature` wins over it with a warning. The default
  `temperature: 0` is sent only without thinking, as before. Claude on Vertex
  keeps that older rule for explicit values too, and warns about a drop.
- Gemini: the server-managed Flash models ignore `temperature`, `topP` and
  `topK`; the Gemini API rejects `presencePenalty` and `frequencyPenalty`.
  Gemini 3 returns one candidate, so `n` above 1 is dropped (AxGen then gets
  one sample), and Ax raises a temperature below 1 to 1, as Google recommends,
  with a one-time warning for an explicit value. Vertex keeps its request
  shape; `presencePenalty` is never sent to Gemini and is warned about.

```typescript
import { ai, AxAIOpenAIModel } from '@ax-llm/ax';

const llm = ai({ name: 'openai', apiKey, config: { model: AxAIOpenAIModel.GPT6Luna } });
// GPT-6 Luna takes temperature with reasoning off, so this one is sent.
await gen.forward(llm, values, {
  thinkingTokenBudget: 'none',
  modelConfig: { temperature: 0.2 },
});
```

A profile without a base URL of its own (`openai-compatible`, `databricks`,
`amazon-bedrock`, `vertex-ai`, ...) needs `apiURL`: `ai(...)` throws
`<Name> requires apiURL` without it.

## Global Runtime Defaults

Use `axGlobals` when the app wants one live default for AI requests, generator runs, flows, or metrics:

```typescript
import { ai, axGlobals, axCreateDefaultColorLogger } from '@ax-llm/ax';
import { metrics, trace } from '@opentelemetry/api';

axGlobals.rateLimiter = async (next, info) => next();
axGlobals.tracer = trace.getTracer('my-app');
axGlobals.meter = metrics.getMeter('my-app');
axGlobals.debug = true;
axGlobals.logger = axCreateDefaultColorLogger();
axGlobals.customLabels = { service: 'api' };
axGlobals.onUsage = (event) => usageQueue.enqueue(event);

const llm = ai({ name: 'openai', apiKey: process.env.OPENAI_APIKEY! });
```

Rules:

- `axGlobals.rateLimiter`, `tracer`, `meter`, `logger`, `debug`, `abortSignal`, and `customLabels` are live runtime defaults; each operation snapshots them at its start, even if the AI instance already exists.
- Precedence is: per-call options, then explicit AI/service options, then current `axGlobals`, then built-in defaults.
- The limiter receives `next` plus operation, provider, model, streaming state, and previous service usage. It wraps chat and embedding provider execution, including streaming and retries; its errors propagate. It may delay, reject, skip, or invoke `next` multiple times.
- Tracer, meter, and usage-observer failures are fail-open. Limiter failures are fail-closed.
- Runtime-hook telemetry contains metadata and usage only, never prompts, outputs, tool arguments, or tool results.
- External meter instruments are independent of balancer-local `getMetrics()` snapshots. Adapt `AxMeter` to OpenTelemetry at the application boundary; generated packages do not require an OpenTelemetry dependency.
- `customLabels` merge from globals to service to call options; later sources override earlier keys.
- `abortSignal` values are merged, so either a global shutdown signal or a local request signal can cancel the request.
- `axGlobals.onUsage` receives one immutable normalized event for each completed chat or embedding call that reports token usage. A fully consumed stream emits once.
- Usage observers are best-effort and fail-open. Ax does not await them; synchronously enqueue events and persist or aggregate them out of band.

### Global execution guard

Register `axGlobals.beforeExecution` once at application startup to enforce a policy across TypeScript generators, agents, flows, and the standard AI service methods. Ax awaits the guard before executing the operation. Return `false`, throw, or reject to stop it with `AxExecutionDeniedError`. If the guard throws or rejects, the error is available as `cause`.

```typescript
axGlobals.beforeExecution = async ({ operation, context }) => {
  if (operation === 'chat' || operation === 'embed') {
    return await accountPolicy.allowsModelCalls(context.tenantId, context.userId);
  }
};
```

- The guard receives the merged `usageContext` as `context`. When the caller supplies no attribution the context is empty, so the policy can decide whether to allow anonymous calls.
- Check `gen`, `agent`, or `flow` to deny a run before it reads a cached result or runs a tool. Nested runs and model operations have their own checks. To count model calls, filter by `chat` or `embed`.
- `chat` and `embed` include the resolved provider and model. Streaming chat is checked before opening the stream, and native chat sessions check each response request. The guard also covers standard `speak` and `transcribe` methods.
- The guard receives metadata only. Read tenant and user IDs from your authenticated server context when setting `usageContext`. `onUsage` continues to report provider usage after execution.

The generated SDKs register the same policy with `set_before_execution` in
Python, C++, and Rust, `SetBeforeExecution` in Go, and
`AxGlobals.setBeforeExecution` in Java. In each SDK, denying the check stops the
operation before it opens a provider request. Use the SDK's usual option for
clearing a process-wide hook when tests share a process.

Clear process-wide hooks during shutdown or test teardown:

```typescript
axGlobals.rateLimiter = undefined;
axGlobals.beforeExecution = undefined;
axGlobals.tracer = undefined;
axGlobals.meter = undefined;
```

Use `usageContext` for multi-tenant and request attribution:

```typescript
const llm = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY!,
  options: {
    usageContext: {
      tenantId: 'tenant-42',
      feature: 'support-chat',
      attributes: { environment: 'production' },
    },
  },
});

await llm.chat(request, {
  usageContext: {
    userId: user.id,
    requestId: requestId,
    runId: runId,
  },
});
```

Per-call context overrides service defaults, while `attributes` are shallow-merged. Events include normalized tokens, provider/model, available session and remote IDs, and a streaming flag. They do not estimate currency cost; calculate that downstream against a versioned pricing table.

## DeepSeek Notes

```typescript
import { ai, AxAIDeepSeekModel } from '@ax-llm/ax';

const deepseek = ai({
  name: 'deepseek',
  apiKey: process.env.DEEPSEEK_APIKEY!,
  config: { model: AxAIDeepSeekModel.DeepSeekFlash },
});
```

DeepSeek's current API models are `deepseek-flash` (DeepSeek-V4.1-Flash, the
default; text and image input) and `deepseek-v4-pro`. DeepSeek retired V4-Flash
on 2026-09-10 and serves `deepseek-v4-flash` requests with V4.1-Flash, so that
id still works but is deprecated in Ax.
Legacy model enum/catalog values remain available for source compatibility, but
profile rules are applied only to model IDs verified for the selected deployment.

DeepSeek V4 supports thinking mode. When `thinkingTokenBudget` is omitted, Ax
selects its logical `max` level and sends `thinking: { type: "enabled" }` with
`reasoning_effort: "max"`. Set `thinkingTokenBudget: "none"` explicitly to
disable it. DeepSeek's API exposes `low`, `medium`, `high`, and `max`:
Ax maps `minimal` and `low` to `low`, preserves `medium`, maps `high` to `high`,
and maps `highest` to `max`. DeepSeek V4
thinking models support tools, but reject the `tool_choice` request parameter,
so Ax omits auto and Ax-generated `__axOutput` tool choices for `deepseek-flash`,
`deepseek-v4-pro`, `deepseek-v4-flash`, and `deepseek-reasoner` while still sending tool
definitions. An explicitly forced caller tool choice fails before the request.
DeepSeek does not support native JSON
schema structured outputs. Ax therefore uses validated `json_object` for a
single required `string` or `code` output, including an AxAgent actor's
`javascriptCode` field, without exposing a provider tool. Richer structured
outputs use the synthetic `__axOutput` function when function calling is
available, or validated `json_object` when it is not.

DeepSeek Chat returns thinking traces as `reasoning_content`. During a tool
loop, Ax preserves that field on the assistant tool-call message and sends it
back on the following request together with non-null `content` and the original
tool calls. This compatibility mode is declared by the DeepSeek deployment profile;
the official OpenAI Chat adapter does not emit or expose `reasoning_content`.

The same logical default is declared independently for verified DeepSeek V4
rules in the Together, Fireworks, and OpenRouter profiles, then mapped to each
deployment's own request dialect. A custom `openai-compatible` endpoint never
inherits it from a DeepSeek-looking model ID.

Other verified deployment rules follow the same policy. Grok 4.6 maps logical
`max` to `xhigh`, while Grok 4.5 and 4.3 map it to `high`. Groq GPT-OSS and
Cerebras GPT-OSS map it to `high`; Groq Qwen 3.6 maps it to its documented
reasoning-enabled `default`; Cerebras Gemma 4 and DeepInfra DeepSeek R1 map it
to `high`. An explicit `none` is sent only for model/deployment combinations
that document disabling reasoning. Grok 4.6/4.5 and GPT-OSS on Groq or Cerebras
reject `none` before network I/O because those APIs do not support disabling
reasoning for those models.

Hugging Face Router remains conservative: routing policies such as `:fastest`
may choose a different inference provider without changing the base model ID,
so Ax does not attach one provider's reasoning contract to that dynamic route.

## Baseten Notes

```typescript
import { ai } from '@ax-llm/ax';

const baseten = ai({
  name: 'baseten',
  apiKey: process.env.BASETEN_API_KEY!,
  config: { model: 'deepseek-ai/DeepSeek-V4.1-Flash-1017' },
  options: { promptCacheKey: hashedConversationId },
});
```

The `baseten` profile targets Baseten Model APIs (chat only). Pass the exact
model ID; prices and context windows for the models Ax knows are in
`axGetSupportedAIModels()`.

- Output is capped at 40,000 tokens unless the call or `config.maxTokens` sets a
  cap, because Baseten's own default is 4,096. The cap is sent as `max_tokens`.
- `thinkingTokenBudget` maps to the nearest effort each known model accepts, and
  ties go up. GLM 5.2 accepts only `none`, `high`, and `max`, so `minimal` turns
  its thinking off. With no budget set, no effort is sent. On a model Ax has no
  rule for, a budget throws.
- `promptCacheKey` is sent as the `x-session-affinity` header on every chat
  request, so a conversation reaches the replica that holds its cache. It is
  URL-encoded, not hashed, so hash an identifier you would not want to share.
  `sessionId` is never sent. Baseten caches prefixes on its own; `contextCache`
  is not supported here and throws.
- Reasoning comes back as `thought`. Only DeepSeek V4.1 Flash
  (`deepseek-ai/DeepSeek-V4.1-Flash-1017` and
  `deepseek-ai/DeepSeek-V4.1-Flash-1214`) is sent its own past reasoning.
- The same models are the ones that see images returned by tools. See
  [Images in tool results](#images-in-tool-results).

## Extended Thinking

```typescript
import { ai, AxAIAnthropicModel } from '@ax-llm/ax';

const claude = ai({
  name: 'anthropic',
  apiKey: process.env.ANTHROPIC_APIKEY!,
  config: { model: AxAIAnthropicModel.Claude55Opus },
});

const res = await claude.chat(
  { chatPrompt: [{ role: 'user', content: 'Solve step by step...' }] },
  { thinkingTokenBudget: 'medium', showThoughts: true },
);
if (!('results' in res)) throw new Error('Expected a non-streaming chat response');
console.log(res.results[0]?.thought);
console.log(res.results[0]?.content);
```

### Images in tool results

OpenAI's Chat Completions API takes only text in a `tool` message, so on
OpenAI-compatible providers an image returned by a tool becomes its `altText`, or
a one-line placeholder. The model runs without seeing it and nothing errors.

A profile opts in with the `toolResultImages: 'tool-message'` request rule, which
sends the image as an `image_url` part of the `tool` message. It is on for
DeepSeek V4.1 Flash on `baseten`. A tool result without an image is sent as the
same string either way. Baseten limits a request to 16 MB of JSON and 256 images.

### Multimodal Gemini tool results

Tool responses can include inline images, audio, and files with their MIME types.
Gemini 3 and newer receive those attachments in the function response, with a
reference from the structured result to each attachment. Gemini 2.x receives
media as adjacent content parts.

### Gemini 4

Use `name: 'google-gemini'` with one of the `AxAIGoogleGeminiModel` values
`Gemini4Hydrogen`, `Gemini4Neon`, and `Gemini4Carbon`. The deprecated
`Gemini4Argon` value keeps the original model ID for existing integrations.
Google routes existing Developer API Argon requests to Carbon. New Developer
API projects use Carbon. [Google's Argon notice](https://aistudio.google.com/docs/models/gemini-4-argon)

The models accept multimodal input and support structured output, tools, and
streaming. For `thinkingTokenBudget`, use `low`, `medium`, `high`, or
`highest`. `highest` selects `xhigh` on Hydrogen and Neon, and `high` on
Carbon and Argon. The same limit applies to `config.thinking.thinkingLevel`.
`none` and `minimal` map to `low`. `none` also hides returned thoughts.
Omit the setting to use Google's default of `high` for Hydrogen and Neon, or
`medium` for Carbon and Argon. Numeric budgets fail locally.

`maxTokens` can accompany a thinking level. Ax supports up to 65,536 output
tokens in one response, with a 32,768-token limit for non-streaming Carbon and
Argon on Vertex. The 1,048,576-token context includes input and output. Ax omits
sampling controls, penalties, and multiple candidates. Google handles implicit
caching. Explicit `contextCache` is unsupported. The model catalog includes
Standard, Flex, Priority, and cached-input rates.

Run `npm run tsx src/examples/typescript/generation/gemini-neon.ts` with a paid
`GOOGLE_APIKEY` or `GOOGLE_API_KEY`. Set `AX_GEMINI_MODEL=gemini-4-carbon` to
run the same prompt on Carbon. The Python, Java, C++, Go, and Rust generation
directories have equivalent examples. Their request shapes use
`thinking_token_budget` and `model_config.max_tokens`.

### Budget Levels

| Level | Anthropic (tokens) | Gemini 2.5 (tokens) | Gemini 3 level |
|---|---|---|---|
| `'none'` | disabled; lowest effort where thinking is always on | 0 on Flash/Lite; minimum on Pro | lowest supported, thoughts hidden |
| `'minimal'` | 1,024 | 200 | `minimal`, or `low` when `minimal` is unsupported |
| `'low'` | 5,000 | 800 | `low` |
| `'medium'` | 10,000 | 5,000 | `medium`, or the nearest image/legacy level |
| `'high'` | 20,000 | 10,000 | `high` |
| `'highest'` | 32,000 | 24,500 | `high` |

Gemini 3 uses `thinkingLevel`; Gemini 2.5 and older models use numeric
`thinkingBudget`. Ax selects the wire field after resolving a named model
preset to its real model. Gemini 3.8 Flash, Gemini 3.7 Flash, and Gemini 3.1 Pro
clamp `minimal` to `low`; image and legacy Gemini 3 models clamp to their
documented two-level sets. Numeric Gemini 3 budgets fail locally. `none` always hides returned
thoughts, even when the model must still perform its minimum amount of thinking.
Gemini 3.8 Live accepts no thinking settings, so Ax sends none. Gemini 3.8 Live
Extended Thinking requires a level: Ax sends `medium` when none is requested and
clamps `minimal` to `low`.

The native `google-gemini` deployment profile and its aliases use these Gemini
rules, including when configured for Vertex with `projectId` and `region`. The
separate OpenAI-compatible `vertex-ai` profile keeps its own request rules and
does not inherit native Gemini fields from a Gemini-looking model ID.

For GPT-5.6 and GPT-6 (Astra, Sol, Luna, GPT-6.1 Sol), these map to `none`,
`low`, `low`, `medium`, `high`, and a top rung that depends on the API surface: `xhigh` on
Chat Completions, which rejects `max`, and `max` on the Responses API, which is
the only place it is served. These models default an omitted effort to
`medium`, so `none` is sent explicitly; GPT-6 Astra and GPT-6.1 Sol refuse
`none` and Ax throws.
Earlier OpenAI models retain their existing mapping.

### Anthropic document citations

Use a `document` chat part with `source`, optional `title` and `context`, and
`citations: { enabled: true }`. The same value without `type` works in an AxGen
`file` input or `f.file()` field. Source forms are:

- `{ type: 'text', data: 'plain text' }`
- `{ type: 'base64', mediaType: 'application/pdf', data: 'base64 PDF' }`
- `{ type: 'url', url: 'https://example.com/source.pdf' }`
- `{ type: 'file', fileId: 'uploaded file id' }` (first-party Files API)
- `{ type: 'content', content: [{ type: 'text', text: 'one citable block' }] }`

Existing PDF `file` parts also accept `title`, `context`, `citations`, and `cache`.
Enable citations on every document in the request, including earlier messages,
or on none. Native JSON-schema output (`output_config.format`, including
`.useStructured()`) is rejected locally when citations are enabled. Use a text
signature and cite the document in the output field description. Ax does not
silently weaken an explicitly requested structured-output contract.

`response.results[i].textBlocks` preserves each output block's text and citations.
Streaming updates are complete snapshots for the given block `index`; replace
that block rather than appending its snapshot text. Ordinary `result.content`
retains its existing text-delta behavior. Citation source offsets point into the
input document, while a text block identifies the output passage they support.
Document citations have no `url`; inspect `type`, `documentIndex`, `documentTitle`,
`snippet`, and the corresponding character, page, or content-block range.

After `forward()` or `streamingForward()`, use `program.getChatLog()[i].textBlocks`
for output passage associations, scoped to that round trip. Blocks also carry
`resultIndex`. `getUsage()[i].citations` retains a flat source list; document indices
are request-local and must not be treated as global document identifiers.
Routers preserve native document inputs and exclude incompatible providers,
even when media degradation is enabled.

Run `src/examples/typescript/generation/anthropic-document-citations.ts` for
non-streaming and streaming calls. Python, Java, C++, Go, and Rust support the
same sources and validation. Generated chat results use `text_blocks` and their
generation logs use `text_blocks` with `result_index`, plus `usage.citations`.
Read these per-request logs using `get_chat_log()` (Python/C++/Rust),
`getChatLog()` (Java), or `ChatLog` (Go). Citation location fields retain the
camelCase names shown above. Public document citation examples are available
under each language's `generation/` directory.

### Anthropic Model-Specific Behavior

- Opus 5.5, Fable 5.1, Fable 5, Opus 5, Opus 4.8, 4.7, and 4.6 plus Sonnet 5, Sonnet 5.5, and Haiku 5.5:
  adaptive thinking, no manual `budget_tokens`, and no `temperature` / `topP` /
  `topK`. When thoughts are requested, Ax asks Anthropic for summarized
  display; when they are hidden, Ax explicitly requests `display: 'omitted'`.
- Opus 5.5, Fable 5.1, and Fable 5 always think, so `thinkingTokenBudget:
  'none'` sends the lowest effort with thoughts hidden instead of disabling it.
- Opus 5 and Sonnet 5 think by default, so `'none'` sends
  `thinking: { type: 'disabled' }`. Opus 5 only allows that at effort `'high'`
  or below, so Ax rejects `'none'` combined with `'xhigh'` or `'max'`.
- Sonnet 5.5 uses `thinking: { type: 'between_tools' }` for `'none'`,
  allowed at effort `'high'` or below. Its signed between-tool updates are
  retained in `thoughtBlocks` for replay even when display thoughts are hidden.
  Streaming and non-streaming responses preserve both thinking and redacted
  blocks; `showThoughts: false` suppresses the display `thought` field.
  Empty visible text adds no text block during replay. Cache markers attach
  to text or tool-use blocks, never to signed or redacted thinking.
  The generated Python, Go, Java, C++, and Rust clients share these rules,
  including effort validation, native structured output, and signed replay.
- Opus 5.5, Sonnet 5.5, and Fable 5.1 refuse forced tool choice: Ax throws for
  `functionCall: 'required'` or a named function, and structured output uses
  the native `output_config.format` path.
- Haiku 5.5 (`AxAIAnthropicModel.Claude55Haiku`, also on Vertex):
  adaptive thinking defaults to medium effort. `'none'` sends
  `thinking: { type: 'disabled' }`; combining it with `'xhigh'` or `'max'`
  fails locally. Other thinking levels use adaptive thinking with effort.
  Forced tool choice is supported, as are native JSON Schema and function-based
  structured outputs. Empty signed thinking blocks remain available for replay;
  keep history append-only, including later system messages on both APIs.
  The context window is 1M tokens and the output limit is 128K. Per million
  tokens, input/output pricing is $0.10/$0.50 through 100K input tokens and
  $0.50/$2.50 above 100K, counting cached input toward the threshold. Cache
  reads and 5-minute writes use the corresponding tier. These semantics are
  shared with the generated Python, Go, Java, C++, and Rust packages.
- Opus 4.8, Opus 5, Opus 5.5, Sonnet 5.5, Haiku 5.5, Fable 5, and Fable 5.1 keep a later system
  message in place on the first-party API; other models hoist it into the
  system prompt. Sonnet 5.5 and Haiku 5.5 preserve later system messages on Vertex,
  keeping the prefix before signed thinking unchanged.
- Opus 4.5: budget_tokens + effort levels (capped at `'high'`)
- Other thinking models: budget tokens only

Anthropic `modelConfig.effort` can be set directly on a request. Fast mode and
task budgets are Anthropic-only opt-ins; `taskBudget.total` must be at least
20,000 tokens.

```typescript
const res = await claude.chat({
  chatPrompt: [{ role: 'user', content: 'Review this migration plan.' }],
  modelConfig: {
    effort: 'xhigh',
    speed: 'fast',
    taskBudget: { type: 'tokens', total: 64_000 },
  },
});
```

### Custom Thinking Levels

```typescript
const claude = ai({
  name: 'anthropic',
  apiKey: '...',
  config: {
    model: AxAIAnthropicModel.Claude48Opus,
    thinkingTokenBudgetLevels: {
      minimal: 2048,
      low: 8000,
      medium: 16000,
      high: 25000,
      highest: 40000,
    },
    effortLevelMapping: {
      minimal: 'low',
      low: 'medium',
      medium: 'high',
      high: 'high',
      highest: 'max',
    },
  },
});
```

## Embeddings

```typescript
const { embeddings } = await llm.embed({
  texts: ['hello', 'world'],
  embedModel: 'text-embedding-005',
});
```

## Vertex AI Locations

When `projectId` and `region` are set for Google Gemini or Anthropic on Vertex
AI, Ax selects the service hostname from the location automatically:

- `global` uses `aiplatform.googleapis.com`
- `us` and `eu` use the multi-region `.rep.googleapis.com` endpoints
- regional locations such as `us-central1` use
  `{region}-aiplatform.googleapis.com`

Pass the canonical lower-case Vertex location ID. Ax preserves the supplied
value and does not normalize or validate it.

`gemini-embedding-2` is the exception: Vertex serves it only at `global`
through `:embedContent`, so Ax sends its embeddings there whatever `region` is
set. Each request embeds exactly one text (pass several and `embed()` throws,
because Vertex would fuse them into one vector), and no task type is sent even
when `embedType` is configured, since Vertex ignores one for this model. Put
task instructions in the text itself, e.g. `task: search result | query: {content}`. Other embedding models keep the
regional `:predict` endpoint.

Gemini on Vertex defaults to OAuth bearer authentication. For a Google Cloud
API key, set `vertexAuth: 'api-key'` and pass the key as `apiKey` with
`projectId` and `region`. Ax sends it in `x-goog-api-key`. For OAuth in
TypeScript, pass a token callback using `apiKey` or supply headers through
`credentialProvider`.

The generated Python, Java, C++, Go, and Rust clients also accept
`projectId` / `project_id`, `region`, `endpointId` / `endpoint_id`, and
`vertexAuth` / `vertex_auth`. Set `apiKey` / `api_key` to a Google Cloud API
key when opting in. For OAuth, ADC acquisition and refresh remain host-owned.
An explicit `baseUrl` / `base_url` takes precedence in generated clients.

## Context Caching

```typescript
const result = await gen.forward(llm, { code, language }, {
  mem,
  sessionId: 'code-review-session',
  contextCache: {
    ttlSeconds: 3600,
    cacheBreakpoint: 'after-examples',
  },
});
```

Breakpoint values: `'system'` | `'after-functions'` | `'after-examples'`

Provider behavior:

- Google Gemini: explicit caching with cache resource ID and auto TTL refresh;
  failed refreshes recreate or fall back uncached, and rejected Ax-managed
  caches retry once without the cache
- Anthropic: implicit via `cache_control` markers
- Meta Responses and Chat Completions cache automatically and accept an optional
  `promptCacheKey`; Responses also accepts `promptCacheRetention: 'in_memory' |
  '24h'`. Meta Messages has no cache marker or cache-key field, so Ax strips
  generic `cache_control` annotations on that profile.
- OpenAI: explicit `prompt_cache_breakpoint` markers, **GPT-5.6+ only**; GPT-6
  also gets `ttl: '30m'` in `prompt_cache_options`. Earlier families cache
  automatically and predate the parameters, so nothing is sent to them. Only the `openai` provider opts in — Azure OpenAI shares the request
  builder and the same model enum, so a `gpt-5.6-*` deployment sends nothing,
  and `openai-responses` sends breakpoints for GPT-6 only (it does report
  `cacheCreationTokens`, which is provider-wide)

### OpenAI prompt cache keys

GPT-5.6+ needs a key that is stable per conversation to match reliably; it routes
the request to the shard the cache lives on. Set `promptCacheKey`, or let it fall
back to `sessionId`. Keep it under roughly 15 requests/minute per key.

Every OpenAI Responses request sends `prompt_cache_key`, with or without
caching: the `promptCacheKey`, else the `sessionId`, the call's before the
service's. Chat Completions sends it only with GPT-5.6+ caching.

```typescript
const result = await gen.forward(llm, values, {
  mem,
  promptCacheKey: `review:${pullRequestId}`,
  contextCache: {},
});
```

Baseten routes on a header instead of a body field: `promptCacheKey` is sent as
`x-session-affinity` on every chat request, and `sessionId` is not used.

AxGen forwards these provider options after merging program defaults with the
per-call options. Generated language packages preserve the same
`promptCacheKey` / `sessionId` / `contextCache` forwarding contract.

**Markers must not move.** A breakpoint marker is part of its content block, so
marking only "the newest stable message" each turn un-marks what the previous
turn marked, changing the prefix and voiding the entry that turn wrote. Ax marks
by absolute index from the front, which is stable for an append-only
conversation. Anything that rewrites the front of the history — dynamically added
functions changing the system prompt, or `mem.rewindToTag` — costs a cache miss.

**Keep caching on for the whole conversation.** The provider marks all or
nothing, so a turn that omits `contextCache` sends the prompt unmarked and the
next turn rewrites the cache from scratch.

### External Registry (serverless)

```typescript
const accountId = getRequiredAccountId();
const registry: AxContextCacheRegistry = {
  get: async (key) => {
    const value = await redis.get(`context-cache:${accountId}:${key}`);
    return value ? JSON.parse(value) : undefined;
  },
  set: async (key, entry) => {
    const ttl = Math.max(1, Math.ceil((entry.expiresAt - Date.now()) / 1000));
    await redis.set(
      `context-cache:${accountId}:${key}`,
      JSON.stringify(entry),
      { ex: ttl }
    );
  },
};
```

Ax registry keys are content-based and are not account-scoped. Require a stable
tenant/account namespace when cross-account cache sharing is unsafe; do not
silently fall back to a global namespace.

## AWS Bedrock

Use the `amazon-bedrock` profile for Bedrock's OpenAI-compatible Mantle
endpoint. Supply the account/region-specific OpenAI base URL and a Bedrock API
key explicitly:

```typescript
const bedrock = ai({
  name: 'amazon-bedrock',
  apiURL: process.env.BEDROCK_OPENAI_BASE_URL!,
  apiKey: process.env.BEDROCK_API_KEY!,
  config: { model: process.env.BEDROCK_MODEL_ID! },
});
```

To reach OpenAI's GPT models on those endpoints through the `openai` or
`openai-responses` provider, name them with Bedrock's IDs: `openai.gpt-6-sol`
on bedrock-mantle, or a cross-Region inference profile such as
`us.openai.gpt-6-sol` or `global.openai.gpt-6-astra` on bedrock-runtime. Ax
applies the named model's contracts: its built-in model info (so `temperature`
and `top_p` are not sent), the GPT-5.6 and GPT-6 effort ladders, the reasoning
rules of Astra and GPT-6.1 Sol, and, on `openai`, routing the GPT-6 family to
`<apiURL>/responses`. It leaves
off what Bedrock does not serve: prompt-cache breakpoints on Chat Completions
(Bedrock caches these models on the Responses API only) and Astra chat
sessions, since async tools, steering, and reasoning updates are not available
there.

```typescript
const gpt = ai({
  name: 'openai',
  apiURL: 'https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1',
  apiKey: process.env.BEDROCK_API_KEY!,
  config: { model: 'us.openai.gpt-6-astra' as AxAIOpenAIModel },
});
```

The separate AWS package remains available when native AWS SDK authentication,
regional fallback, or non-Mantle Bedrock behavior is required:

```typescript
import { AxAIBedrock, AxAIBedrockModel } from '@ax-llm/ax-ai-aws-bedrock';

const bedrock = new AxAIBedrock({
  region: 'us-east-2',
  fallbackRegions: ['us-west-2'],
  config: { model: AxAIBedrockModel.ClaudeSonnet5 },
});
```

The native client uses Bedrock `Converse` and `ConverseStream`. Claude models
advertise native functions, streaming, image/document input, prompt-cache
breakpoints, and their verified thinking modes. GPT-6 Sol, Luna, Astra, and
GPT-6.1 Sol (`AxAIBedrockModel.Gpt6Sol`, `Gpt6Luna`, `Gpt6Astra`, `Gpt61Sol`)
advertise native
functions, streaming, image input, and reasoning effort. Structured-output and
service-tier support remain model-specific; query `bedrock.getFeatures(model)`
instead of assuming every Bedrock model has the same capabilities. The AWS SDK
remains a dependency of `@ax-llm/ax-ai-aws-bedrock` only and is not pulled into
`@ax-llm/ax`.

Use `contextCache.ttlSeconds` for a 5-minute or supported 1-hour cache point,
and `thinkingTokenBudget` for legacy budget thinking or the corresponding
adaptive-thinking effort on current Claude models:

```typescript
const response = await bedrock.chat(
  {
    chatPrompt: [
      { role: 'system', content: 'Use the supplied policy.', cache: true },
      { role: 'user', content: 'Summarize the policy.' },
    ],
  },
  {
    stream: true,
    contextCache: { ttlSeconds: 3600 },
    thinkingTokenBudget: 'medium',
  }
);
```

On the native Bedrock client, Claude Sonnet 5 and Opus 5.5 always use adaptive
thinking and reject `thinkingTokenBudget: 'none'`; Claude Opus 5 permits
disabling it. On GPT-6, `thinkingTokenBudget` sets the reasoning effort
(`minimal` → `low`, `highest` → `max`, `none` turns reasoning off), except
that Astra and GPT-6.1 Sol reject `'none'` before sending. GPT-6 requests omit `temperature`
and `topP`, which these models do not accept.

## Vercel AI SDK Integration

```typescript
import { generateText } from 'ai';
import { ai } from '@ax-llm/ax';
import { AxAIProvider } from '@ax-llm/ax-ai-sdk-provider';

const axAI = ai({
  name: 'openai',
  apiKey: process.env.OPENAI_APIKEY ?? '',
});
const model = new AxAIProvider(axAI);

const result = await generateText({
  model,
  prompt: 'Hello!',
});
```

## MCP + AxJSRuntime

```typescript
import { AxMCPClient } from '@ax-llm/ax';
import { axCreateMCPStdioTransport } from '@ax-llm/ax-tools';

const transport = axCreateMCPStdioTransport({
  command: 'npx',
  args: ['-y', '@anthropic/mcp-server-filesystem'],
});
const client = new AxMCPClient(transport);
```

For server notifications, call `client.startListening({ signal, onError })` or
attach the client through `AxMCPEventSource`. The event adapter is preferred
for autonomous work because protocol callbacks only enqueue; explicit routes
decide whether to observe, invalidate, resume, or wake.

For signed UCP lifecycle requests, mount
`AxUCPWebhookEventSource.ingest(request)` in application-owned HTTP hosting.
Signature, profile, digest, freshness, and replay verification completes before
the event runtime sees the request.

## Critical Rules

- Use `ai()` factory for all providers.
- Use `axAIProfiles()` as the source of truth for names. Core names include `'openai'`, `'openai-compatible'`, `'openai-responses'`, `'anthropic'`, `'google-gemini'`, `'azure-openai'`, `'deepseek'`, `'meta'`, `'meta-chat'`, `'meta-messages'`, `'mistral'`, `'cohere'`, `'grok'`, routers such as `'together'`, `'openrouter'`, and `'orcarouter'`, hosted inference profiles, and configurable local runtimes.
- Thinking constraints on Anthropic: every adaptive-thinking model omits
  `temperature`, `topP`, and `topK`; older thinking models ignore `temperature` and `topK`, with
  `topP` only sent if >= 0.95.
- `ai({ name: 'amazon-bedrock', apiURL: ... })` targets Bedrock's OpenAI-compatible endpoint. `new AxAIBedrock()` remains the separate AWS-native runtime client and keeps the AWS SDK out of core.
- Vercel AI SDK uses `AxAIProvider` wrapper.

## Examples

Fetch these for full working code:

- [Embeddings](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/embed.ts) — embedding generation
- [Anthropic Thinking](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/anthropic-thinking-function.ts) — extended thinking with functions
- [Anthropic Thinking Separation](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/anthropic-thinking-separation.ts) — thinking separation
- [Anthropic Web Search](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/anthropic-web-search.ts) — Anthropic web search
- [OpenAI Web Search](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/openai-web-search.ts) — OpenAI web search
- [OpenAI Responses](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/openai-responses.ts) — OpenAI responses API
- [o3 Reasoning](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/reasoning-o3-example.ts) — o3 reasoning
- [Gemini Context Cache](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/gemini-context-cache.ts) — Gemini context caching
- [Gemini Files](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/gemini-file-support.ts) — Gemini file handling
- [Grok Live Search](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/grok-live-search.ts) — Grok live search
- [OpenAI-Compatible](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/openai-compatible.ts) — custom OpenAI-compatible base URL
- [Meta Muse](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/meta-muse.ts) — Muse Spark and Muse Image through `chat()`
- [Meta Voice](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/meta-voice-transcribe.ts) — Muse Voice batch transcription
- [Vertex AI Auth](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/vertex-auth-example.ts) — Vertex AI authentication
- [MCP Stdio](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/mcp-client-memory.ts) — MCP stdio transport
- [MCP HTTP](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/mcp-client-pipedream.ts) — MCP HTTP transport
- [Telemetry](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/telemetry.ts) — OpenTelemetry tracing
- [Multi-Modal](https://raw.githubusercontent.com/ax-llm/ax/refs/heads/main/src/examples/multi-modal.ts) — image handling

## Do Not Generate

- Do not use `new AxAIOpenAI(...)` or similar class constructors for standard providers; use `ai()`.
- Do not hardcode provider class names when `ai({ name: ... })` covers the provider.
- Do not mix `thinkingTokenBudget` with explicit `temperature` on Anthropic thinking models.
- Do not confuse the `amazon-bedrock` OpenAI-compatible profile with the separate AWS-native `AxAIBedrock` client.
- Do not invent Meta image, file, model-listing, or response-lifecycle methods. Muse Image uses `chat()`, Voice uses `transcribe()` or realtime `chat()`, and inline data/URLs use normal chat content.
- Do not omit `resourceName` and `deploymentName` for Azure OpenAI.

## GPT-6 Astra and automatic sessions (TypeScript)

Select `ai({ name: 'openai', config: { model: AxAIOpenAIModel.GPT6Astra }, apiKey })`.
Import `ai` and `AxAIOpenAIModel` from `@ax-llm/ax`. Ax automatically routes
Astra through Responses. Existing defaults are unchanged.
Use `thinkingTokenBudget: 'low'` and `serviceTier: 'standard'`. Astra requires
reasoning; `minimal` maps to `low` and `none` throws. Unsupported sampling and
log-probability options are removed. EU residency does not support priority processing.

GPT-6 Sol (`AxAIOpenAIModel.GPT6Sol`) and Luna (`AxAIOpenAIModel.GPT6Luna`) also
route through Responses, since Chat Completions refuses their function tools
while they reason. Unlike Astra they accept `thinkingTokenBudget: 'none'`, and
chat sessions and `configuration_update` remain Astra-only. OpenAI reports a
GPT-6 priority request's served tier as `fast`; Ax records it as `priority`.

GPT-6.1 Sol (`AxAIOpenAIModel.GPT61Sol`) is a GPT-6 family member: it routes
through Responses, caches at breakpoints with `ttl: '30m'`, and drops sampling
and log-probability options while reasoning. Like Astra it cannot disable
reasoning, so `thinkingTokenBudget: 'none'` throws and Chat Completions refuses
its function tools at every effort. Ax does not yet expose chat sessions or
`configuration_update` for this model.

Its Standard input/cache-read/cache-write/output rates per million tokens are
$2/$0.10/$2.50/$10, rising to $4/$0.20/$5/$15 above 272K total input tokens.
Priority costs 2x Standard and Flex costs 0.5x, including cache tokens and the
long-context rates. A served `fast` tier is recorded as `priority` for cost
accounting. On profiles without model metadata, fixed Bedrock OpenAI IDs use
the corresponding OpenAI sampling restrictions; unknown IDs remain unchanged.

Keep calling `forward()` and `streamingForward()`. Declare independent tools with
`fn('lookup').description('...').execution('background').handler(...).build()`.
Ordinary tools default to blocking. JavaScript promises and MCP annotations do
not opt a tool into background execution. Set `asyncMode: 'off'` to use the
ordinary tool loop. Providers without session support retain that loop.

Use `const control = runControl()` and pass `{ control }` in forward options.
Call `control.steer(text)`, `control.setThinkingTokenBudget('high')`, or
`control.abort()`. `control.onEvent(listener)` observes queued/applied updates,
run lifecycle, tool activity, and model output activity. A run emits `started`,
then `completed` or `failed` (with its `error`). `control.abort()` emits
`aborted` at once, and the run then ends as `failed` with the abort error. A
consumer that stops a `streamingForward` early (for example with `break`) ends
the run as `aborted` instead.
Untargeted updates apply
to the root and future descendants. `{ target: 'root/nodeName' }` restricts an
update to a flow node and its descendants. Completed nodes are not rerun.
Controller-attached runs bypass result caching; provider prompt caching remains enabled.

HTTP streaming needs no WebSocket dependency. With a configured host
`options.webSocket`, steering can apply natively during generation; otherwise it
applies at the next response boundary. Observe the applied event's `timing`.
An update queued while a request is in flight applies when the next step
starts. If that request gave the final answer, the run takes one more step to
apply it, and the answer comes from that step; a steer stays in the
conversation for the steps after it.
Reasoning updates use continuation input items, retaining the original prefix.
Steering that awaits tool input is continued even when its pending notification
arrives after completion. Duplicate acknowledgements do not apply an update twice.

Ax owns tool execution and result submission. Only completed calls execute;
pending results are incorporated before successful final output. Streaming clients
reset accumulated output when `version` changes; provisional answers never
count as successful completion. Sessions pin
the selected provider and model and do not reconnect or replay calls after a
failure. Cancellation requests tool cancellation; it does not undo external work.
The native Responses wire client is internal. Custom providers may implement the
optional normalized `openChatSession` contract; existing `.chat()` services work.
Session adapters should expose their transport abort signal so pending host work
does not prevent cancellation or disconnection from ending the run. Sessions
preserve provider defaults and model-alias settings; explicit request settings win.

Runnable examples: `typescript/generation/astra.ts`, `astra-async-tools.ts`,
`astra-steering.ts`, `astra-reasoning-update.ts`, `astra-session-lifecycle.ts`, and
`typescript/short-agents/astra-background.ts`. Generated-language session support
is partially implemented in Python, Go, Java, C++, and Rust. Their language
galleries include provider-backed examples, but full parity remains open in the
AxIR backlog. Generated flow groups now dispatch owned workers, with a traced serial fallback
for custom implementations without worker factories. Remaining MCP invocation
and session acceptance evidence is tracked in the backlog. See `docs/COMPILER.md` for the
implementation status.

### Files through provider routing

Provider routing preserves native file items when the selected provider and model
support files, including filename, MIME type, cache flags, and extraction metadata.
Supplying extracted text does not replace a file that the provider can consume
natively. For unsupported providers, extracted text or a configured file-to-text
callback supplies text; fallback policy can degrade, skip, or reject the file.
The original conversation retains the file for later turns. Generated Python, Go,
Java, C++, and Rust routers apply this policy in shared Core after selection.

## OpenAI Decisions

Use `ai({ name: 'openai-decisions', apiKey })` for required boolean, class, and rubric score
outputs through the dedicated `/v1/decisions` endpoint. The default model is
`gpt-6-luna`. This is a separate provider profile from OpenAI Chat and Responses.

```typescript
import { ai, ax } from '@ax-llm/ax';
const model = ai({ name: 'openai-decisions', apiKey, trueThreshold: 0.9 });
const triage = ax('ticket:string -> urgent:boolean, team:class "support, billing"');
const values = await triage.forward(model, { ticket: 'I was charged twice.' });

const judge = ax(
  'query:string, document:string -> relevant:boolean(evidence, threshold 0.7), relevance:score "Irrelevant, Related, Partial answer, Direct answer"(evidence)'
);
const result = await judge.forward(model, {
  query: 'How do I request a refund?',
  document: 'Request a refund through your account billing page.',
});
console.log(result.relevant.probability, result.relevance.value);
```

The signature adapter maps booleans to predicates, classes to choices, and
ordered `score` labels to native score levels.
Boolean value descriptions become question instruction lines; class value
descriptions become each choice's `description`. `trueThreshold` defaults to
`0.5`, must be finite in `[0, 1]`, and converts probabilities with an inclusive
comparison. It is local conversion policy. Raw native answers remain in
`program.getChatLog().at(-1)?.providerMetadata?.openaiDecisions?.answers`.
Evidence-bearing fields retain probabilities, provider-selected classes, continuous
scores, and native confidence in normal program outputs. Boolean evidence uses
its field threshold, defaulting to `0.5`; scalar fields retain `trueThreshold`.
Ax attaches provenance, and a generative model uses the same signature with
`source: 'elicited'`, values derived from probabilities, and no native confidence.
These shared shapes do not imply comparable calibration across providers.

Usage uses existing `getUsage()` APIs. Evidence refusals raise terminal
`AxDecisionRefusalError` by default; `(evidence, refusal return)` gives an
answered/refused union without correction retries. Optional, numeric, array, nested, and freeform outputs,
tools, and generation controls are rejected before transport. A completed result
can be delivered through `streamingForward()`; the endpoint has no token stream.

For custom native question/request shapes and provider-specific input, use
`openaiDecisions({ apiKey, model?, apiURL?, credentialProvider?, headers?, options? }).create(request, options?)`.
Questions are an ordered array of `predicate`, `choice`, and `score` objects.
Each has string `instructions` and an optional unique `name`. Choices use
`choices: [{ value: string | boolean, description?: string }]`; boolean values
and strings with the same spelling stay distinct. Choice requires 2–255 options.
Scores require 2–10 levels and use
`levels: [{ label, description? }, ...]`. The score is a fractional native
level index starting at zero. Ax does not infer rubrics from numeric bounds.

The response preserves answer order, model, full usage, and per-question
`{ type: 'refusal', name }` outcomes. Narrow refusals before accessing values.
Predicates return `probability`; choices return `choice`, `confidence`, and
`probabilities: [{ value, probability }]`; scores return `score`, `confidence`,
and `probabilities: [{ value, label, probability }]`. Ax validates the response
against the questions and preserves probabilities without normalization (an
inclusive `0.01` sum tolerance accommodates rounding). Question dependencies
require separate requests.

Native `input` is text or an array of user messages with text and inline image
parts: `{ role: 'user', content: [{ type: 'input_text', text },
{ type: 'input_image', image_url: 'data:image/png;base64,...', detail?: 'auto' }] }`.
There are at most 128 images per request; hosted image URLs, file IDs, audio,
non-user roles, and tool items are unsupported. The signature adapter preserves
Ax's text prompt/history as role-labelled evidence in a user message and passes
inline images through. It does not give those labels native role authority.

Both interfaces accept `apiURL` including `/v1` (default
`https://api.openai.com/v1`) and renewable credentials. Native and adapter
transport options support fetch, timeout, retry, and cancellation. Both instance
and per-call cancellation apply to native requests. Credential-provider headers
override static credentials and native custom headers regardless of header-name
capitalization. Native requests can include
`safety_identifier`; adapter instances accept `safetyIdentifier`. Unsupported
requests are excluded from router/balancer selection and fallbacks.

Run the public examples from the repository root:

```bash
npm run tsx src/examples/typescript/generation/decision-evidence.ts
npm run tsx src/examples/typescript/generation/openai-decisions.ts
npm run tsx src/examples/typescript/generation/openai-decisions-native.ts
npm run tsx src/examples/typescript/generation/openai-decisions-image.ts
```

They use `OPENAI_API_KEY` or `OPENAI_APIKEY`. Python, Java, C++, Go, and Rust
also support the signature adapter and native ordered questions. Their native
factories are `openai_decisions`, `Ax.openaiDecisions`, `axllm::openai_decisions`,
`axllm.OpenAIDecisions`, and `openai_decisions`, respectively. Native requests and
responses use the language JSON map/value representation and preserve refusals
and all usage fields. Runnable examples are under each language generation
directory as `openai-decisions` and `openai-decisions-native` (Java uses
`OpenAIDecisionsExample` and `OpenAIDecisionsNativeExample`). See the [Decisions guide](https://developers.openai.com/api/docs/guides/decisions)
for the current provider contract and availability.

## Streaming Usage And Incomplete Responses

OpenAI Responses reports a token-limit stop as `length` and a content-filter
stop as `content_filter`. The terminal response status takes precedence even
when no message was produced or an earlier message completed. Incomplete
streams retain their token usage and the served service tier. Reusing a client
keeps each stream's usage separate; consume the terminal event for final totals.

Anthropic `message_delta` counts are cumulative. Present input and cache counts
replace earlier counts, including explicit zero; omitted or null fields retain
previous values. Successive deltas retain the latest input, cache, and speed
metadata while updating output tokens.


### Google Gemini Decisions

TypeScript, Python, Java, C++, Go, and Rust support the
`google-gemini-decisions` provider (TypeScript: `ai({ name: 'google-gemini-decisions', apiKey })`) for
required boolean, class, and rubric score signatures with `gemini-decision-1`.
Use `(evidence)` for native probabilities/confidence or
`googleGeminiDecisions({ apiKey }).create({ input, questions })` for native
named questions and multimodal blocks. This dedicated Developer API endpoint
uses `/v1beta/decisions`, bills input tokens, and returns zero output tokens.
It does not support Vertex AI, tools, text generation, caching, or inference
tiers. See `ax-typesafe.md` for criteria, media, validation, and examples.
