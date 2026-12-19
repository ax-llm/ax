# General-purpose agent harness comparison

Protocol prepared before held-out execution, 2026-11-14. The machine-readable
manifest records the final source hashes, task selection, models, budgets and
run order. Development runs may repair integration defects before this freeze;
held-out results must not select prompts, budgets, tools or tasks.

## Question and arms

Does a native tool-calling loop with persistent JavaScript computation improve
task completion over the current Ax agent across external environments and
small/large models?

* `staged`: the current working-tree Ax distiller/executor/responder agent,
  including the observation-boundary and optional-tool-argument fixes already
  evaluated on the earlier diagnostic suite.
* `hybrid`: the earlier native-plus-code loop, with full tool results in model
  history, persistent computation over those same results, and an optional
  budgeted semantic helper. No new context-memory policy or task-specific repair.

This is a comparison of complete harnesses, not an isolated causal test of tool
call syntax. Each arm has its normal internal prompting and intermediate stages.
Both receive identical benchmark instructions, public tools, argument schemas,
visible dialogue, initial world state and resource ceilings. No demonstrations,
task-specific code, automatic logins or cross-episode learning are added.

## Models and budgets

Actor models are `gemini-3.5-flash-lite` and `gemini-4-hydrogen`, selected before
held-out execution. The independent ToolSandbox user simulator is `gpt-6.1-sol`
for every cell, with the supported `promptCaching: true` configuration to retain
all upstream system messages in their original positions. Development testing
found that the default Responses mapping otherwise dropped later system
messages; the original ToolSandbox development results are invalid and retained
as setup evidence. No actor/provider production behavior was changed for this
workaround. Provider sampling/configuration is identical between arms for a
given actor model. Model aliases may change provider-side; the recorded model
identifier and response metadata are the available provenance.

Per episode: 64 actor model requests (all Ax stages and semantic helpers count),
256 benchmark tool calls, 8,192 output tokens per request, 600 seconds elapsed
actor/simulator time, at most 24 visible dialogue rounds and 32 simulator model
requests. Simulator requests are separate from the actor cap and separately
reported. Business calls execute serially in both arms, preserving upstream
ordering; this study does not measure gains from parallel business calls.
Provider settlement and canonical grading happen after the episode deadline
under separate bounded limits recorded in the manifest. Four independent
episode processes may run concurrently. Each episode creates fresh provider
clients, agent memory, runtime, bridge process and benchmark state.

## Sampling and held-out status

Selection is deterministic from metadata only, using SHA-256 ranking with the
literal selection seed `ax-agentbench-2026-11-14-v1`. Outcomes, task instructions,
answers and graders do not participate in selection. Two attempts per selected
task are run with fixed world seeds 101 and 102, shared by paired arms. Model
sampling is not seeded; these are repeated stochastic attempts, not additional
independent tasks. Upstream ToolSandbox allocates new opaque identifiers with
OS randomness; this is preserved rather than monkeypatched. Shared world seeds
therefore fix initial state and tool ordering, not all runtime-generated IDs.
A seeded shuffle interleaves arms, models and environments to reduce ordering
effects.

AppWorld uses pinned official source and data. Select six `test_normal` and six
`test_challenge` tasks, one task per distinct generator prefix where available.
Development tasks come from `dev`, excluding selected test generator prefixes.
This is a small official-test subset, not the published complete benchmark.
The host catalogs only split membership, IDs and generator prefixes. Per the
upstream rules, do not manually inspect test instructions, ground truth,
trajectories or task-wise evaluations; evaluate and report aggregates only.
Ground truth is disabled during model execution and loaded only by the sealed
canonical evaluator. Debugging is restricted to development tasks.

ToolSandbox has no official train/test partition. Declare a study-held-out
partition before execution, grouping augmentation siblings by base scenario.
Development uses the public `cellular_off` example and
`turn_on_cellular_low_battery_mode`; exclude the entire device-settings domain
from held-out selection. Exclude network-dependent scenarios because
`RAPID_API_KEY` is unavailable. Sample three distinct base scenarios from each
of the four scenario generators: one unaugmented, one distractor variant and one
scrambled-tool variant. Prefer underrepresented local domains, with SHA-256
ties. This produces 12 distinct base scenarios: three each in contacts,
messaging, time/calendar and reminders. No augmentation siblings cross
development and held-out partitions. This local stateful subset does not
represent external search, weather or finance performance.
Clock: 2026-11-14 20:00:00 UTC, timezone
America/Los_Angeles; real execution deadlines remain unfrozen.

ToolSandbox retains upstream role visibility, private simulator instructions,
public tools, milestone/minefield matching and database guardrails. Simulator
private context and evaluation metadata never enter the actor history. Both
arms retain supported conversation state across visible user turns. The host
stops immediately at the canonical conversation end/message limit, blocks late
actions and seals evaluation; no post-terminal model work is charged.

## Freeze, execution and failure handling

Record upstream commits, dependency locks, bridge/runner files, local Ax source
hashes, selected IDs and exclusion rules before held-out model execution. Do not
change these during the study. Never rerun a task merely because it failed.
Record every scheduled cell, including setup errors, provider errors, budget
exhaustion and evaluator failures. Preserve original traces privately; do not
publish test content or simulator secrets. A deterministic infrastructure defect
may be repaired only after reproduction on development inputs, with the original
study retained and the replacement explicitly labeled. No silent replacement or
selective dropping of failures.

## Outcomes and interpretation

Primary: AppWorld canonical binary task success and ToolSandbox canonical
continuous scenario similarity for each model/arm. AppWorld success is its
official all-required-tests result. ToolSandbox similarity includes applicable
minefields and guardrails and may include partial text matching; its strict
score-equals-one rate is reported as exact full score, not an independent binary
task-success measure. Report all scheduled cells with infrastructure failure as
zero score, plus score conditional on valid grading.
Show paired differences only on the same tasks and attempt seeds and explicitly
count missing/invalid cells.

Secondary: canonical partial score, collateral/no-op failures where officially
available, completed dialogue, budget exhaustion, model requests, business calls,
code calls, visible rounds, elapsed time and provider-reported token usage.
Simulator resource use is separate and combined totals are also available.
Missing or partial token reports remain unknown, never silently zero-cost.

Average repeated attempts within each task before bootstrap resampling. Report
paired hybrid-minus-staged differences with 95% task-cluster bootstrap intervals
(10,000 draws, fixed seed), separately by benchmark and model. AppWorld overall
results equally weight its two sampled splits; also show split aggregates.
ToolSandbox stratification is a diagnostic sample rather than a population
weighting claim. Report sample counts; do not treat repeated attempts as
independent benchmark tasks or infer significance from a single point estimate.

Evidence of broad improvement requires a positive direction across both
benchmarks and model sizes without an unacceptable reliability/resource
regression. Mixed or imprecise results mean the earlier synthetic gains have
not established generalization. This study cannot establish all-task/all-model
superiority, training-data novelty, or published benchmark leaderboard scores.
