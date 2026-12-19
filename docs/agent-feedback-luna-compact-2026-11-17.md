# Compact action history with Luna

The replay variant kept AppWorld’s observed success rate at 10/16 and cut checkpoint calls by 68%. Mean AppWorld time fell by 25 seconds, and estimated Luna spend rose by just 0.6% even though total tokens grew by 5.5%. ToolSandbox scores were close, and mean time and estimated spend rose. The variant remains experimental.

| Benchmark | Pairs | Feedback candidate | Compact history | Difference [95% interval] | Improved / tied / worse |
| --- | ---: | ---: | ---: | ---: | ---: |
| AppWorld | 16 | 10/16 | 10/16 | +0.0 [-25.0, +25.0] | 2 / 12 / 2 |
| ToolSandbox | 16 | 0.699 | 0.704 | +0.005 [-0.182, +0.188] | 5 / 7 / 4 |

AppWorld scored binary task success. The candidate and compact-history variant each completed six of eight normal tasks and four of eight challenge tasks. Both passed all 20 preservation checks. Both reached application APIs on all 16 tasks and exhausted the actor request budget twice. ToolSandbox scored official similarity from 0 to 1. Full-credit attempts rose from five to six, and the benchmark detected two minefield violations in each arm.

The 95% intervals use 10,000 paired task-bootstrap draws. AppWorld differences are in percentage points. All 64 outcomes had usable grades. The intervals allow meaningful quality changes in either direction, given one attempt per task and one actor model. The earlier comparison against Ax main used different tasks. This run compares against the exact feedback candidate from that study.

| Selection | Pairs | Feedback candidate | Compact history | Difference [95% interval] | Improved / tied / worse |
| --- | ---: | ---: | ---: | ---: | ---: |
| AppWorld normal | 8 | 6/8 | 6/8 | +0.0 [-37.5, +37.5] | 1 / 6 / 1 |
| AppWorld challenge | 8 | 4/8 | 4/8 | +0.0 [-37.5, +37.5] | 1 / 6 / 1 |
| ToolSandbox distractors | 5 | 0.762 | 0.761 | -0.001 [-0.015, +0.016] | 1 / 2 / 2 |
| ToolSandbox base | 5 | 0.767 | 0.763 | -0.003 [-0.029, +0.019] | 1 / 3 / 1 |
| ToolSandbox scrambled | 6 | 0.589 | 0.606 | +0.017 [-0.483, +0.503] | 3 / 2 / 1 |

## Resource use

| Benchmark | Per task | Feedback candidate | Compact history | Difference [95% interval] |
| --- | ---: | ---: | ---: | ---: |
| AppWorld | Model requests | 39.6 | 35.5 | -4.1 [-12.8, +4.9] |
| AppWorld | Actor tokens | 265,152 | 279,731 | +14,579 [-75,681, +109,104] |
| AppWorld | Seconds before grading | 159.7 | 134.9 | -24.8 [-65.7, +17.5] |
| AppWorld | Checkpoint requests | 10.94 | 3.50 | -7.44 [-10.88, -4.12] |
| AppWorld | Checkpoint provider seconds | 54.8 | 18.5 | -36.3 [-56.5, -17.2] |
| AppWorld | Total executor action log characters | 478,413 | 489,509 | +11,096 [-157,534, +191,305] |
| AppWorld | Turns with observation feedback | 18.9 | 21.3 | +2.4 [-1.5, +6.6] |
| ToolSandbox | Model requests | 9.6 | 10.0 | +0.4 [-0.6, +1.6] |
| ToolSandbox | Actor tokens | 27,302 | 28,657 | +1,354 [-1,870, +4,995] |
| ToolSandbox | Seconds before grading | 35.5 | 38.4 | +2.9 [-2.9, +9.5] |
| ToolSandbox | Checkpoint requests | 0.12 | 0.06 | -0.06 [-0.19, +0.00] |
| ToolSandbox | Checkpoint provider seconds | 0.3 | 0.2 | -0.1 [-0.5, +0.2] |
| ToolSandbox | Total executor action log characters | 12,604 | 12,210 | -394 [-2,594, +1,805] |
| ToolSandbox | Turns with observation feedback | 4.6 | 4.4 | -0.1 [-0.9, +0.6] |

Tokens include all provider-reported actor input and output, including cached input. Elapsed time ends before benchmark grading. ToolSandbox time includes user simulation. Simulator requests rose from 31 to 34 across its 16 tasks. Actor and simulator usage was complete, and all 32 pairs matched on tool catalog and configured limits. The runner verified unchanged source fingerprints at completion.

At published Luna Standard rates with 30-minute cache writes, mean AppWorld actor spend was **$0.02900 → $0.02918 per task**. Output fell from 9,801 to 7,589 tokens per task. The lower output cost nearly offset the cost of writing more input to cache. Cache reads cost 90% less than ordinary input and writes are billed at 1.25 times the ordinary input rate. Mean ToolSandbox actor spend was $0.00169 → $0.00188, excluding the user simulator. These are usage-based estimates. The traces did not report an applied service tier, and no request crossed Luna’s long-context price threshold. [OpenAI API pricing](https://developers.openai.com/api/docs/pricing)

### Why AppWorld time fell and tokens rose

Checkpoint requests fell from 175 to 56 across 16 tasks. The time Luna spent on checkpoints fell by 36.3 seconds per task. Ordinary executor calls rose from 396 to 442, adding 10.0 provider seconds per task, and the remaining stages added 1.6 seconds. Benchmark tool time outside provider calls averaged under one second per task in both arms. The compact variant was faster on 11 of 16 tasks. Its mean saving was 24.8 seconds, with a paired interval spanning a 65.7-second saving to a 17.5-second slowdown.

The action log shrank from 19,330 to 17,720 characters per ordinary executor request. Those requests still used roughly 9,200 input tokens apiece, and their higher count took total replay characters per task from 478,413 to 489,509. Ordinary executor requests added 26,584 total tokens per task. Checkpoint calls saved 13,359 tokens per task. Other stage changes account for the rest of the net 14,579-token increase. Counting exact nonblank lines that occurred in a prior action log within the episode, repeated text rose from 435,585 to 441,052 characters per task.

The most directly affected observations were large older results from programs interrupted before a dependent action. Only 30 of 302 observation-bearing turns on the control had the explicit blocked-action marker. Results from code that stopped voluntarily after fetching evidence can also recur in replay. The tested policy left those results to existing replay rules. ToolSandbox rarely used checkpoints, even on the control.

## What changed

Both builds ran the same distiller, executor, and responder. The distiller narrows context and hands off the user's task, the executor reads feedback and acts in the persistent runtime, and the responder writes the final answer from the handoff. Keeping the stages fixed isolates the effect of revisiting older observations. Controlled research found that evidence position can affect whether a model uses available evidence, and increasing the number of simultaneous instructions lowered compliance on dedicated benchmarks. The studies motivate keeping inputs focused. [Lost in the Middle](https://aclanthology.org/2024.tacl-1.9/), [When Instructions Multiply](https://aclanthology.org/2025.findings-emnlp.896/)

The experiment edits the checkpointed TypeScript policy. The latest paused result arrives with its existing preview and size limits. Older large paused results can be shown as excerpts with their recorded callable names, while saved runtime values and raw audit data remain complete. Errors and policy violations retain the existing full replay behavior. The checkpoint trigger measures the history actually being rendered and reuses an existing checkpoint when the prompt fits. Under continued pressure, an existing checkpoint stays in use until four more eligible turns accumulate, unless an already covered turn becomes ineligible. Uncovered turns remain visible in replay. The variant changes replay and checkpoint scheduling together.

A scripted agent run demonstrated the feedback boundary. The first program attempted a write after reading a value. Ax blocked the guessed write, showed the results to the next model turn, and compacted the older result only after a new observation arrived. The model then used the complete values in its runtime to make exactly one correct write. The broad agent/runtime test suite passed 917 tests in a verification copy after changing one assertion that required a particular per-entry compaction event. In that offline scenario the variant used one checkpoint instead of three and reduced peak mutable prompt size from 12,916 to 10,957 characters. The frozen live runs used the exact same variant runtime with the original benchmark assertion.

## Frozen comparison

The control was the exact feedback candidate from the prior Luna study. Both arms share the same Ax base commit, dependencies, driver, adapters, discovery and runtime behavior, feedback boundaries, 12,000-character output ceiling, and per-episode budgets. Each used the same Luna alias for all actor stages. ToolSandbox used the same separately metered GPT-6.1 Sol simulator. The runner shuffled the ordering and used four workers. Each task had one attempt per arm with a matched world seed. The model sampled independently.

The metadata-only selection excluded tasks in 70 previous manifests. It selected 16 new scenario families for AppWorld, eight normal and eight challenge. ToolSandbox contributed 16 unseen exact variants in previously studied families across contacts, settings, reminders, calendar, and messaging. The sample includes five base, five distractor, and six scrambled variants, with four variants from each generator category. Selection, source hashes, and evaluation criteria were frozen before the first request. [Previous study](agent-feedback-luna-wide-2026-11-17.md)

[Machine-readable results](evaluations/agent-feedback-luna-compact-2026-11-17.json)
