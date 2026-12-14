# Reproducible environments for Ax

An environment lets you run the same task generator and verifier during evaluation, instruction search and model training. A policy can change while the definition of success stays fixed.

Consider a sales analyst asked which region earned the most after refunds. A correct answer needs the winning region and the exact net amount in cents. A read-only request also requires that no writes occurred. An answer that names the right region while ignoring refunds should fail.

## Try the examples

From the repository root, after building Ax, both audits run without network access.

```sh
npm run tsx -- src/examples/typescript/optimization/environment.ts --audit-only
PYTHONPATH=packages/python python3 src/examples/python/optimization/environment.py --audit-only
```

The [TypeScript example](../src/examples/typescript/optimization/environment.ts) runs agent GEPA and compares the resulting instructions against the original agent when given an OpenAI key and run without `--audit-only`. The [Python example](../src/examples/python/optimization/environment.py) verifies its teacher against private totals and exports supervised targets. Its default online mode evaluates a Tinker base model. With `axllm[tinker]` installed, `TINKER_API_KEY` set and an optional `AX_TINKER_MODEL`, `--train` runs a small benchmark. It uses hosted compute and can incur charges.

| Benchmark arm | Instructions | Weights |
| --- | --- | --- |
| base | Original | Initial |
| gepa | GEPA | Initial |
| sft | Original | After supervised fine-tuning |
| grpo | Original | GRPO starting from a fresh adapter |
| combined | GEPA | GRPO starting from the supervised snapshot |

Each policy sees the same test seeds. Check the pass rate, Wilson interval, failures and paired wins, losses and ties. Wins compare the **whole reward**, so an efficiency improvement can win even if both answers passed. Eight examples are a smoke test. Reserve a larger untouched split before drawing conclusions about a model. A fully flat GRPO run can produce zero optimizer updates. Read the training metrics before interpreting a checkpoint.

## Define the application boundary

| Hook | What the application provides |
| --- | --- |
| `setup` | Allocate an isolated world for one attempt, such as a disposable database or simulated organization. |
| `reset` | Restore the required snapshot, permissions, simulated clock and tool state. Optional for a fresh simulator. |
| `generateTask` / `generate_task` | Derive public inputs and a private reference from the same world. Python returns `(inputs, expected)`. |
| `verify` | Inspect the final state, response and recorded turns. Return a nonempty map of named boolean checks. |
| `objectives` | Optionally rank valid solutions by work, cost or quality. |
| `teardown` | Release the world even after a failed policy, verifier or reset. A failing setup must clean up resources it created before throwing. |

A DeepOrg integration could snapshot invoices and permissions, attach read-only query tools to a sandbox, then check the final data and access log. The application knows which records should change. Ax schedules attempts, invokes these hooks and keeps the score and trajectory together. It cannot isolate a shared database or stop a tool from contacting a live service. Bind tools to the new world on each attempt. Never put private references into tool results, prompt fields or public metadata.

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

A failed required check scores zero. Without objectives a pass scores one. For a nonnegative value `v` and positive scale `s`, `minimize(v, s)` has utility `1 / (1 + v/s)` and `maximize` uses its complement. The passing reward is `0.5 + 0.5 * mean(utilities)`. A correct run spending exactly its token budget scores 0.75 with a single token objective. A cheaper wrong answer still scores zero. Meter real usage before comparing efficiency. An unreported token count contributes zero to TypeScript's total.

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

The environment server exposes only configured training seeds and accepts a bounded difficulty. Keep the reply-contract factory independent of the world. A Python trainer can call `RemoteAgent(url).examples()` and use those descriptors for rollout groups. Tinker, TRL and verl training stay in Python. For a host that already serves named tasks or has a custom scalar reward, use the lower-level step server with a custom run function and example list. Preserve the domain score and include both `passed` and a nonempty `checks` map of named booleans in the result metadata. Group reports read `passed`. The default SFT filter needs both fields to recognize a verified run below 1.0. For example, a score of 0.75 with `{"passed": true, "checks": {"correct": true, "read_only": true}}` qualifies. A false required check excludes the run even if its score is high.

A custom Go run returns `train.StepResult{Prediction: prediction, Score: reward, Info: info}`. Use `train.NewStepServer(train.StepOptions{Program: contractAgent, Run: run, Examples: examples})` for named tasks. Forward the supplied client and options into the agent to preserve stage routing, turn records and the run ID. Run `server.ReapUntil(ctx)` in a goroutine. Always release the world when the run ends. Custom run errors are infrastructure failures. Return an ordinary graded result for a wrong answer.

`compare_checkpoints` requires distinct test descriptors. Evaluate on a separate, restricted test host or a local environment. Keep held-out tasks off the training server.

When Python owns the simulator, its environment can return `RemoteAgent(url)` from the program factory and send only the generated inputs to a standard step server. The Python verifier needs access to the relevant state. Ax does not copy world snapshots across processes.
