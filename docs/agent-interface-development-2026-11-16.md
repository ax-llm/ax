# AppWorld development diagnosis: native calls versus code

2026-11-16. **The confirmed harness faults are fixed, but Flash Lite still solves zero complete tasks with code on this six-family development set.** Native calls solve one task. Hydrogen solves all six with either matched interface, with fewer requests and tokens using code. This is development evidence, not a held-out generalization result.

[Machine-readable metrics](evaluations/agent-interface-development-2026-11-16.json) · [Protocol and limitations](../tools/agentbench/interface/PROTOCOL.md)

## Matched action-format comparison

Both arms use the same corrected production core, single-loop controller, lazy discovery, business-tool catalog, persistent result storage, JavaScript runtime, observation boundaries and **3,000-character total observation cap per turn**. Native business calls use provider function messages; native `run_code` performs local computation and result inspection. The code arm returns JavaScript inside a structured `code` field and executes it in that same runtime. Neither arm has a distiller or responder. Native multi-call responses and code `batch` are predeclared independent batches. Dependent work waits for another model turn.

| Model | Implementation | Success | Mean goal fraction | Mean requests | Mean actor time | Mean reported tokens |
|---|---|---:|---:|---:|---:|---:|
| Flash Lite | Structured code | 0/6 | 7.9% | 61.5 | 89.5s | 508,211 |
| Flash Lite | Native + code | 1/6 | 43.0% | 52.7 | 68.1s | 537,972 |
| Hydrogen | Structured code | 6/6 | 100.0% | 16.5 | 89.1s | 127,287 |
| Hydrogen | Native + code | 6/6 | 100.0% | 22.7 | 136.4s | 321,228 |

Native gains one complete task for Flash Lite; five pairs remain failures. For Hydrogen, all six pairs succeed with both formats. Code uses about 60% fewer reported tokens and 27% fewer model requests than native on Hydrogen. Wall times are descriptive: the cohorts used concurrent workers and overlapped, so these are not isolated latency measurements.

Mean goal fraction averages each task's passed-goal fraction, excluding preservation checks. It is **not** task success. Neither matched arm has a preservation failure. All usage is known and all model requests settled.

## Actual Ax executor calibration

This separate old/new comparison runs Ax's real code executor alone through the existing orchestration benchmark. It preserves AxGen formatting, its executor instructions, action replay and state machinery. It is not the default three-stage agent and is not an action-format-only comparison. Compare each implementation with its own control; do not attribute differences between these rows and the matched loop to native calling.

| Model | Implementation | Success | Mean goal fraction | Mean requests | Mean actor time | Mean reported tokens |
|---|---|---:|---:|---:|---:|---:|
| Flash Lite | Ax executor before | 0/6 | 0.0% | 60.2 | 74.8s | 560,008 |
| Flash Lite | Ax executor after | 0/6 | 20.5% | 49.0 | 90.8s | 711,920 |
| Hydrogen | Ax executor before | 4/6 | 80.0% | 33.2 | 157.9s | 409,446 |
| Hydrogen | Ax executor after | 6/6 | 100.0% | 16.3 | 100.6s | 174,539 |

The correction bundle improves Hydrogen from 4/6 to 6/6 in this sample. Flash Lite remains 0/6, but its passed goal checks increase from 0/38 to 10/38; the mean per-task goal fraction rises from 0% to 20.5%. Its request-budget failures fall from four to two. This partial progress costs more tokens and time for Flash Lite, so the change is not an across-the-board efficiency win. One attempt per family cannot isolate each fix's performance effect from sampling variation.

## Confirmed faults and repairs

1. **Fresh observations shrank even with full history enabled.** Accumulated submitted code and output reduced a configured 3,000-character observation limit to 450 characters. The `full` context preset now retains its configured fresh-result cap. Other context presets retain their existing pressure policy.
2. **Structured data was discarded before checking whether it fit.** The old path sampled arrays and depth-limited objects first. Observations now retain the complete compact JSON when it fits and use bounded previews only when necessary. Full values remain in the runtime.
3. **Paused submitted programs looked like completed work.** Prompt replay repeated entire programs, and static metadata inferred writes or finalization from unexecuted suffixes. Paused entries now show recorded calls, observations and available initialized binding names. Submitted code remains in raw agent state but is omitted from prompt replay and checkpoint inputs. Hoisted `undefined` declarations and framework input aliases are excluded from the binding list. Executor instructions now correctly explain automatic tool observations and resumption.
4. **An unawaited local rejection could kill the persistent worker after reporting success.** Ignored async IIFEs and promise chains now report errors to their owning turn while preserving prior bindings. A bounded settlement step collects rejection notifications after work drains; it cannot start new detached host calls. Node source and the built package were verified.

These changes contain no AppWorld task IDs, endpoint-name heuristics, expected answers or benchmark-specific production prompts. Deterministic computation and explicit independent batches remain available.

Production changes are in [runtime budgeting](../src/ax/agent/agentInternal/runtimeExecution.ts), [observation rendering](../src/ax/agent/agentInternal/turnObservations.ts), [execution feedback](../src/ax/agent/agentInternal/runtimeExecutionHelpers.ts), [action replay](../src/ax/agent/contextManager.ts), [worker recovery](../src/ax/funcs/worker.runtime.ts), and [executor instructions](../src/ax/agent/templates/rlm/executor.md). AxIR migration requirements are recorded in the backlog; generated languages do not yet implement these new semantics.

## Why Flash Lite still fails

The remaining traces show failures to use available information and finish the whole workflow:

- Catalog searches and repeated lookups consume the request budget even though complete results are saved and can be inspected. The matched structured-code arm exhausts its request budget on five of six tasks; native does so on three.
- The model processes a visible sample or one matching record and then claims completion, leaving other requested items unchanged. Native succeeds on the alarm task where the code loops leave changes incomplete.
- It chooses evidence from the wrong conversation. Both the corrected Ax executor and the matched native loop send $37 for groceries after reading a movie discussion mentioning $37. The result is visible and the runtime executes the selected arguments; correct continuation alone cannot repair that decision. The model does not retrieve the relevant surrounding messages before paying.
- Correcting pause feedback helps the model continue from executed calls, but does not guarantee pagination, complete item selection or accurate interpretation.

These observations separate confirmed implementation defects from remaining model/adapter interaction problems. They do not establish an intrinsic limit of Flash Lite or prove that RLM is flawed. The adapter exposes two generic business functions, `appworld_docs` and `appworld_call`, in every arm. This comparison does not test native schemas for every individual AppWorld endpoint, large native tool catalogs, or a different discovery/search design.

## Comparison setup defects caught during development

A first driver omitted pending-call accounting; its exploratory results were excluded. Budget/serialization corrections alone also left a four-episode Ax smoke at zero, motivating the continuation investigation.

A later raw-code driver let Hydrogen attempt native calls even without declared functions. Explicit `functionCall: none` fixed a generic probe but did not reliably fix the captured AppWorld request. In two paired AppWorld prompt probes, Hydrogen failed both raw-code requests and returned JavaScript in both structured `code` requests; Flash Lite returned text in both formats. The final matched comparison therefore uses structured code and explicitly disables native calls in that arm. There are **no provider, runtime, evaluator or cleanup failures in the final matched cohort**.

The partially completed v1 comparison is retained as diagnostic evidence (33 completed of 72 scheduled; stopped after the setup defect was confirmed). The complete v2 run contains 24 actual-Ax calibration episodes and 24 raw-code/native diagnostic episodes; only its actual-Ax rows enter the production contrast above. A fresh 24-episode v3 cohort supplies the final matched interface contrast. The v2 diagnostic rows are never pooled into v3 estimates. Earlier 12-, 4- and 12-episode pilots are also retained separately. No individual held-out trajectories or evaluator data were inspected.

## Design and audit

- Six task families: the two prior development families plus four train families selected deterministically from catalog metadata before inspecting their content. All families from the prior held-out studies were excluded. Each task uses environment seed 501 and one attempt; model sampling is not seeded.
- Models: `gemini-3.5-flash-lite` and `gemini-4-hydrogen`.
- Limits: 64 model requests, 256 business calls, 8,192 output tokens per request, 600 seconds, one concurrent business call, five-second settlement and 60-second evaluation. Each cohort uses four isolated workers and a deterministically shuffled queue.
- AppWorld commit `42b5bcf3cd334fee33f0c37c02070a9f5807add5`, package `0.2.0.dev0`, data `0.2.0`, Python `3.11.18`.
- Both completed cohorts retained unchanged source snapshots. Corrected production-core files match across cohorts. All task pairs have identical business-catalog fingerprints. The maximum observed matched output is exactly 3,000 characters. Code requests expose no native functions and use the code response schema; native business schemas are absent before discovery. Unit tests cover subsequent schema exposure and equal observations.
- There are no missing episodes, worker failures, evaluator failures or cleanup failures. All failures and partial goal results remain in the metric artifact. There are 48 primary episodes across the two separate contrasts, not 48 independent task families.

Raw local artifacts: `/private/tmp/ax-heldout/interface-v1/` (pilots), `/private/tmp/ax-heldout/interface-v2/run/` (calibration and raw-code diagnostic), `/private/tmp/ax-heldout/interface-v3/run/` (final matched format comparison). Manifests, source hashes, request traces and grader outputs are retained there. The checked-in metric artifact omits full prompts, returned task data and credentials.

## Regression and repository validation

- Seven regression cases fail against the frozen old core and pass after the repair. A handled-rejection control passes in both. They cover complete fitting results, fresh-output budgeting, paused-program replay/state round trips, reacting to a changed result before a write, and preserving state after detached errors.
- Two additional matched-loop tests verify that both code and native agents see the code error on the next model turn, reuse saved state and recover.
- 992 current-production agent/runtime tests and 34 benchmark-driver tests pass. Test roots were explicitly scoped to avoid stale nested checkouts.
- Type checking, targeted lint, prompt-template sync and the package build pass. A built-package smoke confirms error feedback and retained bindings.
- Documentation generation, generated-package consistency, example catalogs, generated examples, website preparation/link checks and AxIR backlog validation pass. `git diff --check` passes.

## Implication for the general-purpose harness

Keep the verified observation, continuation and error-recovery repairs. Preserve code execution: Hydrogen completes the same tasks with substantially fewer tokens using code. Native calling is a useful option for small models, but one success in six development families does not justify a universal default or establish generalization. The next unresolved performance question is how to improve catalog access, evidence selection and complete execution for small models without task-specific prompting.

## Per-task outcomes

Each cell is strict success (1/0), followed by passed/total goal checks.

| Model | Task | Ax before | Ax after | Matched code | Matched native |
|---|---|---:|---:|---:|---:|
| Flash Lite | `2a163ab_2` | 0 (0/5) | 0 (0/5) | 0 (0/5) | 0 (0/5) |
| Flash Lite | `302c169_1` | 0 (0/7) | 0 (1/7) | 0 (1/7) | 1 (7/7) |
| Flash Lite | `530b157_2` | 0 (0/9) | 0 (8/9) | 0 (3/9) | 0 (7/9) |
| Flash Lite | `afc0fce_3` | 0 (0/6) | 0 (0/6) | 0 (0/6) | 0 (0/6) |
| Flash Lite | `ce359b5_2` | 0 (0/6) | 0 (0/6) | 0 (0/6) | 0 (0/6) |
| Flash Lite | `d4e9306_2` | 0 (0/5) | 0 (1/5) | 0 (0/5) | 0 (4/5) |
| Hydrogen | `2a163ab_2` | 1 (5/5) | 1 (5/5) | 1 (5/5) | 1 (5/5) |
| Hydrogen | `302c169_1` | 1 (7/7) | 1 (7/7) | 1 (7/7) | 1 (7/7) |
| Hydrogen | `530b157_2` | 0 (0/9) | 1 (9/9) | 1 (9/9) | 1 (9/9) |
| Hydrogen | `afc0fce_3` | 1 (6/6) | 1 (6/6) | 1 (6/6) | 1 (6/6) |
| Hydrogen | `ce359b5_2` | 1 (6/6) | 1 (6/6) | 1 (6/6) | 1 (6/6) |
| Hydrogen | `d4e9306_2` | 0 (4/5) | 1 (5/5) | 1 (5/5) | 1 (5/5) |
