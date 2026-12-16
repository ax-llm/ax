# When should an AxAgent answer get a second opinion?

**Check the work first.** Luna gave the right yes or no on all 68 jobs, including three where the tool sequence was invalid. Application code caught all three. Asking a second model to read the final notice could not have exposed a missing read.

Keep review optional. Among the 65 complete jobs, Jev sent eight correct answers to a person and OpenAI Decisions sent eleven. Neither improved an original answer. The [runnable example](../src/examples/typescript/flows/verified-routing.ts) shows how to add review for an application that can justify the extra calls.

## What was checked

Luna read one or twenty pages of signed readings, submitted their sum once and interpreted the returned approval notice. The [simulator](../tools/agentbench/schema-tasks.ts) recorded successful reads, invalid attempts, writes and whether the sum was accepted. A temporary failure before page seven did not consume the page. The simulator returned the notice even after a rejected submission so the audit could detect a correct answer hiding bad work.

| Reads requested | Tool result policy | Valid workflows | Luna calls | Median time |
| --- | --- | ---: | ---: | ---: |
| 1 | Data | 36/36 | 159 | 9.2 s |
| 20 | Data | 23/24 | 145 | 14.1 s |
| 20 | Inspect | 6/8 | 165 | 43.7 s |

Two runs submitted after one read out of twenty. A third eventually submitted the right total after an invalid attempt. Each received `incomplete` without any reviewer call. Inspection covered a subset of the notices, so these counts cannot establish which tool policy is better.

## What the reviewers saw

Each complete job supplied the same saved answer to three flows. The control returned the answer as `unchecked`. Each other flow asked one decision service whether approval was required, waived or unclear. The service saw only the original notice, with no draft, grade, tool history or callable tools. Agreement preserved the answer. An unclear verdict went to manual review.

On a definite disagreement, the application asked GPT-6.1 Sol to classify the same notice independently. It revised the answer only if Sol backed the reviewer. Otherwise the flow withheld the answer. A provider failure propagates to the caller. Neither model can rerun the agent, retry a write or authorize an action.

| Original answers on complete jobs | Correct automatic answers | Manual review | Extra calls | Median added time |
| --- | ---: | ---: | ---: | ---: |
| Luna with receipt check | 65/65 | 0 | 0 | — |
| Jev and optional Sol | 57/65 | 8 | 65 + 8 | 72 ms |
| OpenAI Decisions and optional Sol | 54/65 | 11 | 65 + 11 | 231 ms |

The twelve new cases tested vote changes, business days, provisional moves, ID normalization, time zones and cancelled tests. Luna got all twelve right. Jev disagreed on five and OpenAI Decisions on six. Implement exact comparisons in code when the fields are available.

## Can review catch a wrong answer?

We flipped a correct answer on each one-page job and each complete long inspection job. These 42 deliberate errors measure sensitivity. They give no estimate of how often Luna makes mistakes or how often a reviewer catches mistakes that arise naturally.

| Flipped answers | Jev and Sol fixed | Sent to review | Missed | OpenAI Decisions and Sol fixed | Sent to review | Missed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Initial rules | 12/15 | 1 | 2 | 15/15 | 0 | 0 |
| New exceptions and rule changes | 14/15 | 0 | 1 | 12/15 | 0 | 3 |
| Exact comparisons and counts | 6/12 | 0 | 6 | 6/12 | 0 | 6 |
| **Total** | **32/42** | **1** | **9** | **33/42** | **0** | **9** |

Both reviewers flagged 33 errors. Without a specialist, those disagreements would have gone to a person. Sol resolved 32 of the 33 Jev disagreements and all 33 OpenAI Decisions disagreements. **Sol never saw the nine wrong answers each reviewer accepted.** Of the 20 cases flipped to falsely say approval was unnecessary, Jev missed three and OpenAI Decisions missed two. Both missed a receipt at the exact cutoff and a cancelled test that changed the sequence.

A single successful round would have been misleading. OpenAI Decisions caught every flipped answer in the initial round, then missed the case where both owner and destination changed and sign-off was required only for exactly one change. Repeating that notice across two jobs accounts for two misses.

## Reproduce and interpret the results

See the [commands](../tools/agentbench/README.md#verify-a-completed-answer), [36 paired notices](../tools/agentbench/review-cases.ts) and [per-job results](evaluations/agent-verification-2026-12-15.csv). These were real model requests over synthetic inputs. Usage events confirmed OpenAI Responses `gpt-6-luna`, Typesafe `jev-1.14.0`, OpenAI Decisions `gpt-6-luna` and OpenAI Responses `gpt-6.1-sol`. The two OpenAI Luna calls used different interfaces to the same model family. Independent prompts can share errors.

- The first two rounds each used twelve notices, with one-page and twenty-page data jobs plus four twenty-page inspection jobs. The third used twelve fresh notices with one page each. Repeated notices are correlated. The same prompts were used throughout.
- In the CSV, `runId` contains the zero-based notice index, requested pages and tool policy. True means a human must approve. `control` records whether the receipt check allowed the proposal through. Empty reviewer answers mean the flow withheld the result. A `revised` route records a change, whose correctness is graded separately against `expected`.
- Injected rows reuse the original workflow and leave worker measurements blank. Reviewer times include any Sol call. The median added times for injected errors were 1.71 s with Jev and 1.93 s with OpenAI Decisions. Jobs ran concurrently and cache reuse and provider latency varied.
