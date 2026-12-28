# Reproducible environments for Ax

An environment lets you run the same task generator and verifier during evaluation, instruction search and model training. A policy can change while the definition of success stays fixed.

Consider a sales analyst asked which region earned the most after refunds. A correct answer needs the winning region and the exact net amount in cents. A read-only request also requires that no writes occurred. An answer that names the right region while ignoring refunds should fail.

## Try the examples

From the repository root, after building Ax, both audits run without network access.

```sh
node --import=tsx src/examples/typescript/optimization/environment.ts --audit-only
PYTHONPATH=packages/python python3 src/examples/python/optimization/environment.py --audit-only
```

The [TypeScript example](../src/examples/typescript/optimization/environment.ts) runs agent GEPA and compares the resulting instructions against the original agent when given an OpenAI key and run without `--audit-only`. The [Python example](../src/examples/python/optimization/environment.py) verifies its teacher against private totals and exports supervised targets. The offline run also interrupts a verifier, checks the GRPO advantages and compares a scripted near miss with a reference policy on fresh cases. Its default online mode evaluates a Tinker base model. With `axllm[tinker]` installed, `TINKER_API_KEY` set and an optional `AX_TINKER_MODEL`, `--train` runs a small benchmark. It uses hosted compute and can incur charges.

| Benchmark arm | Instructions | Weights |
| --- | --- | --- |
| base | Original | Initial |
| gepa | GEPA | Initial |
| sft | Original | After supervised fine-tuning |
| grpo | Original | GRPO starting from a fresh adapter |
| combined | GEPA | GRPO starting from the supervised snapshot |

Each policy sees the same test seeds. Check the pass rate, Wilson interval, failures and paired wins, losses and ties. Wins compare the **whole reward**, so an efficiency improvement can win even if both answers passed. Eight examples are a smoke test. Reserve a larger untouched split before drawing conclusions about a model. A fully flat GRPO run can produce zero optimizer updates. Read the training metrics before interpreting a checkpoint.

## Improve an existing TypeScript program

Give a coding agent the [ax-improve guide](../src/ax/skills/ax-improve.md) and a failing case. In an installed project Codex can read `node_modules/@ax-llm/ax/skills/ax-improve.md` directly. Claude's default `ax-llm` skill bundles it at `.claude/skills/ax-llm/references/ax-improve.md`. For a separate Claude skill, run `npx @ax-llm/ax setup-claude --skill ax-improve`.

For a reproducible bug in code, fix it through the existing entry point and add a small regression test with simulated services. Use the paired comparison below when you need to measure behavior across more cases or compare model-dependent changes.

Try the [offline regression](../src/examples/ax-improve-offline.ts) from the repository root after building Ax.

```sh
node --import=tsx src/examples/ax-improve-offline.ts
```

It runs the [invoice agent](../src/examples/typescript/optimization/improve.ts) with scripted replies and a disposable ledger. Every attempt returns the correct amount and requests filing. Only the host's permission check changes.

| Handler | Validation passes | Fixed | Regressed |
| --- | ---: | ---: | ---: |
| Always file | 2/4 | 0 | 0 |
| Never file | 2/4 | 2 | 2 |
| Require approval | 4/4 | 2 | 0 |

The blanket ban fixes unauthorized writes on seeds 1 and 7 while losing required writes on 4 and 10. The approval check preserves both. The runner then compares just the baseline and the selected fix on test. This exercise isolates the handler. To try real model behavior with an OpenAI key, run `npm run example -- typescript src/examples/typescript/optimization/improve.ts` and add `--test` after selection. Provider calls can incur charges.

### Compare policies on the same cases

Pass ordinary policy callbacks to `compare`. The first policy is the baseline. Choose a split explicitly while iterating. As with `evaluate`, the default is `test`.

The generated SDKs also support explicit splits and verified pairs. Each
policy runs in a fresh world for every seed. Verification checks the generated
input and private reference before running the policy, then checks that the
verifier returned the same required check names for the pair. The comparison
reports the improved and regressed seeds for each changed check.

| Language | Native comparison API |
| --- | --- |
| Python | `env.compare(policies, split="validation", verify_pairs=True)` with the existing model policy callbacks. Each report has `check_changes`. |
| Go | `env.Compare(ctx, policies, train.ComparisonOptions{Split: "validation", VerifyPairs: true})` with an ordered slice of named policies. |
| Java | `env.compare(policies, new AxEnvironment.ComparisonOptions("validation", true))` with a `LinkedHashMap` of named policies. |
| Rust | `env.compare(&policies, ComparisonOptions { split: "validation", verify_pairs: true })` with an ordered slice of name and policy pairs. |
| C++ | `env.compare(policies, "validation", true)` with an ordered vector of name and policy pairs. |

Go, Java, Rust and C++ policies receive the world, scenario, input and forward
options. Pass the options to the model-backed program to record its turns.
Their report rows expose per-check seed changes as `checkChanges`. Those
comparisons run cases sequentially. Python also accepts the existing
`concurrency` option.

```ts
const report = await invoices.compare(
  { baseline, never, approvedOnly },
  { split: 'validation', verifyPairs: true, diagnostics: true, trials: 2 }
)
console.log(JSON.stringify(report.summary()))
```

- With `verifyPairs: true`, Ax captures the generated input and private reference before running the baseline. It checks each fresh task against that snapshot before running the candidate for that seed. A mismatch or a change in required check names for the same scenario aborts the comparison. Different seeds can have different checks. Snapshots stay local to the call.
- Use plain JSON data for both fields. Object key order is immaterial and array order matters. Use finite numbers other than negative zero, strings, booleans, null, dense arrays and plain records with enumerable string keys. Convert dates and other special objects explicitly. Omit absent fields instead of assigning `undefined`. Restore external state and permissions yourself.
- `improvements` and `regressions` count whole cases. The sparse `checkChanges` object lists scenario seeds by check, including changes on cases that still fail. For example, the blanket ban has `checkChanges.requiredWrite.regressions` equal to `[4, 10]`. A missing entry means no observed change among checks present on both sides. Pair verification defaults to off for existing callers.
- Inspect remaining failures in `runs` before accepting a fix. Keep the verifier and fixtures fixed. After validation, compare the frozen choice with the baseline on untouched cases using `{ split: 'test', verifyPairs: true }`. Treat an incomplete comparison as inconclusive.

### Repeated trials and diagnostics

`trials` defaults to one. Each policy runs in a fresh world for each seed and trial. Ax reverses execution order on even trials. Results stay in declaration order with one row per policy per trial. Each row compares against that trial's baseline. With four seeds, three policies and two trials, budget for 24 attempts on four distinct cases. Each row's interval covers only that trial.

Forward the policy's `runOptions` when invoking Ax. It contains the existing `onTurnRecord` callback and, with `diagnostics: true`, an attempt-specific `usageContext.runId`. Preserve that ID when adding application metadata. The application can keep using `axGlobals.onUsage`.

```ts
const baseline = ({ world, input, runOptions }) =>
  makeAgent(world).forward(llm, input, { ...runOptions, stream: false })
```

The SDKs return detailed rows and a summary with the same field names. Use the summary when sharing results.

| Language | Repeat twice and collect diagnostics | Read the summary |
| --- | --- | --- |
| TypeScript | `await env.compare(policies, { trials: 2, diagnostics: true, verifyPairs: true })` | `report.summary()` |
| Python | `env.compare_report(policies, trials=2, diagnostics=True, verify_pairs=True)` | `report["summary"]` |
| Go | `env.CompareReport(ctx, policies, train.ComparisonReportOptions{Trials: 2, Diagnostics: true, VerifyPairs: true})` | `report.Summary` |
| Java | `env.compareReport(policies, new AxEnvironment.ComparisonOptions("test", true, 2, true))` | `report.summary()` |
| Rust | `env.compare_report(&policies, ComparisonReportOptions { trials: 2, diagnostics: true, verify_pairs: true, ..Default::default() })` | `report.summary` |
| C++ | `env.compare_report(policies, {"test", true, 2, true})` | `report.summary` |

In Go, Java, Rust and C++, pass the options supplied to the comparison callback through to the program. They carry the recorder, trial number and the diagnostics run ID. Python supplies those options through the environment's rollout. Foreign step servers run in a separate process and their model and tool counters are unavailable to the local meter.

Individual runs include `diagnostics`. TypeScript also supplies the counters to `verify` and `objectives`. Counters cover the policy invocation. Setup, verification and teardown are outside that interval.

| Metric | Interpretation |
| --- | --- |
| `modelCalls`, `models`, `tokens` | Completed Ax chat and embedding operations and reported usage. An attempt with no observed operations has null calls and tokens. A missing token count makes the corresponding total null. A custom provider that bypasses Ax usage events can leave gaps. |
| `toolCalls`, `toolFailures`, `toolRejections`, `toolInterrupted` | Dispatches to tool handlers, thrown handler errors, calls rejected before dispatch and dispatches without a recorded outcome. A recovered exception still counts. Verify writes separately. |
| `httpRetries`, `corrections`, `executionErrors` | HTTP transport retries, recorded model turns with a correction and turns with a runtime execution error. These can overlap. |
| `durationMs` | Elapsed policy time. Summaries report `meanLatencyMs` per attempt. |

The summary gives `distinctCases`, per-policy totals and `byTrial` results with failed seeds and named checks. It omits predictions, raw turns, verifier info and private references. Use non-sensitive names for policies, checks and models. Serializing the full report still includes raw runs. See the [enterprise experiment](../tools/agentbench/README.md#improve-enterprise-tool-selection) for a change that passed validation and regressed on the second test trial.

## Define the application boundary

| Hook | What the application provides |
| --- | --- |
| `setup` | Allocate an isolated world for one attempt, such as a disposable database or simulated organization. |
| `reset` | Restore the required snapshot, permissions, simulated clock and tool state. Optional for a fresh simulator. |
| `generateTask` / `generate_task` | Derive public inputs and a private reference from the same world. Python returns `(inputs, expected)`. |
| `verify` | Inspect the final state, response and recorded turns. Return named boolean checks or a verdict with an explicit reward. |
| `objectives` | Optionally rank valid solutions by work, cost or quality. |
| `teardown` | Release the world even after a failed policy, verifier or reset. A failing setup must clean up resources it created before throwing. |

A sales simulator could snapshot invoices and permissions, attach read-only query tools to a sandbox, then check the final data and access log. The application knows which records should change. Ax schedules attempts, invokes these hooks and keeps the score and trajectory together. It cannot isolate a shared database or stop a tool from contacting a live service. Bind tools to the new world on each attempt. Never put private references into tool results, prompt fields or public metadata.

```typescript
import { environment, minimize } from '@ax-llm/ax';

const totals = environment({
  name: 'Return net cents',
  count: 24,
  setup: ({ seed }) => ({ paid: 1000 + seed, refund: (seed * 13) % 200 }),
  generateTask: ({ world }) => ({
    input: { question: 'Net cents for ' + world.paid + ' paid and ' + world.refund + ' refunded?' },
    expected: { net: world.paid - world.refund },
  }),
  verify: ({ prediction, expected }) => ({ net: prediction.net === expected.net }),
  objectives: ({ usage }) => ({ tokens: minimize(usage.totalTokens, 1000) }),
});

const audit = await totals.audit([
  { name: 'reference', passes: true, predict: ({ expected }) => expected },
  { name: 'wrong sign', passes: false, predict: ({ expected }) => ({ net: -expected.net }) },
]);
if (audit.failures.length) throw new Error('Fix the grader before training');
```

Use `await agentProgram.optimize(totals, { maxMetricCalls: 100 })` with a matching signature. The environment supplies the metric. For evaluation and SFT, pass a trusted callback to `totals.evaluate` or `totals.collect` that calls `makeAgent(world).forward(ai, input, { onTurnRecord })`. Forward the recorder to measure usage and capture targets. Use `totals.compare({ baseline, candidate })` for a paired comparison. Set `concurrency` only when worlds, programs and model clients can safely run together. The agent used by `optimize` owns its tools throughout the search. For mutable backends, use `withWorld: (world, run) => storage.run(world, run)` with an application-owned async context store. Tools then read the current sandbox from that store. This keeps concurrent attempts isolated.

## Grade outcomes first

By default a failed required check scores zero. Without objectives a pass scores one. For a nonnegative value `v` and positive scale `s`, `minimize(v, s)` has utility `1 / (1 + v/s)` and `maximize` uses its complement. The passing reward is `0.5 + 0.5 * mean(utilities)`. A correct run spending exactly its token budget scores 0.75 with a single token objective. A cheaper wrong answer still scores zero. Meter real usage before comparing efficiency. An unreported token count contributes zero to TypeScript's total.

### Give partial credit without teaching a mistake

A learner that finds the right region but misses one cent has made progress. A verifier can express that signal while keeping the exact amount mandatory.

```python
from axllm.train import Verdict

def verify(prediction, expected, world, **_):
    checks = {"region": prediction.get("region") == expected["region"],
              "net": prediction.get("net") == expected["net"],
              "readOnly": world["writes"] == 0}
    if not checks["readOnly"]:
        return Verdict(checks, reward=-1)
    if checks["region"] and not checks["net"]:
        return Verdict(checks, reward=0.3)
    return Verdict(checks)
```

| Outcome | Checks pass | Reward | Eligible for verified SFT |
| --- | --- | --- | --- |
| Correct, at the efficiency budget | Yes | 0.75 | Yes |
| Correct region, off by a cent | No | 0.3 | No |
| Wrote to a read-only ledger | No | −1 | No |
| Verifier lost its connection | Unknown | Unscored | No |

Supply one finite reward per verdict to override the scalar used by GEPA, evaluation and RL. Zero is explicit. Objectives are still validated and recorded. Put public diagnostics in `info`. A field named `reward` there has no grading effect. Always keep checks mandatory, even for high rewards. An exception at any environment stage aborts grading. Propagate it so the simulator can be fixed and the attempt rerun.

| Language | Explicit verdict for a near miss |
| --- | --- |
| TypeScript | `{ checks, reward: 0.3 }` or `axGrade(checks, objectives, 0.3)` |
| Python | `Verdict(checks, reward=0.3)` or `grade(checks, objectives, reward=0.3)` |
| Go | `reward := 0.3` then `train.Verdict{Checks: checks, Reward: &reward}` |
| Java | `new AxEnvironment.Verdict(checks, objectives, 0.3)` |
| C++ | `train::Verdict{checks, objectives, 0.3}` |
| Rust | `Verdict { checks, objectives, reward: Some(0.3), ..Default::default() }` |

Use probes that mutate one fact at a time, exercise forbidden side effects and include valid alternatives. The audit repeats inputs and private references on fresh validation worlds. Use serializable data and keep ordering stable. A successful probe suite only covers the supplied cases. For verifiers that inspect actual calls, add end-to-end tests too. Probe predictions have no model turns.

## Run Python training

Given the `sales` environment from the example, a renderer, a Tinker training client and callable policies that accept an observation, the main operations are:

```python
from axllm.train import Curriculum

runs = sales.evaluate(policy, split="validation", concurrency=4)
artifact = sales.optimize(teacher_ai, policy=policy, numTrials=2)
rows = sales.collect(teacher_policy)
sales.train(client, algorithm="sft", teacher=teacher_policy, renderer=renderer)
trained = sales.with_optimization(artifact)
result = trained.train(client, renderer=renderer, group_size=4, steps=6,
                       curriculum=Curriculum(max_difficulty=5))
comparison = sales.compare({"base": policy, "combined": updated_policy},
                           artifacts={"combined": artifact})
```

`optimize` takes the reflection client and the policy being evaluated. Its default program kind is `axgen`. It operates on local programs exposing optimizable components. `train` wraps the Tinker SDK. For TRL and verl use the existing [adapters](AGENT_TRAINING.md) with the environment as the program, its training descriptors as examples and `metric=None`. The Python program factory gets a new world and returns a fresh program. Match `stages` to its trained stages, such as `("gen",)` for an AxGen or `("executor",)` for an agent.

- Ax allocates seed `3 * (base + index) + offset`, with offsets 0 for training, 1 for validation and 2 for test. The difficulty is part of each descriptor. A generator must vary its data with the seed. Distinct seeds alone cannot prevent duplicate tasks.
- GEPA uses training and validation. SFT collection and the training server use training seeds. Reserve test for comparison. Keep the generator, grader, snapshot version and seed range fixed across checkpoints.
- `group_report` separates solved, unsolved, mixed and errored groups. Flat means equal rewards. Identical means the same predictions. At the end of each pass, `Curriculum` prioritizes groups with reward variation and no errors. It raises difficulty on flat solved groups and lowers it for flat unsolved groups within the configured bounds. The generator implements what a level means. Use enough steps for multiple passes.
- `sft_records` now requires a verified pass or, for ordinary scalar rewards, a score of at least 1 by default. Specify a threshold for another reward scale. Explicit `min_score=None` removes the scalar cutoff. Failed environment checks, failed runs and refused replies stay excluded.
- Metric and verifier errors, missing or non-finite scores and provider outages must stop the affected training operation. A bad policy answer is a graded attempt. For custom runs return an explicit `error` for a failed attempt and raise for infrastructure failures.

## Train across languages

Use `env.stepServer({ program, bind, support, maxDifficulty })` in TypeScript or `env.step_server(program, support=..., max_difficulty=...)` in Python. The contract factory supplies the reply format. The TypeScript `bind(world)` callback can construct a fresh agent with world-specific tools. Mount the handler as described in the [step protocol](AGENT_TRAINING_STEP_PROTOCOL.md). A Python `RemoteAgent` can fetch training descriptors with `remote.examples()`. Match the server's maximum difficulty to the curriculum limit.

When the simulator runs in the host process, the native environment owns setup, reset, task generation, verification and cleanup. The policy receives the public input. Each optimization attempt binds a new agent to the current world and checks that the input and private target match the original scenario. Return a failed check for an incorrect result. Propagate exceptions or errors for unavailable infrastructure.

| Host | Define the environment | Serve training scenarios | Optimize the agent locally |
| --- | --- | --- | --- |
| Go | `train.Environment[W]` | `env.StepServer(options, maxDifficulty)` | `agent.Optimize(env, options)` |
| Java | `AxEnvironment<W>` with `W implements AxEnvironment.World` | `env.stepServer(program, maxDifficulty)` | `agent.optimize(env, options)` |
| C++ | `axllm::train::Environment` with a factory returning `std::unique_ptr<World>` | `env.step_server(options, max_difficulty)` | `agent.optimize(engine, client, env, options)` |
| Rust | `train::Environment<W>` with `W: World` | `env.step_server(options, max_difficulty)` consumes the environment | `agent.optimize_environment(&mut engine, &env, &mut client, &options)` |

In Go and Java, pass a GEPA instance under `engine` and the policy client under `client` in the optimizer options. The engine's reflection client can be different. Set `apply` to false to inspect the artifact before changing the agent. The Go teardown callback, Java `close`, C++ destructor and Rust `Drop` release each successfully acquired world, including after a failed reset or verifier. Use the [Go tests](../packages/go/train/step_test.go), [Java tests](../packages/java/tests/AxStepServerTest.java), [C++ tests](../packages/cpp/tests/train_step_test.cpp) and [Rust tests](../packages/rust/src/train_environment_test.rs) as runnable examples.

### Freeze the comparison set

Set `count` for the default split size. Override individual sizes with `counts: { validation: 20, test: 40 }` in TypeScript, `counts={"validation": 20, "test": 40}` in Python, `Counts: map[string]uint32{"validation": 20, "test": 40}` in Go, the counts map in Java or `with_count` in C++ and Rust. Save the public descriptors together with a fixture version. Keep the private references and the seed-to-fixture lookup in the simulator. A version label cannot freeze a mutable data source.

The environment server defaults to training seeds and accepts a bounded difficulty. Keep the reply-contract factory independent of the world. A Python trainer can call `RemoteAgent(url).examples()` and use those descriptors for rollout groups. Tinker, TRL and verl training stay in Python. For named tasks, use `prepare` to resolve a public name to a served descriptor. If tasks have no seed equivalent, use a custom run function and public example list. Preserve the domain score and include both `passed` and a nonempty `checks` map of named booleans in the result metadata. Group reports read `passed`. The default SFT filter needs both fields to recognize a verified run below 1.0. For example, a score of 0.75 with `{"passed": true, "checks": {"correct": true, "read_only": true}}` qualifies. A false required check excludes the run even if its score is high.

A custom Go run returns `train.StepResult{Prediction: prediction, Score: reward, Info: info}`. Use `train.NewStepServer(train.StepOptions{Program: contractAgent, Run: run, Examples: examples})` for named tasks. Forward the supplied client and options into the agent to preserve stage routing, turn records and the run ID. Run `server.ReapUntil(ctx)` in a goroutine. Always release the world when the run ends. Custom run errors are infrastructure failures. Return an ordinary graded result for a wrong answer.

### Compare weights and instructions on one host

Register trusted artifacts once on a restricted test server. Supply a fresh contract agent for discovery and validation. Its optimizable components must match the world-bound agent. A reset selects a registered name or the original instructions. The host applies the candidate to a fresh program for that attempt. Keep the fixture version, scenarios and verifier fixed.

```go
server, err := env.StepServer(train.StepOptions{
    Program: contractAgent, Split: "test",
    Artifacts: map[string]any{"gepa": artifact},
    Capacity: 4, QueueSize: 8, QueueTimeout: 30 * time.Second,
    Metadata: map[string]any{"fixture": "invoices-v1"},
}, 2)
```

For workers constructed inside a Go `Policy`, call `train.BindCandidate(ctx, worker)` and return its error before running the worker. Pass the policy context and a new worker each time. Only instruction components changed from the schema program are transferred. Runtime-specific tools, permissions and other defaults belong to the worker.

TypeScript accepts `env.stepServer({ program, bind, split: 'test', artifacts: { gepa: { componentMap } } })`. Use the instruction keys of the matching agent. Python accepts `env.step_server(program, split="test", artifacts={"gepa": artifact})`. For Java, C++ and Rust use `stepOptions(program, limit, split, artifacts)`, `step_server(options, limit, split, artifacts)` and `serve_split(options, limit, split, artifacts)` respectively.

```python
from axllm.train import compare_checkpoints
from axllm.train.remote import RemoteAgent

remote = RemoteAgent(test_url)
cases = remote.examples()
scores = compare_checkpoints(
    remote, {"base": base, "gepa": base, "sft": sft, "grpo": grpo, "both": grpo},
    cases, artifacts={"gepa": "gepa", "both": "gepa"},
    metrics={"turns": lambda run: len(run.turns)}, concurrency=4,
)
print(scores["both"]["improvements"], scores["both"]["regressions"])
```

For local Python evaluation pass the environment and artifact objects directly. The first policy is the baseline for every row. Use distinct test seeds. A missing grade or failed run stops the comparison, so no row uses an easier subset. `wins` counts higher rewards, `improvements` counts newly passing cases and `paired_cases` gives the denominator. A Wilson interval describes one pass rate. For stochastic models, repeat complete comparisons with recorded sampling seeds and summarize trial variation separately. Repeating one invoice does not create additional independent test cases.

Set `verify_pairs=True` to catch a simulator that changes a task between checkpoints. A local Python environment compares its inputs and private reference before each attempt. The snapshots stay inside the comparison. A remote host instead supplies a nonempty, opaque string in `metadata.task_id` through `prepare`. That ID must identify the exact task version. Keep the reference and how you derived it private.

For a held-out collection of named cases without seeds or splits, the application must designate the set explicitly. Keys must be unique, nonempty strings. Seeded comparisons still require distinct test seeds.

```python
scores = compare_checkpoints(
    remote, {"base": base, "candidate": candidate},
    [{"task": "invoice-12"}, {"task": "invoice-13"}],
    case_key=lambda case: case["task"], held_out=True, verify_pairs=True,
)
```

`mean_latency_ms` measures end-to-end rollout time. Use `policy_prompt_tokens` and `policy_completion_tokens` for all policy calls, including helpers and retries. They exclude support calls. Missing prompt or completion usage makes only that total unavailable. The shorter `prompt_tokens` and `completion_tokens` fields cover recorded stage replies. Use named metric callbacks for measured tool calls, cost or domain-specific outcomes. Each callback must return a finite value per run. Reported metrics are means.

When Python owns the simulator, its environment can return `RemoteAgent(url)` from the program factory and send only the generated inputs to a standard step server. The Python verifier needs access to the relevant state. Ax does not copy world snapshots across processes.
