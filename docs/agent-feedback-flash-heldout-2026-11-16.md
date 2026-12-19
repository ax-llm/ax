# Flash held-out check of the Ax feedback fixes

2026-11-16. **The fixes substantially improve DeepSeek V4 Flash on held-out AppWorld, but do not establish a general performance improvement across both benchmarks.** AppWorld success increases from 9/48 to 26/48 while mean time falls by 42%. Both ToolSandbox cohorts have lower mean similarity after the fixes, with intervals that include no change. All 168 scheduled Flash episodes finished and received valid grading. No partial quality scores were inspected.

[Aggregate metrics and audit](evaluations/agent-feedback-flash-heldout-2026-11-16.json) · [Frozen protocol](../tools/agentbench/generalization/PROTOCOL.md) · [DeepSeek transport amendment](../tools/agentbench/generalization/DEEPSEEK.md) · [Flash-only scope amendment](../tools/agentbench/generalization/FLASH_ONLY.md)

## Quality

AppWorld reports strict task success. Differences and descriptive 95% intervals are percentage points, with families as the resampling unit.

| AppWorld cohort | Control | Fixed | Paired difference [95% interval] |
|---|---:|---:|---:|
| All 24 new families | 9/48 (18.8%) | 26/48 (54.2%) | +35.4 [+18.8, +50.0] |
| 12 normal families | 4/24 (16.7%) | 13/24 (54.2%) | +37.5 [+12.5, +62.5] |
| 12 challenge families | 5/24 (20.8%) | 13/24 (54.2%) | +33.3 [+12.5, +54.2] |

The gain occurs in both AppWorld partitions. Families solved on both attempts increase from 1/24 to 9/24; families solved on at least one attempt increase from 8/24 to 17/24. The fixed agent still fails 22 of 48 attempts, so this is meaningful progress rather than reliable completion of arbitrary tasks.

ToolSandbox reports mean canonical similarity on its 0–1 scale, not a success percentage.

| ToolSandbox cohort | Control | Fixed | Paired difference [95% interval] |
|---|---:|---:|---:|
| 6 fresh device-setting families | 0.739 | 0.698 | −0.042 [−0.132, +0.023] |
| 12 unseen variants of known families | 0.763 | 0.683 | −0.080 [−0.202, +0.020] |

Neither ToolSandbox slice demonstrates an improvement. The negative estimates are a regression concern, but these samples do not precisely establish the magnitude or rule out no change. Exact full-score rates are 0/12 in both arms for fresh families and 6/24 versus 4/24 for unseen variants. The official evaluator includes soft response-text matching; zero exact full scores should not be read as zero task progress.

The four balanced generator groups in the secondary slice are heterogeneous. Each has only three families and six attempts per arm; these exploratory intervals are not corrected for multiple comparisons.

| Secondary ToolSandbox generator | Control | Fixed | Difference [95% interval] |
|---|---:|---:|---:|
| Insufficient information | 0.833 | 0.667 | −0.167 [−0.500, 0.000] |
| Multiple tool calls | 0.847 | 0.803 | −0.044 [−0.149, +0.011] |
| Multiple user turns | 0.601 | 0.671 | +0.070 [0.000, +0.154] |
| Single tool call | 0.770 | 0.589 | −0.181 [−0.500, −0.018] |

## Time and usage

These are means per scheduled episode, including failed attempts. Actor tokens are known provider-reported totals, including repeated prompt context, not unique context size or dollar cost.

| Cohort | Time: control → fixed | Actor requests: control → fixed | Known actor tokens: control → fixed |
|---|---:|---:|---:|
| AppWorld | 282.7s → 162.7s | 49.1 → 25.8 | 684,923 → 324,095 |
| ToolSandbox fresh families | 46.3s → 53.7s | 11.2 → 11.8 | 42,467 → 49,126 |
| ToolSandbox unseen variants | 102.8s → 83.2s | 12.7 → 11.7 | 81,968 → 61,854 |

On AppWorld, mean time decreases by 42.4% and requests by 47.5%. The paired time difference is −119.9s [−150.2, −89.9], and the paired request difference is −23.3 [−27.0, −19.6]. One actor request in the fixed AppWorld arm has unknown token usage; all others have usage and no model requests remain unresolved. Excluding that attempt pair, the family-weighted actor-token difference is −375,593 [−465,132, −286,188], from 47 pairs across 24 families. The displayed all-episode token means include only known usage and therefore are not a complete cost comparison.

ToolSandbox time differences are +7.4s [−10.0, +35.1] for fresh families and −19.7s [−51.7, +8.0] for unseen variants. Neither establishes a clear speed advantage. Mean simulator requests/tokens are 1.33/1,364 → 1.42/1,507 for fresh families and 1.50/1,805 → 1.38/1,552 for unseen variants; simulator usage is fully known. AppWorld has no simulator requests.

## Failures and sensitivity checks

All 168 cells are present, with valid, usable grading; complete usable-pair estimates therefore equal the primary estimates. There are no worker, provider, environment, simulator, evaluator, or cleanup failures. Agent-level failures remain in the scores:

| Cohort | Control execution failures | Fixed execution failures |
|---|---|---|
| AppWorld | 12 budget, 13 agent | 9 agent, 1 timeout |
| ToolSandbox fresh families | None | None |
| ToolSandbox unseen variants | 5 agent | 5 agent |

AppWorld preservation checks have zero failures in either arm. ToolSandbox fresh-family mean minefield similarity is zero in both arms; on unseen variants it increases from 0.042 to 0.083. That unfavorable movement is retained in the canonical similarity scores and must not be hidden by the AppWorld improvement.

The Flash-only transition sensitivity excludes five whole families: three AppWorld and two secondary ToolSandbox families. On the remaining 21 AppWorld families, success is 8/42 → 23/42, a +35.7-point difference [+19.0, +52.4]; mean time is 285.5s → 168.5s, a paired −116.9s [−149.8, −85.3]. Fresh-family ToolSandbox is unchanged. The remaining ten secondary families score 0.840 → 0.794, a −0.046 difference [−0.165, +0.039], with time difference −26.2s [−63.6, +6.8]. The main conclusion survives this scheduling sensitivity.

The five-domain bootstrap for secondary ToolSandbox gives −0.080 [−0.199, +0.029], consistent with its family-based result. The fresh-family slice has only one domain; its degenerate domain-bootstrap interval provides no evidence of cross-domain generalization.

## Implication for the harness

This supplies held-out evidence that the development-derived corrections help Flash execute AppWorld tasks with fewer requests and less time. It also shows why AppWorld improvement alone is insufficient for claiming a better general-purpose harness: ToolSandbox does not improve, and its negative point estimates deserve investigation on development tasks.

Keep the verified correctness fixes and their regressions. Treat the bundled performance effect as task-dependent, and use the existing development tasks to separate observation size, replay, and error recovery before another untouched evaluation. This run does not identify the cause of the ToolSandbox decrease, justify a native-tool default, or establish performance on Flash Lite or larger models. No further large-actor testing was run after the user's scope change, and no production default was changed from these results.

## What this comparison measures

Both arms run Ax's actual **distiller → executor → responder** pipeline, with lazy tool discovery and business calls through the code runtime. The control is the frozen pre-fix core from the preceding [development diagnosis](agent-interface-development-2026-11-16.md), not an unmodified published Ax release. The candidate adds the development-derived feedback and recovery fixes:

- Keep the configured fresh-output limit under the full-history preset.
- Preserve complete compact JSON when it fits, before using a lossy preview.
- Describe calls that actually ran and bindings that were initialized when execution paused; do not replay the unexecuted program suffix as completed work.
- Explain automatic observations and continuation in the executor instructions.
- Return detached local promise errors to their owning turn while preserving runtime state; settlement cannot start new detached host actions.

This is a bundled correction test, not a native-versus-code comparison, a three-stage-versus-one-loop experiment, or an ablation identifying each fix's contribution. Configured result limits are equal, but effective observation rendering and truncation behavior are part of the treatment.

## Selection and controls

The sole evaluated actor is `deepseek:deepseek-v4-flash`. Each selected task has two attempts, with environment seeds 601 and 602, in each of the two arms. Model sampling is not seeded. The 168 episodes contain 84 matched attempt pairs across 42 distinct families/variant selections:

| Cohort | Families | Episodes per arm | Interpretation |
|---|---:|---:|---|
| AppWorld | 24 | 48 | New families; 12 normal and 12 challenge |
| ToolSandbox fresh families | 6 | 12 | New normalized families, all in the device-settings domain already represented in development |
| ToolSandbox unseen variants | 12 | 24 | New exact variants of previously evaluated families across five domains; secondary evidence |

Selection used metadata only and excluded previously scheduled tasks and, for the primary cohorts, their normalized families. The six fresh ToolSandbox families exhaust the remaining locally executable family pool. They cannot establish transfer across ToolSandbox domains. The secondary variants are reported separately and never pooled with fresh-family evidence. These are the same selections as the unfinished Google study, not another independent task draw.

Both arms use full history, lazy discovery, no relevance ranking, no direct response, a 3,000-character runtime-output ceiling, and a 50,000-character evidence bound. Each episode allows 64 total actor requests across stages and repairs, 256 business calls, 8,192 output tokens per request, 600 seconds of actor work, 24 dialogue rounds, and one simultaneous business call. Settlement allows five seconds; grading allows 60 seconds. Four isolated workers execute the frozen shuffled queue. No task-specific prompts or model-specific reasoning settings were added.

ToolSandbox uses the unchanged `openai:gpt-6.1-sol` **user simulator**, separately capped at 32 requests. It is not the actor under comparison. Its world clock is `2026-11-16T20:00:00Z`, with `America/Los_Angeles` timezone. AppWorld uses its frozen task world.

## Analysis

AppWorld's primary metric is canonical binary task success. ToolSandbox's primary metric is canonical continuous similarity; exact full-score rate is secondary because the evaluator includes soft response-text matching. Missing results, invalid grading, and infrastructure failures count as zero in the primary estimate. Agent-level failures remain included.

Differences are fixed minus control within task/seed/attempt pairs. Repeats are averaged within each family before 10,000 paired family-bootstrap draws produce descriptive 95% intervals. AppWorld normal/challenge partitions, both ToolSandbox cohorts, complete usable-pair sensitivity, and ToolSandbox domain sensitivity remain separate. Intervals are exploratory, uncorrected for multiple comparisons, and limited by the small family counts. A zero-width bootstrap interval does not prove equivalence.

Resource measurements cover actor requests, known provider-reported tokens, separately metered simulator usage, and wall time before grading. That wall time includes setup and visible dialogue; it is not isolated model latency. Unknown usage is disclosed, and token contrasts exclude pairs with unknown usage. No dollar-cost claim is made.

## Scope changes and excluded runs

The user stopped Pro testing and prioritized Flash while the valid comparison was running. Four completed Pro records and two interrupted Pro records remain separate and unscored. The five completed Flash records were preserved byte-for-byte; the remaining 163 Flash cells continued in their original relative queue order. No Flash episode was restarted. Every result retains the original execution-manifest hash; a separate analysis manifest narrows the model list to Flash only.

The primary analysis retains all 168 Flash cells. Changing from mixed-model workers to Flash-only workers can affect latency. A prespecified sensitivity excludes entire families with any Flash cell completed before this transition; it does not filter on outcomes or replace the primary estimate.

The original Google study retains its 57 completed episodes. An invalid-key resumption produced no actor responses or business calls. The corrected Google key is recognized, but depleted prepayment credits block further work. Google results are not pooled with DeepSeek, and this run establishes no Flash Lite or Hydrogen result.

The first DeepSeek setup was also excluded before inspecting held-out quality. Public one-token probes showed that DeepSeek ignored the frozen provider's `max_completion_tokens` field. The corrected benchmark driver translates it to the documented `max_tokens` field identically in both arms; one-token probes verified enforcement before the valid run. This common transport correction is outside the production-core treatment. See the [DeepSeek API specification](https://api-docs.deepseek.com/api/create-chat-completion/).

DeepSeek's existing `__axOutput` structured-output wrapper returns a single `javascriptCode` string to Ax's distiller/executor. It does not expose native business-tool schemas. The audit permits only that exact internal wrapper and rejects other function exposure.

## Provenance and validation

AppWorld uses upstream commit `42b5bcf3cd334fee33f0c37c02070a9f5807add5`, package `0.2.0.dev0`, data `0.2.0`, and Python `3.11.18`. ToolSandbox uses commit `c8571d7854316d2e1c5f288e59fe1e34e53f6dd1`. Both arms run Node `v26.13.1`. Provider model aliases are recorded; immutable provider weight revisions are unavailable.

The two DeepSeek execution roots differ from their corresponding original Google freezes only in the common benchmark driver, `tools/agentbench/cli.ts`. Their production cores remain unchanged. The fixed core and the control differ only in the intended feedback/recovery files, associated tests, and documentation.

The final audit verifies all 84 paired catalog fingerprints, unchanged frozen sources and analysis scripts, unchanged bytes for the five preserved Flash episodes and all 57 original Google episodes, and Flash-only actor identity in every analyzed cell. All request and call budgets pass. All 4,451 responses with provider-reported model identity name `deepseek-v4-flash`; the remaining request has unknown usage. Maximum reported completion length is 8,192 tokens in each arm and maximum rendered turn output is 3,000 characters. Requests use only distiller, executor, and responder stages; no native business-function exposure is recorded.

| Stage | Control requests | Fixed requests |
|---|---:|---:|
| Distiller | 309 | 293 |
| Executor | 2,422 | 1,288 |
| Responder | 64 | 76 |

Before held-out execution, 36 benchmark-driver tests and type checking passed. Ten analysis/resumption tests passed. The preceding production repair was validated with 992 agent/runtime tests and seven regressions that fail against the old core and pass after repair. These local checks establish specific behavior; they are separate from held-out performance evidence.

Raw local artifacts are retained under `/private/tmp/ax-heldout/generalization-deepseek-v2/flash-run/`, including manifests, frozen source fingerprints, and episode traces; scope-transition records are in its parent. The original mixed-model records are in the sibling `heldout-run/`; excluded token-cap diagnostics are under `generalization-deepseek-v1/`. Google artifacts remain under `generalization-v1/`. The companion metric artifact contains aggregate statistics only, with no task-wise outcomes, private instructions, returned task data, or credentials.
