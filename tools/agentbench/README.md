# External agent harness comparison

This runner compares the current TypeScript staged Ax agent with the frozen native-tools-plus-persistent-code interface from the diagnostic study. It is a bundled architecture comparison, not an isolated claim about code syntax or batching. The original diagnostic harness and evidence remain unchanged.

Run from the repository root after preparing an immutable JSON manifest and the benchmark environments:

```sh
npm run tsx -- tools/agentbench/cli.ts --manifest /absolute/path/manifest.json --outdir /absolute/path/new-results-directory
```

`types.ts` defines the manifest and adapter contracts. The manifest explicitly names adapter modules, task IDs/seeds/attempts, actor models, the fixed user simulator, both arms, budgets, episode concurrency, and deterministic ordering seed. Each cell gets fresh provider clients and a fresh benchmark process. Source files and manifest bytes are hashed and saved before execution; output files cannot overwrite earlier evidence. A source-change flag is reported after execution.

The initial protocol uses Flash-Lite and Hydrogen actors, a fixed GPT-6.1 Sol user simulator, 64 actor requests, 256 business calls, 8,192 output tokens per request, 600 seconds per episode, 24 dialogue turns, 32 simulator requests, one business call at a time, and four independent episodes at a time. Protocol choices must be frozen after development smoke checks and before held-out runs.

All actor stages, semantic helpers, and retries share one enforced actor request budget. The hidden user simulator has a separate enforced cap and separately reported requests/tokens. Provider requests and stream reads are raced against cancellation. At episode termination, outstanding requests are cancelled and drained for the configured settle interval. Missing, partial, and unresolved usage remain explicit; token sums include only reported usage and are not USD costs. Operating-system suspension can still delay timers.

The fixed OpenAI user simulator uses `promptCaching: true` to preserve upstream system-message positions in the Responses transport; a wire-level regression checks both the example and current-task instruction blocks. This setting applies only to the simulator. Canonical environment termination is checked after each tool and before further actions/model requests, recorded separately from execution failure, and followed by opaque grading. Grading has its own 60-second timeout outside the actor episode budget.

Native tool results retain their complete envelopes in model history and their unwrapped values in persistent code storage. Native history uses AxMemory across visible user turns; staged uses the supported agent continuation state, including clarification exceptions. Both receive the same complete visible dialogue transcript on subsequent user turns. No memory-policy optimization is added. The native code output preview is bounded, but complete tool values remain accessible in the runtime. Staged observation exposure and its distiller/responder remain current Ax defaults.

Adapters expose only official actor-visible instructions and tools. `respond` delivers assistant utterances and may invoke the separately metered simulator, returning only the next visible user message. Evaluator output is collected only after execution ends, never returned to an actor or used to repair a run. Python bridge processes receive a minimal nonsecret environment; model credentials stay in the TypeScript process.

AppWorld held-out rules prohibit task-level inspection and error analysis. The runner therefore prints only aggregate summaries and stores all task contents, private simulator prompts, traces, errors, and evaluator details in private files (directory mode 0700, file mode 0600). These files are evidence for automatic scoring, not material for prompt tuning or human held-out error analysis. Development traces may be reviewed separately. Aggregate paired statistics and confidence intervals should use the preregistered protocol; this runner reports descriptive aggregates only.

Offline checks:

```sh
npx tsc -p tools/agentbench/tsconfig.json
npx vitest run tools/agentbench/runner.test.ts tools/agentbench/jsonl-bridge.test.ts tools/agentbench/cli.test.ts
```

## Orchestration-only comparison

`three-stage-code` and `single-loop-code` both use the actual Ax RLM executor, persistent code runtime, on-demand discovery and identical bounded observations. The first runs the distiller/executor/responder pipeline; the second runs its executor directly and writes the final answer in the completion payload. Neither exposes native business tools. The controls, fresh family exclusions, budget and statistical plan are in [orchestration/PROTOCOL.md](orchestration/PROTOCOL.md). Selection is reproducible with `python3 tools/agentbench/orchestration/select.py --out /absolute/new-directory`. Run the resulting development manifest before freezing the heldout source. The same CLI executes both manifests. `study/aggregate.py` reads the manifest's declared baseline and candidate, preserving compatibility with the earlier bundled comparison.

The orchestration driver's distiller overrides explicitly disable ranking and record code turns; the coordinator passes those stage options to its actor. Both executors receive the same shared controls. Parity checks use the real runtime and cover discovery, result inspection, bounded previews, persistent full values, batches, clarification and stage calls. Run them with `npx vitest run tools/agentbench/orchestration/arms.test.ts`.

## Runtime context comparison

The [runtime context audit](../../docs/agent-runtime-context-2026-12-14.md) uses synthetic tools with real GPT-6 Luna and Jev requests. These runs use provider credits. Set `OPENAI_API_KEY` in the project environment. Use `--luna-only` to exclude all Jev cases before sharding. Only a selected shard that actually uses Jev needs `TYPESAFE_API_KEY`. To run one Luna pilot case from the repository root, use

```sh
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --context-round=0 --luna-only --shard=1/8
```

Round 0 contains 16 per-result inspection tasks. Rounds 1 and 2 each contain 40 fresh cases across inspection, deterministic reads, triage, resume, read-only preview, job polling and revision updates. Use `--context-round=1 --shard=1/40` for the first validation case. Omit the shard to run a whole round sequentially. Run parallel shards in separate processes.

The runner emits one JSON line per case. Pair rows by the entire `cell` object. Check `verified` and `route` separately from `validWorld` and `validAnswer`. Only `pass` requires all four checks and no thrown error. Count unfinished tasks and invalid attempts even if the final answer is correct. The context metrics count prompt characters and budget events. The inspection count measures turns containing logging or inspection code, including code that may not execute. Use the provider token counts for token comparisons.

## Decisions and interrupted tasks

The [recovery and decision audit](../../docs/agent-recovery-decisions-2026-12-14.md) compares the usual handoff and an instruction to pass the exact notice. Eight notices cover negation, superseded instructions and implied approval. The read-only cases vary the final responder. The action cases require exactly one correct write and keep Luna as the final responder. An optional `desk.classify` tool calls a typed Boolean signature on the original notice with either Luna or Jev. The tool exists only in the benchmark.

| Option | All cases | With `--luna-only` |
| --- | ---: | ---: |
| `--judgments` | 56 | 32 |
| `--resume-judgments` | 32 | 16 |
| `--context-round=0` | 16 | 8 |
| `--context-round=1` or `--context-round=2` | 40 each | 20 each |

`--resume-judgments` uses the same eight notices after saving and restoring a ticket for approval. The notice arrives after submission. For the raw-evidence condition, a pass also requires the notice text in the actual responder request. This check cannot prove how the responder used it.

```sh
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --judgments --luna-only
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --resume-judgments --shard=1/32
```

Run the offline fixture tests without keys using `node_modules/.bin/vitest run --dir tools/agentbench`.
