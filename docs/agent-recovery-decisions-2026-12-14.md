# AxAgent recovery, decision routing and streaming

> Historical development notes from December 14. See the [follow-up audit](agent-schema-transfer-2026-12-14.md) for current results and commands. Mixed-provider runs now require `--with-jev`.

December 14, 2026

**The selected version passed 115 of 116 live tasks.** That includes 56 notice decisions, 32 ticket resumptions and 27 of 28 targeted follow-ups. All 64 Luna-only cases passed. The one failure was a long sequence of reads that exhausted the executor's turn budget before responder dispatch. These are synthetic workflows on real models.

**Jev is optional.** Luna handled all eight write decisions correctly without a helper. A separate Boolean classifier produced the same result and added model requests. These small synthetic tasks establish that the unassisted path works here. They cannot establish how the providers compare on harder decisions.

[Per-case results and experimental diffs](evaluations/agent-recovery-decisions-2026-12-14.json) · [Runner instructions](../tools/agentbench/README.md#decisions-and-interrupted-tasks) · [Previous audit](agent-runtime-context-2026-12-14.md)

## Three defects fixed

1. **Progress disappeared after a failed read.** In round 1, case F22, Luna used an `if` block to initialize a result list and cursor with `var`. The JavaScript worker saved declarations at the outermost brace level. It missed these function-scoped bindings. After seven successful reads, a transient error left the next turn with neither variable. The declaration scanner now recognizes `var` inside control blocks, skips nested functions and retains lexical block scope for `let` and `const`. The TypeScript worker, action-log analysis and generated JavaScript runtimes share the scanner.
2. **A user field could skip an actor.** An input called `__axDirectRespondRun` could be mistaken for a completed stage even when direct responses were disabled. A private symbol now carries the internal handoff.
3. **Streamed answers were missing from context learning.** Completed streams now supply the final answer to the context map. Only runs with an enabled map accumulate a copy. A new output version replaces earlier chunks, and early cancellation skips learning and closes the shared session.

Both delivery modes now share input preparation, continuation restore, session cleanup, stage handoffs, usage callbacks and learning hooks. Evaluation uses the same input filtering. Three internal files shrank by a net 221 lines. The ordinary call still runs through AxFlow. The streaming call directly iterates the responder because AxFlow currently streams terminal AxGen nodes only. This preserves incremental output and early cancellation.

### Exact recovery replay

I took the first block of code from F22 and ran it against a fresh copy of the same synthetic tool, with interruptions before reads 8 and 12. This diagnostic uses Luna's saved code and the real JavaScript worker. It makes no new model calls. The fixture knows the errors occur before the read advances. Arbitrary tools offer no such guarantee.

| Runtime | Successful reads after each attempt | Invalid attempts | Correct submissions |
| --- | --- | ---: | ---: |
| Earlier code | 7, 7, 7 | 2 | 0 |
| Fixed code | 7, 11, 15 | 0 | 1 |

A different failure remains possible. If `rows.push(page)` ran before a subsequent read failed, that append survives. Repeating the entire block can duplicate the item. Two tests exercise mutations before and after the failing statement. Ax does not infer retry safety from variable or argument names. It does not roll back user tools.

## Does a decision helper help?

The table reports the first decision comparison. Each method used the same eight notices. They covered negation, changed requirements, optional approval and implied meaning. The write cases required the correct value in a single recorded action as well as the right answer. Both helper arms invoked a typed Boolean signature on the original notice through a benchmark tool. Luna ran the actors and wrote the final answer in all three write arms.

| Write decision | Passed | Total provider requests | Median elapsed |
| --- | ---: | ---: | ---: |
| Luna executor alone | 8/8 | 57 | 10.8 s |
| Additional Luna classification | 8/8 | 80 | 14.9 s |
| Additional Jev classification | 8/8 | 73 | 15.2 s |

The ordinary handoff and an explicit instruction to provide the original notice each passed 16/16 read-only cases and 16/16 save-and-resume cases. Half of each group assigned the final decision to Jev. The original notice reached the responder in all 64 requests. The earlier negation failure did not recur in this set. The experiment offers no evidence that an extra instruction or mandatory classifier improves these cases. Parallel load and caching affect elapsed times.

I repeated all 88 short cases after the runtime and prompt changes. All passed. The eight write cases required 57 provider requests for Luna alone, 73 with an additional Luna classifier and 75 with Jev as the classifier. The original wording reached the responder in all 64 final-only and resume cases again.

## Interrupted tasks

The pilot repeated the same 16 sequences with one or two interruptions. A pass required correct effects, the correct answer, successful model verification and the expected route. A consumed reference counted as an invalid call even if the model subsequently recovered. A correct Boolean could still accompany an incorrect submission.

| Pilot condition | Passed | Correct answers | Invalid calls | Turn limits |
| --- | ---: | ---: | ---: | ---: |
| A · Original | 12 | 14 | 5 | 2 |
| B · Warning about earlier mutations | 11 | 12 | 2 | 4 |
| C · B plus before/after array lengths | 10 | 12 | 7 | 4 |
| D · Append only after success | 11 | 16 | 7 | 0 |
| E · D with shorter instructions and no query example | 8 | 9 | 4 | 7 |
| F · One sequence example and focused judgment guidance | 12 | 15 | 5 | 1 |

A through E used the earlier pipeline. F used the consolidated pipeline. The two larger comparisons below used the consolidated pipeline for both prompts. The candidate also removed a repeated clarification reminder. These comparisons cannot isolate individual sentences.

| Before the binding fix | Original prompt G | Candidate F | F wins | F losses | Ties |
| --- | ---: | ---: | ---: | ---: | ---: |
| Round 1 | 36/40 | 38/40 | 3 | 1 | 36 |
| Round 2 | 35/40 | 36/40 | 3 | 2 | 35 |
| Total | 71/80 | 74/80 | 6 | 3 | 71 |

Invalid calls fell from 10 to 5. Missing submissions fell from four to three. The improvement came from inspection sequences (24/32 to 27/32). Deterministic reads passed 15/16 on each prompt. Both prompts passed all 32 other cases, covering triage, preview, resume, stable job IDs and changing document revisions. In F25 of round 2 the candidate still produced an incorrect selection despite reading every page and answering correctly. The rounds reuse records from a previous audit, and nine differing outcomes are too few to establish a general improvement.

## Final prompt choice

I kept F as the single executor prompt. Its example stores a sequence in one place, derives the next call from the last saved result, and appends after a successful read. The model has to adapt the example to the actual tool schema. Ax makes no assumptions about which tool fields contain a cursor. A separate sentence directs the executor to keep the relevant wording for the responder and use narrowed text for judgments that precede an action.

I reran the two prompts with the binding fix on the same 28 inputs. These were selected follow-ups from the earlier rounds, including every data-loop case. The earlier prompt ran first. Neither the task inputs nor the execution order constitute a new randomized sample.

| With the binding fix | Original H | Selected I |
| --- | ---: | ---: |
| Deterministic reads | 15/16 | 16/16 |
| Review each result | 5/8 | 7/8 |
| Job polling and resume | 4/4 | 4/4 |
| All tasks | **24/28** | **27/28** |
| Correct final answers | 28/28 | 27/28 |
| Luna alone, complete task | 13/16 | 16/16 |
| Jev assigned to final decision, complete task | 11/12 | 11/12 |

The new prompt won four pairs and lost one. H produced three invalid-call cases and one wrong selection. I made two invalid calls in one case, submitted once and reached the 23-turn limit before dispatching the responder. This failure occurred in the executor. Adding Jev would not recover a run that never reached the decision step. The two provider groups have different inputs, so their counts do not establish which provider performs better.

The useful signal is the agreement between the 80-case comparison and the 28-case follow-up. The small difference and repeated inputs make this a provisional prompt choice. The most useful next test is to vary the tool schemas and use unseen records. Keep scoring the actual reads and writes independently of the answer.

## Reproduction and scope

- The [live runner](../tools/agentbench/lifecycle-audit.ts) uses real provider requests with synthetic tools. Nothing was written to external business systems. One separate live smoke test set the Jev key to the empty string and completed with six Luna requests.
- The saved data uses `judge` and `resume` for the first decision comparison and `finaljudge` and `finalresume` for the final code. `pilot` contains the six variants. The `round1` and `round2` keys use one-based shard numbers. G and F cover 1 through 40. H and I use 1, 2, 4, 6, 7, 8, 10, 14, 15, 16, 17, 20, 21 and 22 from each round.
- During the second round I briefly used a baseline copy for a diagnostic replay. I replaced five potentially affected control runs, G32 through G36, using a clean copy. The five original records remain under `excluded`. Including those originals in place of the repeats gives 72/80 for the original prompt and leaves the direction of the comparison unchanged.
- The per-case file records source hashes, prompt and runtime experiment diffs, model counts, token counts, tool effects, failure types and timings. It includes the synthetic failing block for the recovery replay. Timings include concurrency and cache effects. Token counts report Luna API usage, including cached input, and are not billing estimates.

- A connection interruption during 16 final resume runs left 48 request attempts without response metadata. All 16 eventually returned correct answers and effects. I excluded those runs, kept them under `excluded/reconnect`, and repeated each one. The replacements passed with full provider verification.
- Across 489 included runs, every recorded request returned HTTP 200 and the expected model family. There were 6,815 GPT-6 Luna responses and 216 Jev 1.14.0 responses. The 510 archived rows include the 21 replaced runs. The 116 selected-version cases are `finaljudge`, `finalresume` and the I records in both rounds. Pooling earlier experimental arms would mix different prompts, runtime versions and task distributions.

## Verification

The final tree passed 4,433 Ax tests with one skip, 48 agentbench tests and 144 AxIR tooling tests. Type checks, the build, prompt and runtime synchronization and generated-package comparison passed. One timing-sensitive AxIR tooling test timed out under load on the first attempt. It passed on the rerun and both subsequent full checks. The conformance sync skipped unrelated timezone data because local ICU versions differ.

Each of Go, Python, Java, C++ and Rust passed all 29 targeted conformance cases. The new fixture checks that the responder sees the persisted list and offset while the loop-local value stays out of scope. A separate JavaScript runtime test checks a rejected turn. All 280 scripted controls retained their earlier outcomes, including eight expected turn-limit errors. These controls are separate from the live results.
