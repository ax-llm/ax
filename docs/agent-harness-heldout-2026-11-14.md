# Held-out agent harness comparison

Completed 14 November 2026: **192 held-out attempts**, comparing the current
working-tree staged Ax agent with native tool calling plus persistent JavaScript
computation. The native-plus-code loop improved all four overall point estimates,
but the evidence does **not** establish an across-the-board improvement. Its
clearest repeated benefit was lower large-model execution overhead. Its clearest
quality gain was on Flash Lite's ToolSandbox tasks; it did not make Flash Lite
reliable on AppWorld under the tested interface and budgets.

The [machine-readable evidence](evaluations/agent-harness-heldout-2026-11-14.json)
contains all aggregate results, the exact task-selection manifest, resource
distributions, source hashes and dependency hashes. The
[preregistered protocol](../tools/agentbench/study/PROTOCOL.md) and
[reusable runner](../tools/agentbench/README.md) describe the implementation.
No production default was switched by this experiment.

| Benchmark and actor | Current staged Ax | Native + code | Paired difference, 95% task-cluster bootstrap interval |
| --- | ---: | ---: | ---: |
| AppWorld — Gemini 3.5 Flash Lite | 0/24 successful attempts | 1/24 | +4.17 percentage points [0.00, 12.50] |
| AppWorld — Gemini 4 Hydrogen | 21/24 (87.50%) | 22/24 (91.67%) | +4.17 percentage points [0.00, 12.50] |
| ToolSandbox — Gemini 3.5 Flash Lite | 55.28/100 | 74.42/100 | +19.14 score points [4.03, 36.80] |
| ToolSandbox — Gemini 4 Hydrogen | 75.43/100 | 79.57/100 | +4.14 score points [−1.18, 13.05] |

Each row covers **12 task groups with two attempts each**, not 24 independent
tasks. ToolSandbox's canonical similarity is continuous and can reflect wording
as well as state and forbidden-action checks; these numbers are not task-success
percentages. Its strict exact-full-score counts were 5/24 → 6/24 for each actor.

The AppWorld changes each amount to one additional successful attempt. With
Flash Lite, neither harness solved any selected task on both attempts. With
Hydrogen, both solved at least one attempt for 11/12 tasks; the native-plus-code
loop solved both attempts for 11 tasks versus 10 for staged Ax. Thus the small
AppWorld score increase is evidence of consistency on this sample, not a large
expansion of solved task coverage.

The Flash Lite ToolSandbox gain is positive under the predeclared task-cluster
bootstrap. A more conservative sensitivity analysis resampling the four sampled
domains gives **−0.01 to +44.38 score points**, narrowly including zero. The
Hydrogen ToolSandbox interval includes zero under both clustering choices.
These descriptive intervals do not establish universal model or domain transfer.

The largest ToolSandbox Flash Lite difference was in the multiple-user-turn
category. The category pattern also shows why the overall positive estimates
should not be called uniform improvement:

| ToolSandbox category, three task groups each | Flash Lite: Ax → native + code | Hydrogen: Ax → native + code |
| --- | ---: | ---: |
| Single tool call | 95.95 → 96.69 | 95.24 → 97.91 |
| Multiple tool calls | 76.28 → 87.50 | 96.75 → 96.53 |
| Multiple user turns | 32.25 → 80.17 | 93.07 → 90.50 |
| Insufficient information | 16.67 → 33.33 | 16.67 → 33.33 |

These small category aggregates are diagnostic; they are not independent
confirmatory tests. Hydrogen's average milestone similarity was essentially
unchanged, 96.265 → 96.236. Its overall score gain coincided with fewer attempts
receiving a nonzero minefield score, rather than a broad milestone-score gain.

Mean resource use per attempt, including failures, was:

| Benchmark / actor | Actor requests: Ax → native + code | Actor reported total tokens: Ax → native + code | Mean elapsed seconds: Ax → native + code | P90 elapsed seconds: Ax → native + code |
| --- | ---: | ---: | ---: | ---: |
| AppWorld / Flash Lite | 56.92 → 38.58 | 367,494 → 696,474 | 66.57 → 49.97 | 77.04 → 94.97 |
| AppWorld / Hydrogen | 29.96 → 12.13 | 297,634 → 256,648 | 146.08 → 65.35 | 373.03 → 106.66 |
| ToolSandbox / Flash Lite | 8.75 → 9.71 | 29,824 → 40,920 | 15.57 → 15.29 | 24.00 → 28.54 |
| ToolSandbox / Hydrogen | 7.58 → 5.13 | 31,457 → 22,535 | 43.78 → 23.53 | 69.59 → 45.78 |

Elapsed time here runs from episode initialization through the end of actor/user
interaction, excluding final provider settlement and grading. It includes
benchmark setup and simulated-user time, and excludes worker-process startup.
Episodes ran four at a time on the same host. These are observed means and tail
percentiles, not latency confidence intervals or production-service guarantees.

Hydrogen used **60% fewer actor requests on AppWorld and 32% fewer on
ToolSandbox**, with mean elapsed time down **55% and 46%**, respectively. Its
reported actor tokens fell **14% and 28%**. Flash Lite used 32% fewer actor
requests on AppWorld but 11% more on ToolSandbox; its total reported tokens rose
90% and 37%. Flash Lite's mean ToolSandbox time was nearly unchanged, and its
P90 time worsened on both benchmarks.

Token totals are **not dollar costs**. Cache behavior differs substantially:
AppWorld Flash Lite's mean cache-read tokens were 6,988 → 569,191; its separately
reported prompt tokens were 351,755 → 120,509. The extra total tokens therefore
do not imply a proportionate increase in paid prefill work. No pricing-based
cost claim is made. Every completed request had reported usage, with no unknown
or unresolved requests at finalization.

The fixed GPT-6.1 Sol user simulator was separately metered. On ToolSandbox its
mean requests were 2.63 → 2.00 for Flash Lite actors and 1.79 → 1.88 for Hydrogen
actors. Mean combined actor-plus-simulator tokens were 32,929 → 43,287 and
33,576 → 24,846, respectively. AppWorld did not use a user simulator.

The native loop actually used its code tool: in 24/24 Flash Lite AppWorld
attempts, 14/24 Hydrogen AppWorld attempts, 16/24 Flash Lite ToolSandbox attempts
and 12/24 Hydrogen ToolSandbox attempts. This establishes use, not causal benefit.
Staged Ax also executes generated code; the explicit-code-tool counter does not
measure its computation volume. This study does not isolate native calls from
optional computation, nor action syntax from prompts, stages and context exposure.

Recorded failures and collateral checks were:

* Staged AppWorld reached a shared resource limit in 15/24 Flash Lite attempts
  and 2/24 Hydrogen attempts. Native-plus-code AppWorld had no budget failures
  and one Flash Lite agent-category execution failure. Ending the agent loop
  successfully did not imply passing the task grader.
* AppWorld attempts with a failed official preservation check fell from 3 to 1
  for Flash Lite and remained 0 for Hydrogen. These checks cover benchmark-defined
  collateral changes, not every possible side effect.
* ToolSandbox attempts with a nonzero canonical minefield score fell from 5 to 4
  for each actor model. All ToolSandbox conversations reached a canonical end
  condition. This does not establish safety outside these scenarios.
* All **192/192** attempts received valid grading. There were **zero** worker,
  environment, provider, simulator, evaluator or cleanup failures in the held-out
  run. There were no missing attempts or unknown usage records. All-scheduled
  and complete-pair primary estimates therefore agree.

The evidence supports continuing with a single native decision loop that can use
code when useful, especially as a way to reduce larger-model overhead. It does
not support replacing the general Ax default on the strength of this sample.
Smaller-model reliability on complex AppWorld tasks remains unresolved, and the
larger-model ToolSandbox categories contain small regressions despite the
positive overall point estimate. The next targeted comparison should separate
native-only from native-plus-code, and test result representation and context
retention under a new held-out partition. Those are hypotheses, not improvements
established by the present results. None of this establishes that RLM's external
context/computation mechanism is flawed, or reproduces CLM training or context
editing.

The study used the existing working tree at Git head
`c468a0a02effa319b73529670ca7f3a6739fbe69`, including the earlier observation-boundary
and optional-argument fixes; it is not an untouched published-release baseline.
The complete frozen source digest is
`34061f8beb56b10c57d1ca72a7a969f7a12870ab0f3fff885d669ab986c0aab4`.
The manifest digest is
`936731bf300aed3323669d3950f20c312d1c87c7cf785ce3ba030119faca3822`.
All 673 source/dependency files were also archived, and the runner verified that
source remained unchanged throughout held-out execution.

AppWorld was pinned to commit `42b5bcf3cd334fee33f0c37c02070a9f5807add5` with data
version 0.2.0. Six official test-normal and six test-challenge tasks were selected
from distinct generator groups using metadata-only SHA-256 ranking. Both arms
received identical documentation lookup and generic API-call tools, rather than
an eagerly exposed schema for every API. The official evaluator ran only after
actions were sealed, with ground truth absent during actor execution. Only
aggregate held-out outcomes were inspected, in accordance with
[AppWorld's development restrictions](https://github.com/StonyBrookNLP/appworld#no_entry_sign-agent-development-restrictions).
This subset does not measure the official scenario-goal-completion metric, which
requires all relevant variants.

ToolSandbox was pinned to commit `c8571d7854316d2e1c5f288e59fe1e34e53f6dd1`.
It has no official train/test partition; these tasks were held out **for this
study**. The sample contains three tasks each in contacts, messaging,
time/calendar and reminders, with single-call, multi-call, multi-user-turn and
insufficient-information categories. It includes unaugmented, distractor and
scrambled-tool variants, with no augmentation siblings crossing development and
test. Only scenarios without exposed network-dependent tools were eligible;
external search is not tested. The bridge preserves upstream role visibility,
state execution, user-simulator protocol and
[canonical scoring](https://github.com/apple-aiml-research/ToolSandbox/blob/c8571d7854316d2e1c5f288e59fe1e34e53f6dd1/tool_sandbox/common/evaluation.py).

Shared limits were 64 actor model requests including all stages/helpers,
256 business-tool calls, 8,192 output tokens per request, 600 seconds of
actor/simulator time, 24 visible dialogue rounds and 32 separately counted
simulator requests. Business tools ran serially for both arms, so this does not
test parallel-call speedups. Attempts used world seeds 101 and 102; model
sampling and upstream UUID allocation remained stochastic. The ToolSandbox
clock was fixed at noon in America/Los_Angeles on 14 November 2026. Run order was
shuffled before execution. No cross-episode learning or context-policy
optimization was introduced.

Development validation was separate and mutable. The initial 16 development
attempts exposed a simulator transport bug: the default Responses mapping
dropped later upstream system messages. Those eight ToolSandbox results are
invalid and retained as setup evidence. Simulator-only `promptCaching: true`
preserves the original ordered messages; a wire-level test verifies this without
changing the production provider or either actor configuration. Eight corrected
ToolSandbox development attempts then completed without execution or grading
failures. Immediate canonical termination and sealed evaluation were also
verified before freezing. No task prompts were tuned against held-out results.

Validation passed: **33 targeted automated checks** (10 shared runner/transport,
5 AppWorld bridge, 9 ToolSandbox bridge and 9 statistics tests), TypeScript and
formatting checks, plus scripted benchmark smoke checks. AppWorld's initial
official installation verification had 1,819 passes, two skips and 19
environment-related failures; scoped reruns with localhost permission and the
isolated environment's Python path passed all previously failing checks. This
is not described as a single uninterrupted green installation-check run.

To reproduce, prepare the isolated environments using the adapter READMEs, then
extract the public artifact's `manifest` into a new JSON file and run:

```sh
npm run tsx -- tools/agentbench/cli.ts \
  --manifest /absolute/path/frozen-manifest.json \
  --outdir /absolute/path/new-private-results
python3 tools/agentbench/study/aggregate.py \
  /absolute/path/new-private-results --out /absolute/path/new-aggregate.json
```

Use the frozen source to reproduce this exact implementation. Raw task contents,
private simulator prompts and per-task evaluations remain in the private run
directory; the published artifact contains aggregates and metadata only. The
sample provides evidence across two external environments and two Gemini model
tiers, but not across providers, unseen model families, every domain, or
unknown training-data exposure.
