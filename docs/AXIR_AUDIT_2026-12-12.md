# AxIR audit · December 12, 2026

## Follow-up after remediation

**The reproduced runtime failures are fixed. Release verification remains incomplete.**
The original findings and reproduction script below describe the earlier snapshot.

| Check | Result after fixes |
| --- | --- |
| Default offline conformance | 2,211 fixtures passed per target in Python, Java, C++, Go and Rust. The runs used independent suite shards. |
| Negative tests | Each runner passed 16 originals and rejected the 16 corresponding mutations, including all four targeted regression probes. |
| Real engines | All 17 cases passed in each of Go, Rust, C++ and Python. Java's compiled engine is still unverified. |
| Compiler | 1,147 Core functions per target, zero provenance violations, no strict type warnings. Regeneration matched the checked-in package directories. |
| Release gate | An empty tool search path now exits 1 for Python. The release matrix encountered local socket binding restrictions in all five targets. |
| Reference data | Node 24 and 26 agreed with the checked-in fixtures and provider catalog. Both skipped the timezone table because the installed timezone data differed. |

The installed Python wheel passed all 17 cases with Wasmtime 51.0.0.
Compiling the Java runner against the Java 17 API exposed four uses of
newer list methods. The generator now uses indexed access and the verifier
compiles with `javac --release 17`. All 2,211 default cases passed on JDK 27
using those Java 17 class files.

Maven could not fetch Chicory's compiler module. A temporary diagnostic
build ran the same embedded QuickJS module on Chicory's interpreter. It
passed 15 of 17 fixtures at the default five-second timeout. The DeepSeek
JSON retry and owned-child delegation cases passed separately with a
30-second timeout. The package retains its original compiler and timeout.
The compiled Java suite still needs to run in CI.

The release rerun stopped at local socket tests on all five targets. All
three TypeScript MCP HTTP tests also failed during localhost setup.
The committed branch was 97 commits behind main at `8bacfe8da`, with 34
files in conflict in a dry run before local edits. Its tree matches the
merged Hydrogen commit `0df70420a`. Integrate the audit fixes separately
on current main and regenerate the packages before release verification.

The new Core publish plan checks delivery identity before queue replacement,
credits reclaimed capacity before accepting fan-out, and separates delay
from opt-in replacement. Generated runtimes accept `coalesceLatestRoutes`
as a list of route IDs. Applications should treat delivery IDs as opaque.

A second pass reproduced additional scheduling failures. With a 100 ms debounce, the
generated runtimes now replace a pending event at 99 ms and preserve both
events at 100 ms or later. The in-memory store now checks identity scope
during coalescing, capacity accounting and strict ordering. Both TypeScript
and the generated packages preserve scheduled retries. Generated schedulers
skip blocked deliveries when reporting the next eligible wake-up time.
The TypeScript in-memory worker now wakes for an earlier delivery on a
different instance and cancels its old timer. The manual-clock test failed
before this change with a single worker. The rerun passed 82 TypeScript
tests across nine event and flow suites, plus strict type checks for the
in-memory store, runtime and their tests. Persistent stores were outside
this scheduling check.

The cache scope now includes the primary client and model at both levels.
The original Python probes passed even with whole-flow entries removed.
For custom Go clients, use a pointer to preserve identity across calls.
Custom Rust clients can override `flow_cache_identity` when moving or
reusing an address. Cache keys created by the previous scheme will miss.

The verifier requires actual package consumer and conformance results.
The backlog gate checks the changed surface. Meta tool expectations are
recorded from TypeScript. The stricter checks also caught Mermaid declaration
ordering and repeated retries on the same Rust balancer service. The compiler
indexes definitions by file, and the C++ parser builds each JSON object's key
order once.

Open work includes a common cross-language assertion engine and systematic
coverage of every expectation field. The advisory linter still emits 149
warnings. A separate strict TypeScript check of the three edited extractors
reports 64 diagnostics in other sections of `axai-goldens.ts`. The date and
flow cache extractors passed that check. Neither the offline runs nor the
engine cases exercise live providers.

## Original assessment

**Keep the compiler. Hold this snapshot from release.** Two public runtime
paths lost work or returned stale results in local tests. The verification
system also gives different answers to the same question across targets.

This review covers the working tree on `codex/google-hydrogen` based on
`c468a0a02`, including uncommitted and untracked work. It makes no claim
about a published version. All provider responses were local test data.

## What is working

The registry derives the list of Core functions from the runtime model,
checks name collisions and enforces module dependency order. All five
packages regenerated byte-for-byte. Independent provenance checks found
1,145 emitted functions and zero violations **per target**. This is a useful
property to preserve as the compiler grows.

The corpus has 2,209 default fixtures and 17 real-engine fixtures. A Python
run that continued after individual failures passed 2,208 default fixtures
and entered 1,110 of 1,145 Core functions. That measures entry into functions.
It does not measure branch coverage or equivalence to TypeScript. The most
useful result was finding three unvisited event helpers for delivery timing,
capacity and debounce, then looking at the public code that makes those
same decisions independently.

## Release blockers

### 1. A duplicate event can cancel the original delivery

**Reproduced in Python and Go.** With a manual clock and a 100 ms debounce,
one publish led to one delivery. Publishing the same event twice before the
deadline returned an accepted duplicate receipt, removed the only queued
delivery, and processed zero events after 150 ms. All eight standard event
fixtures passed in every language.

The runtimes coalesce the queued item before the store checks whether the
new item already exists. In Python I also reproduced two distinct event
IDs collapsing to one delivery with debounce alone. Reusing an ID with a
different source or identity scope was treated as a duplicate.

TypeScript separates delay from opt-in replacement and checks identity
scope, source and ID before mutating the queue. The generated packages
derive delivery IDs from route and event ID. The Java, Rust and C++ templates
show the same order of operations as Python and Go. I did not run the
duplicate probe in those three languages.

**Fix first.** Put scoped deduplication, the explicit coalescing decision and
the replacement plan in Core. Let the host store apply that plan atomically.
A duplicate must leave the original payload, metadata, deadline and capacity
accounting unchanged. Test duplicate, distinct, cross-source, cross-scope
and explicit latest-only cases with a manual clock in every package.

Relevant code is in [TypeScript deduplication](../src/ax/event/util.ts#L32),
[the store](../src/ax/event/memoryStore.ts#L74),
[Core event routing](../ir/axcore/event.axir#L113) and
[the Python host](../tools/axir/internal/axir/templates/mcp/pyMCP.py#L660).
The other publish implementations are in the same template directory.

### 2. An AxFlow cache hit can return another model's answer

**Reproduced in Python and compared with TypeScript.** I reused one flow,
input and cache, then changed only the primary model. TypeScript made two
requests and returned two answers. Python made one request and returned
the first answer twice. Changing only the client gave the same result.
Removing just the whole-flow entry before call two still left a stale
node hit. All 75 standard flow fixtures passed in every target.

The [whole-flow key](../ir/axcore/flow.axir#L556) includes the flow namespace,
decision policy, plan and input. The [child scope](../ir/axcore/flow.axir#L754)
includes namespace, node name and decision policy. Both omit primary client
identity and per-call model. [TypeScript](../src/ax/flow/flow.ts#L719)
scopes both layers. The key construction is shared across targets.

**Fix both layers together.** Pass a stable, opaque client identity into
Core and include the selected model in the scope. Extend the cache sequence
fixture format so calls can change client and model and selectively evict
one layer. Verify hits when unchanged and misses when either changes.

### 3. Release mode can succeed without running a target

Running the compiled CLI with Python absent from PATH and
`verify --mode release --targets python` exited **0**. The report showed
compile, manifest and provenance success followed by `skip python3`.
No target tests, conformance or consumer smoke ran.
[The verifier](../tools/axir/internal/axir/verify.go#L751) returns success
before reaching fixture-count checks. Other target verifiers have similar
early exits.

Require each explicitly selected release target to complete its mandatory
steps. Keep optional profile skips explicit. Add a test with an empty tool
search path and assert a nonzero release exit.

## Why the checks disagree

| Probe | Observed result | Change |
| --- | --- | --- |
| Meta output tool | TypeScript with a recording fetch sent `strict: false`. The [extractor](../tools/axir/extractors/axai-goldens.ts#L5442) constructs an expected tool by hand and omits that field. Fixture sync passed. Python, Java and C++ rejected the fixture. Go and Rust accepted it. | Record the reference request. Keep the runtime field. A temporary corrected fixture passed on all five. |
| Impossible expectations | All five runners accepted `expected_transport_absent: ["url"]` alongside a required URL in `typesafe-native-model-catalog`. All accepted a bogus `expected_direction` in `mermaid-chain-roundtrip`. | Reject unknown or unconsumed expectations. Require a negative test for every assertion kind. |
| JSON types | Only Python accepted changing the expected Boolean `true` to number `1` in `decision-route-default`. All five rejected an impossible request substring as a control. | Define JSON equality, missing versus null, array length, ordering and subset semantics once. |
| PR coverage | The [backlog checker](../scripts/axir-backlog.mjs#L81) rejected changes to flow and event alone. Adding an unrelated AI fixture or the backend guide made both pass. | Map fixtures to affected surfaces. Require a reason for a global waiver. |

The highest-leverage design change is a **shared comparison layer**.
Keep native runners responsible for executing the public API and recording
requests, results, errors and state. Compare those observations in one
place outside the implementations under test. Start with the three cases
above. Keep native tests for cancellation, concurrency and packaging.
The [current expectation mutation check](../scripts/axir-perturb-check.mjs#L42)
selects the first fixture per default suite. The separate response
mutation check has a different purpose and cannot detect ignored metadata.

## Build and maintenance findings

- The fast Go suite passed 70 of 72 tests. [One test](../tools/axir/internal/axir/core_registry_test.go#L97)
  expects exactly 57 MCP/UCP/event functions and found 59. [Another](../tools/axir/internal/axir/axir_test.go#L2095)
  searches for an old Java await expression. The template now awaits
  `__ax_run_turn`. Test required symbols and error propagation directly.
- [Python CI](../.github/workflows/ci.yml#L464) installs `quickjs`, while
  [the package extra](../packages/python/pyproject.toml) requires
  `wasmtime>=36`. Install the built wheel with its extra and run the engine
  tests outside the source tree. Go passed all 17 real-engine fixtures.
  Python could not run them locally because Wasmtime was unavailable.
- Fixture sync passed on the repo's Node 24 with the timezone catalog
  skipped for a timezone-data version mismatch. Node 26.13.1 hit the
  [Temporal guard](../tools/axir/extractors/date-goldens.ts#L45). Pin the
  reference environment and give both date branches explicit tests.
- All 139 maintenance tests passed when scoped to `scripts/`. The unscoped
  command also discovered other local worktrees and reported six failures
  there. Strict checking exited successfully with six warnings. Lint
  reported 149 warnings, including 98 missing source or conformance tags.
- The agent inventory classifies 316 members. The [ledger](../ir/behavioral-parity-ledger.json#L94)
  enrolls 18 in its portable lifecycle contract and groups 298 as
  target-specific. Some have other tests. Report these categories separately
  from measured behavior. The backlog has 180 done and zero open entries,
  while the compiler guide still describes two Astra entries as open.

## Next compiler work

1. Move the event and flow decisions above into tested Core operations.
   Introduce named types for delivery identity, cache scope and recorded
   requests at those boundaries first. Coarse `json` values currently let
   an omitted field survive strict checking.
2. Generate a release summary per target with passed, failed, skipped and
   unasserted cases. Label hand-authored expectations separately from
   observed TypeScript results. Update the verification guide from those
   counts. It currently cites 364 fixtures.
3. Reduce verification time. [Compile](../tools/axir/internal/axir/codegen.go#L46)
   and [verify](../tools/axir/internal/axir/verify.go#L161) both audit
   provenance. In the isolated Python probe these phases each took about
   58 seconds. [The audit](../tools/axir/internal/axir/provenance.go#L216)
   scans source files per symbol. Index definitions once per file and
   benchmark the change while retaining shadow-definition tests.

## Reproduce the runtime failures

From the repo root, run the following with the generated Python package.
The expected result is one delivery in each case and two model requests.
This snapshot produced one delivery, then zero, and one model request.

```sh
PYTHONPATH=packages/python python3 - <<'PY'
from axllm import ax, flow
from axllm.conformance import ConformanceScriptedAI
from axllm.mcp import AxEventRoute, AxEventRuntime, AxManualEventClock

for copies in (1, 2):
    clock = AxManualEventClock()
    route = AxEventRoute("orders", "observe", {"types": ["order.created"]}, debounceMs=100)
    runtime = AxEventRuntime([route], {"clock": clock}).start()
    event = dict(id="123", source="app://orders", type="order.created",
                 subject="order-42", specversion="1.0", data={})
    for _ in range(copies):
        runtime.publish(event)
    clock.advance(150)
    print(copies, "publishes yielded", runtime.run_due(), "deliveries")

store = {}
def cache(key, value=None):
    if value is None:
        return store.get(key)
    store[key] = value

client = ConformanceScriptedAI([{"content": "Answer: first"},
                                {"content": "Answer: second"}], [], [])
wf = flow().execute("qa", ax("question:string -> answer:string")).returns({"answer": "answer"})
for model in ("model-a", "model-b"):
    print(wf.forward(client, {"question": "same"}, {"model": model, "caching_function": cache}))
print(len(client.requests), "model requests")
PY
```

The original audit used temporary fixture mutations and left the source
unchanged. The follow-up at the top records the subsequent fixes and runs.
