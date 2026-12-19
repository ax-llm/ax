# Luna on 62 held-out tasks against current Ax main

The feedback changes raised AppWorld success from **11/32 to 19/32**. Seven of the eight net additional successes came from normal tasks. ToolSandbox similarity rose from **0.732 to 0.817**, with a paired interval that includes zero. The candidate used fewer model requests on both suites. The AppWorld token increase from the four-task pilot repeated. Its mean slowdown was smaller and varied substantially across tasks.

| Suite | Tasks | Main | Feedback | Difference [95% interval] | Improved / tied / worse |
| --- | ---: | ---: | ---: | ---: | ---: |
| AppWorld | 32 | 11/32 | 19/32 | +25.0 pp [+9.4, +43.8] | 9 / 22 / 1 |
| ToolSandbox | 30 | 0.732 | 0.817 | +0.084 [-0.040, +0.216] | 15 / 11 / 4 |

## Where the gains held

| Selection | Tasks | Main | Feedback | Difference [95% interval] | Improved / tied / worse |
| --- | ---: | ---: | ---: | ---: | ---: |
| Normal | 16 | 4/16 | 11/16 | +43.8 pp [+18.8, +68.8] | 7 / 9 / 0 |
| Challenge | 16 | 7/16 | 8/16 | +6.2 pp [-12.5, +25.0] | 2 / 13 / 1 |
| Base | 10 | 0.857 | 0.769 | -0.088 [-0.299, +0.030] | 2 / 6 / 2 |
| Scrambled | 10 | 0.721 | 0.913 | +0.193 [-0.012, +0.482] | 5 / 4 / 1 |
| Distractors | 10 | 0.619 | 0.768 | +0.149 [+0.033, +0.340] | 8 / 1 / 1 |

On AppWorld, the candidate reached an application API in all 32 attempts. Main reached one in 22. Five of the nine newly successful tasks were among the ten where main never called an app API. Across 200 goal checks per arm, main passed 73 and the candidate passed 133. Main passed all 40 preservation checks, and the candidate passed 39. Sixteen main attempts and ten candidate attempts exhausted the 64-request limit. The official evaluator graded every final world, including those attempts.

ToolSandbox awarded full credit on 7/30 main attempts and 8/30 candidate attempts. The candidate scored higher on distractor and scrambled variants and lower on base variants. By task type, the largest increase was on multi-turn tasks (+0.307 across seven). Insufficient-information tasks declined (−0.157 across seven). The evaluator recorded a prohibited outcome on two main tasks and three candidate tasks. A nonzero minefield score sets the task’s official similarity to zero. These subgroup counts are small. Resampling the six domains instead of individual tasks also yields an interval spanning zero (−0.040 to +0.391).

## Requests, tokens and elapsed time

| Suite | Per task | Main | Feedback | Paired difference [95% interval] |
| --- | ---: | ---: | ---: | ---: |
| AppWorld | Model requests | 53.9 | 45.6 | -8.2 [-14.6, -2.0] |
| AppWorld | Benchmark tool calls | 37.5 | 45.9 | +8.4 [-5.6, +24.2] |
| AppWorld | Actor tokens | 262,052 | 327,285 | +65,233 [+14,385, +116,454] |
| AppWorld | Seconds before grading | 170.1 | 182.3 | +12.2 [-14.1, +39.6] |
| ToolSandbox | Model requests | 15.4 | 11.6 | -3.9 [-6.3, -1.4] |
| ToolSandbox | Benchmark tool calls | 2.4 | 2.7 | +0.3 [-0.2, +0.9] |
| ToolSandbox | Actor tokens | 38,576 | 33,701 | -4,875 [-11,791, +2,365] |
| ToolSandbox | Seconds before grading | 52.5 | 39.2 | -13.3 [-22.5, -3.6] |

Tokens count all known actor input and output, including cached input. Time runs from episode setup through the end of interaction, before grading. ToolSandbox time includes waits for the separately metered user simulator. Its activity fell from 73 to 62 requests in total and from 2,624 to 2,179 tokens per task. AppWorld used no simulator. All actor and simulator requests reported usage.

## Why AppWorld used more tokens with fewer requests

On the 32-task run, input grew by **63,383 tokens per task**, accounting for **97%** of the total increase of 65,233. Luna received 4,671 input tokens per model request on main and 6,905 on the candidate. Ordinary executor requests alone added 54,975 input tokens per task. The candidate returned more evidence per agent turn, and the action log averaged 21,042 characters on each executor request, up from 8,081. About 94% of nonblank action-log line characters in each arm occurred verbatim on an earlier executor request in that episode. The executor repeatedly read longer histories. Summed over all executor requests, the action log alone grew by about 243,000 characters per task.

The extra benchmark calls in the wider run were mostly documentation lookups (17.4 → 25.5 per task). Actual application API calls were almost unchanged in aggregate (20.1 → 20.5), even though ten more tasks reached an API. Average cache reads fell by 18,943 tokens per task and cache writes rose by 79,492. These are input-token categories. A dollar cost comparison would require the corresponding billing rates.

## Where the time went

Execution-stage requests spent **25.5 fewer provider seconds per task**. Checkpoint requests, which ask Luna to summarize older actions, rose from 7.7 to 12.9 per task and took **32.3 additional provider seconds**. The distiller added 4.9 seconds. Across stages, model wait grew by 11.8 seconds and mean time before grading grew by 12.2 seconds. Benchmark tools consumed less than a second per task in either arm. Checkpoint generation explains the largest measured time increase. The individual provider requests include both service processing and network wait.

The mean slowdown is uncertain (paired interval −14.1s to +39.6s). The candidate was faster on 17/32 tasks, with a median paired saving of 7.7 seconds. The mean token increase remained between 56,159 and 71,707 when dropping any one task. Among the 22 tasks with the same success outcome, the candidate averaged 92,653 extra tokens and 38.6 additional seconds. Among the ten with changed outcomes it averaged 4,908 extra tokens and saved 45.9 seconds. On the 13 pairs where neither arm exhausted its budget, it used 11,169 additional tokens and saved 8.7 seconds per task. These subsets depend on what happened during the runs and cannot isolate the effect of a single harness change.

### Comparison with the earlier pilot

In the four-task pilot, the candidate averaged 12.25 fewer model requests but 45,324 more tokens per task. Input accounted for 43,012 of that increase (95%). Two main episodes never made an AppWorld API call. Average API calls rose from 5.25 to 22.25 and documentation lookups rose from 12.5 to 17.0. The average returned text per agent turn grew from 368 to 1,529 characters. As the executor revisited prior actions, its action log grew from 5,839 to 20,573 characters per request. Ordinary executor requests accounted for 39,381 of the extra input tokens per task.

The pilot’s 22.6 extra seconds per task came almost entirely from provider calls (+22.2s). The executor spent 6.1 fewer seconds generating actions, but calls to summarize earlier steps took 29.2 additional seconds. Time inside benchmark tools outside model calls rose by 0.3 seconds. Ax measures the mutable prompt against its configured budget and requests a new checkpoint when the older entries to summarize have changed. Larger observations can therefore cost tokens again on later executor turns and trigger extra summary calls. The traces show where the tokens and time went. They cannot separate provider load, input processing and generation latency within a request.

| Per AppWorld task unless marked | Pilot main | Pilot feedback | Wide main | Wide feedback |
| --- | ---: | ---: | ---: | ---: |
| Actor requests | 47.0 | 34.8 | 53.9 | 45.6 |
| Input tokens per actor request | 3,897 | 6,508 | 4,671 | 6,905 |
| Output tokens per actor request | 153 | 274 | 193 | 268 |
| Total input tokens | 183,142 | 226,154 | 251,667 | 315,050 |
| Total output tokens | 7,201 | 9,513 | 10,385 | 12,235 |
| Input cache reads | 90,161 | 60,904 | 95,965 | 77,022 |
| Input cache writes | 92,671 | 161,904 | 155,006 | 234,498 |
| AppWorld documentation lookups | 12.5 | 17.0 | 17.4 | 25.5 |
| AppWorld API calls | 5.2 | 22.2 | 20.1 | 20.5 |
| Returned characters per agent turn | 368 | 1,529 | 539 | 1,369 |
| Action log characters per executor request | 5,839 | 20,573 | 8,081 | 21,042 |
| Action log characters seen on earlier requests (%) | 94.2 | 91.0 | 93.6 | 93.9 |
| Executor requests | 41.2 | 22.2 | 43.9 | 28.4 |
| Executor checkpoint requests | 2.8 | 8.5 | 7.7 | 12.9 |
| Executor provider seconds | 102.5 | 96.4 | 119.4 | 93.9 |
| Executor checkpoint provider seconds | 11.4 | 40.6 | 40.1 | 72.4 |
| All actor provider seconds, overlaps removed | 126.4 | 148.6 | 166.2 | 178.0 |
| Benchmark tool seconds outside model calls | 0.7 | 1.0 | 0.6 | 0.8 |
| Other seconds before grading | 6.2 | 6.2 | 3.3 | 3.4 |
| Total seconds before grading | 133.3 | 155.9 | 170.1 | 182.3 |

The per-request character counts measure the rendered fields, while the token counts come from provider usage. The repeat measure counts exact nonblank lines seen in an earlier request within the same episode and excludes the field label and line breaks. Per-request and per-turn averages weight by the number of requests or turns. The wall-time breakdown subtracts overlap using timestamped intervals. No AppWorld actor requests overlapped in these runs.

## What ran

Both arms used Luna for the distiller, executor, responder, and any history summaries. The control was the November 17 Ax main commit. The candidate applied the same observation, batching, replay, and execution recovery changes as the earlier four-task pilot to that commit. Discovery, checkpointed context, the 12,000-character runtime display limit, the benchmark adapters, dependency versions, and the user simulator were identical. Each episode allowed 64 actor requests, 8,192 output tokens per request, 256 benchmark tool calls and 600 seconds for the actor. The ToolSandbox user simulator had its own 32-request budget. Four workers ran the shuffled schedule. The same starting state and environment seed were used for both arms on a task. Provider sampling was unseeded. [Ax main at 5706a70](https://github.com/ax-llm/ax/commit/5706a70d2270b68bced7d3946dede3753bcba099)

The task list was frozen before calling Luna. Selection used catalog metadata and excluded IDs in 68 earlier local manifests. AppWorld contributed 16 normal and 16 challenge tasks from 32 previously unused scenario families. ToolSandbox contributed one unused exact variant in each of the 30 eligible families. All 30 families had appeared in earlier studies. The sample covers contacts (9), settings (8), reminders (8), messaging (2), calendar (2) and location (1). Ten variants used the base tool set, ten included distractors and ten scrambled names or descriptions. The generators supplied ten single-tool, six multi-tool, seven multi-turn and seven insufficient-information scenarios.

Each arm got one attempt at each task, with no replacements. The primary score was AppWorld’s binary success or ToolSandbox’s official continuous similarity. The primary estimate assigns zero to missing, invalid and infrastructure-failed grades. The intervals resample paired tasks with replacement 10,000 times. They describe uncertainty across the sampled tasks and do not measure variation across model seeds. The pilot is reported separately. [Earlier Luna pilot](agent-feedback-luna-recheck-2026-11-17.md)

All 124 scheduled episodes produced valid grades. No workers, evaluators or cleanup steps failed. Source fingerprints matched the pilot, stayed unchanged throughout the run, and every pair had identical tool catalogs and limits. Analysis cross-checked all episode scores and ledgers against the underlying records. The aggregate file includes the frozen manifest, exclusion hashes, per-stage usage, task strata and paired intervals. [Machine-readable results](evaluations/agent-feedback-luna-wide-2026-11-17.json)
