# AxFlow Dialect

`ax.flow` models AxFlow as an Ax program graph. It is not a generic workflow
engine: every executable node is an Ax program boundary or a deterministic host
callback, and the flow itself exposes the same program surfaces as AxGen and
AxAgent where useful.

The alpha contract covers graph construction, duplicate step checks, planning
metadata, cache-key generation from the actual input object, child-program
forward calls, trace/chat-log aggregation, and `.returns()` projection.

## Public boundary and execution

A flow can declare an explicit signature. Core validates the public inputs
and outputs, including cached results, and projects nested objects to their
declared fields. Field bindings wire a named input to a state path. Loop
carry bindings copy selected results into the next iteration's state.

List execution takes a collection path, an item ID field and optional input
bindings. It validates all IDs before calling a node and returns ordered
`{id, output}` pairs. Owned workers can run up to the configured concurrency
within a group. Custom clients without an owned factory use serial execution.

Each run publishes its own metadata report with a run ID, status, duration,
progress events and usage. Item paths include the escaped ID. Binding the
final generator with `returnsNode` exposes its field deltas. A general return
projection produces a single completed output.

Policy replay applies a synchronous rule to copies of recorded inputs. Model
comparison runs explicit candidates on held-out examples and uses the caller's
scoring, price and acceptance functions. Candidate evaluation bypasses the
application result cache.

## Owned worker dispatch

Core plans dependency groups and calls `intrinsic.flow.dispatch_group` for an
independent group. The host returns ordered worker reports or null when safe
owned workers are unavailable. Null selects the existing serial loop and records
`flow_parallel_fallback` with reason `owned-worker-unavailable`.

Each worker owns its client, executable program, conversation, pending calls,
control path, and cancellation scope. Workers send lifecycle events and completed
reports to the owning dispatcher. The dispatcher can install completed custom
programs. Built-in generators and nested flows keep their registered definitions.
Core merges results, histories, traces, and usage in plan order. A failure
retains successful state in `completed_state`, cancels active
siblings, and identifies unresolved nodes and calls. Late deliveries cannot
change the finished flow. Neither failures nor disconnections replay work.

Built-in provider factories preserve authentication, endpoint, model settings,
transport factories, and hooks. Router factories preserve aliases; adaptive
balancer workers share the configured statistics store. Custom clients and
programs may opt in with their language's owned-worker factory. Without that
capability, the entire group executes serially. Rust transfers factory closures
and owned JSON values, never borrowed clients or `Rc` Core state; the existing
client trait gains no Send/Sync requirement.

Controllers propagate to active and future matching descendants. Worker
lifecycle events return through the dispatcher, so application callbacks can
safely enqueue more controls. Controlled runs bypass result caching while
retaining provider prompt caching. Completed nodes are not rerun by an update.

Coordinated native barrier tests require both requests to arrive before either
is released. Separate failure tests preserve a completed sibling and return
before a deliberately noncooperative worker is released. These tests live in
each target's session suite; `ir/axcore/session.md` tracks wider acceptance.

Rust custom executable programs implement `AxExecutableProgram` and join a flow
through `execute_program`; nested `AxFlow` values use the same method. The
optional factory returns a `Send` closure that constructs the program on its
worker. The program itself and the existing client trait require no `Send` or
`Sync` bound. Without a factory, the whole dependency group follows the traced
serial fallback. Existing `execute` calls with `AxGen` remain compatible.

## Generator state and result caching

A flow invokes each AxGen with its current signature, instructions, examples,
demos, and tools. The invocation owns its conversation and traces. The
generator the caller passed to the flow stays available for later configuration
changes. This also applies when a node runs on the caller's thread.

Result cache keys include the generator's current prompt configuration. A flow
key also includes the revisions of its child programs, including nested flows.
Changing an instruction, example, or demonstration therefore invalidates both
the flow result and the affected generator's result.

GEPA and bootstrap use fresh results from the built-in evaluators. They bypass
result-cache reads and writes throughout the evaluation, including calls in
nested flows and agent stages. Provider prompt caching continues to work.

### Search and save an execution plan

Python, Go, Java, C++, and Rust expose execution search on AxFlow. Provide
named model keys, a workflow revision, separate search and validation
examples, a metric returning a value between zero and one, and a budget.
Set `replaySafe` for workflows that can run repeatedly. The budget counts
flow executions, including the original, candidates, validation and
escalation. One flow execution can make several model calls.

Use the top-level search helper alongside the existing prompt optimizer.
Python and Java use `optimize(program, options)` with the client in `ai`.
Go uses `OptimizeExecution(ctx, program, client, options)`. C++ uses
`optimize_execution(program, client, options)`. Rust uses
`optimize_execution(&mut flow, &mut client, options, metric, price, callbacks)`.
For a Rust agent, pass its execution flow. The instance methods provide the
same search when you already have a flow.

The search measures model and decision assignments along eligible paths. It
can fit a numeric feature threshold and fall back to the original outside
the training range. Explicitly permitted declarative rewrites can fuse
wired generators, split a multi-output generator, or omit optional inputs.
Use `constraints.requiredPaths` to require stages to complete. Pinned
assignments stay fixed. Evaluation skips result caches.

When the status is `recommended`, store the returned `plan` as JSON and pass
it to forward or streaming forward as `executionPlan`. Pass the original
revision and named model bindings in `executionBindings`. Ax checks the
graph, signature, revision, paths and bindings each time. Use a new revision
when behavior in callbacks, tools, service bindings or guards changes. A
replay-safe escalation guard can reject a completed candidate and retry the
original once. Guarded streams deliver a single final result.

### Decision-service routing and verification

Set `decisionModel` to a model key on the client or router. Native callers
that pass service objects can also bind a service directly. A `routing`
binding supplies the execution `path`, a `query(input)` callback, and a
`when` object keyed by allowed model names. Ax asks those questions in one
request. A unique passing answer selects its named model. Ties, refusals,
and no passing answer retain the original route.

Use `verification` with a `checks` object, an `evidence({input, output})`
callback, and `onFailure: "reject"` to block answers that fail any check.
Use `onFailure: "escalate"` with `replaySafe: true` for repeatable workflows.
The original runs at most once after a rejected candidate, and its output
passes the same verifier before delivery. Both checks and routing support
`minProbability` between zero and one. The default is 0.5.

Keep the decision service and callbacks in local bindings. Plans record
fingerprints of criteria and thresholds. Search includes decision calls
in usage, latency, and caller-supplied pricing.

### Specialize a read-only agent

Use an agent’s execution flow to search the same versioned plans across
its distiller, executor and responder. The original still runs through
the agent’s existing pipeline. To let search try one generator in its
place, set `specialize: {stateless: true}` and supply independent
`specializationExamples`. Use this option for read-only requests the
single generator can answer from the public inputs alone.

Provide a `createProgram(input)` callback that returns an execution flow
for a fresh agent on each evaluation. The teacher examples must be
separate from the search and validation examples. Ax groups successful
teacher runs by their completed stages and uses the biggest group with
at least `minSupport` successes. The defaults are two successes and at
most four demonstrations. The candidate must beat the original on
separate validation examples.

Specialization requires a replay-safe acceptance guard. Keep the original
when any stage is pinned or required. Pass the returned `demos` back in
local `executionBindings` when applying a recommended specialist plan.
The saved plan contains a fingerprint of the demonstrations. The specialist
receives them as examples in its prompt. If the guard rejects its answer,
Ax runs the original once and releases only that result.

| SDK | Get an execution flow from an agent |
| --- | --- |
| Python | `agent.execution_flow()` |
| Go | `agent.ExecutionFlow()` |
| Java | `agent.executionFlow()` |
| C++ | `agent.execution_flow()`, with the agent kept alive for the flow’s lifetime |
| Rust | `agent.into_execution_flow()`, with the factory passed via `AxExecutionBindings.create_program` |

### Check evidence and rank document previews

Call the decision helpers directly to check evidence or find a source before
running a workflow. Provide trusted criteria separately from the evidence.
A check returns a thresholded answer and its probability, or a refusal.
Reranking sends up to 12 previews in a request, returns only positive
matches, and keeps their IDs and other fields local. Ties keep input order.
Set `topK` to limit results. The default minimum probability is 0.5.

| SDK | Checks | Ranking |
| --- | --- | --- |
| Python, C++, Rust | `ax_decision_checks` | `ax_rerank` |
| Go | `DecisionChecks` | `Rerank` |
| Java | `Ax.decisionChecks` | `Ax.rerank` |

### Selecting a measured execution plan

`flow_select_execution` compares aggregate scores from an equal number of
cases. Score fields are `cases`, `quality` in [0, 1], `tokens`, `p95Ms` and
optional `cost`. Require cost for a cost objective or ceiling. Exclude
quality regressions beyond the configured allowance, price or latency
violations and unequal case counts. Compare the objective first and quality
second. The original wins exact ties. A negative index means keep the
original or report infeasibility. The caller owns the examples, model
bindings and isolation. Evaluate the winner and baseline on held-out data
before applying changes. The TS-derived fixture is
`ir/conformance/axflow/plan-execution-selection.json`.

For a single call, `nodeModels` maps absolute execution paths to model names
or router keys. A flow generator can use `nodeDecisionModels` when the
signature permits it. An explicit model takes precedence. Respect fixed
assignments on the step and bypass whole-flow caching when routing by path.
Agent stages use the same `nodeModels` lookup in both delivery modes.
The TypeScript reference binds services to those keys before execution.
