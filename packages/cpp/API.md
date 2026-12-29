# Ax for C++ API Reference

This generated API reference is emitted by AxIR from compiler-owned metadata. Do not edit it by hand; change the AxIR generator and regenerate packages instead.

## Package

- Target: `cpp`
- Package: `axllm`
- AxIR contract: `0.1`

## Signatures

Describe typed Ax inputs and outputs once, then reuse that shape for schemas, prompts, validation, tools, and structured results.

### `axllm::s`

Parse an Ax string signature into the target language signature object.

- Canonical Ax concept: `s`
- Kind: `function`
- Form: `axllm::s(const std::string& signature)`
- Returns: `AxSignature`

```cpp
auto sig = axllm::s("question:string -> answer:string");
```

### `axllm::FieldType`

Build signatures and field types fluently when the target has a fluent helper.

- Canonical Ax concept: `f`
- Kind: `function`
- Form: `FieldType / Field descriptors`
- Returns: `signature builder or field factory`
- Important options: input fields, output fields, field descriptions, constraints

### `axllm::AxSignature`

Parsed signature with input/output fields, descriptions, and JSON schema helpers.

- Canonical Ax concept: `AxSignature`
- Kind: `type`
- Form: `axllm::Value signature`
- Returns: `signature object`
- Important options: inputs, outputs, description


## AxGen

Run structured generation with Core-owned prompts, indexed multi-sampling, result selection, tool loops, retries, streaming folds, traces, usage, examples, and field processors.

### `axllm::ax`

Create an AxGen program from a string or parsed signature.

- Canonical Ax concept: `ax`
- Kind: `function`
- Form: `axllm::ax(signature, options)`
- Returns: `AxGen`
- Important options: functions, examples, demos, sample count, result picker, modelConfig, maxRetries, streaming assertions, field processors, control, asyncMode

```cpp
auto qa = axllm::ax("question:string -> answer:string");
```

### `axllm::axllm::novel_f1_score`

Score novel multiset token overlap after Unicode normalization and history/stopword exclusion. Two empty filtered answers score one; a single empty answer scores zero.

- Canonical Ax concept: `axllm::novel_f1_score`
- Kind: `function`
- Form: `axllm::axllm::novel_f1_score`
- Returns: `score in [0, 1]`
- Important options: history, prediction, ground truth, return recall

### `axllm::axllm::f1_score`

Score multiset token overlap between a prediction and the ground truth after Unicode normalization. Every normalized token counts, including stopwords.

- Canonical Ax concept: `axllm::f1_score`
- Kind: `function`
- Form: `axllm::axllm::f1_score`
- Returns: `score in [0, 1]`
- Important options: prediction, ground truth

### `axllm::AxGen`

Structured generation program with indexed multi-sampling, winner selection, forward, streaming, optimization, trace, usage, and tool-call behavior.

- Canonical Ax concept: `AxGen`
- Kind: `type`
- Form: `axllm::AxGen(signature, options)`
- Returns: `program object`
- Important options: signature, functions, examples, demos, sample count, result picker, memory, prompt template

### `axllm::run_control`

Create a controller for scoped steering, reasoning updates, cancellation, and queued/applied lifecycle events. Pass it through forward options.

- Canonical Ax concept: `run_control`
- Kind: `function`
- Form: `axllm::run_control()`
- Returns: `AxRunControl`

```cpp
auto control = axllm::run_control();
```

### `axllm::AxRunControl`

Run control shared by active and future descendant programs. Cancellation reports unresolved work and does not undo external effects.

- Canonical Ax concept: `AxRunControl`
- Kind: `type`
- Form: `axllm::AxRunControl`
- Returns: `run controller`
- Important options: steer, thinking token budget, target path, abort, event listener

### `axllm::AxCachingFunction`

TypeScript's cachingFunction: read and store finished AxGen outputs by key. The forward call's function comes first, then the program's, then the process-wide one, and a run control skips the cache.

- Canonical Ax concept: `AxCachingFunction`
- Kind: `type`
- Form: `std::optional<Value>(const std::string& key, const Value* value)`
- Returns: `stored output or miss`
- Important options: read, store, SHA-256 key, streamed hit as one delta

```cpp
auto qa = axllm::ax("question:string -> answer:string"); qa.set_caching_function(cache);
```

### `axllm::set_caching_function`

Register, replace, or clear the process-wide AxGen caching function.

- Canonical Ax concept: `set_caching_function`
- Kind: `function`
- Form: `axllm::set_caching_function(fn)`
- Returns: `void`
- Important options: caching function, clear

```cpp
axllm::set_caching_function(cache);
```


## AxAI

Call supported providers through the shared provider descriptor registry, scripted transports, routers, and balancers.

### `axllm::ai`

Create a provider client from a named deployment profile and options.

- Canonical Ax concept: `ai`
- Kind: `function`
- Form: `axllm::ai(provider, options)`
- Returns: `AI client/service`
- Important options: api key or credential provider, model, api URL, headers, transport

```cpp
auto client = axllm::ai("openai", axllm::object({{"apiKey", std::getenv("OPENAI_API_KEY")}}));
```

### `axllm::google_gemini_decisions`

Create the native Google Gemini Decisions client for named yes/no, choice and score questions. Default model: gemini-decision-1.

- Canonical Ax concept: `google_gemini_decisions`
- Kind: `function`
- Form: `axllm::google_gemini_decisions`
- Returns: `AxAIGoogleGeminiDecisionsClient`
- Important options: API key or credential provider, multimodal input, timeout, retry, cancellation

### `axllm::AxAIGoogleGeminiDecisionsClient`

Native create requests retain named answers, probability distributions, confidence, fractional scores and zero-output usage. Signature adapters accept required boolean/class/score fields.

- Canonical Ax concept: `AxAIGoogleGeminiDecisionsClient`
- Kind: `type`
- Form: `axllm::AxAIGoogleGeminiDecisionsClient`
- Returns: `native Gemini Decisions response JSON`
- Important options: create / Create, named questions, text/image/audio/video/PDF

### `axllm::openai_decisions`

Create the native OpenAI Decisions client for ordered predicate, choice and score questions. Default model: gpt-6-luna.

- Canonical Ax concept: `openai_decisions`
- Kind: `function`
- Form: `axllm::openai_decisions`
- Returns: `AxAIOpenAIDecisionsClient`
- Important options: API key or credential provider, inline images, timeout, retry, cancellation

### `axllm::AxAIOpenAIDecisionsClient`

Native create requests preserve ordered answers, refusals, distributions, fractional scores and full usage. Signature adapters accept required boolean/class fields.

- Canonical Ax concept: `AxAIOpenAIDecisionsClient`
- Kind: `type`
- Form: `axllm::AxAIOpenAIDecisionsClient`
- Returns: `native Decisions response JSON`
- Important options: create / Create, question names, boolean or string choices, safety_identifier

### `axllm::typesafe`

Create the native Typesafe/Jev client separately from ordinary AI services. Default model: jev-latest.

- Canonical Ax concept: `typesafe`
- Kind: `function`
- Form: `axllm::typesafe(options)`
- Returns: `AxAITypesafeClient`
- Important options: api key or credential provider, endpoint, transport, timeout, retry

### `axllm::AxAITypesafeClient`

Native System One questions and model discovery. Returns typed Noul probabilities, Choice labels, fractional Score positions, model, and usage.

- Canonical Ax concept: `AxAITypesafeClient`
- Kind: `type`
- Form: `axllm::AxAITypesafeClient`
- Returns: `native Typesafe responses`
- Important options: system_one / systemOne / SystemOne, list_models / listModels / ListModels, structured or null entries, cancellation

### `axllm::AxCancellationToken`

Reusable one-shot cancellation for provider calls, streams, retries, and event-clock sleeps. Go uses context.Context.

- Canonical Ax concept: `AxCancellationToken`
- Kind: `type`
- Form: `axllm::AxCancellationToken`
- Returns: `cancellation token or context`
- Important options: first reason wins, removable wake subscriptions, non-retryable cancellation

### `axllm::AxAIServiceAbortedError`

Terminal provider error raised when caller cancellation is observed.

- Canonical Ax concept: `AxAIServiceAbortedError`
- Kind: `error`
- Form: `axllm::AxAIServiceAbortedError(reason)`
- Returns: `non-retryable provider error`
- Important options: reason preservation, no retry, no provider failover

### `axllm::get_supported_ai_models`

Return the AxIR-backed provider and model catalog, including dynamic named profiles and portable capability metadata.

- Canonical Ax concept: `get_supported_ai_models`
- Kind: `function`
- Form: `axllm::get_supported_ai_models(options)`
- Returns: `provider catalog entries`
- Important options: type filter, thinkingLevels, serviceTiers, isDynamic

```cpp
auto catalog = axllm::get_supported_ai_models();
```

### `axllm::AxCredentialRequest`

Request metadata passed to a renewable credential callback for every transport attempt.

- Canonical Ax concept: `AxCredentialRequest`
- Kind: `type`
- Form: `axllm::AxCredentialRequest`
- Returns: `credential request`
- Important options: profile, operation, method, URL

### `axllm::AxCredentialProvider`

Return fresh request headers that override static profile authentication.

- Canonical Ax concept: `AxCredentialProvider`
- Kind: `interface`
- Form: `axllm::AxCredentialProvider`
- Returns: `header map or credential error`
- Important options: chat, stream, embeddings, Responses, audio, retries

### `axllm::AIClient::owned_worker_factory`

Optional factory for an independent client worker with preserved configuration, authentication and routing. Built-in providers supply it; custom services may omit it without changing chat compatibility.

- Canonical Ax concept: `owned_client_factory`
- Kind: `method`
- Form: `axllm::AIClient::owned_worker_factory()`
- Returns: `worker factory or unavailable`
- Important options: owned configuration, shared balancer accounting, no borrowed client transfer

### `axllm::AxChatSession`

Optional normalized session capability for custom provider adapters. High-level programs own tool execution and continuation; chat-only services remain supported.

- Canonical Ax concept: `AxChatSession`
- Kind: `interface`
- Form: `axllm::AxChatSession`
- Returns: `run-owned chat session`
- Important options: normalized events, completed calls, submit results, steering, reasoning updates, close

### `axllm::AxStreamHandler`

Incremental, closeable provider event stream. Retry and failover stop once content is delivered.

- Canonical Ax concept: `AxProviderStream`
- Kind: `type`
- Form: `client.stream_each(request, handler)`
- Returns: `incremental chat events`
- Important options: next event, terminal error, consumer cancellation, upstream close

```cpp
client.stream_each(request, [&](const auto& event) { handle(event); return true; });
```

### `axllm::OpenAICompatibleClient`

OpenAI-compatible chat, stream, embedding, audio, and realtime provider boundary.

- Canonical Ax concept: `OpenAICompatibleClient`
- Kind: `type`
- Form: `axllm::OpenAICompatibleClient(options, transport)`
- Returns: `provider client`
- Important options: api key, model, base URL, transport

### `axllm::OpenAIResponsesClient`

OpenAI Responses provider mapping using the same Core-owned request and response contract.

- Canonical Ax concept: `OpenAIResponsesClient`
- Kind: `type`
- Form: `axllm::OpenAIResponsesClient(options, transport)`
- Returns: `provider client`
- Important options: api key, model, audio, realtime

### `axllm::GoogleGeminiClient`

Gemini provider mapping for chat, streaming, media, tools, embeddings, and usage normalization.

- Canonical Ax concept: `GoogleGeminiClient`
- Kind: `type`
- Form: `axllm::GoogleGeminiClient(options, transport)`
- Returns: `provider client`
- Important options: api key, model, embed model

### `axllm::GoogleGeminiClient::open_realtime_session`

Open a persistent Gemini Live 1 or Live Duplex 1 WebSocket interaction with scoped credentials.

- Canonical Ax concept: `GoogleGeminiClient::open_realtime_session`
- Kind: `method`
- Form: `axllm::GoogleGeminiClient::open_realtime_session`
- Returns: `GeminiLiveSession`
- Important options: model, optional scoped credentials, initial context, functions

### `axllm::GeminiLiveSession`

Send PCM audio, JPEG video, and tool results while reading normalized realtime events. Graceful completion waits for the provider's terminal status.

- Canonical Ax concept: `GeminiLiveSession`
- Kind: `type`
- Form: `axllm::GeminiLiveSession`
- Returns: `audio, transcript, tool, status and usage events`
- Important options: next event, send audio, send video, submit tool result, complete, close

### `axllm::AnthropicClient`

Anthropic provider mapping for messages, thinking, cache control, streaming, and usage normalization.

- Canonical Ax concept: `AnthropicClient`
- Kind: `type`
- Form: `axllm::AnthropicClient(options, transport)`
- Returns: `provider client`
- Important options: api key, model, thinking, cache control

### `axllm::AxUsageContext`

Application attribution merged from service defaults and per-call overrides.

- Canonical Ax concept: `AxUsageContext`
- Kind: `type`
- Form: `axllm::AxUsageContext`
- Returns: `usage context`
- Important options: tenant, user, request, run, feature, attributes

### `axllm::AxUsageEvent`

Normalized token usage and correlation data for one completed chat or embedding operation.

- Canonical Ax concept: `AxUsageEvent`
- Kind: `type`
- Form: `axllm::AxUsageEvent`
- Returns: `usage event`
- Important options: provider, model, tokens, context, correlation IDs, streaming

### `axllm::AxUsageObserver`

Best-effort process-wide callback for normalized usage events.

- Canonical Ax concept: `AxUsageObserver`
- Kind: `interface`
- Form: `axllm::AxUsageObserver`
- Returns: `usage observer`
- Important options: fail-open delivery, synchronous enqueue

### `axllm::set_usage_observer`

Register, replace, or clear the process-wide usage observer.

- Canonical Ax concept: `set_usage_observer`
- Kind: `function`
- Form: `axllm::set_usage_observer(observer)`
- Returns: `void`
- Important options: observer, clear

```cpp
axllm::set_usage_observer([&](auto event) { events.push_back(event); });
```

### `axllm::AxBeforeExecutionEvent`

Metadata and merged usage attribution for an operation awaiting authorization.

- Canonical Ax concept: `AxBeforeExecutionEvent`
- Kind: `type`
- Form: `axllm::AxBeforeExecutionEvent`
- Returns: `execution event`
- Important options: operation, context, execution path, program ID, provider, model, streaming

### `axllm::AxBeforeExecution`

Process-wide predicate invoked before program runs and standard model requests.

- Canonical Ax concept: `AxBeforeExecution`
- Kind: `interface`
- Form: `axllm::AxBeforeExecution`
- Returns: `decision or error`
- Important options: execution event, allow, deny

### `axllm::AxExecutionDeniedError`

An execution denial that retains any callback failure as its cause.

- Canonical Ax concept: `AxExecutionDeniedError`
- Kind: `type`
- Form: `axllm::AxExecutionDeniedError`
- Returns: `non-retryable execution error`
- Important options: operation, cause

### `axllm::set_before_execution`

Register, replace, or clear the process-wide execution guard.

- Canonical Ax concept: `set_before_execution`
- Kind: `function`
- Form: `axllm::set_before_execution(guard)`
- Returns: `void`
- Important options: guard, clear

### `axllm::AxRuntimeHooks`

Non-serializable rate limiter, tracer, and meter overrides for one service or program execution.

- Canonical Ax concept: `AxRuntimeHooks`
- Kind: `type`
- Form: `axllm::AxRuntimeHooks`
- Returns: `runtime hooks`
- Important options: rate limiter, tracer, meter, precedence

```cpp
axllm::AxRuntimeHooks hooks{limiter, tracer, meter};
```

### `axllm::AxRateLimitInfo`

Provider and model metadata supplied to a request-wrapper rate limiter.

- Canonical Ax concept: `AxRateLimitInfo`
- Kind: `type`
- Form: `axllm::AxRateLimitInfo`
- Returns: `rate-limit context`
- Important options: operation, provider, model, streaming, previous usage

### `axllm::AxRateLimiter`

Request wrapper that can delay, reject, or execute a chat or embedding request.

- Canonical Ax concept: `AxRateLimiter`
- Kind: `interface`
- Form: `axllm::AxRateLimiter`
- Returns: `provider result`
- Important options: next, metadata, errors

### `axllm::AxTracer`

Dependency-neutral tracer that creates metadata-only Ax spans.

- Canonical Ax concept: `AxTracer`
- Kind: `interface`
- Form: `axllm::AxTracer`
- Returns: `span`
- Important options: start span, parent span, fail-open

### `axllm::AxMeter`

Dependency-neutral meter for Ax counters, histograms, and gauges.

- Canonical Ax concept: `AxMeter`
- Kind: `interface`
- Form: `axllm::AxMeter`
- Returns: `instrument`
- Important options: counter, histogram, gauge, fail-open

### `axllm::AxGlobals`

Process-wide configuration for execution policy, runtime hooks, and usage observation.

- Canonical Ax concept: `AxGlobals`
- Kind: `type`
- Form: `axllm::AxGlobals`
- Returns: `global hooks`
- Important options: rate limiter, tracer, meter, usage observer

### `axllm::set_rate_limiter`

Register, replace, or clear the process-wide request-wrapper rate limiter.

- Canonical Ax concept: `set_rate_limiter`
- Kind: `function`
- Form: `axllm::set_rate_limiter(limiter)`
- Returns: `void`
- Important options: limiter, clear

```cpp
axllm::set_rate_limiter(limiter);
```

### `axllm::set_tracer`

Register, replace, or clear the process-wide dependency-neutral tracer.

- Canonical Ax concept: `set_tracer`
- Kind: `function`
- Form: `axllm::set_tracer(tracer)`
- Returns: `void`
- Important options: tracer, clear

```cpp
axllm::set_tracer(tracer);
```

### `axllm::set_meter`

Register, replace, or clear the process-wide dependency-neutral meter.

- Canonical Ax concept: `set_meter`
- Kind: `function`
- Form: `axllm::set_meter(meter)`
- Returns: `void`
- Important options: meter, clear

```cpp
axllm::set_meter(meter);
```

### `axllm::AxBalancer`

Retry and route requests across multiple provider services, with opt-in adaptive cost, reliability, and deadline routing.

- Canonical Ax concept: `AxBalancer`
- Kind: `type`
- Form: `axllm::AxBalancer(services, options)`
- Returns: `AI service`
- Important options: services, retry policy, capability requirements, adaptive strategy

### `axllm::AxBalancerAdaptiveStrategy`

Configure adaptive provider routing without changing the ordered default.

- Canonical Ax concept: `AxBalancerAdaptiveStrategy`
- Kind: `type`
- Form: `axllm::AxBalancerAdaptiveStrategy`
- Returns: `adaptive strategy`
- Important options: deadline, bad outcome cost, expected tokens, stable route keys, slice, stats store, routing events

### `axllm::AxBalancerStatsStore`

Store shared adaptive decision state with atomic observations.

- Canonical Ax concept: `AxBalancerStatsStore`
- Kind: `interface`
- Form: `axllm::AxBalancerStatsStore`
- Returns: `stats store`
- Important options: get, observe

### `axllm::AxInMemoryBalancerStatsStore`

Thread-safe in-memory adaptive stats store.

- Canonical Ax concept: `AxInMemoryBalancerStatsStore`
- Kind: `type`
- Form: `axllm::AxInMemoryBalancerStatsStore`
- Returns: `stats store`

### `axllm::create_balancer_route_stats`

Create neutral adaptive route statistics.

- Canonical Ax concept: `create_balancer_route_stats`
- Kind: `function`
- Form: `axllm::create_balancer_route_stats`
- Returns: `route stats`

### `axllm::update_balancer_route_stats`

Purely reduce one success or failure observation into route statistics.

- Canonical Ax concept: `update_balancer_route_stats`
- Kind: `function`
- Form: `axllm::update_balancer_route_stats`
- Returns: `route stats`
- Important options: current stats, observation

### `axllm::sample_balancer_route_health`

Sample failure and deadline-miss probability for adaptive exploration.

- Canonical Ax concept: `sample_balancer_route_health`
- Kind: `function`
- Form: `axllm::sample_balancer_route_health`
- Returns: `sampled health`
- Important options: route stats, deadline

### `axllm::MultiServiceRouter`

Choose a service by capability or model routing policy.

- Canonical Ax concept: `MultiServiceRouter`
- Kind: `type`
- Form: `axllm::MultiServiceRouter(services)`
- Returns: `AI service`
- Important options: services, routing

### `axllm::ProviderRouter::get_compatibility_report`

Rank request-compatible providers and summarize supported requirements, counting audio input and audio output independently.

- Canonical Ax concept: `ProviderRouter::get_compatibility_report`
- Kind: `method`
- Form: `axllm::ProviderRouter::get_compatibility_report`
- Returns: `provider names, scores and compatibility summary`
- Important options: request

### `axllm::ProviderRouter`

Route requests by capability, preserving native media for supporting providers and degrading only when required.

- Canonical Ax concept: `ProviderRouter`
- Kind: `type`
- Form: `axllm::ProviderRouter(providers, routing, processing)`
- Returns: `AI service`
- Important options: providers, routing, processing


## Agents And RLM

Run AxAgent through the RLM executor loop with stage instructions, validated evidence citations, persistent playbooks, and actor-code execution through an AxCodeRuntime session.

### `axllm::agent`

Create an AxAgent from a signature and agent/runtime options.

- Canonical Ax concept: `agent`
- Kind: `function`
- Form: `axllm::agent(signature, options)`
- Returns: `AxAgent`
- Important options: name, description, runtime, maxSteps, context fields, discovery, recall, functions, skills, skillsCatalog, memoriesCatalog, relevanceRanking, load observers, used observers, citations, playbook, instruction, instructionAddenda

```cpp
auto helper = axllm::agent("query:string -> answer:string");
```

### `axllm::AxAgent`

RLM agent with Core-owned envelopes, complete runtime-state export/restore, traces, discovery, recall, loaded skills and memories, usage observers, delegation, validated citations, stage instructions, persistent run-end learning, and verified playbook evolution.

- Canonical Ax concept: `AxAgent`
- Kind: `type`
- Form: `axllm::AxAgent(signature, options)`
- Returns: `agent program`
- Important options: executor model, runtime, policy, context, skills, memories, relevance ranking, observers, runtime state, optimizer metadata, citations, playbook

### `axllm::AxAgent::add_child_agent`

Register an owned child agent for serialized delegation through the parent invocation boundary. Scoped controls use parent/namespace.name paths.

- Canonical Ax concept: `add_child_agent`
- Kind: `method`
- Form: `axllm::AxAgent::add_child_agent(namespace, name, child)`
- Returns: `parent agent`
- Important options: namespace, name, child, independent conversation, child usage

### `axllm::AxAgent::streaming_forward`

Run the agent and stream the responder's deltas, as TypeScript's streamingForward does, after the distiller and executor run without streaming.

- Canonical Ax concept: `agent_streaming_forward`
- Kind: `method`
- Form: `axllm::AxAgent::streaming_forward(client, values, options, handler)`
- Returns: `responder deltas`
- Important options: deltas, versions, hidden citations, run control


## Flow

Compose AxGen, AxAgent, and nested flows into a portable program graph.

### `axllm::flow`

Create an AxFlow program graph or compile the portable Mermaid shorthand.

- Canonical Ax concept: `flow`
- Kind: `function`
- Form: `axllm::flow(options) / axllm::flow(mermaid, bindings)`
- Returns: `AxFlow`
- Important options: signature, nodes, conditions, carry, cache, returns, Mermaid roundtrip

```cpp
auto wf = axllm::flow();
```

### `axllm::AxFlow`

A workflow with a public signature, typed field bindings, ordered list execution and per-run progress reports.

- Canonical Ax concept: `AxFlow`
- Kind: `type`
- Form: `axllm::AxFlow(optionsOrMermaid, bindings)`
- Returns: `flow program`
- Important options: steps, state, parallel groups, nodeModels, returns

### `axllm::AxFlow::execute_fields`

Map each generator input to a state path. The plan reads the top-level fields in the mapping.

- Canonical Ax concept: `execute_fields`
- Kind: `method`
- Form: `axllm::AxFlow::execute_fields(name, program, fields)`
- Returns: `AxFlow`
- Important options: name, program, fields

```cpp
wf.execute_fields("draft", draft, axllm::object({{"ticket", "issue"}}));
```

### `axllm::AxFlow::execute_each`

Run a generator over a list with bounded concurrency. Bind inputs to paths within each item. Each unique item ID stays paired with its output in input order.

- Canonical Ax concept: `execute_each`
- Kind: `method`
- Form: `axllm::AxFlow::execute_each(name, program, items, id_field, fields, concurrency)`
- Returns: `AxFlow`
- Important options: name, program, items, id_field, fields, concurrency

```cpp
wf.execute_each("check", check, "docs", "id", axllm::object({{"text", "body"}}), 2);
```

### `axllm::AxFlow::returns_node`

Return the immediately preceding generator output. A single-sample identity projection can stream generator deltas.

- Canonical Ax concept: `returns_node`
- Kind: `method`
- Form: `axllm::AxFlow::returns_node(name)`
- Returns: `flow with terminal projection`
- Important options: name

```cpp
wf.returns_node("draft");
```

### `axllm::AxFlow::get_last_run_report`

Read the most recent invocation report. A whole-flow cache hit has fresh events and empty usage.

- Canonical Ax concept: `get_last_run_report`
- Kind: `method`
- Form: `axllm::AxFlow::get_last_run_report()`
- Returns: `run report`
- Important options: runId, status, durationMs, events, usage

```cpp
auto report = wf.get_last_run_report();
```

### `axllm::AxFlowPolicy`

Record selected inputs and a synchronous route. Replay under a new rule to count unchanged routes and identify unknown outcomes.

- Canonical Ax concept: `AxFlowPolicy`
- Kind: `type`
- Form: `axllm::ax_flow_policy(version, decide)`
- Returns: `policy`
- Important options: version, decide, record, replay

```cpp
auto policy = axllm::ax_flow_policy("v2", decide);
```

### `axllm::AxProgram::owned_worker_factory`

Optional factory for independent program state. Parallel groups require both client and program factories; otherwise the whole group runs serially with a fallback trace.

- Canonical Ax concept: `owned_program_factory`
- Kind: `method`
- Form: `axllm::AxProgram::owned_worker_factory()`
- Returns: `worker factory or unavailable`
- Important options: owned memory, per-node controls, deterministic result merge, cooperative cancellation


## Tools

Expose host functions to AxGen and AxAgent with typed argument and return schemas.

### `axllm::Tool`

Build a typed function tool. Rust uses `tool` because `fn` is reserved.

- Canonical Ax concept: `fn`
- Kind: `function`
- Form: `axllm::Tool(name, description, parameters, handler)`
- Returns: `tool builder or Tool`
- Important options: name, description, args, returns, handler, execution: blocking or background, cancellation-aware handler

```cpp
axllm::Tool search("search", "Search docs", axllm::object({}), handler);
```

### `axllm::Tool`

Callable tool descriptor with JSON-schema-compatible parameters and a host handler.

- Canonical Ax concept: `Tool`
- Kind: `type`
- Form: `axllm::Tool`
- Returns: `tool descriptor`
- Important options: parameters, returns, handler


## MCP

Use MCP clients and transports while keeping JSON-RPC lifecycle, tools, prompts, resources, OAuth, cancellation, and SSRF checks aligned.

### `axllm::AxMCPClient`

MCP client that lists tools/prompts/resources and converts MCP tools to Ax functions. `call_tool` waits for a modern server's task; `call_tool(name, args, {"taskHandling": "expose"})` returns it as its CreateTaskResult, and `call_tool_outcome` returns `{kind: complete, result}` or `{kind: task, task}`, as TypeScript's callTool taskHandling and callToolOutcome. A legacy server's task-shaped result is a complete result.

- Canonical Ax concept: `AxMCPClient`
- Kind: `type`
- Form: `axllm::AxMCPClient(transport, options)`
- Returns: `MCP client`
- Important options: transport, client info, roots, tool overrides, host tool authorization, task handling (await or expose), tool call outcome

```cpp
axllm::AxMCPClient client(transport);
```

### `axllm::AxMCPStreamableHTTPTransport`

Streamable HTTP transport with session headers, OAuth options, and SSRF protection.

- Canonical Ax concept: `AxMCPStreamableHTTPTransport`
- Kind: `type`
- Form: `axllm::AxMCPStreamableHTTPTransport(endpoint, options)`
- Returns: `MCP transport`
- Important options: endpoint, headers, OAuth, SSRF protection

### `axllm::AxMCPWebSocketTransport`

WebSocket transport with request-local pending ownership, send failure cleanup, cancellation, and close settlement. Batching requires MCP 2025-03-26.

- Canonical Ax concept: `AxMCPWebSocketTransport`
- Kind: `type`
- Form: `axllm::AxMCPWebSocketTransport(url, socket_factory)`
- Returns: `MCP transport`
- Important options: URL, socket factory, protocol version

### `axllm::AxMCPStdioTransport`

Stdio transport with JSON-RPC framing for local MCP servers.

- Canonical Ax concept: `AxMCPStdioTransport`
- Kind: `type`
- Form: `axllm::AxMCPStdioTransport(command, options)`
- Returns: `MCP transport`
- Important options: command, args, env


## Runtime Profiles

Run RLM actor code through the portable AxCodeRuntime and optional target-specific runtime profiles.

### `axllm::ProcessCodeRuntime`

Process/JSONL runtime adapter for actor-code sessions and runtime protocol tests.

- Canonical Ax concept: `ProcessCodeRuntime`
- Kind: `type`
- Form: `axllm::RuntimeProtocolClient(transport)`
- Returns: `AxCodeRuntime`
- Important options: command, env, cwd, timeout

```cpp
auto runtime = axllm::RuntimeProtocolClient(transport);
```

### `axllm::RuntimeCapabilities`

Runtime capability envelope visible to the agent runtime policy.

- Canonical Ax concept: `RuntimeCapabilities`
- Kind: `type`
- Form: `axllm::RuntimeCapabilities`
- Returns: `capability record`
- Important options: language, snapshot, patch, abort, usage instructions

### `axllm::RuntimeEnvelope`

Actor primitive envelope for final, clarification, discovery, recall, used, guidance, and runtime results.

- Canonical Ax concept: `RuntimeEnvelope`
- Kind: `type`
- Form: `axllm::RuntimeEnvelope`
- Returns: `runtime envelope`
- Important options: type, args, result, error

### `javascript-quickjs`

Optional runtime profile for javascript actor code.

- Canonical Ax concept: `runtime-profile:javascript-quickjs`
- Kind: `runtime-profile`
- Form: `tools/axir verify --targets cpp --runtime-profiles javascript-quickjs`
- Returns: `AxCodeRuntime-compatible actor execution profile`
- Important options: actor language: javascript, support mode: embedded, dependency mode: optional-build, feature gate: AX_BUILD_QUICKJS_PROFILE, environment gate: AXIR_QUICKJS_CFLAGS, environment gate: AXIR_QUICKJS_LDFLAGS

### `python-pyodide`

Optional runtime profile for python actor code.

- Canonical Ax concept: `runtime-profile:python-pyodide`
- Kind: `runtime-profile`
- Form: `tools/axir verify --targets cpp --runtime-profiles python-pyodide`
- Returns: `AxCodeRuntime-compatible actor execution profile`
- Important options: actor language: python, support mode: process-adapter, dependency mode: optional-env, environment gate: AXIR_PYODIDE_RUNTIME_SERVER, environment gate: AXIR_PYODIDE_RESOLVE


## Optimizers

Optimize Ax programs through BootstrapFewShot -> GEPA composition and evolve program or agent playbooks through grounded, budgeted, rollback-safe learning.

### `axllm::optimize`

Convenience optimizer helper that composes AxBootstrapFewShot before AxGEPA and returns an artifact without applying final component changes.

- Canonical Ax concept: `optimize`
- Kind: `function`
- Form: `axllm::optimize(program, student, examples, options, teacher)`
- Returns: `optimized artifact`
- Important options: student/client, teacher/reflection client, metric budget, bootstrap

```cpp
auto artifact = axllm::optimize(qa, client, train, axllm::object({}), &reflection);
```

### `axllm::playbook`

Bind an ACE-backed playbook to a program; agents also expose an agent-bound playbook handle.

- Canonical Ax concept: `playbook`
- Kind: `function`
- Form: `axllm::playbook(program, student, options)`
- Returns: `AxPlaybook`
- Important options: student/client, teacher, seed snapshot, online updates, verification budget

```cpp
auto pb = axllm::playbook(program, client);
```

### `axllm::AxPlaybook`

Persistent playbook with render/update/snapshot operations and agent-bound verified evolve over train/validation task sets.

- Canonical Ax concept: `AxPlaybook`
- Kind: `type`
- Form: `axllm::AxPlaybook / agent.playbook(...)`
- Returns: `playbook handle`
- Important options: verify, minHeldInGain, epsilon, runsPerTask, maxMetricCalls, maxProposals

### `axllm::AxBootstrapFewShot`

Few-shot demonstration optimizer that selects successful evaluator rollouts before prompt/component evolution.

- Canonical Ax concept: `AxBootstrapFewShot`
- Kind: `type`
- Form: `axllm::AxBootstrapFewShot(options)`
- Returns: `optimizer engine`
- Important options: quality threshold, max demos, max rounds, batch size

```cpp
axllm::AxBootstrapFewShot bootstrap(axllm::object({{"qualityThreshold", 0.7}}));
```

### `axllm::AxGEPA`

GEPA engine with Core-owned reflection, Pareto and bootstrap behavior. Artifacts report original-program baselineScore/baselineScores at the top level and in metadata, independently of the final frontier.

- Canonical Ax concept: `AxGEPA`
- Kind: `type`
- Form: `axllm::AxGEPA(reflection, options)`
- Returns: `optimizer engine`
- Important options: reflection client, budget, metric, candidate count, baselineScore, baselineScores

```cpp
axllm::AxGEPA engine(reflection_client);
```

### `axllm::OptimizerEngine`

Optimizer boundary consumed by AxGen, AxAgent, and AxFlow optimization helpers.

- Canonical Ax concept: `OptimizerEngine`
- Kind: `interface`
- Form: `axllm::OptimizerEngine::optimize(request, evaluator)`
- Returns: `optimized artifact`
- Important options: request, evaluator

### `axllm::OptimizerEvaluator`

Evaluator callback boundary used by generated optimizers.

- Canonical Ax concept: `OptimizerEvaluator`
- Kind: `interface`
- Form: `axllm::OptimizerEvaluator::evaluate(request)`
- Returns: `score/evidence result`
- Important options: dataset rows, candidate map, evidence


## Errors And Values

Handle target-native errors and dynamic values at Ax host boundaries.

### `AxDecisionRefusalError`

Terminal decision-field refusal; retains field path and provider provenance.

- Canonical Ax concept: `AxDecisionRefusalError`
- Kind: `type`
- Form: `AxDecisionRefusalError`
- Returns: `error`
- Important options: fieldPath, provenance

### `axllm::AxGenerateError`

Generation boundary failure retaining the original cause; cancellation propagates unchanged.

- Canonical Ax concept: `AxGenerateError`
- Kind: `type`
- Form: `axllm::AxGenerateError`
- Returns: `error`
- Important options: message, cause

### `axllm::AxError`

Target-native error envelope for validation, provider, runtime, MCP, and optimizer failures.

- Canonical Ax concept: `AxError`
- Kind: `type`
- Form: `axllm::AxError with target-native error handling`
- Returns: `error`
- Important options: category, message, status, code, retryable

### `axllm::Value`

Dynamic JSON-like value boundary used by generated package APIs, tools, providers, MCP, and runtime sessions.

- Canonical Ax concept: `Value`
- Kind: `type`
- Form: `axllm::Value`
- Returns: `dynamic value`
- Important options: string, number, boolean, object, array, null
