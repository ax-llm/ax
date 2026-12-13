# AxIR Compiler

AxIR is the compiler-owned portability layer for Ax. It turns the shared Ax
runtime contract into native Python, Java, C++, Go, and Rust libraries without adding a
public TypeScript AxIR API.

TypeScript remains the behavioral reference implementation. Extractors read the
TypeScript runtime and write small conformance fixtures under `ir/conformance/`.
The compiler source of truth is the `.axir` bundle under `ir/axcore/`, plus the
fixtures and specs under `ir/spec/`.

## Astra Session Implementation Status

Astra and automatic sessions are partially implemented in the five generated
languages. Applications use their existing generation, agent, and flow APIs;
the Responses transport stays internal. Existing chat-only services remain
supported. Both Astra backlog entries stay open until the full behavioral scope
is implemented and verified.

Completed raw arguments now pass a shared validator in every target before a
handler starts. Its TypeScript-derived fixtures cover references, unions, nested
objects and arrays, additional properties, and scalar constraints. Native MCP
tools retain the original schema and use the existing protocol invocation path.
WebSocket adapters track transport activity independently of buffered events, so
late parent events cannot reactivate completed responses or replace successors.

Independent flow nodes use owned client and program factories. The host dispatches
workers and Core merges reports in plan order. Custom implementations without
factories use the existing serial loop and emit `flow_parallel_fallback` traces.
Rust keeps borrowed clients and Core `Rc` values on their owner thread without
adding Send/Sync requirements to the client trait. Adaptive balancer workers
share their accounting store. Group failures retain completed diagnostics and
return before noncooperative work finishes; late results are discarded.

Each AxGen model request opens its own native session with the whole prompt,
as TypeScript's `axRunChatSession` does, and closes it once that request's
response completes. A correction or a later step opens a fresh session whose
prompt carries the earlier sessions' tool calls, results and continued
responses, and every session applies the run's updates again. A streamed request
hands Core the session's partial events, continued responses and final response.
Core streams each response like a plain stream on its own state, starts a new
version for each later response, and sends only what the partial events did not.
TypeScript-derived `*native-session*` fixtures pin the session log, prompts,
control events, deltas and output in all five targets.

Coordinated native tests prove overlap and failure isolation in all five
languages. Provider-backed generation, agent, dependent-flow, concurrent-flow,
and cancellation examples have also run successfully against Astra. These are
behavior-specific evidence, not a blanket parity claim. Remaining agent
invocation/targeting, advanced-pattern compatibility, and final acceptance gates
are tracked in [the session contract](../ir/axcore/session.md) and
[the AxIR backlog](AXIR_BACKLOG.md). The two Astra entries remain open until their
complete acceptance criteria pass.

## Pipeline

```mermaid
flowchart LR
  TS["TypeScript reference runtime"] --> Extractors["fixture extractors"]
  Extractors --> Fixtures["ir/conformance JSON"]
  AxIR["ir/axcore .axir modules"] --> Check["check/lower to Core"]
  Check --> Model["AxRuntimeModel"]
  Model --> Python["generated Python package"]
  Model --> Java["generated Java package"]
  Model --> Cpp["generated C++ package"]
  Model --> Go["generated Go module"]
  Model --> Rust["generated Rust crate"]
  Fixtures --> Verify["axir verify"]
  Python --> Verify
  Java --> Verify
  Cpp --> Verify
  Go --> Verify
  Rust --> Verify
```

The lowering stages are:

1. parse and resolve `.axir` modules
2. check dialect declarations, public symbols, and Core body invariants
3. lower Ax dialect operations into Core
4. validate executable Core bodies
5. extract the language-neutral `AxRuntimeModel`
6. emit target packages and run `axir verify`

`axir verify` is the product gate. It compiles generated targets, runs examples,
executes fixture conformance, validates capability manifests, and smoke-tests
package metadata for Python, Java, C++, Go, and Rust.

### String literals

Quoted AxIR strings decode `\a`, `\b`, `\f`, `\n`, `\r`, `\t`, `\v`, `\"`,
and `\\`, three-digit octal escapes, two-digit `\x` byte escapes, and
four/eight-digit `\u`/`\U` Unicode escapes. Invalid escapes and unterminated
strings produce a diagnostic with the source file and line. Triple-quoted
strings keep their contents literal, including backslashes.

Formatting and reparsing preserve string values. Each backend emits its own
language's string syntax; generated literals preserve control characters,
Unicode, and embedded NULs. Agent newline normalization preserves identifiers
ending in `r` and handles CRLF code fences in actor and distiller code.

## Layers

Ax dialects are MLIR-like semantic layers. They preserve Ax meaning until Core
lowering:

- `ax.signature`, `ax.schema`, `ax.validate`, and `ax.template` describe
  signatures, JSON schema, value validation, and prompt rendering.
- `ax.program` is the shared program contract for AxGen, AxAgent, and AxFlow:
  forward behavior, demos/examples, traces, usage, chat logs, optimizer
  components, and evaluation hooks.
- `ax.gen` owns structured generation, tool loops, retries, examples, memory,
  streaming folds, traces, and output parsing.
- `ax.ai` and `ax.provider` own provider descriptors, model catalog metadata,
  request mapping, response normalization, stream folding, usage normalization,
  audio/realtime event folding, provider routing, and balancer semantics.
- `ax.agent` owns the portable actor pipeline, runtime protocol envelopes,
  context budgets, checkpoint/tombstone summaries, policy vocabulary registry,
  traces, and state export/restore shape.
- `ax.flow` owns AxFlow as an Ax program graph: steps, planning barriers,
  control flow, cache keys, state merge, `.returns()`, child program
  aggregation, stop/abort checkpoints, and parallel merge errors.
- `ax.event` owns the protocol-neutral event state machine: route selection,
  identity and trust gates, retry classification, continuation matching, and
  normalized event trace envelopes.
- `ax.optimize` owns optimizer components, evaluator rows, artifacts,
  apply/rollback, evidence batches, and the engine boundary.

Core is lower level: records, functions, blocks, control flow, effects, values,
and portable intrinsics. Backends consume Core or `AxRuntimeModel`; they do not
reinterpret high-level Ax dialects.

## Ownership Boundary

Core-owned behavior is deterministic and language-agnostic:

- signature parsing, recursive per-item validation, prompts, schemas, and
  structured output rules
- AxGen orchestration, tool-call normalization, structured extraction-route
  selection and deltas, streaming folds, traces, usage, examples, demos, and
  retry ordering
- provider request/response/audio/realtime mapping and scripted-transport
  normalization, including model-specific reasoning-effort ladders
- AxAgent runtime envelopes, lifecycle, context policy, checkpoint state,
  action logs, trace events, and actor-visible policy vocabulary
- AxFlow planning, control flow, cache behavior, state merge, trace/usage/chat
  aggregation, and return projection
- event route commands, strict same-instance eligibility, signature input
  normalization, retry safety, continuation correlation, and protocol adapter
  normalization
- MCP catalog snapshots, inbound server-request planning, task-input
  fulfillment, concrete-resource subscription selection and diffing, and
  logical URI ownership transitions
- optimizer request/evaluator/artifact shape and generated `AxGEPA` algorithm
  state

Target-owned behavior is host integration:

- Python, Java, C++, Go, and Rust naming, constructors, exceptions/errors, builders, callbacks,
  packaging, and examples
- HTTP, SSE, WebSocket, auth, retries, binary upload, media conversion, clocks,
  timers, filesystem/process access, and live network execution
- event source supervision, inbox polling, durable stores, leases, background
  workers, and sink delivery loops
- native callback bodies for tools, metrics, judges, runtime host functions,
  provider transports, and child program execution
- interpreter/sandbox implementation, runtime profile dependency loading,
  hard cancellation, package loading, and permission policy

If a rule affects observable Ax semantics across languages, it belongs in Core.
If it touches external IO or host runtime mechanics, it belongs behind a
target-owned boundary with Core-owned envelopes and ordering.

## Generated Libraries

AxIR emits libraries, not one-off programs:

- Python: package import `axllm`, distribution metadata `axllm`,
  Python 3.10+, standard library runtime, and `py.typed`.
- Java: package `dev.axllm.ax`, Java 17, standard library runtime, Maven/Gradle base
  metadata, and optional QuickJS4J profile metadata outside the base compile.
- C++: namespace `axllm`, C++17, `axllm/axllm.hpp` plus
  `axllm/axllm.cpp`, CMake target `axllm::axllm`, and optional QuickJS
  sources outside the default build.
- Go: module `github.com/ax-llm/ax/packages/go`, package `axllm`, Go 1.22+,
  `context.Context` on execution/client boundaries, standard `net/http`
  transport, and an opt-in generated `runtime/goja` package for built-in
  JavaScript actor execution.
- Rust: crate `axllm`, Rust 1.74+, idiomatic `Result<T, AxError>` fallible
  boundaries, `serde_json::Value` for dynamic Ax values, blocking
  `reqwest`/rustls provider transport, process-protocol code runtime adapters,
  and an opt-in embedded QuickJS profile behind Cargo feature
  `runtime-quickjs`. The public top-level tool constructor is `tool(...)`
  because `fn` is reserved in Rust.

Every generated package includes `axir-capabilities.json`, `axir-api.json`,
`README.md`, `API.md`, runnable examples, and a conformance runner when the
target is executable. `API.md` and `axir-api.json` are emitted from
compiler-owned API metadata so package docs, future docs-site pages, and agent
docs can consume the same source without scraping generated code.

The npm-installed Claude Code skill in `@ax-llm/ax` stays focused on the
TypeScript package: automatic setup runs only when the consumer's `package.json`
lists Ax in `dependencies`, `devDependencies`, or `optionalDependencies`.
It registers only `ax-llm`, whose compact index links to bundled local reference
guides. From the consumer project root,
`npx @ax-llm/ax skills-auto-install off` saves `ax.skills.autoInstall: false`
in `package.json` to disable future automatic setup; `skills-auto-install on`
restores it. The same setting can be added before the first installation.
`AX_SKIP_SKILL_INSTALL=1` skips automatic setup for a single installation;
CI environments and global installs skip it even if the saved setting is enabled.
Transitive dependency installs never write skills into the consumer project.
Manual `setup-claude` defaults to the same bundle, with `--all` or
`--skill <name>` for optional
specialists. Existing specialist installations are preserved and upgraded
alongside the entry point; automatic setup adds no new specialist entries.
Changing the preference leaves installed skills in place. Manual setup and
removal work independently of the saved automatic setup preference.

Each generated language similarly ships an `ax-<language>-llm` entry point
with ordinary `references/*.md` guides and separately installable specialist
skills. The compiler emits both from the same documentation. Website discovery
indexes publish bundles as digest-verified archives so reference files travel
with the entry point. Default website install commands select that one skill.

Generated Python, Java, C++, Go, and Rust API docs ship with
their package trees instead of being auto-installed into user projects as npm
skills. The committed package output lives under `packages/python`,
`packages/java`, `packages/cpp`, `packages/go`, and `packages/rust`; AxIR
remains the source of truth.

Every generated package advertises `axevent.single-worker` and
`axevent-lifecycle-dispatch` and exposes the same event envelope, route,
command, source, sink, clock, store, target, and runtime boundaries. The five
generated conformance runners prove due scheduling, capacity limits, state
restore, continuation consumption, cancellation, run inspection, dead letters,
sink-only redrive, strict ordering across delayed retries, and callback/default
signature normalization. Generated path/input builders use the host signature
type as the destination contract and validate inputs before invoking the typed
target callback. Generated MCP clients expose deep-cloned catalog snapshots and
managed none/all/URI/selector subscription policies; real HTTP/SSE smoke tests
cover catalog changes, reconciliation, reconnect, and automatic event dispatch.
Their optional transport request-handler extension answers legacy ping, roots,
and elicitation requests through a shared Core planner. The same planner
fulfills task roots and elicitation input through `tasks/update`; generated
sampling remains unsupported and is rejected without being advertised.
AxIR owns the deterministic state machines; each host owns its timer, transport,
and asynchronous listening loop.
Persistent multi-worker capability is not inferred from this baseline and is
advertised only for a store that passes the language's event-store conformance
runner.

Public examples remain under `src/examples/<language>/<group>/` and are
generated from each file's `ax-example` header. Generated Python, Java, C++,
Go, and Rust package fixtures remain canonical under
`packages/<language>/examples` for AxIR verification and can still run through
`npm run example -- <language> <file>`.
`npm run example -- list` groups only the public provider-backed catalog by
language. The runner uses the committed package source under
`packages/<language>` for non-TypeScript examples and writes only build scratch
data under `src/examples/.generated/`. Internal fixtures cover signatures,
AxGen, AxAgent, AxFlow, OpenAI Responses audio mapping,
Grok/Gemini realtime event folding, MCP scripted transports, runtime adapters,
optimizer artifacts, GEPA, OpenAI prompt-cached generation, and Vertex Gemini
routing.

When compiler output changes, run `npm run axir:generate-packages` and commit
the refreshed package trees. CI runs `npm run axir:check-packages` so stale
checked-in generated packages fail fast.

For local iteration, use the cached AxIR wrapper from the repo root:

```bash
npm run axir -- check ir/axcore/root.axir
npm run axir:verify:dev
npm run axir:verify:dev -- --targets python
```

`axir:verify:dev` keeps a stable temp workdir and build caches, runs target
verification in parallel, and skips downstream package-consumer smoke tests.
Use `npm run axir:verify:release` before release or when package metadata and
consumer wiring are part of the change. Release verification fails if a
selected target lacks its toolchain, skips a required package step or runs
zero fixtures. Optional runtime profiles are reported separately.

See [`docs/RELEASE.md`](./RELEASE.md) for the publishable package names,
versioning rule, and local release smoke workflow.

OpenAI-compatible request builders share the Core reasoning-effort ladder, with
a Chat Completions adapter for the GPT-5.6 surface split. On GPT-5.6,
`highest` maps to `xhigh` for Chat Completions and `max` for Responses;
explicit `none` and the established legacy-model ladder remain shared. Budget
configuration overrides raw effort configuration. Provider-specific DeepSeek
and Grok wire-shape adjustments remain later profile steps.

## Runtime Profiles

The TypeScript `AxJSRuntime` is the canonical JavaScript host runtime for
AxAgent. Generated runtime profiles are portability proofs behind the same
`AxCodeRuntime` / `AxCodeSession` boundary:

- `javascript-quickjs`: Java embeds QuickJS through QuickJS4J, C++ uses the
  QuickJS C API, Rust uses `rquickjs` behind Cargo feature
  `runtime-quickjs`, and Python drives a QuickJS protocol server.
- `python-pyodide`: Python actor code runs in a Node-hosted Pyodide JSONL
  protocol server; generated Python, Java, and C++ clients all use the same
  process/protocol boundary.
- `javascript-goja`: Go-native JavaScript actor code runs through the generated
  `runtime/goja` package. The root Go package stays vendor-neutral; users opt
  in by importing `github.com/ax-llm/ax/packages/go/runtime/goja`.
- Rust keeps the process JSONL runtime protocol through `ProcessCodeRuntime`.
  The embedded JavaScript profile is additive and feature-gated, so the base
  crate stays dependency-light while the public `AxCodeRuntime` /
  `AxCodeSession` boundary remains unchanged.

Runtime profiles are optional and dependency-bearing. Default package builds and
default `axir verify` stay dependency-light.

## Providers, Audio, And Realtime

Provider behavior is descriptor-backed. OpenAI-compatible, OpenAI Responses,
Gemini, and Anthropic are the retained transport clients. Azure OpenAI,
DeepSeek, Mistral, Reka, Cohere, Grok, routers, hosted inference services, and
configurable runtimes are named deployment profiles resolved from the shared
manifest rather than provider-specific target templates. See
[`docs/AI_PROFILES.md`](./AI_PROFILES.md).

Core owns the OpenAI Decisions request and response validation, ordered predicate,
choice, and score questions, inline images, full usage, and boolean/class/score
signature conversion. All five generated languages expose a native JSON client as well as
the `openai-decisions` provider. Numeric signature fields never imply score rubrics.
Native probabilities remain unchanged; refusal handling is explicit. The shared
`evidence.axir` module owns evidence schemas, validation, local thresholds, value
derivation for generative models, provenance, terminal refusals, and recursive
array/nested decoding. AxGen decodes evidence before processors, assertions,
traces, and caching, and emits complete evidence when streaming. Transport
wrappers refresh credentials per retry and merge header names case-insensitively.

Core owns Google Gemini Decisions in `ir/axcore/google_decisions.axir`: named
Noul/Choice/Score questions, text/media/PDF input, request/response validation,
signature conversion, native confidence (including booleans), zero-output usage,
and requested-model provenance. All five generated languages expose native
clients and the `google-gemini-decisions` provider. Target wrappers only handle
transport, retries, request snapshots, renewable credentials, and cancellation.
TypeScript-derived native, adapter, and AxGen fixtures cover these contracts.

Core also owns Vertex routing for Gemini and Anthropic. Generated clients accept
project, region, and optional endpoint identifiers; resolve `global`, `us`,
`eu`, and regional hosts; preserve explicit base-URL precedence; and use the
supplied API-key option as a bearer access token. Automatic ADC discovery and
token refresh remain host responsibilities. The generated provider examples
use `GOOGLE_VERTEX_ACCESS_TOKEN`, `GOOGLE_PROJECT_ID`, and `GOOGLE_REGION`.

OpenAI Chat prompt caching is Core-owned for GPT-5.6 models. Opted-in requests
receive stable explicit breakpoints and a prompt cache key, while older models,
Azure, Responses, and non-caching requests keep their previous shapes. AxGen
threads merged forward options such as `promptCacheKey` through every generated
client. Normalized usage and catalog-backed cost estimation distinguish
uncached prompt, cache-read, and cache-write tokens, including long-context
pricing thresholds.

Anthropic native document sources, citation validation, source locations, and
text-block snapshots are Core-owned across all five generated languages.
Generated AxGen logs retain `text_blocks` with `result_index` and per-request
`usage.citations`, including citations without URLs. Streaming snapshots replace
the same block index; they are not appended as text deltas. Public examples
under each language's `generation/` directory exercise both transport modes.
The Core runtime output formatter tracks ancestor identity through a small host
reference primitive, preserving shared sibling values while marking true cycles.
TS-derived reference-graph fixtures reconstruct these aliases in every target.

Audio and realtime are modeled as provider operations. Core owns request shape,
audio metadata, event grammar folding, usage folding, error normalization, and
scripted-transport conformance. Targets own real HTTP/SSE/WebSocket transport,
media devices, auth, reconnect policy, and binary audio IO. See
[`docs/AUDIO.md`](./AUDIO.md) for user-facing audio usage.

## Gemini Managed Context Caches

The five generated runtimes implement Gemini managed context caching at the
HTTP boundary while Core owns the portable plan, rejection, expiry, recovery,
and operation descriptors. Caching is enabled with `contextCache` (or
`context_cache`), is gated by the provider caching descriptor, and never
manages an explicitly supplied cache name. Managed entries use the stable key
`provider:model:contentHash`.

Hosts may provide registry callbacks to share entries across processes. The
runtime passes the configured tenant `namespace` separately from the stable
key; host registries must isolate that namespace and make matching-name
tombstone updates atomic. Without a host registry, each client uses its local
in-memory registry.

Every generated package includes the scripted `context_cache_recovery`
example. The Python example also has an opt-in live exercise (not run in CI)
that performs real Gemini create, PATCH refresh, and provider-expiry handling:

```bash
set -a; source .env; set +a
AX_CONTEXT_CACHE_LIVE=1 python3 packages/python/examples/context_cache_recovery.py
```

The live path reads `GOOGLE_APIKEY` or `GOOGLE_API_KEY` and defaults to the
current `gemini-3.5-flash` model.

## Optimizer And GEPA

The optimizer contract is engine-agnostic: programs expose components,
evaluators score candidates, artifacts serialize changes, and engines call
`OptimizerEngine.optimize(request, evaluator)`.

Generated packages also ship `optimize(...)`, `AxBootstrapFewShot`, and
`AxGEPA`. The helper composes BootstrapFewShot -> GEPA, preserves selected demos
in the artifact, disables GEPA-internal bootstrap for that wrapper path, and
leaves final application to the caller. Direct `AxGEPA` remains the lower-level
engine API and still owns reflection, selection, Pareto metadata, bootstrapping,
selector state, metric budgets, and descendant component optimization while
reusing the shared optimizer evaluator/artifact boundary.

GEPA artifacts retain `baselineScore` and `baselineScores` at the top level and
in `metadata`, measured on the original program before bootstrap. Core owns the
validation cap, objective averaging, scalarization, and helper budget sizing.
Baseline and seeded validation consume `maxMetricCalls`; bootstrap generation
has separate limits. Fresh training inputs and outputs form demonstrations,
excluding retained validation or inactive-child traces. Rust's
`optimize_with_client(...)` runs live student evaluations; its client-free
`optimize(...)` requires explicitly pre-scored tasks.

## Text In Core Messages

`intrinsic.string.format(template, args...)` and `intrinsic.string.str(value)`
write text as JavaScript does in every port, so a Core message reads as the
TypeScript template literal it mirrors. Each `{}` takes the next argument's
text: a string as is (even one that contains `{}`), `null` as `null`, a
boolean as `true` or `false`, a number as JavaScript's `String(n)`, and a list
or object as compact `JSON.stringify` in key order. `{{` and `}}` write one
brace, any other brace is kept, and a `{}` past the last argument stays `{}`.
`string.str` writes one value the same way. To show a value as TypeScript's
`JSON.stringify(value, null, 2)` does, pass `intrinsic.json.pretty(value)` as
the argument. The TS golden `ir/conformance/prompt/string-format-cases.json`
pins these rules in all five runners.

## Adding Or Changing Semantics

New portable behavior should follow this loop:

1. add or update TS-derived fixtures
2. encode the stable semantics in `.axir` Core helpers or descriptor data
3. keep target templates limited to idiomatic wrappers and host boundaries
4. run the cached AxIR checks and `npm run axir:verify:dev`

Do not add a public TypeScript AxIR API, do not hand-edit generated target
output, and do not add provider/runtime logic directly to Python, Java, C++, Go, or Rust
templates when it belongs in Core descriptors or Core helpers.

Most TypeScript feature PRs do not need to complete the AxIR migration
immediately. If a PR changes portable behavior under `src/ax/ai/`,
`src/ax/dsp/`, `src/ax/agent/`, `src/ax/flow/`, or `src/ax/mcp/`, it must
either update AxIR/conformance or add a tracked backlog item:

```bash
npm run axir:backlog -- add --title "..." --surface axai --impact "..." --paths src/ax/ai/...
npm run axir:backlog:validate
```

`ir/axir-backlog.json` is the machine-readable source of truth, and
`docs/AXIR_BACKLOG.md` is generated from it. CI checks this ledger before the
full generated-backend verification so coding agents get a fast, command-first
failure when portable TS changes need AxIR follow-up.

Zod introspection is a TypeScript host bridge, not a generated-language API.
The generated languages use native Ax field descriptors for arrays, classes,
and optional fields. The `zod-v4-*` schema and validation fixtures compare
those descriptors against the corrected TypeScript bridge from PR #886;
Zod-specific validator callbacks and regex flags stay with the TypeScript host.
See [`schema.axir` reference notes](../ir/axcore/schema.md).

Some TypeScript integrations are intentionally host-specific rather than
portable Ax semantics. Browser-only providers such as WebLLM should be tracked
as non-portable exemptions instead of AxIR backlog items:

```bash
npm run axir:backlog -- exempt --id "..." --surface axai --reason "..." --paths src/ax/ai/browser-only-provider --tags browser-only
npm run axir:backlog:validate
```

For shared files, keep the non-portable edit inside matching marker comments:

```typescript
// axir-nonportable:start webllm
// browser-only registration
// axir-nonportable:end webllm
```

When completing backlog work, update or add the TS-derived fixtures, update
Core/descriptor data, then run:

```bash
npm run axir:conformance:check
npm run test:axir
npm run axir:backlog -- done <id> --commit <sha> --verification "npm run test:axir"
```

For generated-backend integrity, use the three verification instruments in
[`docs/AXIR_VERIFICATION.md`](./AXIR_VERIFICATION.md): provenance confirms the
functions are emitted from IR, coverage confirms conformance executes them, and
perturbation confirms runners reject changed expected values.

Typesafe/Jev parity includes native System One and model discovery, configurable
boolean conversion, signature value descriptions, and schema-aware request eligibility
in Python, Java, C++, Go, and Rust. Verification also exercises MCP WebSocket pending
cleanup on send failure, cancellation, close, batch requests, and request-ID reuse.
