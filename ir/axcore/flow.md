# AxFlow Dialect

`ax.flow` models AxFlow as an Ax program graph. It is not a generic workflow
engine: every executable node is an Ax program boundary or a deterministic host
callback, and the flow itself exposes the same program surfaces as AxGen and
AxAgent where useful.

The alpha contract covers graph construction, duplicate step checks, planning
metadata, cache-key generation from the actual input object, child-program
forward calls, trace/chat-log aggregation, and `.returns()` projection.

## Public boundary and execution

The `signature` option (`with_signature` in Rust) is the public input and output
contract. Core validates and projects the input before computing the cache key.
It projects ordinary and cached outputs through the same validator. Fields
outside the contract stay private. With no signature, existing state and
`returns` behavior is unchanged.

`execute_fields` takes a generator and a map from its input names to state
paths. The planner reads each path's first component. For example,
`{"route":"classifierResult.route"}` depends on the classifier. Branches take
the first matching arm and preserve state if none matches. A skipped step does
not produce a result. Only read that result on a path where it exists.

A Mermaid back edge can bind an optional input on the loop head to a previous
output. Supply `{"carry":{"draft":{"prior":"draft.reply","note":"check.note"}}}`
along with the diagram. The compiler checks the producer lies on the loop and
declares the named output. The first visit omits these inputs. Carry bindings
are external to the rendered Mermaid text.

`execute_each` reads a list at a state path. Map from `item`, `item.id`,
`item.text` or `state.question` to build an ID and the node inputs. Core checks
all IDs before starting a batch, then reuses the parallel dispatcher in groups
of at most `concurrency`. Results are ordered `{id, output}` rows at
`<name>Result`. The ordinary worker fallback still applies. A model selection
at `root/check` applies to the whole list. A selection at
`root/items/A/check` overrides it for A. Use opaque IDs in paths.

`returns_node` selects the immediately preceding generator. Single-sample
identity projections stream AxGen deltas. A different public output contract,
a cache hit or a general mapping yields the final projected output once.

## Run reports and policy replay

Each invocation has fresh accounting. Its report contains `runId`, `status`,
`durationMs`, `events` and usage rows from the invoked programs. Look at the
report instead of sharing a running counter between calls. The latest completed
invocation publishes its chat log and traces separately. An owned worker's
events arrive at the join in plan order. A cache hit emits a cached event with
zero tokens and clears prior usage. Progress and report callbacks receive
copies. Use `onProgress` and `onRun` in forward options, or `on_progress` and
`on_run` in Rust and Python. In Java use an `AxFlow.Mapper` returning null,
in C++ use `flow_callback`, and in Go pass `func(map[string]ax.Value)`.

`AxFlowPolicy` (`AxFlow.Policy` in Java) records a version, ID, JSON input
snapshot and route label. Supply a synchronous, side-effect-free decision
function. Replay runs that function on copies and reports changed IDs. An
unchanged route counts toward coverage. The downstream outcome of a changed
route is unknown until it is evaluated. Replay never runs the workflow.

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
