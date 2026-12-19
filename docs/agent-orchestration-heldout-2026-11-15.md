# Three stages versus one code loop: fresh held-out comparison

The single code loop had lower mean execution time in all four benchmark/model comparisons, but its primary quality score was equal or lower in every comparison. This controlled experiment does not reproduce the earlier bundled native-plus-code study's pattern of better quality and lower latency everywhere. It also does not establish a universal quality advantage for three stages: the sample is small and the quality intervals include or touch zero.

All 192 scheduled episodes finished and received canonical grades. There were no worker, environment, provider, simulator, grading or cleanup failures, and no unknown usage. Source hashes remained unchanged throughout execution. All 96 matched pairs had identical tool-catalog fingerprints.

## Main results

Each cell contains 24 episodes: 12 fresh task families, with two attempts per family. AppWorld reports canonical task success. ToolSandbox reports canonical continuous similarity on a 0–100 scale; it is not a percentage of tasks fully solved.

| Benchmark | Model | Three-stage quality | Single-loop quality | Single minus three, 95% paired interval | Mean seconds, three → single |
| --- | --- | ---: | ---: | ---: | ---: |
| AppWorld | Gemini 3.5 Flash Lite | 0/24 (0%) | 0/24 (0%) | 0 points; observed floor | 56.4 → 35.9 |
| AppWorld | Gemini 4 Hydrogen | 18/24 (75.0%) | 17/24 (70.8%) | −4.17 points [−12.50, 0.00] | 135.9 → 122.6 |
| ToolSandbox | Gemini 3.5 Flash Lite | 47.59 | 42.51 | −5.08 points [−16.85, +4.24] | 22.0 → 19.3 |
| ToolSandbox | Gemini 4 Hydrogen | 79.02 | 78.68 | −0.34 points [−0.96, +0.08] | 52.5 → 27.9 |

Time is wall time until execution ends, before grading. It includes environment setup and visible dialogue/user simulation. The artifact also separates cumulative actor and simulator provider time. Parallel helper requests can overlap, so cumulative provider time is not wall time.

The single loop reduced mean execution time by 36.4%, 9.8%, 12.1% and 46.8%, respectively. The Flash Lite AppWorld reduction accompanies zero successful tasks in both arms; it is not evidence of greater useful throughput. Hydrogen on ToolSandbox shows the clearest practical efficiency result: nearly half the time with a small observed quality difference. Its cumulative actor provider time fell from 45.7 to 22.1 seconds per episode.

Quality intervals use 10,000 paired task-bootstrap draws after averaging the two attempts within each task. The all-zero Flash Lite AppWorld observations produce a degenerate [0, 0] bootstrap interval; that floor does not establish general equivalence. ToolSandbox domain-cluster sensitivity intervals are −29.49 to +3.84 points for Flash Lite and −0.82 to +0.20 points for Hydrogen, across four domains. These are descriptive intervals, without multiple-comparison adjustment or a preregistered equivalence margin.

## Requests, tokens and failures

All stages, helpers and repairs count against one common actor budget. Token totals below are provider-reported totals, including cached and thinking tokens, rather than dollar costs.

| Benchmark / model | Mean actor requests, three → single | Mean actor tokens, three → single | p90 seconds, three → single | Budget exhaustions, three → single |
| --- | ---: | ---: | ---: | ---: |
| AppWorld / Flash Lite | 59.2 → 37.5 | 420,785 → 225,860 | 67.6 → 62.4 | 19 → 6 |
| AppWorld / Hydrogen | 36.5 → 34.7 | 439,434 → 455,608 | 265.3 → 249.6 | 3 → 6 |
| ToolSandbox / Flash Lite | 12.6 → 10.7 | 38,252 → 36,024 | 30.4 → 28.3 | 0 → 0 |
| ToolSandbox / Hydrogen | 10.7 → 6.6 | 43,585 → 25,102 | 112.6 → 39.7 | 0 → 0 |

Token savings were not universal: the Hydrogen single loop used 3.7% more tokens on AppWorld. There was one agent-class execution error in that same cell. All other execution failures were the budget exhaustions above; canonical grades were retained for every episode.

ToolSandbox exact full-score rates were unchanged: 6/24 for both Flash Lite arms and 10/24 for both Hydrogen arms. Thus its primary-score differences concern partial progress. AppWorld Hydrogen solved both attempts for 9/12 families with three stages and 8/12 with one loop; both solved at least one attempt for 9/12 families. ToolSandbox repeat reliability was identical between arms: both attempts fully solved for 2/12 Flash Lite families and 5/12 Hydrogen families.

No AppWorld episode failed a preservation check. ToolSandbox had nonzero minefield scores in one episode per Flash Lite arm and four episodes per Hydrogen arm. These equal aggregate counts do not establish that the same individual episodes were affected.

## What was controlled

Both arms use the actual Ax `ActorAgentRLM` executor from the same frozen working tree. Neither exposes native business tools. They share:

- The JavaScript runtime, persistent variables, code execution, runtime primitives and business-tool wrappers.
- On-demand discovery forced on, relevance ranking off, identical tool names, schemas, descriptions, ordering and result policies.
- The same inspection boundaries, deterministic batching, 3,000-character runtime-output setting and 50,000-character evidence setting.
- Full trajectory replay, identical visible conversation inputs, and the supported runtime-state continuation path.
- A 64-request total actor budget, 256 business calls, 8,192 output tokens per request, a 600-second episode limit, 24 dialogue rounds and one concurrent business call per episode.
- A separate 32-request user-simulator budget, five-second settlement and 60-second grading limits. Four isolated episode processes ran in a deterministic shuffled order.

The three-stage arm runs the distiller, executor and responder with direct response disabled. The single-loop arm runs that same executor directly; its role instructions and completion contract make it interpret the original request and write the final answer itself. The original request is supplied mechanically. Stale distiller input descriptions and the unused distilled-context-summary input are removed. Runtime/tool-use instructions are retained. There is no separate model router or hidden responder.

Role instructions, handoffs and final-answer responsibility necessarily change when the stages are collapsed. This is a comparison of these specified programs and prompts, not an architecture-independent test of the number three. The explicit settings above also mean the baseline is a controlled Ax configuration, rather than untouched release defaults.

Canonical environment termination can stop an episode before a responder runs. Actual actor request counts across all 96 episodes per arm were:

| Arm | Distiller | Executor | Responder | Single loop | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Three stages | 322 | 2,465 | 69 | 0 | 2,856 |
| One loop | 0 | 0 | 0 | 2,148 | 2,148 |

The runtime audit found zero catalog mismatches, unexpected stages, native-function exposure or budget-cap violations. The largest rendered turn output was 2,875 characters in both arms. Regression tests exercise actual discovery pauses, interpretation of newly returned information before dependent actions, identical bounded observations, preserved full values, deterministic batches and clarification continuation.

## Freshness and scope

Selection used catalog metadata only. AppWorld contains six fresh `test_normal` and six fresh `test_challenge` scenario families, excluding every previously selected scenario family. ToolSandbox contains twelve distinct normalized local scenario families, excluding previously selected families and their paraphrase, dialogue, missing-information and augmentation siblings. There are three families from each of its four generators, crossed with base, distractor and scrambled variants. Its domains are contacts (5), reminders (5), messaging (1) and weather (1); device settings were development-only.

Attempts used seeds 201 and 202. ToolSandbox's clock was fixed to 2026-11-15 noon America/Los_Angeles, with GPT-6.1 Sol as the separately metered user simulator. Upstream runtime-generated UUID behavior was retained. Live network-service tasks were excluded. Selection metadata and catalog/exclusion provenance are retained in the manifests and private selection record.

AppWorld Hydrogen's normal-split success was 12/12 → 11/12, and challenge success was 6/12 → 6/12. Flash Lite solved neither split. ToolSandbox generator-level results, each based on only three families, were:

| Generator | Flash Lite, three → single | Hydrogen, three → single |
| --- | ---: | ---: |
| Insufficient information | 83.33 → 83.33 | 33.33 → 33.33 |
| Multiple tool calls | 8.49 → 14.15 | 92.18 → 91.04 |
| Multiple user turns | 42.89 → 35.15 | 97.83 → 97.90 |
| Single tool call | 55.65 → 37.42 | 92.73 → 92.44 |

These small partitions illustrate variation and should not be treated as reliable task-routing rules. Two Gemini models and two benchmark subsets do not cover general-purpose agent work, especially large-document/context-distillation workloads. The fresh task cohort differs from the earlier native-plus-code study, so subtracting the two studies' scores would not isolate native-tool effects.

No held-out instructions, trajectories, individual outcomes, simulator goals or evaluator reports were manually inspected. All held-out analysis was aggregate-only. No source or prompt change occurred during the held-out run, and no failed held-out episode was discarded or rerun.

## Interpretation

Collapsing the pipeline reduced mean latency on both model sizes and both benchmarks. It did not improve the primary quality score in any of the four comparisons. Three stages retained a modest observed quality lead on Hydrogen AppWorld and Flash Lite ToolSandbox; the experiment does not resolve a universal quality advantage for either design.

Changing orchestration alone did not enable Flash Lite to solve these AppWorld tasks. The next investigation for that failure should examine the shared code interface and execution/observation behavior using development tasks. This result cannot diagnose the cause from held-out traces, and it does not show that RLMs are inherently flawed.

The evidence supports an efficiency trade-off that depends on model and workload. It does not support replacing the three-stage design on the claim that one loop is both faster and better across the board. No production default was changed.

## Reproduction and verification

- [Frozen protocol](../tools/agentbench/orchestration/PROTOCOL.md)
- [Comparison implementation](../tools/agentbench/orchestration/arms.ts)
- [Parity regression tests](../tools/agentbench/orchestration/arms.test.ts)
- [Fresh selection script](../tools/agentbench/orchestration/select.py)
- [Aggregate control audit](../tools/agentbench/orchestration/audit.py)
- [Machine-readable aggregate evidence](evaluations/agent-orchestration-heldout-2026-11-15.json)

Final validation: 16 TypeScript regression tests, 10 statistics tests and one control-audit test passed; TypeScript and Biome checks passed. Twenty-four live development episodes preceded the held-out freeze. Development exposed and corrected budget exhaustion being mislabeled as a final-answer-shape error; both internal actor turn caps now exceed the shared provider-request cap by one so the shared meter is authoritative. The complete development history remains retained.

Private evidence and the 679-file source archive are at `/tmp/ax-heldout/orchestration-v1/heldout-run-1`. The executable-source hash is `95f328f8cd1989fb7d45a94155116b3c8ebd723a11ef2461e64394faae13a900`; the manifest hash is `b8f049a5a59c9eb7838bc23f9fb23a38b51b36c72d1a5642d7930425337bd1e4`. The source archive SHA-256 is `ca5f04c4db73a9d879b8282633e30788e6e7cd1d170b28d72295892733172c84`. Git base: `c468a0a02effa319b73529670ca7f3a6739fbe69`; the archived working tree includes the existing uncommitted Ax changes.
