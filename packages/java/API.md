# Ax for Java API Reference

This generated API reference is emitted by AxIR from compiler-owned metadata. Do not edit it by hand; change the AxIR generator and regenerate packages instead.

## Package

- Target: `java`
- Package: `dev.axllm:ax`
- AxIR contract: `0.1`

## Signatures

Describe typed Ax inputs and outputs once, then reuse that shape for schemas, prompts, validation, tools, and structured results.

### `Ax.s`

Parse an Ax string signature into the target language signature object.

- Canonical Ax concept: `s`
- Kind: `function`
- Form: `Ax.s(String signature)`
- Returns: `AxSignature`

```java
AxSignature sig = Ax.s("question:string -> answer:string");
```

### `Ax.f`

Build signatures and field types fluently when the target has a fluent helper.

- Canonical Ax concept: `f`
- Kind: `function`
- Form: `Ax.f().input(...).output(...)`
- Returns: `signature builder or field factory`
- Important options: input fields, output fields, field descriptions, constraints

### `AxSignature`

Parsed signature with input/output fields, descriptions, and JSON schema helpers.

- Canonical Ax concept: `AxSignature`
- Kind: `type`
- Form: `AxSignature`
- Returns: `signature object`
- Important options: inputs, outputs, description


## AxGen

Run structured generation with Core-owned prompts, indexed multi-sampling, result selection, tool loops, retries, streaming folds, traces, usage, examples, and field processors.

### `Ax.ax`

Create an AxGen program from a string or parsed signature.

- Canonical Ax concept: `ax`
- Kind: `function`
- Form: `Ax.ax(signature)`
- Returns: `AxGen`
- Important options: functions, examples, demos, sample count, result picker, modelConfig, maxRetries, streaming assertions, field processors, control, asyncMode

```java
AxGen qa = Ax.ax("question:string -> answer:string");
```

### `Ax.novelF1Score`

Score novel multiset token overlap after Unicode normalization and history/stopword exclusion. Two empty filtered answers score one; a single empty answer scores zero.

- Canonical Ax concept: `Ax.novelF1Score`
- Kind: `function`
- Form: `Ax.novelF1Score`
- Returns: `score in [0, 1]`
- Important options: history, prediction, ground truth, return recall

### `Ax.f1Score`

Score multiset token overlap between a prediction and the ground truth after Unicode normalization. Every normalized token counts, including stopwords.

- Canonical Ax concept: `Ax.f1Score`
- Kind: `function`
- Form: `Ax.f1Score`
- Returns: `score in [0, 1]`
- Important options: prediction, ground truth

### `AxGen`

Structured generation program with indexed multi-sampling, winner selection, forward, streaming, optimization, trace, usage, and tool-call behavior.

- Canonical Ax concept: `AxGen`
- Kind: `type`
- Form: `new AxGen(signature)`
- Returns: `program object`
- Important options: signature, functions, examples, demos, sample count, result picker, memory, prompt template

### `Ax.runControl`

Create a controller for scoped steering, reasoning updates, cancellation, and queued/applied lifecycle events. Pass it through forward options.

- Canonical Ax concept: `run_control`
- Kind: `function`
- Form: `Ax.runControl()`
- Returns: `AxRunControl`

```java
var control = Ax.runControl();
```

### `AxRunControl`

Run control shared by active and future descendant programs. Cancellation reports unresolved work and does not undo external effects.

- Canonical Ax concept: `AxRunControl`
- Kind: `type`
- Form: `AxRunControl`
- Returns: `run controller`
- Important options: steer, thinking token budget, target path, abort, event listener

### `AxCachingFunction`

TypeScript's cachingFunction: read and store finished AxGen outputs by key. The forward call's function comes first, then the program's, then the process-wide one, and a run control skips the cache.

- Canonical Ax concept: `AxCachingFunction`
- Kind: `type`
- Form: `Map<String, Object> apply(String key, Map<String, Object> value)`
- Returns: `stored output or miss`
- Important options: read, store, SHA-256 key, streamed hit as one delta

```java
AxGen qa = new AxGen(Ax.s("question:string -> answer:string"), Map.of("cachingFunction", cache));
```

### `AxGlobals.setCachingFunction`

Register, replace, or clear the process-wide AxGen caching function.

- Canonical Ax concept: `set_caching_function`
- Kind: `function`
- Form: `AxGlobals.setCachingFunction(fn)`
- Returns: `void`
- Important options: caching function, clear

```java
AxGlobals.setCachingFunction(cache);
```


## AxAI

Call supported providers through the shared provider descriptor registry, scripted transports, routers, and balancers.

### `Ax.ai`

Create a provider client from a named deployment profile and options.

- Canonical Ax concept: `ai`
- Kind: `function`
- Form: `Ax.ai(provider, options)`
- Returns: `AI client/service`
- Important options: api key or credential provider, model, api URL, headers, transport

```java
AxAIService client = Ax.ai("openai", Map.of("apiKey", System.getenv("OPENAI_API_KEY")));
```

### `Ax.googleGeminiDecisions`

Create the native Google Gemini Decisions client for named yes/no, choice and score questions. Default model: gemini-decision-1.

- Canonical Ax concept: `google_gemini_decisions`
- Kind: `function`
- Form: `Ax.googleGeminiDecisions`
- Returns: `AxAIGoogleGeminiDecisionsClient`
- Important options: API key or credential provider, multimodal input, timeout, retry, cancellation

### `AxAIGoogleGeminiDecisionsClient`

Native create requests retain named answers, probability distributions, confidence, fractional scores and zero-output usage. Signature adapters accept required boolean/class/score fields.

- Canonical Ax concept: `AxAIGoogleGeminiDecisionsClient`
- Kind: `type`
- Form: `AxAIGoogleGeminiDecisionsClient`
- Returns: `native Gemini Decisions response JSON`
- Important options: create / Create, named questions, text/image/audio/video/PDF

### `Ax.openaiDecisions`

Create the native OpenAI Decisions client for ordered predicate, choice and score questions. Default model: gpt-6-luna.

- Canonical Ax concept: `openai_decisions`
- Kind: `function`
- Form: `Ax.openaiDecisions`
- Returns: `AxAIOpenAIDecisionsClient`
- Important options: API key or credential provider, inline images, timeout, retry, cancellation

### `AxAIOpenAIDecisionsClient`

Native create requests preserve ordered answers, refusals, distributions, fractional scores and full usage. Signature adapters accept required boolean/class fields.

- Canonical Ax concept: `AxAIOpenAIDecisionsClient`
- Kind: `type`
- Form: `AxAIOpenAIDecisionsClient`
- Returns: `native Decisions response JSON`
- Important options: create / Create, question names, boolean or string choices, safety_identifier

### `Ax.typesafe`

Create the native Typesafe/Jev client separately from ordinary AI services. Default model: jev-latest.

- Canonical Ax concept: `typesafe`
- Kind: `function`
- Form: `Ax.typesafe(options)`
- Returns: `AxAITypesafeClient`
- Important options: api key or credential provider, endpoint, transport, timeout, retry

### `AxAITypesafeClient`

Native System One questions and model discovery. Returns typed Noul probabilities, Choice labels, fractional Score positions, model, and usage.

- Canonical Ax concept: `AxAITypesafeClient`
- Kind: `type`
- Form: `AxAITypesafeClient`
- Returns: `native Typesafe responses`
- Important options: system_one / systemOne / SystemOne, list_models / listModels / ListModels, structured or null entries, cancellation

### `AxCancellationToken`

Reusable one-shot cancellation for provider calls, streams, retries, and event-clock sleeps. Go uses context.Context.

- Canonical Ax concept: `AxCancellationToken`
- Kind: `type`
- Form: `new AxCancellationToken()`
- Returns: `cancellation token or context`
- Important options: first reason wins, removable wake subscriptions, non-retryable cancellation

### `AxAIServiceAbortedError`

Terminal provider error raised when caller cancellation is observed.

- Canonical Ax concept: `AxAIServiceAbortedError`
- Kind: `error`
- Form: `new AxAIServiceAbortedError(reason)`
- Returns: `non-retryable provider error`
- Important options: reason preservation, no retry, no provider failover

### `Ax.getSupportedAIModels`

Return the AxIR-backed provider and model catalog, including dynamic named profiles and portable capability metadata.

- Canonical Ax concept: `get_supported_ai_models`
- Kind: `function`
- Form: `Ax.getSupportedAIModels(type)`
- Returns: `provider catalog entries`
- Important options: type filter, thinkingLevels, serviceTiers, isDynamic

```java
List<Object> catalog = Ax.getSupportedAIModels();
```

### `OpenAICompatibleClient.CredentialRequest`

Request metadata passed to a renewable credential callback for every transport attempt.

- Canonical Ax concept: `AxCredentialRequest`
- Kind: `type`
- Form: `OpenAICompatibleClient.CredentialRequest`
- Returns: `credential request`
- Important options: profile, operation, method, URL

### `OpenAICompatibleClient.CredentialProvider`

Return fresh request headers that override static profile authentication.

- Canonical Ax concept: `AxCredentialProvider`
- Kind: `interface`
- Form: `OpenAICompatibleClient.CredentialProvider`
- Returns: `header map or credential error`
- Important options: chat, stream, embeddings, Responses, audio, retries

### `AiClient.ownedWorkerFactory`

Optional factory for an independent client worker with preserved configuration, authentication and routing. Built-in providers supply it; custom services may omit it without changing chat compatibility.

- Canonical Ax concept: `owned_client_factory`
- Kind: `method`
- Form: `AiClient.ownedWorkerFactory()`
- Returns: `worker factory or unavailable`
- Important options: owned configuration, shared balancer accounting, no borrowed client transfer

### `AxChatSession`

Optional normalized session capability for custom provider adapters. High-level programs own tool execution and continuation; chat-only services remain supported.

- Canonical Ax concept: `AxChatSession`
- Kind: `interface`
- Form: `AxChatSession`
- Returns: `run-owned chat session`
- Important options: normalized events, completed calls, submit results, steering, reasoning updates, close

### `AxChatStream`

Incremental, closeable provider event stream. Retry and failover stop once content is delivered.

- Canonical Ax concept: `AxProviderStream`
- Kind: `type`
- Form: `client.openStream(request)`
- Returns: `incremental chat events`
- Important options: next event, terminal error, consumer cancellation, upstream close

```java
try (AxChatStream stream = client.openStream(request)) { for (var event : stream) handle(event); }
```

### `OpenAICompatibleClient`

OpenAI-compatible chat, stream, embedding, audio, and realtime provider boundary.

- Canonical Ax concept: `OpenAICompatibleClient`
- Kind: `type`
- Form: `new OpenAICompatibleClient(options)`
- Returns: `provider client`
- Important options: api key, model, base URL, transport

### `OpenAIResponsesClient`

OpenAI Responses provider mapping using the same Core-owned request and response contract.

- Canonical Ax concept: `OpenAIResponsesClient`
- Kind: `type`
- Form: `new OpenAIResponsesClient(options)`
- Returns: `provider client`
- Important options: api key, model, audio, realtime

### `GoogleGeminiClient`

Gemini provider mapping for chat, streaming, media, tools, embeddings, and usage normalization.

- Canonical Ax concept: `GoogleGeminiClient`
- Kind: `type`
- Form: `new GoogleGeminiClient(options)`
- Returns: `provider client`
- Important options: api key, model, embed model

### `GoogleGeminiClient.openRealtimeSession`

Open a persistent Gemini Live 1 or Live Duplex 1 WebSocket interaction with scoped credentials.

- Canonical Ax concept: `GoogleGeminiClient.openRealtimeSession`
- Kind: `method`
- Form: `GoogleGeminiClient.openRealtimeSession`
- Returns: `GeminiLiveSession`
- Important options: model, optional scoped credentials, initial context, functions

### `GeminiLiveSession`

Send PCM audio, JPEG video, and tool results while reading normalized realtime events. Graceful completion waits for the provider's terminal status.

- Canonical Ax concept: `GeminiLiveSession`
- Kind: `type`
- Form: `GeminiLiveSession`
- Returns: `audio, transcript, tool, status and usage events`
- Important options: next event, send audio, send video, submit tool result, complete, close

### `AnthropicClient`

Anthropic provider mapping for messages, thinking, cache control, streaming, and usage normalization.

- Canonical Ax concept: `AnthropicClient`
- Kind: `type`
- Form: `new AnthropicClient(options)`
- Returns: `provider client`
- Important options: api key, model, thinking, cache control

### `Map<String, Object>`

Application attribution merged from service defaults and per-call overrides.

- Canonical Ax concept: `AxUsageContext`
- Kind: `type`
- Form: `Map<String, Object>`
- Returns: `usage context`
- Important options: tenant, user, request, run, feature, attributes

### `AxUsageEvent`

Normalized token usage and correlation data for one completed chat or embedding operation.

- Canonical Ax concept: `AxUsageEvent`
- Kind: `type`
- Form: `AxUsageEvent`
- Returns: `usage event`
- Important options: provider, model, tokens, context, correlation IDs, streaming

### `AxUsageObserver`

Best-effort process-wide callback for normalized usage events.

- Canonical Ax concept: `AxUsageObserver`
- Kind: `interface`
- Form: `AxUsageObserver`
- Returns: `usage observer`
- Important options: fail-open delivery, synchronous enqueue

### `AxGlobals.setUsageObserver`

Register, replace, or clear the process-wide usage observer.

- Canonical Ax concept: `set_usage_observer`
- Kind: `function`
- Form: `AxGlobals.setUsageObserver(observer)`
- Returns: `void`
- Important options: observer, clear

```java
AxGlobals.setUsageObserver(events::add);
```

### `AxBeforeExecutionEvent`

Metadata and merged usage attribution for an operation awaiting authorization.

- Canonical Ax concept: `AxBeforeExecutionEvent`
- Kind: `type`
- Form: `AxBeforeExecutionEvent`
- Returns: `execution event`
- Important options: operation, context, execution path, program ID, provider, model, streaming

### `AxBeforeExecution`

Process-wide predicate invoked before program runs and standard model requests.

- Canonical Ax concept: `AxBeforeExecution`
- Kind: `interface`
- Form: `AxBeforeExecution`
- Returns: `decision or error`
- Important options: execution event, allow, deny

### `AxExecutionDeniedError`

An execution denial that retains any callback failure as its cause.

- Canonical Ax concept: `AxExecutionDeniedError`
- Kind: `type`
- Form: `AxExecutionDeniedError`
- Returns: `non-retryable execution error`
- Important options: operation, cause

### `AxGlobals.setBeforeExecution`

Register, replace, or clear the process-wide execution guard.

- Canonical Ax concept: `set_before_execution`
- Kind: `function`
- Form: `AxGlobals.setBeforeExecution(guard)`
- Returns: `void`
- Important options: guard, clear

### `AxRuntimeHooks`

Non-serializable rate limiter, tracer, and meter overrides for one service or program execution.

- Canonical Ax concept: `AxRuntimeHooks`
- Kind: `type`
- Form: `new AxRuntimeHooks(rateLimiter, tracer, meter)`
- Returns: `runtime hooks`
- Important options: rate limiter, tracer, meter, precedence

```java
AxRuntimeHooks hooks = new AxRuntimeHooks(limiter, tracer, meter);
```

### `AxRateLimitInfo`

Provider and model metadata supplied to a request-wrapper rate limiter.

- Canonical Ax concept: `AxRateLimitInfo`
- Kind: `type`
- Form: `AxRateLimitInfo`
- Returns: `rate-limit context`
- Important options: operation, provider, model, streaming, previous usage

### `AxRateLimiter`

Request wrapper that can delay, reject, or execute a chat or embedding request.

- Canonical Ax concept: `AxRateLimiter`
- Kind: `interface`
- Form: `AxRateLimiter`
- Returns: `provider result`
- Important options: next, metadata, errors

### `AxTracer`

Dependency-neutral tracer that creates metadata-only Ax spans.

- Canonical Ax concept: `AxTracer`
- Kind: `interface`
- Form: `AxTracer`
- Returns: `span`
- Important options: start span, parent span, fail-open

### `AxMeter`

Dependency-neutral meter for Ax counters, histograms, and gauges.

- Canonical Ax concept: `AxMeter`
- Kind: `interface`
- Form: `AxMeter`
- Returns: `instrument`
- Important options: counter, histogram, gauge, fail-open

### `AxGlobals`

Process-wide configuration for execution policy, runtime hooks, and usage observation.

- Canonical Ax concept: `AxGlobals`
- Kind: `type`
- Form: `AxGlobals`
- Returns: `global hooks`
- Important options: rate limiter, tracer, meter, usage observer

### `AxGlobals.setRateLimiter`

Register, replace, or clear the process-wide request-wrapper rate limiter.

- Canonical Ax concept: `set_rate_limiter`
- Kind: `function`
- Form: `AxGlobals.setRateLimiter(limiter)`
- Returns: `void`
- Important options: limiter, clear

```java
AxGlobals.setRateLimiter(limiter);
```

### `AxGlobals.setTracer`

Register, replace, or clear the process-wide dependency-neutral tracer.

- Canonical Ax concept: `set_tracer`
- Kind: `function`
- Form: `AxGlobals.setTracer(tracer)`
- Returns: `void`
- Important options: tracer, clear

```java
AxGlobals.setTracer(tracer);
```

### `AxGlobals.setMeter`

Register, replace, or clear the process-wide dependency-neutral meter.

- Canonical Ax concept: `set_meter`
- Kind: `function`
- Form: `AxGlobals.setMeter(meter)`
- Returns: `void`
- Important options: meter, clear

```java
AxGlobals.setMeter(meter);
```

### `AxBalancer`

Retry and route requests across multiple provider services, with opt-in adaptive cost, reliability, and deadline routing.

- Canonical Ax concept: `AxBalancer`
- Kind: `type`
- Form: `new AxBalancer(services, options)`
- Returns: `AI service`
- Important options: services, retry policy, capability requirements, adaptive strategy

### `AxBalancerAdaptiveStrategy`

Configure adaptive provider routing without changing the ordered default.

- Canonical Ax concept: `AxBalancerAdaptiveStrategy`
- Kind: `type`
- Form: `AxBalancerAdaptiveStrategy`
- Returns: `adaptive strategy`
- Important options: deadline, bad outcome cost, expected tokens, stable route keys, slice, stats store, routing events

### `AxBalancerStatsStore`

Store shared adaptive decision state with atomic observations.

- Canonical Ax concept: `AxBalancerStatsStore`
- Kind: `interface`
- Form: `AxBalancerStatsStore`
- Returns: `stats store`
- Important options: get, observe

### `AxInMemoryBalancerStatsStore`

Thread-safe in-memory adaptive stats store.

- Canonical Ax concept: `AxInMemoryBalancerStatsStore`
- Kind: `type`
- Form: `AxInMemoryBalancerStatsStore`
- Returns: `stats store`

### `AxBalancerAdaptive.createRouteStats`

Create neutral adaptive route statistics.

- Canonical Ax concept: `create_balancer_route_stats`
- Kind: `function`
- Form: `AxBalancerAdaptive.createRouteStats`
- Returns: `route stats`

### `AxBalancerAdaptive.updateRouteStats`

Purely reduce one success or failure observation into route statistics.

- Canonical Ax concept: `update_balancer_route_stats`
- Kind: `function`
- Form: `AxBalancerAdaptive.updateRouteStats`
- Returns: `route stats`
- Important options: current stats, observation

### `AxBalancerAdaptive.sampleRouteHealth`

Sample failure and deadline-miss probability for adaptive exploration.

- Canonical Ax concept: `sample_balancer_route_health`
- Kind: `function`
- Form: `AxBalancerAdaptive.sampleRouteHealth`
- Returns: `sampled health`
- Important options: route stats, deadline

### `MultiServiceRouter`

Choose a service by capability or model routing policy.

- Canonical Ax concept: `MultiServiceRouter`
- Kind: `type`
- Form: `new AxMultiServiceRouter(services)`
- Returns: `AI service`
- Important options: services, routing

### `AxProviderRouter.getCompatibilityReport`

Rank request-compatible providers and summarize supported requirements, counting audio input and audio output independently.

- Canonical Ax concept: `AxProviderRouter.getCompatibilityReport`
- Kind: `method`
- Form: `AxProviderRouter.getCompatibilityReport`
- Returns: `provider names, scores and compatibility summary`
- Important options: request

### `ProviderRouter`

Route requests by capability, preserving native media for supporting providers and degrading only when required.

- Canonical Ax concept: `ProviderRouter`
- Kind: `type`
- Form: `new AxProviderRouter(providers, routing, processing)`
- Returns: `AI service`
- Important options: providers, routing, processing


## Agents And RLM

Run AxAgent through the RLM executor loop with stage instructions, validated evidence citations, persistent playbooks, and actor-code execution through an AxCodeRuntime session.

### `Ax.agent`

Create an AxAgent from a signature and agent/runtime options.

- Canonical Ax concept: `agent`
- Kind: `function`
- Form: `Ax.agent(signature, options)`
- Returns: `AxAgent`
- Important options: name, description, runtime, maxSteps, context fields, discovery, recall, functions, skills, skillsCatalog, memoriesCatalog, relevanceRanking, load observers, used observers, citations, playbook, instruction, instructionAddenda

```java
AxAgent helper = Ax.agent("query:string -> answer:string", Map.of());
```

### `AxAgent`

RLM agent with Core-owned envelopes, complete runtime-state export/restore, traces, discovery, recall, loaded skills and memories, usage observers, delegation, validated citations, stage instructions, persistent run-end learning, and verified playbook evolution.

- Canonical Ax concept: `AxAgent`
- Kind: `type`
- Form: `new AxAgent(signature, options)`
- Returns: `agent program`
- Important options: executor model, runtime, policy, context, skills, memories, relevance ranking, observers, runtime state, optimizer metadata, citations, playbook

### `AxAgent.addChildAgent`

Register an owned child agent for serialized delegation through the parent invocation boundary. Scoped controls use parent/namespace.name paths.

- Canonical Ax concept: `add_child_agent`
- Kind: `method`
- Form: `AxAgent.addChildAgent(namespace, name, child)`
- Returns: `parent agent`
- Important options: namespace, name, child, independent conversation, child usage

### `AxAgent.streamingForward`

Run the agent and stream the responder's deltas, as TypeScript's streamingForward does, after the distiller and executor run without streaming.

- Canonical Ax concept: `agent_streaming_forward`
- Kind: `method`
- Form: `AxAgent.streamingForward(client, values, options)`
- Returns: `responder deltas`
- Important options: deltas, versions, hidden citations, run control


## Flow

Compose AxGen, AxAgent, and nested flows into a portable program graph.

### `Ax.flow`

Create an AxFlow program graph or compile the portable Mermaid shorthand.

- Canonical Ax concept: `flow`
- Kind: `function`
- Form: `Ax.flow(options) / Ax.flow(mermaid, bindings)`
- Returns: `AxFlow`
- Important options: signature, nodes, conditions, carry, cache, returns, Mermaid roundtrip

```java
AxFlow wf = Ax.flow(Map.of());
```

### `AxFlow`

A workflow with a public signature, typed field bindings, ordered list execution and per-run progress reports.

- Canonical Ax concept: `AxFlow`
- Kind: `type`
- Form: `new AxFlow(optionsOrMermaid, bindings)`
- Returns: `flow program`
- Important options: steps, state, parallel groups, nodeModels, returns

### `AxFlow.executeFields`

Map each generator input to a state path. The plan reads the top-level fields in the mapping.

- Canonical Ax concept: `execute_fields`
- Kind: `method`
- Form: `AxFlow.executeFields(name, program, fields)`
- Returns: `AxFlow`
- Important options: name, program, fields

```java
wf.executeFields("draft", draft, Map.of("ticket", "issue"));
```

### `AxFlow.executeEach`

Run a generator over a list with bounded concurrency. Bind inputs to paths within each item. Each unique item ID stays paired with its output in input order.

- Canonical Ax concept: `execute_each`
- Kind: `method`
- Form: `AxFlow.executeEach(name, program, items, idField, fields, concurrency)`
- Returns: `AxFlow`
- Important options: name, program, items, id_field, fields, concurrency

```java
wf.executeEach("check", check, "docs", "id", Map.of("text", "body"), 2);
```

### `AxFlow.returnsNode`

Return the immediately preceding generator output. A single-sample identity projection can stream generator deltas.

- Canonical Ax concept: `returns_node`
- Kind: `method`
- Form: `AxFlow.returnsNode(name)`
- Returns: `flow with terminal projection`
- Important options: name

```java
wf.returnsNode("draft");
```

### `AxFlow.getLastRunReport`

Read the most recent invocation report. A whole-flow cache hit has fresh events and empty usage.

- Canonical Ax concept: `get_last_run_report`
- Kind: `method`
- Form: `AxFlow.getLastRunReport()`
- Returns: `run report`
- Important options: runId, status, durationMs, events, usage

```java
var report = wf.getLastRunReport();
```

### `AxFlow.Policy`

Record selected inputs and a synchronous route. Replay under a new rule to count unchanged routes and identify unknown outcomes.

- Canonical Ax concept: `AxFlowPolicy`
- Kind: `type`
- Form: `Ax.flowPolicy(version, decide)`
- Returns: `policy`
- Important options: version, decide, record, replay

```java
var policy = Ax.flowPolicy("v2", decide);
```

### `AxProgram.ownedWorkerFactory`

Optional factory for independent program state. Parallel groups require both client and program factories; otherwise the whole group runs serially with a fallback trace.

- Canonical Ax concept: `owned_program_factory`
- Kind: `method`
- Form: `AxProgram.ownedWorkerFactory()`
- Returns: `worker factory or unavailable`
- Important options: owned memory, per-node controls, deterministic result merge, cooperative cancellation


## Tools

Expose host functions to AxGen and AxAgent with typed argument and return schemas.

### `Ax.fn`

Build a typed function tool. Rust uses `tool` because `fn` is reserved.

- Canonical Ax concept: `fn`
- Kind: `function`
- Form: `Ax.fn(name).description(...).arg(...).handler(...).build()`
- Returns: `tool builder or Tool`
- Important options: name, description, args, returns, handler, execution: blocking or background, cancellation-aware handler

```java
Tool search = Ax.fn("search").description("Search docs").build();
```

### `Tool`

Callable tool descriptor with JSON-schema-compatible parameters and a host handler.

- Canonical Ax concept: `Tool`
- Kind: `type`
- Form: `Tool`
- Returns: `tool descriptor`
- Important options: parameters, returns, handler


## MCP

Use MCP clients and transports while keeping JSON-RPC lifecycle, tools, prompts, resources, OAuth, cancellation, and SSRF checks aligned.

### `AxMCPClient`

MCP client that lists tools/prompts/resources and converts MCP tools to Ax functions. `callTool` waits for a modern server's task; `callTool(name, args, Map.of("taskHandling", "expose"))` returns it as its CreateTaskResult, and `callToolOutcome` returns `{kind: complete, result}` or `{kind: task, task}`, as TypeScript's callTool taskHandling and callToolOutcome. A legacy server's task-shaped result is a complete result.

- Canonical Ax concept: `AxMCPClient`
- Kind: `type`
- Form: `new AxMCPClient(transport, options)`
- Returns: `MCP client`
- Important options: transport, client info, roots, tool overrides, host tool authorization, task handling (await or expose), tool call outcome

```java
AxMCPClient client = new AxMCPClient(transport);
```

### `AxMCPStreamableHTTPTransport`

Streamable HTTP transport with session headers, OAuth options, and SSRF protection.

- Canonical Ax concept: `AxMCPStreamableHTTPTransport`
- Kind: `type`
- Form: `new AxMCPStreamableHTTPTransport(endpoint, options)`
- Returns: `MCP transport`
- Important options: endpoint, headers, OAuth, SSRF protection

### `AxMCPWebSocketTransport`

WebSocket transport with request-local pending ownership, send failure cleanup, cancellation, and close settlement. Batching requires MCP 2025-03-26.

- Canonical Ax concept: `AxMCPWebSocketTransport`
- Kind: `type`
- Form: `new AxMCPWebSocketTransport(url)`
- Returns: `MCP transport`
- Important options: URL, socket factory, protocol version

### `AxMCPStdioTransport`

Stdio transport with JSON-RPC framing for local MCP servers.

- Canonical Ax concept: `AxMCPStdioTransport`
- Kind: `type`
- Form: `new AxMCPStdioTransport(command, options)`
- Returns: `MCP transport`
- Important options: command, args, env


## Runtime Profiles

Run RLM actor code through the portable AxCodeRuntime and optional target-specific runtime profiles.

### `ProcessCodeRuntime`

Process/JSONL runtime adapter for actor-code sessions and runtime protocol tests.

- Canonical Ax concept: `ProcessCodeRuntime`
- Kind: `type`
- Form: `new AxProcessCodeRuntime(command, env)`
- Returns: `AxCodeRuntime`
- Important options: command, env, cwd, timeout

```java
AxCodeRuntime runtime = new AxProcessCodeRuntime(List.of("node", "runtime-server.mjs"), Map.of());
```

### `RuntimeCapabilities`

Runtime capability envelope visible to the agent runtime policy.

- Canonical Ax concept: `RuntimeCapabilities`
- Kind: `type`
- Form: `new AxRuntimeCapabilities()`
- Returns: `capability record`
- Important options: language, snapshot, patch, abort, usage instructions

### `RuntimeEnvelope`

Actor primitive envelope for final, clarification, discovery, recall, used, guidance, and runtime results.

- Canonical Ax concept: `RuntimeEnvelope`
- Kind: `type`
- Form: `AxRuntimeEnvelope`
- Returns: `runtime envelope`
- Important options: type, args, result, error

### `javascript-quickjs`

Optional runtime profile for javascript actor code.

- Canonical Ax concept: `runtime-profile:javascript-quickjs`
- Kind: `runtime-profile`
- Form: `tools/axir verify --targets java --runtime-profiles javascript-quickjs`
- Returns: `AxCodeRuntime-compatible actor execution profile`
- Important options: actor language: javascript, support mode: embedded, dependency mode: optional-classpath, environment gate: AXIR_QUICKJS4J_CP, environment gate: AXIR_QUICKJS4J_CP_FILE, environment gate: AXIR_QUICKJS4J_RESOLVE

### `python-pyodide`

Optional runtime profile for python actor code.

- Canonical Ax concept: `runtime-profile:python-pyodide`
- Kind: `runtime-profile`
- Form: `tools/axir verify --targets java --runtime-profiles python-pyodide`
- Returns: `AxCodeRuntime-compatible actor execution profile`
- Important options: actor language: python, support mode: process-adapter, dependency mode: optional-env, environment gate: AXIR_PYODIDE_RUNTIME_SERVER, environment gate: AXIR_PYODIDE_RESOLVE


## Optimizers

Optimize Ax programs through BootstrapFewShot -> GEPA composition and evolve program or agent playbooks through grounded, budgeted, rollback-safe learning.

### `Ax.optimize`

Convenience optimizer helper that composes AxBootstrapFewShot before AxGEPA and returns an artifact without applying final component changes.

- Canonical Ax concept: `optimize`
- Kind: `function`
- Form: `Ax.optimize(program, examples, options)`
- Returns: `optimized artifact`
- Important options: student/client, teacher/reflection client, metric budget, bootstrap

```java
Map<String, Object> artifact = Ax.optimize(qa, train, Map.of("studentAI", client, "teacherAI", reflection));
```

### `Ax.playbook`

Bind an ACE-backed playbook to a program; agents also expose an agent-bound playbook handle.

- Canonical Ax concept: `playbook`
- Kind: `function`
- Form: `Ax.playbook(program, options)`
- Returns: `AxPlaybook`
- Important options: student/client, teacher, seed snapshot, online updates, verification budget

```java
AxPlaybook pb = Ax.playbook(program, Map.of("studentAI", client));
```

### `AxPlaybook`

Persistent playbook with render/update/snapshot operations and agent-bound verified evolve over train/validation task sets.

- Canonical Ax concept: `AxPlaybook`
- Kind: `type`
- Form: `AxPlaybook / agent.playbook(options)`
- Returns: `playbook handle`
- Important options: verify, minHeldInGain, epsilon, runsPerTask, maxMetricCalls, maxProposals

### `AxBootstrapFewShot`

Few-shot demonstration optimizer that selects successful evaluator rollouts before prompt/component evolution.

- Canonical Ax concept: `AxBootstrapFewShot`
- Kind: `type`
- Form: `new AxBootstrapFewShot(options)`
- Returns: `optimizer engine`
- Important options: quality threshold, max demos, max rounds, batch size

```java
AxBootstrapFewShot bootstrap = new AxBootstrapFewShot(Map.of("qualityThreshold", 0.7));
```

### `AxGEPA`

GEPA engine with Core-owned reflection, Pareto and bootstrap behavior. Artifacts report original-program baselineScore/baselineScores at the top level and in metadata, independently of the final frontier.

- Canonical Ax concept: `AxGEPA`
- Kind: `type`
- Form: `new AxGEPA(reflection, options)`
- Returns: `optimizer engine`
- Important options: reflection client, budget, metric, candidate count, baselineScore, baselineScores

```java
AxGEPA engine = new AxGEPA(reflectionClient, Map.of());
```

### `OptimizerEngine`

Optimizer boundary consumed by AxGen, AxAgent, and AxFlow optimization helpers.

- Canonical Ax concept: `OptimizerEngine`
- Kind: `interface`
- Form: `OptimizerEngine.optimize(request, evaluator)`
- Returns: `optimized artifact`
- Important options: request, evaluator

### `OptimizerEvaluator`

Evaluator callback boundary used by generated optimizers.

- Canonical Ax concept: `OptimizerEvaluator`
- Kind: `interface`
- Form: `OptimizerEvaluator.evaluate(request)`
- Returns: `score/evidence result`
- Important options: dataset rows, candidate map, evidence


## Errors And Values

Handle target-native errors and dynamic values at Ax host boundaries.

### `AxGen.AxDecisionRefusalError`

Terminal decision-field refusal; retains field path and provider provenance.

- Canonical Ax concept: `AxDecisionRefusalError`
- Kind: `type`
- Form: `AxGen.AxDecisionRefusalError`
- Returns: `error`
- Important options: fieldPath, provenance

### `AxGenerateError`

Generation boundary failure retaining the original cause; cancellation propagates unchanged.

- Canonical Ax concept: `AxGenerateError`
- Kind: `type`
- Form: `AxGenerateError`
- Returns: `error`
- Important options: message, cause

### `AxAIServiceError`

Target-native error envelope for validation, provider, runtime, MCP, and optimizer failures.

- Canonical Ax concept: `AxError`
- Kind: `type`
- Form: `AxAIServiceError with target-native error handling`
- Returns: `error`
- Important options: category, message, status, code, retryable

### `Object`

Dynamic JSON-like value boundary used by generated package APIs, tools, providers, MCP, and runtime sessions.

- Canonical Ax concept: `Value`
- Kind: `type`
- Form: `Object`
- Returns: `dynamic value`
- Important options: string, number, boolean, object, array, null
