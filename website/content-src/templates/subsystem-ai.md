# ai() LLM Models

Use `ai()` to create provider clients and keep model traffic behind one Ax request shape.

```{{fence}}
{{llmCode}}
```

## When would I add a decision model? {#decision-models}

“My headphones are fine. The box is crushed.” If your app asks whether **the
headphones** broke, a useful answer is `false`. Code can act on it straight
away. The model that writes the reply can still be the one you already use.

[Try the same job with one or two models](/building-blocks/decisions/#demo).

| What you want to do | Where to start |
| --- | --- |
| Ask a yes or no question, choose a label or rate a result | Connect [Typesafe / Jev](#typesafe-jev), [OpenAI Decisions](#openai-decisions) or [Gemini Decisions](#google-gemini-decisions). Check the supported fields below for your provider. |
| Send just the classification step to a specialist | [Configure AxFlow]({{langRoot}}/subsystems/flow/#automatic-decision-routing-typescript). Give the reply its own step. |
| Suggest tools for a TypeScript agent | [Set up AxAgent separately](/typescript/subsystems/agent/#decision-options). Start with local ranking and compare on real questions. |

Keep business rules in your app. A model can tell you a customer wants a
replacement. Your store decides whether the purchase qualifies.

## What It Does

`ai()` selects a provider implementation from configuration and returns a client that Ax programs can call. The client handles chat, streaming, embeddings, media where supported, usage normalization, provider options, model keys, routing hooks, tracing, and runtime defaults.

The `name` is a deployment profile. The model ID is resolved only inside that
profile, so a DeepSeek model hosted by Together uses Together's rules and never
inherits DeepSeek's native wire format by name. Unknown profiles fail; use the
explicit `openai-compatible` profile plus `apiURL` for an unlisted endpoint.
Verified reasoning rules in DeepSeek, Together, Fireworks, OpenRouter, Grok,
Groq, Cerebras, and DeepInfra default an omitted thinking level to logical
`max`, then map it to each deployment's strongest documented effort. An
explicit `none` is sent only where the selected model and deployment support
disabling reasoning; otherwise Ax fails before network I/O. Hugging Face Router
stays conservative because a routing policy can change the underlying provider.
DeepSeek V4 preserves logical `medium` as provider `medium`; it is not promoted
to `high`.

```mermaid
flowchart LR
  A["Model key or alias"] --> B["Model catalog"]
  B --> C["Capability filter"]
  C --> D["Provider client"]
  D --> E["Request mapping"]
  E --> F["Provider API"]
  F --> G["Response normalization"]
  G --> H["Usage + trace"]
```

## Core Call Shape

Create the client once near the application boundary, then pass it into `forward()`, `streamingForward()`, agents, flows, or optimizers.

```text
client = ai(provider options)
result = program.forward(client, inputs)
```

These hosted profiles select a chat model when you omit it.

| Provider | Default chat model |
| --- | --- |
| OpenAI and OpenAI Responses | `gpt-6-luna` |
| Anthropic | `claude-haiku-5-5` |
| Google Gemini | `gemini-3.8-flash` |
| DeepSeek and DeepSeek Responses | `deepseek-flash` |
| Cohere | `command-a-03-2025` |
| Grok | `grok-4.7` |
| Reka | `reka-edge-2603` |

Ax routes OpenAI's Luna requests through Responses so function tools work
with reasoning enabled. Set a model explicitly to pin it for your application.
The OpenAI and OpenAI Responses catalogs expose published shutdown dates for
listed models in `deprecatedOn`. These dates apply to the
[hosted OpenAI API](https://developers.openai.com/api/docs/deprecations).
Check your provider’s catalog when using a separate deployment or gateway.

### December 2026 model catalog

Pin a model with `config.model`. The latest catalog additions and refreshed IDs
include the following models.

| Provider | Current model IDs |
| --- | --- |
| OpenAI | `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.3-astra` |
| Anthropic | `claude-fable-5-2` |
| Google Gemini | `gemini-4-carbon`, `gemini-4-neon`, `gemini-helium`, `gemini-4-hydrogen` |
| DeepSeek | `deepseek-flash` (V4.1 Flash with vision), `deepseek-v4-pro` |
| Mistral | `mistral-5-nano`, `mistral-5-flash` (public preview), `mistral-large-4-0`, `mistral-small-2603`, `zai-glm-5-4` |
| Cohere | `command-a-plus-05-2026`, `command-a-reasoning-08-2025`, `command-a-vision-07-2025`, `command-a-translate-08-2025`, `command-r7b-12-2024`, `embed-v4.0` |
| Meta | `muse-wonder-1.0`, `muse-ember-1.1`, `muse-ember-1.0` |
| AWS Bedrock | `global.amazon.ergo-1.0`, `us.amazon.ergo-1.0`, `global.xai.grok-4.7`, `us.xai.grok-4.7` |
| xAI | `grok-4.7` |
| Reka | `reka-flash-3` |

Provider model selectors expose verified capabilities, service tiers, context
limits, and published pricing from the catalog. Dynamic gateway profiles accept
model IDs available on their respective deployments.

## Common Patterns

Chrome Built-in AI (`chrome-ai`) is **TypeScript/JavaScript only** and requires
Chrome's browser `LanguageModel` API. It runs Gemini Nano locally without an API
key. It is excluded from AxIR portability and the Python, Java, C++, Go, and Rust
packages. Browser availability and model download requirements still apply.

- Use a provider `name` and environment-backed API key.
- Set a default model in provider config when the app has one obvious model.
- Define model aliases when callers should choose `fast`, `smart`, or `cheap` instead of provider model IDs.
- Use the named profile for a documented deployment. Reserve
  `openai-compatible` plus `apiURL` for an unlisted custom endpoint.
- Use model catalog helpers before runtime when the UI needs provider/model selectors, portable thinking levels, or verified service tiers.
- Use routers or balancers when provider fallback is part of the product.

`ProviderRouter` selects a provider by request capability and degrades media only
when the selected provider cannot handle it. For an image-capable provider,
native image parts retain their payload, MIME type, detail level, cache and
optimization hints, alt text, and ordering with surrounding text.

Provider/model capability metadata exposes an ordered `native`, `function`, and
`json_object` list. `auto` follows that order, while the singleton string/code
optimization can choose validated `json_object` when native schema is absent.
An explicit unsupported mode fails before transport. `structuredOutputs`
remains the compatibility alias for native JSON Schema support, not for every
JSON response format. The selected rung is recorded with the chat log so runs
remain comparable and debuggable.

### Gemini 4 {#gemini-hydrogen}

Use the `google-gemini` profile and set the model ID in any of the six SDKs.

| Model ID | TypeScript enum value | Google's thinking levels | Default |
| --- | --- | --- | --- |
| `gemini-4-hydrogen` | `Gemini4Hydrogen` | `low`, `medium`, `high`, `xhigh` | `high` |
| `gemini-4-neon` | `Gemini4Neon` | `low`, `medium`, `high`, `xhigh` | `high` |
| `gemini-4-carbon` | `Gemini4Carbon` | `low`, `medium`, `high` | `medium` |
| `gemini-4-argon` | `Gemini4Argon` (deprecated) | `low`, `medium`, `high` | `medium` |

Set `thinkingTokenBudget` (or `thinking_token_budget`) to `low`, `medium`,
`high`, or `highest`. Ax maps `highest` to the highest level in the table.
`none` and `minimal` use `low`. `none` also hides thoughts. Omitting the
setting preserves Google's default. Numeric budgets fail before sending a request.

All four support multimodal input, text output, tools, streaming, and structured
output. The 1,048,576-token context window is shared by input and output. Set
`maxTokens` (or `max_tokens`) alongside a thinking level. Ax supports up to
65,536 output tokens per response, with a 32,768-token cap for Carbon and Argon
in non-streaming Vertex requests. Longer decodes require automatic
continuation. Google manages sampling and caches eligible input automatically.
Explicit `contextCache` is unsupported.

Neon and Carbon need a paid Gemini Developer API project or an eligible Vertex
AI project. Google routes existing Developer API calls for Argon to Carbon and
requires new Developer API projects to select Carbon directly.
See [Google's Argon notice](https://aistudio.google.com/docs/models/gemini-4-argon)
and [current pricing](https://aistudio.google.com/docs/pricing).

Run the example with a Google API key. It defaults to Neon. Set
`AX_GEMINI_MODEL=gemini-4-carbon` to try Carbon on the same prompt.

[TypeScript](https://github.com/ax-llm/ax/blob/main/src/examples/typescript/generation/gemini-neon.ts) ·
[Python](https://github.com/ax-llm/ax/blob/main/src/examples/python/generation/gemini-neon.py) ·
[Java](https://github.com/ax-llm/ax/blob/main/src/examples/java/generation/GeminiNeonExample.java) ·
[C++](https://github.com/ax-llm/ax/blob/main/src/examples/cpp/generation/gemini_neon.cpp) ·
[Go](https://github.com/ax-llm/ax/blob/main/src/examples/go/generation/gemini_neon.go) ·
[Rust](https://github.com/ax-llm/ax/blob/main/src/examples/rust/generation/gemini_neon.rs)

### OpenAI Decisions {#openai-decisions}

TypeScript supports `ai({ name: 'openai-decisions', apiKey })` with ordinary
required boolean/class signatures, using the dedicated Decisions endpoint and
`gpt-6-luna` by default. Predicates become booleans at or above `trueThreshold`
(default `0.5`); class descriptions become choice descriptions. Inline images
are supported. Refused questions fail explicitly.

Use `openaiDecisions({ apiKey }).create({ input, questions })` for native ordered
predicate, choice, and score questions, probabilities, confidence, usage, and
per-question refusals. Scoring stays explicit in native rubrics. Numeric bounds
never become scoring levels. Freeform outputs and tools require a generative
provider. Python, Java, C++, Go, and Rust support both interfaces through shared
Core validation and conversion. Their native factories are `openai_decisions`,
`Ax.openaiDecisions`, `axllm::openai_decisions`, `axllm.OpenAIDecisions`, and
`openai_decisions`; request and response values use each language JSON representation.
Each language has runnable signature and native examples in its generation directory.

The runnable examples are
[`openai-decisions.ts`](https://github.com/ax-llm/ax/blob/main/src/examples/typescript/generation/openai-decisions.ts)
[`openai-decisions-native.ts`](https://github.com/ax-llm/ax/blob/main/src/examples/typescript/generation/openai-decisions-native.ts),
and [`openai-decisions-image.ts`](https://github.com/ax-llm/ax/blob/main/src/examples/typescript/generation/openai-decisions-image.ts).
See the [provider guide](https://developers.openai.com/api/docs/guides/decisions)
for native question and image formats.

### Typesafe / Jev typed inference {#typesafe-jev}

The `typesafe` profile supports ordinary Ax signatures with required boolean
and class outputs. Booleans use Noul with provider-level `trueThreshold` (default
`0.5`, inclusive comparison); classes retain the native Choice label. Field names
and descriptions define the questions. Signature syntax and return types stay the same.

Boolean value descriptions such as `boolean(true "...", false "...")` and
class label descriptions after the label list become native criteria. The same
signature retains those descriptions as text with other providers. The
[Typesafe/Jev skill]({{typesafeSkillPath}}) covers the exact syntax,
question design, native requests, transport options, and runnable examples.

{{aiTypesafeExample}}

Use the `typesafe` provider profile for these signatures.
Numeric outputs, including bounded numbers, are rejected: bounds do not define a
rating rubric; use an explicit score field. Freeform text, optional outputs, arrays, nested objects,
tools, and generation controls such as temperature are also unsupported.
Typesafe has no token streaming API; its stream interface delivers a completed result.

TypeScript also supports PNG/JPEG image inputs and `box` signature outputs.
Use Jev 1.14 for Box. Ax sends the required experimental images header, validates
normalized coordinates, and exposes native confidence with `box(evidence)`.
Other generated languages retain their existing text-only Jev support until the
tracked AxIR parity work is complete. See the Typesafe skill for image limits.

Use the separate `typesafe` native client for rich Noul/Choice/Score
questions and structured state. `systemOne({ state, questions, model? })` returns
native answers, probabilities, confidence, and usage. Noul remains a probability;
Score remains a fractional zero-based rubric position. Custom thresholds and
scale conversions are caller decisions. `listModels()` discovers native models
without changing configured Ax model aliases. The default model is `jev-latest`.
Choice supports up to 255 options and Score requires 2–10 descriptive levels.
Their probabilities must be finite values in `[0, 1]`, match the criteria keys,
and sum to one within an inclusive `0.01` tolerance. Totals of `0.99` and `1.01`
are accepted with an allowance for floating-point summation error. Ax preserves
the returned probabilities without renormalizing them.
The provider's context limit covers state, instructions, and criteria; Ax does
not silently truncate input or claim an exact local token count.

Usage and raw adapter answers remain available through existing usage and chat-log
APIs. Routing excludes unsupported requests even with degradation enabled.
Typesafe-only balancers send schemas for scalar signatures; mixed pools can select
Typesafe when the actual request already has a supported schema.

TypeScript, Python, Java, C++, Go, and Rust support both interfaces. Each language
has runnable examples for configurable boolean conversion, native criteria/scoring,
and an explicit hybrid flow that passes decisions to a second Ax program for prose.
The generated language APIs use native typed maps, records, or enums for answers;
TypeScript additionally infers literal question names and Choice-label unions.

### OpenAI Chat Completions stream errors

All SDKs classify OpenAI error frames inside an HTTP 200 stream using the
provider's code and type. A configured retryable status can reopen the stream
when it arrives as the first frame. An error that arrives after content has
been delivered surfaces with its classified type and status.

### Amazon Ergo and Grok on Bedrock

The `amazon-bedrock` and `amazon-bedrock-responses` profiles support Bedrock's
OpenAI-compatible HTTP APIs with bearer authentication. Set `apiURL` to the
regional Bedrock Runtime `/openai/v1` endpoint, use `AWS_BEARER_TOKEN_BEDROCK`
for the API key, and select `global.amazon.ergo-1.0` or `global.xai.grok-4.7`.
These profiles require no AWS SDK dependency.

### Direct xAI and Reka

Use `grok-responses` for modern models such as `grok-4.7`; Ax also routes
these models through Responses when `grok` is selected. All generated languages
use the same routing and preserve encrypted reasoning for multi-turn requests. The `grok-chat` profile
explicitly selects Chat Completions. Use the `reka` profile with `reka-flash-3`
for text reasoning and structured output, or `reka-edge-2603` for image input.

### GPT-6.2 on Amazon Bedrock

The `amazon-bedrock` Chat Completions profile supports native JSON Schema and
reasoning for GPT-6.2 Sol and Astra. Set `apiURL` to the Bedrock endpoint's
`/openai/v1` base URL. Use the `us.openai.` or `global.openai.` model ID on
Bedrock Runtime and the `openai.` model ID on Mantle. Use `openai-responses`
with the same base URL and model to call function tools. Both models require
reasoning.

### Gemini Live sessions

Gemini Live 1 and Live Duplex 1 support persistent WebSocket sessions in the
generated SDKs. Send PCM audio or JPEG video, read transcripts and usage,
and return tool results while the connection stays open. Live 1 accepts a
text message mid-session. Duplex accepts text as initial context at setup.
See the [Ax audio guide](https://github.com/ax-llm/ax/blob/main/docs/AUDIO.md#generated-packages).

### Meta Muse models

Use `meta` for Meta's recommended Responses transport, `meta-chat` for Chat
Completions, or `meta-messages` for Anthropic-compatible Messages. All three
use `MODEL_API_KEY` bearer authentication and default to `muse-spark-1.3`.
Ax maps logical `highest` reasoning to `xhigh`; unsupported reasoning and
forced named-tool choices fail locally.

Muse Spark uses the normal chat API. Muse Image (`muse-image-1.0`) also uses
chat through `meta`: prompts and reference images go in the existing content
array, and generated images come back in `results[].images` with their MIME
type. Preserve the result in chat memory to edit the image on a later turn.
Ordinary function tools are not supported by Muse Image.

Muse Voice (`muse-voice-transcribe-1.0`) uses `transcribe` for mono WAV files
and the existing streaming chat surface for realtime PCM16 at 16 or 24 kHz.
Transcription supports speaker labels, turn timestamps, language bias,
keywords, progress, and session IDs. It does not synthesize speech.
Realtime partial captions are replacement snapshots in `results[].transcript`
(`text` plus `isFinal`, or `is_final` in generated languages), keyed by result
ID. Replace each partial instead of concatenating it. Normal `content` contains
finalized turns once, in speech-start order. Audio sending and event reception
run concurrently.

Contributor variants explicitly allow provider-training data use and are
never defaults. Muse Glimmer runs through the existing `vllm`, `llama-cpp`,
`ollama`, or `lm-studio` profiles; Ax does not download or manage weights.
No standalone image-generation or file-management service methods are added.

### Renewable credentials

Use the language's `credentialProvider` / `credential_provider` callback for
expiring deployment tokens. It receives the profile, operation, method, and URL
for every request attempt. Returned headers override static authentication;
callback failures stop before transport. Ax refreshes on retries but does not
automatically replay a completed 401 or 403. Keep ADC or cloud-SDK token sources
in the host application rather than Ax core.

### Vertex routing and OpenAI prompt caching

Gemini and Anthropic Vertex clients accept a project, location, and optional
endpoint. Ax resolves global, US/EU multi-region, and regional hosts; an
explicit base URL takes precedence. Generated packages accept a renewable
credential callback, leaving ADC acquisition and refresh to the host
application.

Gemini on Vertex defaults to OAuth bearer authentication. To use a Google Cloud
API key with the same project and location, set `vertexAuth` (or `vertex_auth`
in generated SDKs) to `api-key` and pass the key as `apiKey` or `api_key`.
Ax sends the credential in `x-goog-api-key`.

The OpenAI-compatible `vertex-ai` profile keeps unknown models conservative.
Documented Gemini MaaS IDs prefer native schema. The exact
`google/gemma-4-26b-a4b-it-maas` rule prefers JSON-object output, excludes native
schema, defaults thinking to `max`, writes nested `enable_thinking`, and
extracts/replays `reasoning_content`.

GPT-5.6 OpenAI Chat requests can opt into stable explicit prompt-cache
breakpoints. Give AxGen a stable `promptCacheKey` plus `contextCache`; those
forward options reach the provider in every language. Cache reads and writes
are normalized separately for usage and catalog-backed cost estimates.

A per-call timeout bounds the wait for the response headers, in milliseconds.
TypeScript reads it as `timeout`. Until the next major version, the other
languages read it as `timeoutMs` and warn once when a call gives `timeout`
alone. A request whose response has not started in time fails with
`AxAIServiceTimeoutError`.

### GPT-6.1 Sol

Select `gpt-6.1-sol` on the `openai` or `openai-responses` deployment profile.
Ax routes it through Responses with the GPT-6 effort ladder and breakpoint
caching. Use `thinkingTokenBudget: 'low'`; the model requires reasoning, so
`none` fails before transport. Ax currently exposes automatic sessions and
mid-conversation reasoning updates only for Astra.

Standard input, cache-read, cache-write, and output rates per million tokens are
$2, $0.10, $2.50, and $10. Above 272K total input tokens they become $4, $0.20,
$5, and $15. Priority multiplies these rates by 2; Flex multiplies them by 0.5.
The served `fast` tier is accounted for as Priority. Fixed Bedrock OpenAI IDs
inherit the matching model's sampling restrictions when profile metadata is absent.

### GPT-6 Astra and automatic sessions (TypeScript)

Select `ai({ name: 'openai', config: { model: AxAIOpenAIModel.GPT6Astra }, apiKey })`.
Import `ai` and `AxAIOpenAIModel` from `@ax-llm/ax`. Ax automatically routes
Astra through Responses. Existing defaults are unchanged.
Use `thinkingTokenBudget: 'low'` and `serviceTier: 'standard'`. Astra requires
reasoning; `minimal` maps to `low` and `none` throws. Unsupported sampling and
log-probability options are removed. EU residency does not support priority processing.

Keep calling `forward()` and `streamingForward()`. Declare independent tools with
`fn('lookup').description('...').execution('background').handler(...).build()`.
Ordinary tools default to blocking. JavaScript promises and MCP annotations do
not opt a tool into background execution. Set `asyncMode: 'off'` to use the
ordinary tool loop. Providers without session support retain that loop.

Use `const control = runControl()` and pass `{ control }` in forward options.
Call `control.steer(text)`, `control.setThinkingTokenBudget('high')`, or
`control.abort()`. `control.onEvent(listener)` observes queued/applied updates,
run lifecycle, tool activity, and model output activity. Untargeted updates apply
to the root and future descendants. `{ target: 'root/nodeName' }` restricts an
update to a flow node and its descendants. Completed nodes are not rerun.
Controller-attached runs bypass result caching; provider prompt caching remains enabled.

HTTP streaming needs no WebSocket dependency. With a configured host
`options.webSocket`, steering can apply natively during generation; otherwise it
applies at the next response boundary. Observe the applied event's `timing`.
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
`typescript/short-agents/astra-background.ts`. Python, Go, Java, C++, and Rust
have provider-backed Astra generation, agent, flow, and cancellation examples in
their language galleries. Their broader session parity is still being verified
in the AxIR backlog. Independent flow groups now dispatch owned workers, with a traced serial
fallback for unsupported custom clients or programs. Remaining agent invocation
and session acceptance evidence is tracked in the backlog.

The Java, C++, and Rust WebSocket adapters track response activity as frames
arrive. A completed response cannot become active again when an older buffered
event is consumed. When no response is active, steering is queued for the next
response; an active successor can still receive native steering. Observe lifecycle
timing rather than assuming that every update applies natively.
All five session adapters also reject invalid raw-schema arguments before invoking
the handler, allowing the model to correct its call within the step limit.
These fixes have deterministic regression coverage; they do not establish full
generated-language parity.


### Gemini thinking levels

Ax resolves the effective Gemini model before translating a logical thinking
level. Gemini 3 requests send `thinkingLevel`, clamped to the levels supported
by the selected model family; Gemini 2.5 and older requests send a numeric
`thinkingBudget`. Numeric budgets fail locally for Gemini 3, and logical `none`
always hides returned thoughts even when the model must retain its minimum
thinking level.

The native `google-gemini`, `gemini`, and `google_gemini` deployment profile
names share this behavior, including native Gemini configured for Vertex with a
project and region. The separate OpenAI-compatible `vertex-ai` profile remains
profile-owned and does not gain native Gemini request fields from its model ID.

### Portable inference service tiers

Every language package accepts the shared `auto`, `standard`, `flex`, and
`priority` service-tier policy. A per-call value overrides a model preset or
instance default. Named provider profiles translate that policy to their wire
dialect, while unsupported explicit tiers fail before transport. `auto` is
omitted when a provider has no explicit auto value.

The applied provider value is normalized into model usage, including aliases
such as `default`, `on_demand`, and `performance`. Tier-aware model metadata can
also provide Flex or Priority token-price overrides so cost estimates follow
the tier that actually served the request. Gemini supports tiers only on
GenerateContent; Vertex AI and Gemini Live reject explicit tiers. Anthropic
fast mode remains a separate API. The Generation catalog demonstrates the
portable per-call option using Gemini Flex in every language.

{{aiServiceTierExample}}

### Adaptive balancing

`AxBalancer` keeps its existing ordered failover behavior by default. Set `strategy.type` to `adaptive` to rank equivalent providers per chat request using learned reliability, successful latency, a deadline, and estimated cost. Configure `badOutcomeCost` in the same currency or unit as the route cost estimate.

{{aiBalancerExample}}

Use the native stats-store option for authoritative decision state. The built-in in-memory store can be shared by balancers in one process; multi-process applications can implement `AxBalancerStatsStore` with an atomic Redis or database update. The routing-event hook is best-effort telemetry, not routing state. Stable route keys are required with a shared store, and `namespace` plus `slice` keep unrelated traffic from learning from each other.

Adaptive balancing does not inspect prompt meaning or decide which model is best for a task. The application defines acceptable substitutes through shared logical aliases.

### Incremental provider streaming

Generated Python, Java, Go, Rust, and C++ provider clients expose each SSE event as soon as it arrives. Their closeable streaming APIs propagate through provider routers, multi-service routers, and balancers. Retry or failover is allowed only before the first content event; after delivery begins, an upstream failure is surfaced without replaying content or switching providers. Usage and completion telemetry finalize after full consumption, while cancellation closes the HTTP response immediately.

{{aiProviderStreamExample}}

### Portable cancellation

Generated Python, Java, Rust, and C++ calls accept a shared, thread-safe `AxCancellationToken`; Go continues to use `context.Context`. Cancellation is one-shot and first-reason-wins, propagates through provider retries and routing, and always becomes a non-retryable `AxAIServiceAbortedError`. A pre-cancelled call makes no transport attempt, retry backoff wakes promptly, and an active stream stops after its current I/O boundary. Realtime WebSocket turns use their existing lifecycle and are outside this contract.

{{aiCancellationExample}}

### Provider clients

{{aiProviderExamples}}

### Deployment profile matrix

This matrix is generated from `ir/axcore/data/provider-profiles.json`. Defaults
are conservative; exact or pattern rules apply only inside the selected profile,
and callers can supply explicit model metadata for a deployment they have
verified.

### Haiku 5.5

Select `AxAIAnthropicModel.Claude55Haiku` for `claude-haiku-5-5` on the Claude
API, or `AxAIAnthropicVertexModel.Claude55Haiku` on Vertex. In Python, Go,
Java, C++, and Rust, pass `model: "claude-haiku-5-5"` to the Anthropic client. Adaptive thinking
defaults to medium effort. `thinkingTokenBudget: 'none'` disables thinking;
combining it with `xhigh` or `max` effort fails locally. Other thinking levels
use adaptive thinking, and forced tool choices remain supported. Ax supports
both native JSON Schema and function-based structured output.

Haiku 5.5 has a 1M-token context window and a 128K output limit. Base input/output
pricing is $0.10/$0.50 per million tokens, rising to $0.50/$2.50 when total input
exceeds 100K tokens, including cached input. Keep signed thinking blocks and
earlier messages unchanged when replaying a conversation.

The TypeScript example catalog includes **Haiku 5.5 ticket classification**.
Python, Go, Java, C++, and Rust share the same request and replay semantics,
and their public generation examples demonstrate the model.
See the [Anthropic migration guide](https://platform.claude.com/docs/en/models/haiku-5-5/migration-guide).


{{aiProfileMatrix}}

### Major-version migration

Profile-only branded clients were removed. Keep genuine transport clients when
you need a low-level transport boundary; otherwise replace a branded constructor
with the language's named factory (`NewAI("deepseek", options)` in Go,
`ai("deepseek", ...)` where that factory shape is exposed, and
`ai({ name: 'deepseek', ... })` in TypeScript). Model enum/catalog exports remain
available.

### Embeddings and audio

{{aiEmbeddingsExample}}

{{aiAudioExample}}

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

## Practical Notes

- Prefer the named deployment-profile factory over direct provider classes in new code.
- Use model catalog and provider-scoring helpers when choosing between providers.
- Use a multi-service router to dispatch caller-selected model keys; use a balancer for fallback or adaptive operational routing across equivalent services.
- Keep public provider examples separate from internal conformance fixtures.
- Trace provider requests, token usage, estimated cost, and routing decisions in production.

See [ai() API]({{langRoot}}/api/ai/).

## File routing

### Anthropic document citations

TypeScript, Python, Java, C++, Go, and Rust support native Anthropic document
citations for plain text, base64
PDFs, PDF URLs, uploaded file IDs, and custom text blocks. A `document` chat part
carries a `source`, optional `title` and `context`, and
`citations: { enabled: true }`. An AxGen `file` input accepts the same value
without the `type` property. Enable citations on all request documents or none.
Native structured JSON output is incompatible with citations and fails locally;
use a text signature and ask it to cite the document.

Read `response.results[i].textBlocks` for output passages paired with their
citations. Streaming blocks are snapshots keyed by `index`. AxGen retains these
blocks at `program.getChatLog()[i].textBlocks`, with `resultIndex` identifying the
sample. Source offsets locate the cited input; the block text identifies the
supported output passage. `getUsage()` also retains the flat citation list.
Python, Java, C++, Go, and Rust use `text_blocks` and `result_index`. Their
per-request generation log entries also retain `usage.citations`; document
indices are local to that request. Read the log with `get_chat_log()` in Python,
C++, and Rust, `getChatLog()` in Java, or the `ChatLog` field in Go.

See the document citation example in [generation examples]({{langRoot}}/examples/generation/).

### Provider selection

A provider router preserves files for providers that can read them directly. File
names, media types, cache metadata, and content order survive routing and later
conversation turns. For providers without native file support, supply extracted
text or a file-to-text callback, or choose a degradation, skip, or error policy.
The router checks the selected model before preprocessing the request.

### Claude Sonnet 5.5

Claude Sonnet 5.5 supports native structured output and preserves later system
messages in conversation order. Logical `none` thinking sends
`thinking.type: between_tools`: pre-response thinking is off, while signed and
redacted updates remain available for tool-turn replay. These updates stay
hidden under `none` or when thoughts are disabled. Effort `xhigh` and `max` are
rejected while thinking is off; use `high` or below, or leave thinking on.
Omitting effort leaves the provider default in control. Explicitly forced tool
choices are rejected. These rules apply to TypeScript and the generated Python,
Go, Java, C++, and Rust clients.


### Google Gemini Decisions {#google-gemini-decisions}

TypeScript, Python, Java, C++, Go, and Rust support `google-gemini-decisions`,
defaulting to `gemini-decision-1`, for required boolean, class, and rubric score
outputs. Add `(evidence)` to preserve native probabilities and confidence,
including boolean confidence. Scalar booleans use the provider threshold;
evidence fields use their declared threshold.

{{googleDecisionsExample}}

The native client accepts shared input and a named questions map. Its factories
are `googleGeminiDecisions` (TypeScript), `google_gemini_decisions` (Python/Rust),
`Ax.googleGeminiDecisions` (Java), `axllm::google_gemini_decisions` (C++), and
`axllm.GoogleGeminiDecisions` (Go). Native Choice and Score allow 2–255 outcomes;
Ax signature score rubrics retain the shared 2–10-level limit.

Input supports text, images, audio, video, and PDF blocks, with base64 bytes or
HTTPS URIs. This uses the Developer API `/v1beta/decisions` endpoint and reports
zero output tokens. Tools, prose generation, caching, Vertex AI, and Flex/Priority
are unsupported. Safety blocks remain HTTP errors. See the
[decision integration guide](/typescript/skills/ax-typesafe/)
and [generation examples](/{{languageId}}/examples/generation/).
