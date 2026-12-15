# AxAgent runtime context results

> Historical development notes from December 14. See the [follow-up audit](agent-schema-transfer-2026-12-14.md) for current results and commands. Mixed-provider runs now require `--with-jev`.

December 14, 2026

**Keep the existing runtime and the single executor prompt.** Richer object previews helped Luna choose a single next action in a small replay, but the improvement disappeared across full tasks. Shortening repeated history reduced Luna input tokens by 21.5% on these synthetic inputs. Both versions passed 67 of 80 fresh tasks. Shorter history led to more invalid calls and more missed submissions.

The [experiment plan](agent-runtime-context-plan.md) sets out the decision criteria. The [per-case results](evaluations/agent-runtime-context-2026-12-14.json) include the variants as source diffs, hashes, route checks, costs, failed attempts, and paired outcomes. The production code has no experiment switches.

## What the executor could see

In the four [previous failures](agent-read-recovery-2026-12-14.md), the executor had a live object with a new reference and a separate scalar holding the previously used reference. In local reconstructions, the latest result showed the new reference while the inventory showed only the object's keys. The tool description documented the return fields. The code could still read the full object. Two failures occurred before a checkpoint in the reconstruction.

I tested eight saved decision points per variant using the real JavaScript runtime and synthetic tools. The earlier executor code was fixed. A real Luna request chose the next action. A pass required exactly one successful advance with no invalid call or write. Four cases came from previously failed steps, two from successful steps and two from retries where the previous argument was still correct. These cases are diagnostic and overlap the pilot.

## Pilot

All variants used the same 16 model-reviewed sequences of 15 readings with one or two interruptions. The first four variants address the original comparison. Repeated archive strings still dominated older results, so I tested shortening those strings in a separate fifth variant.

| Variant | Next action | Whole task | Invalid calls | Turn limits | Mean Luna input tokens per task |
| --- | ---: | ---: | ---: | ---: | ---: |
| A · Existing behavior | 6/8 | 12/16 | 3 | 2 | 162,667 |
| B · Show small fields already visible in a tool observation | 8/8 | 10/16 | 2 | 4 | 161,173 |
| C · Remove matching interpreter returns | 7/8 | 10/16 | 6 | 4 | 167,408 |
| D · Both B and C | 7/8 | 11/16 | 4 | 2 | 167,359 |
| E · Shorten repeated strings in older results | 7/8 | 14/16 | 3 | 1 | 108,961 |

B kept the existing character and entry caps, matched saved objects by identity and corrected the inventory description. It exposed short scalar values already present in a single tool observation. It used key-only previews when uncertain. The worker checks covered hidden values, getters, serialization hooks, mutation, cycles, failed reassignment and tight budgets. This pilot cannot separate the effect of the description from the preview.

C compared small flat objects before two different truncation paths could produce different text for the same result. A regression test reproduced the duplicate and verified that the candidate removed it. Explicit output, errors, changed values and distinct calls remained visible. More turns and different generated code can offset savings within a single result.

## Fresh cases

For validation I narrowed E to older successful tool observations in checkpointed replay under pressure. This variant, F, represented a long exact run with a sample, count and the remaining suffix. It preserved recent results, separately printed output, code, unresolved errors and stored values. Each round paired the same 40 tasks across A and F. The runners alternated ordering where practical and ran concurrently. Latency includes load and cache effects.

| Round | A passed | F passed | F wins | F losses | Ties | A invalid calls | F invalid calls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 35/40 | 34/40 | 5 | 6 | 29 | 2 | 9 |
| 2 | 32/40 | 33/40 | 6 | 5 | 29 | 5 | 7 |
| Total | 67/80 | 67/80 | 11 | 11 | 58 | 7 | 16 |

| Task | A passed | F passed |
| --- | ---: | ---: |
| Review each result before the next call | 23/32 | 21/32 |
| Code-driven reads | 13/16 | 15/16 |
| Short triage | 4/4 | 4/4 |
| Clarification and resume | 3/4 | 3/4 |
| Read-only preview | 8/8 | 8/8 |
| Poll with a stable job ID | 8/8 | 8/8 |
| Update with a rotating revision and original document ID | 8/8 | 8/8 |

Only 36 of the 80 F tasks actually showed a shortened history. They covered all 32 model-reviewed sequences and four revision workflows. **None of the code-driven reads saw the change.** Their two extra passes illustrate sampling variation. Within the 32 model-reviewed sequences, invalid cursor calls rose from 4 to 15 and Luna input tokens fell by 27.6%.

| Across 80 tasks | A | F |
| --- | ---: | ---: |
| Correct final Boolean | 72 | 72 |
| Correct effects | 69 | 68 |
| Correct Boolean despite incorrect effects | 5 | 5 |
| Missing required writes | 5 | 7 |
| Extra or forbidden writes | 0 | 0 |
| Turn limits | 7 | 7 |
| Executor turns containing logging or inspection code | 96 | 125 |
| Summary requests | 54 | 31 |
| Critical context pressure events | 557 | 305 |
| Luna input tokens, including cached tokens | 6,453,621 | 5,066,337 |
| Luna output tokens | 243,400 | 252,226 |
| Median elapsed time per task | 33.5 s | 30.8 s |

The synthetic reading archive is a deliberately repetitive string. The observed savings cannot be extrapolated to typical user tools or billed cost. The opposing round results and increased invalid attempts fail the reliability criterion.

## What to investigate next

The most informative failures concern **partial progress after an exception**. In round 2, F case 3, Luna appended the current item before issuing a read. The read failed before advancing. After a successful retry, Luna appended the same item again. The tool received the wrong selection even though every page had been read and the Boolean was correct. A useful next experiment would show which assignments or mutations survived an interrupted turn. Automatically replaying the block could duplicate a write.

A separate failure appeared on both versions in round 2, case 17. The notice said “No human review is required.” Luna searched for the substring “human review is required” in JavaScript and passed a contradictory Boolean alongside the notice. This happened without context pressure. It deserves a separate comparison of raw evidence and model-derived labels at the responder handoff.

## Verification and scope

- The 240 end-to-end cases comprised 80 pilot runs and 160 fresh runs. All 4,455 GPT-6 Luna and 105 Jev 1.14.0 responses in this matrix returned HTTP 200 with checked model identities. Luna executed the code. Half the cases assigned Jev to the final Boolean. Some tasks stopped before responder dispatch. The 40 single-step Luna probes were separate.
- Four preliminary baseline document tasks were ambiguous. Three requested clarification before execution. I retained all four records separately and reran all four cases with a unique pending document and explicit no-argument open call for both versions. The same revised wording was used in round 2.
- Each version matched the original on 280 scripted outcomes, including eight expected turn-limit cases. These are regression controls. Only live samples inform the quality comparison.
- A new regression test drives the real JavaScript runtime through 11 dependent reads, a failed reassignment, a checkpoint and a single publication. It verifies that the original and latest references survive.
- The final tree passed 4,427 Ax tests with one skip, 45 agentbench tests and 143 AxIR tooling tests. Eight context fixtures passed in each of Go, Python, Java, C++ and Rust. Type checks, build, generated package comparison and prompt synchronization passed. Conformance synchronization skipped the unrelated timezone data because of the local ICU version.
- The [runner instructions](../tools/agentbench/README.md#runtime-context-comparison) describe how to reproduce a cohort. All effects in these experiments were synthetic. No production tool integration or model default changed.
