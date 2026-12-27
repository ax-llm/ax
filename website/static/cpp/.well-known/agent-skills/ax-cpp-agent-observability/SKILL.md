---
name: "ax-cpp-agent-observability"
description: "Use when writing C++ code with `axllm` for agent tracing, centralized and multi-tenant usage accounting, action logs, runtime diagnostics, replay, and production debugging."
version: "25.6.16"
---
# AxAgent Observability For C++

This skill helps an agent write C++ code with the generated Ax package `axllm`. Use the generated package API, examples, and manifests; do not import TypeScript-only APIs unless you are editing the TypeScript package.

## When To Use

- Inspect agent traces, runtime envelopes, usage, or action logs.
- Register the process-wide usage observer and attribute model calls by tenant, user, request, run, or feature.
- Attach callbacks for model/tool activity and runtime progress.
- Debug agent loops through generated package state and examples.

## Package Facts

- Language: C++.
- Package: `axllm`.
- Package API docs: `API.md` and `axir-api.json`.
- Capability manifest: `axir-capabilities.json`.
- Runnable examples: `examples/`.
- Real network support: yes.
- Scripted no-key transport support: yes.
- Runtime profiles: `javascript-quickjs`, `python-pyodide`.

## Core Pattern

```cpp
auto helper = axllm::agent("question:string -> answer:string");
auto out = helper.forward(llm, { {"question", "How should I proceed?"} });
```

## Centralized Usage Observer

Use the process-wide usage observer for application accounting across many agents, API routes, tenants, and users. Keep per-agent usage accessors for inspecting one agent instance after a run.

```cpp
axllm::set_usage_observer(
    [&usage_queue](axllm::AxUsageEvent event) {
      usage_queue.push(std::move(event));
    });
// Later: axllm::set_usage_observer({});
```

- The observer receives one normalized event for each completed chat or embedding call that reports provider usage. A fully consumed stream emits once; an unconsumed or cancelled stream may not emit.
- Events include the operation, AI/provider name, model, normalized tokens, streaming flag, optional usage context, and available session or remote request IDs.
- Attach `usageContext` in AI service options for stable application or environment defaults. Attach it in call or agent-forward option maps for tenant, user, request, run, and feature attribution.
- Per-call context overrides service defaults. Nested `attributes` are shallow-merged.
- The observer is process-wide, best-effort, and fail-open. Registering again replaces the previous observer. Clear it during test teardown or shutdown when appropriate.
- The observer runs on the request path. Production callbacks should synchronously enqueue into a bounded concurrent queue and return immediately, then persist or aggregate out of band. Use a shared durable pipeline across processes or serverless instances.
- Keep identifiers opaque and attributes low-cardinality. Do not attach prompts, responses, secrets, or other sensitive payloads.
- Calculate currency cost downstream against a versioned provider/model pricing table.
- Runnable provider example: `src/examples/cpp/generation/usage_observer.cpp`.

## Stage Identity On Model Requests

Every model call an agent's distiller, executor or responder makes carries its stage identity in the options passed to the AI client's chat call, under `stageIdentity` (also `stage_identity`). A custom AI client can read it to send each stage to a different model, meter usage per stage, or hand trained stages to a trainer, without reading the prompt.

- The identity is a map with `agentId` (the agent's execution path: `root`, or `root/<child>` for a child agent), `stage` (`distiller`, `executor`, `responder`, or `summarizer` for the agent's own trajectory and tombstone summaries), `componentId` (`agent.stage.<stage>`, the id the agent's trace events use), `turn` (the stage's turn in this run, from 0; retries of one turn share it; for `summarizer`, the count of the run's summarizer calls before it) and `runId` (from `usageContext.runId`, only when the caller set one).
- The keys and values are the same in every Ax language, including TypeScript's `AxAIServiceOptions.stageIdentity`.
- Ax sets it per call. Child agents get their own; tool calls and the other internal helper calls (`llmQuery`, context-map upkeep, playbook learning) carry none, so treat a call without one as not belonging to a pipeline stage.

## Turn Records For Training

Set `"onTurnRecord"` (the value `register_agent_observer([](Value record) { ... })` returns) in the agent's forward options to get one turn record for every model call the agent's distiller, executor and responder make, and for its own `summarizer` calls, in call order. Use it to build fine-tuning or reinforcement-learning data from real runs without parsing chat logs.

- A record is a map with `identity` (the call's stage identity), `messages` (the exact prompt the model was shown), `functions` and `responseFormat` when the call sent them, `outputContract` (`json_schema`, `json_object`, `function` or `text`), `reply` (the model's text), `functionCalls` when it called functions, `accepted`, `correction`, `usage` when the provider reported it, and `execution` (`code`, `output`, `isError`).
- `accepted` false means Ax refused the reply; `correction` is the text it sent back when it asked again. A run that fails still hands over a record for every call; its last refused reply has no `correction`, because no retry followed. A refused executor reply has no `execution`, because none of its code ran. A runtime error is still an accepted reply, with `isError` true. Unless the stage asks for strict JSON (a provider without native structured outputs), a reply that is neither JSON nor labelled with the code field is the code itself: plain prose runs and comes back as a runtime error, not a refusal.
- A call that got no reply has no record, and internal helper calls (no stage identity) have none.
- The callback runs before the agent goes on. An error it returns or throws ends the run with that error.
- `agent.get_reply_contract("executor")` (or `"distiller"`) says what a distiller or executor reply must carry, as data: `language`, `codeFieldName`, `codeFieldTitle` and the stage's `outputFields` (each `name`, `title`, `isOptional`). Use it to turn a trained model's text into a reply the stage accepts.
- `AxAgent::reply_contract_for(signature, options, "executor")` returns the same contract from the agent's signature and options, without an agent or a run, for an agent built per run.
- An AxGen takes the same option: its calls carry its `stage` option as their stage (`gen` by default, `componentId` `gen.<stage>`), and its reply contract lists its `outputFields`. An AxFlow labels each node's calls with the node name (`componentId` `flow.node.<name>`, `turn` counting that node's runs in the forward), so a trainer can train chosen nodes.
- Records and contracts are the same in every Ax language, including TypeScript's `onTurnRecord` and `getReplyContract`.
- By default each executor turn's prompt is rendered afresh, so a later turn's `messages` do not extend the earlier turn's. Set `"promptLayout": "append"` in the agent's options when a trainer needs one token sequence per run: each later executor turn then sends the previous turn's `messages`, its `reply` as an assistant message, and one user message with everything the turn added to the action log and the inputs that changed. The action log is not compacted in that layout and executor checkpoint summaries are off; a reply that came as a function call starts a fresh prompt. The distiller and responder keep the default layout.

## Relevant API Surface

- AxAI: `axllm::ai`, `axllm::google_gemini_decisions`, `axllm::AxAIGoogleGeminiDecisionsClient`, `axllm::openai_decisions`, `axllm::AxAIOpenAIDecisionsClient`, `axllm::typesafe`, `axllm::AxAITypesafeClient`, `axllm::AxCancellationToken`, `axllm::AxAIServiceAbortedError`, `axllm::get_supported_ai_models`, `axllm::AxCredentialRequest`, `axllm::AxCredentialProvider`, `axllm::AIClient::owned_worker_factory`, `axllm::AxChatSession`, `axllm::AxStreamHandler`, `axllm::OpenAICompatibleClient`, `axllm::OpenAIResponsesClient`, `axllm::GoogleGeminiClient`, `axllm::GoogleGeminiClient::open_realtime_session`, `axllm::GeminiLiveSession`, `axllm::AnthropicClient`, `axllm::AxUsageContext`, `axllm::AxUsageEvent`, `axllm::AxUsageObserver`, `axllm::set_usage_observer`, `axllm::AxBeforeExecutionEvent`, `axllm::AxBeforeExecution`, `axllm::AxExecutionDeniedError`, `axllm::set_before_execution`, `axllm::AxRuntimeHooks`, `axllm::AxRateLimitInfo`, `axllm::AxRateLimiter`, `axllm::AxTracer`, `axllm::AxMeter`, `axllm::AxGlobals`, `axllm::set_rate_limiter`, `axllm::set_tracer`, `axllm::set_meter`, `axllm::AxBalancer`, `axllm::AxBalancerAdaptiveStrategy`, `axllm::AxBalancerStatsStore`, `axllm::AxInMemoryBalancerStatsStore`, `axllm::create_balancer_route_stats`, `axllm::update_balancer_route_stats`, `axllm::sample_balancer_route_health`, `axllm::MultiServiceRouter`, `axllm::ProviderRouter::get_compatibility_report`, `axllm::ProviderRouter`
- Agents And RLM: `axllm::agent`, `axllm::AxAgent`, `axllm::AxAgent::add_child_agent`, `axllm::AxAgent::streaming_forward`
- Runtime Profiles: `axllm::ProcessCodeRuntime`, `axllm::RuntimeCapabilities`, `axllm::RuntimeEnvelope`, `javascript-quickjs`, `python-pyodide`

## Guardrails

- Start from package examples for exact native syntax before inventing a new call shape.
- Use `provider-api` examples only when the user explicitly has provider credentials available.
- Use `no-key` examples for deterministic local checks and provider request mapping.
- Treat AxIR as the source of generated package truth: if package docs disagree with source code, update the compiler and regenerate packages.
- Do not copy repo-maintainer skills from `tools/*/skills/` into user packages.
