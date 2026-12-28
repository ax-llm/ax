# Ax for C++

Use Ax from C++ when you want structured LLM programs close to your runtime: signatures, typed dynamic values, provider transports, RLM agents, flows, and optimizer artifacts are generated into a compact C++17 library.

## Quick Start

Add Ax to your CMake project with `FetchContent`:

```cmake
include(FetchContent)
FetchContent_Declare(axllm GIT_REPOSITORY https://github.com/ax-llm/ax GIT_TAG main SOURCE_SUBDIR packages/cpp)
FetchContent_MakeAvailable(axllm)
target_link_libraries(your_app PRIVATE axllm::axllm)
```

Realtime audio over WebSocket is opt-in; enable it (fetches IXWebSocket) by setting the CMake option before `FetchContent_MakeAvailable`:

```cmake
set(AXLLM_ENABLE_REALTIME ON)
```

```cpp
#include "axllm/axllm.hpp"

auto sig = axllm::s("question:string -> answer:string");
auto schema = axllm::to_json_schema(axllm::Core::get(sig, "outputs"));
```

## What You Can Build

- Signatures and schemas: describe inputs and outputs once, then reuse that shape for validation, prompts, tools, and typed results.
- AxGen: run structured generation with retries, tool calls, field processors, assertions, traces, usage, and provider-backed output parsing.
- AxAI: select named deployment profiles independently from model IDs, resolve model-aware structured-output modes, and attach renewable request credentials through one provider boundary.
- Audio and realtime: `.chat()` accepts `input_audio` content parts, `transcribe()`/`speak()` do batch speech-to-text and text-to-speech, and realtime-capable models stream audio over a WebSocket — transparently through `chat()` or via the productized `realtime_chat()` driver (Go: `RealtimeChat`).
- Gemini Live 1 and Live Duplex 1 use persistent WebSocket sessions with scoped credentials, media, tool results, and usage events. See [Ax audio documentation](https://github.com/ax-llm/ax/blob/main/docs/AUDIO.md#generated-packages).
- Meta Muse: `meta` (Responses), `meta-chat` (Chat Completions), and `meta-messages` (Messages) default to `muse-spark-1.3` with `MODEL_API_KEY`. Muse Image uses chat and `results[].images`; Muse Voice uses batch transcription or realtime streaming chat. Contributor models expose provider-training data-use metadata and are never defaults. Glimmer uses the existing self-hosted profiles; Ax does not manage weights.
- Jev, OpenAI Decisions, and Google Gemini Decisions: use required boolean/class/rubric score signatures with (evidence) to retain probabilities, native values, optional confidence, and trusted provenance through AxGen. Generative models use the same contract with elicited evidence. Rerank query/document pairs by the continuous rubric score while preserving candidate IDs.
- Native decision clients: use explicit provider request shapes for advanced criteria, structured state, ordered questions, and provider-specific media. Normal evidence-bearing signatures support scores and answered/refused outcomes without calling these clients directly.
- AxAgent and RLM: let an agent plan and execute actor-code steps while Ax keeps envelopes, state, logs, traces, context, discovery, recall, and final typed responses aligned.
- AxFlow: compose AxGen, AxAgent, and nested flows into a portable program graph.
- Optimizers: save, load, apply, and evaluate optimizer artifacts, including the generated GEPA engine.
- Evaluation: axllm::novel_f1_score scores multiset word overlap after excluding history and stopwords, with matching Unicode normalization and finite empty-input scores. axllm::f1_score is the ordinary F1 over every normalized token.

## Package Shape

- Library target: `axllm::axllm`
- Public files: `axllm/axllm.hpp`, `axllm/axllm.cpp`, and `CMakeLists.txt`
- Built-in HTTP transport: enabled when CMake finds CURL; custom `Transport` remains supported
- Optional QuickJS sources are not part of the default CMake build
- Network support: available through the built-in libcurl HttpTransport when the CMake package finds CURL; custom Transport remains supported

Shared Ax behavior is Core-owned. The generated target code stays focused on idiomatic wrappers, transports, dynamic value helpers, and host-runtime boundaries. Authentication-required profiles accept a static key or a credential callback; the callback is invoked on every request attempt and its headers override static profile authentication.

## Examples

`no-key` examples are deterministic local smokes. They are the fastest way to see the package work without any provider account:

- `examples/signature_schema.cpp`: signature parsing and JSON schema generation
- `examples/model_catalog.cpp`: model catalog, named profiles, thinking levels, and service tiers
- `examples/axgen_scripted_client_tool.cpp`: AxGen with a scripted client and tool
- `examples/axgen_streaming_no_key.cpp`: `streaming_forward` field deltas with a streaming assertion, feedback, streaming and transform field processors, stopping, cancellation, and run control through a scripted SSE transport, and `AxCachingFunction` hits from the generator, a per-call `caching_function` handle and `set_caching_function`
- `examples/provider_mapping_no_key.cpp`: provider mapping through a scripted transport
- `examples/runtime_hooks_no_key.cpp`: runtime-hook globals and typed program surfaces through a scripted transport
- `examples/adaptive_balancer_no_key.cpp`: adaptive balancer state, scoring, and stable route keys without a provider key
- `examples/provider_stream_no_key.cpp`: provider streaming through a scripted SSE transport
- `examples/cancellation_no_key.cpp`: one-shot provider cancellation with no transport attempt
- `examples/axflow_program_graph.cpp`: AxFlow program graph
- `examples/flow_mermaid.cpp`: portable Mermaid flow parsing and canonical round-trip
- `examples/audio_responses_mapping.cpp`: OpenAI Responses speak/transcribe mapping through a scripted transport
- `examples/realtime_audio_events.cpp`: Grok/Gemini realtime audio setup, input, and event folding
- `examples/realtime_audio_turn.cpp`: drive a full realtime audio turn through `realtime_chat` (offline, scripted transport)
- `examples/runtime_adapter.cpp`: custom `AxCodeRuntime` session
- `examples/runtime_protocol.cpp`: process runtime protocol against the AxJS reference adapter
- `examples/optimizer_artifact.cpp`: optimizer artifact save/load/apply lifecycle
- `examples/gepa_local_optimizer.cpp`: local GEPA optimizer artifact generation
- `examples/ace_playbook.cpp`: grow an evolving context playbook with `playbook()` (offline, scripted client)
- `examples/agent_playbook.cpp`: attach a seeded agent playbook, exercise stage instructions and citations, learn from run-end failures, and verify accept/rollback evolution (offline, scripted client)
- `examples/mcp_scripted_tools.cpp`: MCP tool discovery and invocation through a scripted transport
- `examples/mcp_modern_roundtrip.cpp`: modern MCP discovery, cache, task, and roots MRTR over an in-process HTTP loopback
- `examples/context_cache_recovery.cpp`: Gemini managed-context-cache recovery through a scripted transport

`provider-api` examples make a real provider call. OpenAI examples require `OPENAI_API_KEY`; each Vertex command below lists its native-routing or OpenAI-compatible endpoint variables:

- `OPENAI_API_KEY=... ./build/axgen_openai_api`: GPT-5.6 prompt-cached AxGen with the OpenAI Chat API after building examples
- `GOOGLE_VERTEX_ACCESS_TOKEN=... GOOGLE_PROJECT_ID=... GOOGLE_REGION=... ./build/vertex_gemini_api`: Gemini through Vertex routing after building examples
- `OPENAI_API_KEY=... ./build/flow_openai_api`: AxFlow with a real OpenAI-compatible provider API after building examples

## Runtime Profiles And RLM Agents

AxAgent uses an RLM executor loop. On each turn, the model writes a small actor-code step, and Ax sends that step into an `AxCodeRuntime` session. Think of the runtime as the agent's REPL: it keeps session state, exposes safe host callbacks, returns envelopes such as `final(...)`, `askClarification(...)`, `discover(...)`, `recall(...)`, and `used(...)`, and lets the agent continue from the result.

The TypeScript package ships `AxJSRuntime` as the reference JavaScript implementation of that REPL contract. Generated runtime profiles are adapters for the same `AxCodeRuntime` / `AxCodeSession` boundary. They exist so RLM agents can execute actor code in a host runtime that fits the target package.

This package is not a TypeScript transpiler. AxIR compiles shared Ax semantics into native package code; it does not run your original Ax TypeScript application inside a C++ runtime. Application code is still written in the language you are using here.

Optional profile files in this package:

- `javascript-quickjs`: JavaScript actor code through the QuickJS C API.
- `python-pyodide`: Python actor code through a Pyodide JSONL protocol server.

See `examples/runtime_profiles/README.md` for setup, policy, and verification details.

Optional runtime profiles are dependency-bearing and opt-in. Adapter policy owns sandboxing, dependency loading, hard cancellation, process security, and host permissions. The shared Ax contract still owns envelopes, state, logs, traces, and the model-visible protocol.

## Contract Snapshot

- Compiler contract version: 0.1
- Package: axllm
- Supported conformance suites: signature, schema, validation, prompt, axgen, axai, axagent, axoptimize, axprogram, axflow, axmcp, axevent
- Provider mode: provider-descriptor-registry-openai-compatible-openai-responses-google-gemini-anthropic
- Scripted transport support: true
- Real network support: available through the built-in libcurl HttpTransport when the CMake package finds CURL; custom Transport remains supported
