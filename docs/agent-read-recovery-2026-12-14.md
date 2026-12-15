# AxAgent recovery after interrupted reads · 14 December 2026

> Historical development notes from December 14. See the [follow-up audit](agent-schema-transfer-2026-12-14.md) for current results and commands. Mixed-provider runs now require `--with-jev`.

**Predictable reads recovered more reliably.** On the paired 15-page tasks, the final version completed all 16 deterministic runs, including every case with two interruptions. The original completed 14. Per-page review remains less reliable.

[Live evidence](evaluations/agent-read-recovery-2026-12-14.json) · [Previous audit](agent-continuation-2026-12-14.md) · [Runner](../tools/agentbench/lifecycle-audit.ts) · [Task and grader](../tools/agentbench/continuation-tasks.ts)

## What failed and how it changed

1. **The next model call saw an old cursor.** JavaScript retained seven readings and a new cursor after a rejected tool call. The prompt still showed the inventory from before the loop. TypeScript now refreshes the live inventory after a tool error, clears it after a real session reset, and preserves the last good inventory when a fallback runtime rejects a snippet before execution. Full replay still honors its disabled state summary.
2. **A tool could appear to close its own worker.** A tool throwing `Session is closed` caused replacement of a healthy worker. `Execution timed out` could produce a false restart notice. The runtime now identifies errors reported by a responding JavaScript worker separately from session failures. The actual disconnect test still verifies that a committed write happens once.
3. **A successful retry left an old retry instruction in the prompt.** The default checkpointed history now replaces a lone failed call with a short resolution when a successful turn records the same qualified tool and arguments with a result. Calls with other arguments, mixed-result turns and local errors retain their evidence. A failed assignment also no longer gets credit for creating the value of a surviving variable.

The public prompt and the tool policies stayed the same. None of these changes automatically retries a write.

## Live tests

Luna handled execution. Half the cases requested Jev for the final Boolean. Every case required all 15 valid reads in order, exactly one correct submission of the three smallest valid readings, the expected answer and verified model routing. A timeout, repeated cursor or missing submission failed even if the final Boolean was right. Each injected failure happened before consuming a cursor, after seven successful pages and optionally again after eleven.

| Paired test | Before | Final |
|---|---:|---:|
| Development inputs, deterministic reads | 7/8 | 8/8 |
| Development inputs, per-page review | 6/8 | 6/8 |
| Fresh validation inputs, deterministic reads | 7/8 | 8/8 |
| Fresh validation inputs, per-page review | 4/8 | 5/8 |
| **All paired recovery tests** | **24/32** | **27/32** |

Development used seeds 73 and 74. Validation used new seeds 85 and 86 with the implementation frozen. Each seed paired ordinary and streaming execution with opposite responder choices. The same inputs were repeated with one or two interruptions and both read policies. These are small samples of one task family. The reruns establish behavior on these cases only.

Seven paired cases improved and four regressed. The agent made 12 invalid read attempts before the fixes and six afterward. All five remaining failures involved per-page review. Four gave the expected Boolean despite an invalid sequence.

The final validation recorded 12 successful retry matches across eight cases. The baseline missed submission in four recovery cases. The final agent submitted exactly once in all 32. No duplicate submission was observed in the 164 live attempts.

## Intermediate runs

| Development run | Per-page review | Deterministic | Total | Requests |
|---|---:|---:|---:|---:|
| Original working tree | 6/8 | 7/8 | 13/16 | 259 |
| Refresh after tool failure | 4/8 | 8/8 | 12/16 | 269 |
| Refresh with one safe retry inside the tool | 5/8 | 8/8 | 13/16 | 230 |
| Refresh with worker error and session fixes | 6/8 | 8/8 | 14/16 | 268 |
| Also retire verified retries | 6/8 | 8/8 | 14/16 | 259 |

The host retry was a separate benchmark treatment. The handler retried only a typed temporary read failure, once at the same cursor, after checking cancellation. It reduced deterministic requests from 69 to 50 at the same 8/8 completion rate. It did not eliminate per-page mistakes. Use this pattern when the tool owner can guarantee that the failed read did not advance. Keep writes and ambiguous failures out of the retry path.

The intermediate scores varied. The last two versions both finished 14/16, so these runs do not establish a separate accuracy gain from retiring old retry instructions. The controlled tests verify what the next prompt contains.

On the earlier 24-case mix, the final version passed **23/24**, up from 20/24 in the [previous run](evaluations/agent-continuation-2026-12-14.json). Triage and approval recovery each passed 4/4, stock accounting passed 8/8 and sensor selection passed 7/8. The remaining failure made three invalid read attempts and still returned the expected answer. The intermediate run passed 22/24. A separate four-case diagnostic on the prior sensor inputs passed 3/4 before the changes.

## Scope and verification

- The evidence covers 164 live attempts across all variants and 2,445 recorded provider calls. 2,368 used `gpt-6-luna` and 77 used `jev-1.14.0`. The JSON records grades, tool names and request metadata. The additional retry resolution events were recorded in the validation pair only.
- The TypeScript build, type checks, 4,390 active Ax tests, 21 agentbench tests, 141 AxIR tooling tests and 280 scripted controls passed. One Ax test was skipped. The scripted controls include eight expected turn-limit errors. A real JavaScript worker and a controlled model tested cursor survival, repeated interruption, false restart messages and write counts.
- The changes are in TypeScript. The AxIR synchronization check passed, skipping unrelated time-zone data because the local ICU version differs. Equivalent native-host behavior is tracked in the [AxIR backlog](AXIR_BACKLOG.md).

Run from the project root. These commands use real credentials and spend API credits. Inspect the JSONL `pass` values. The runner also accepts separate processes with `--shard=1/8` through `--shard=8/8`.

```sh
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --recovery
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --recovery --host-retry
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --recovery-validation
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --transfer
```

## Follow-up on turn execution

The TypeScript executor now handles a first attempt and a safe session retry in the same loop. Previously, a retry could miss a delayed `final()` signal or treat a runtime cancellation as an ordinary error. Both failures reproduced in controlled tests before the change. The runtime now reports a typed outcome and tells the actor whether to refresh, retain or clear its workspace summary. A caught observation pause can still accompany a real error.

The six implementation files shrank from 2,737 to 2,474 lines against the working tree at the start of this pass. The public API and default prompt stayed the same. All 280 scripted controls produced byte-identical traces before and after the change, including the eight expected turn-limit failures. Seven new regression cases cover the retry and workspace rules.

| Fresh live run on the refactored code | Passed |
| --- | ---: |
| Short triage | 4/4 |
| Clarification and resume | 4/4 |
| Interrupted reads with deterministic processing | 8/8 |
| Interrupted reads with model review after each page | 3/8 |

The 24 attempts used 320 verified Luna requests and 11 verified Jev requests. All five failures involved invalid cursor attempts. Three returned the correct Boolean despite the invalid sequence. Two hit the turn limit, one after submission and one before submission. No task submitted twice. One run stopped before reaching its assigned Jev responder.

### Did the refactor hurt per-page review?

The previous validation scored 5/8. In fresh independent runs on those same eight cases, both the old and new implementations scored 3/8. Four individual outcomes changed between the two runs, with two gains and two losses.

To separate model variation from code changes, we recorded the old implementation's 202 Luna and four Jev replies in memory. We replayed those replies through the new implementation with fresh task state. All 206 outgoing requests matched by URL, method and body. All eight traces and grades matched, including the five failures. These replays provide evidence of equivalent behavior on the tested paths. They do not establish an accuracy gain.

The [per-case evidence](evaluations/agent-turn-replay-2026-12-14.json) separates live runs from offline replays. It includes source fingerprints, request counts and comparison results. Raw provider replies and credentials are excluded. The Ax suite passed 4,397 tests with one skip, along with 21 agentbench and 141 AxIR tooling tests. The build, type checks and backlog validation passed. The conformance check skipped time-zone data because the local ICU version differed.

## Follow-up on context management

The TypeScript agent now uses recorded calls to label tools and keeps those names across a save and restore. A failed or paused program can leave useful values in the workspace. Replay checks that workspace and avoids crediting the program for statements it may never have reached. Uninitialized variables no longer take priority over usable values or carry stale tool names. The default prompt and turn limits stayed the same.

The nine implementation files shrank from 6,748 to 6,551 lines against the working tree at the start of this pass. Adaptive replay now scans history backwards once to find the nearest assignment each read needs. In a synthetic chain of 2,000 dependent turns, the median time to plan replay fell from 24.91 ms to 0.89 ms with identical rendered history. This measures the planner alone with warm metadata.

### Fresh live results

| Task on the final code | Passed | Provider requests |
| --- | ---: | ---: |
| Triage and clarification with resume | 8/8 | 60 |
| Interrupted reads with code handling pagination | 8/8 | 75 |
| Interrupted reads with model review after each page | 4/8 | 212 |
| **Total** | **20/24** | **347** |

The final run used 336 verified GPT-6 Luna calls and 11 verified Jev 1.14.0 calls. All returned HTTP 200. Two tasks ran out of turns before submitting, including one that had read all 15 pages. Two others returned the correct Boolean despite an invalid cursor attempt in one case and an incorrect selection in the other. No task submitted twice. One task stopped before its assigned Jev responder.

The strongest result concerns how to handle predictable reads. With the same eight inputs, code handling pagination used 65% fewer requests and succeeded on all eight. These reads allow deterministic processing between pages. A task that needs a model decision after each page still needs that review.

### What changed across runs

The previous pass scored 19/24. A fresh run of the previous code on the eight per-page cases scored 5/8. Both the intermediate and final versions scored 4/8 there. The sample is too small and variable to establish an accuracy gain.

All 280 scripted cases kept their expected outcomes, including eight expected turn limits. Of those, 276 traces matched byte for byte. Four compact summaries stopped identifying `console.log` as a tool. In separate offline comparisons, we fed the previous code's replies to the intermediate version and the final code's replies to the previous version. Six of eight traces matched in the first direction and five of eight in the second. In the remaining comparisons, the next model request changed type as the context changed. Those replies could no longer be compared in sequence. Even a matching trace with fixed replies cannot establish that a model would make the same choices from a different prompt.

The [context evaluation](evaluations/agent-context-replay-2026-12-14.json) includes all live attempts in this pass, replay differences, source fingerprints and planner samples. The final Ax suite passed 4,406 tests with one skip. The 40 agentbench tests, 141 AxIR tooling tests, type checks, build, backlog validation and conformance checks passed. The conformance check skipped unrelated time-zone data because of the local ICU version. Generated language parity is tracked in the AxIR backlog.

### Independent recheck

I verified the original 20/24 score against the saved provider records. I then reproduced and fixed several edge cases. Older snapshots could restore a skipped call or a failed assignment from cached summaries. A caught failure could get credit for a local fallback. Plain overwrites unnecessarily retained old values. Empty executor replies reused a turn number, and evaluations counted retained history instead of attempts in the current run.

| Fresh live trials | Previous | Recheck | Recheck requests |
| --- | ---: | ---: | ---: |
| Short triage | 4/4 | 4/4 | 28 |
| Clarification and resume | 4/4 | 4/4 | 32 |
| Code handles pagination | 8/8 | 8/8 | 63 |
| Model reviews each page | 4/8 | 6/8 | 221 |
| **Total** | **20/24** | **22/24** | **344** |

All 333 Luna and 11 Jev requests returned HTTP 200. Two per-page cases attempted invalid cursors and exhausted their turns before submission. No case submitted twice. Three cases improved and one regressed. The same inputs received fresh model replies, so the difference cannot be attributed to the fixes alone.

The live run covered the replay and turn-number fixes. The evaluation counter and a check for missing history were finalized during the run. The generated runtimes then failed an assignment check because they used a second copy of the analysis logic. They now use the same TypeScript source for reads and writes. All five generated packages matched fresh builds. The Go runtime tests passed. Other language runtimes were not executed, and the remaining replay work stays in the AxIR backlog.

On the final code, 4,415 Ax tests passed with one skip, including 951 agent tests. All 40 agentbench tests and 142 AxIR tooling tests passed. Type checks, build and conformance passed with the same time-zone exclusion. All 280 scripted traces matched the previous context pass byte for byte. Across three more benchmark runs, the median planning time for 2,000 dependent turns was 22.91 ms before the context pass and 0.75 ms after, with matching history hashes. The [recheck data](evaluations/agent-context-replay-2026-12-14.json) preserves the original results and adds the new trials under `recheck`.

## Observation and worker follow-up

The final implementation passed **23 of the 24 repeated cases** and **14 of 16 additional long cases** with new records. The clearest improvement is in the JavaScript runtime. The model results still vary. The [per-case evidence](evaluations/agent-observation-replay-2026-12-14.json) includes the weaker intermediate run, provider counts, source hashes and scripted comparisons.

### What changed

- Luna wrote `var page = await read(page.next)` across turns. The async wrapper created an empty local variable before evaluating the read, then saved that empty value over the prior page. This produced four undefined-property errors in three of eight fresh baseline runs. The worker now starts a redeclared top-level `var` with its saved value. A rejected read keeps the prior value. A successful assignment of `undefined` replaces it. There were no further instances of this error in the inspected traces.
- The worker and context manager share one declaration scanner. The context manager retains a prior value read inside the initializer. It also stops labeling every variable in a multi-assignment turn as a tool result. A saved input cursor can already be consumed.
- One pause state distinguishes discovery from a blocked action. Ending a turn clears pending work and prevents late results from entering the next turn. Successful results no longer tell the model to reuse assigned values or warn about calls that were never blocked. The public prompt, turn limits and retry policies stayed the same.

These changes removed a net 419 lines across eight TypeScript implementation files, excluding tests and generated code.

### Live results

| Task | Prior recheck | Intermediate | Final | Fresh inputs |
| --- | ---: | ---: | ---: | ---: |
| Short triage | 4/4 | 4/4 | 4/4 | — |
| Clarification and resume | 4/4 | 4/4 | 4/4 | — |
| Code handles pagination | 8/8 | 7/8 | 7/8 | 7/8 |
| Model reviews each page | 6/8 | 5/8 | 8/8 | 7/8 |
| **Total** | **22/24** | **20/24** | **23/24** | **14/16** |
| Invalid cursor attempts | 3 | 6 | 0 | 1 |
| Provider requests | 344 | 328 | 311 | 245 |

The intermediate version had the runtime and attribution fixes with the earlier observation messages. The final version separated success, discovery, pause and error messages. Fresh inputs used seeds 97 and 98 in place of 85 and 86. The task and grader stayed fixed. Model responses were sampled anew, so these results cannot establish how much the wording changed accuracy.

All 536 GPT-6 Luna and 20 Jev 1.14.0 requests on the final code returned HTTP 200. Luna ran the executor. Half of the cases used Jev for the final Boolean. All 32 long runs reached 15 valid pages. No run exhausted its turns or submitted twice. One additional run reused a consumed cursor before recovering. It failed the sequence check despite returning the correct answer.

The two missed submissions both occurred with code-driven pagination. Luna used `final(...)` to ask the responder to select or submit the keys. Only the executor could call the submission tool. The next useful test is whether the executor can verify a required submission receipt before handing off. Automatically retrying a write risks a duplicate submission.

### Verification

All 280 scripted outcomes matched the prior check, including eight expected turn-limit stops. Routing and non-summary stage counts matched. Four cases crossed fewer context thresholds and together used six fewer summary calls. The package tests passed 4,424 cases with one skip, including 957 agent tests. All 40 agentbench tests, 143 AxIR tooling tests and 74 fast Go compiler tests passed. Type checks and the ESM and CommonJS worker smoke tests passed.

The cross-language check exposed a separate issue in shared sessions. The executor passed the host runtime object to a Python process while patching the distiller's session. The patch now uses the existing runtime option filter. Three QuickJS examples now supply plain text for single-string replies. Java's numeric assertions also accept the integer representation returned by the runtime.

All five generated packages matched fresh builds. Go's Goja tests and the Python, Java, C++ and Rust QuickJS examples passed. Python's in-process QuickJS runtime also passed the redeclaration and rejected-read checks. AxIR conformance passed with the existing ICU time-zone exclusion. Full cross-language parity for binding attribution and late-call handling remains in the [AxIR backlog](../ir/axir-backlog.json).

## Executor and responder handoff

**The focused change passed 36 of 40 live cases.** The original passed 34 on a fresh run of the same inputs. The broader rewrite passed 33. Five cases improved and three regressed between the original and focused versions. Each run used fresh model replies. These are small samples, and the earlier observation pass had scored 37 on these same 40 inputs.

The default executor prompt now tells the executor to complete requested actions or identify a blocker before handing off. It also says that the responder cannot call tools. This replaces one sentence that allowed immediate completion whenever the available evidence seemed sufficient. There is still one default prompt. No extra model, automatic write retry or task-specific receipt detector was added.

| Matched live cases | Original | Broader rewrite | Focused change |
| --- | ---: | ---: | ---: |
| Triage | 4/4 | 4/4 | 4/4 |
| Clarification and resume | 4/4 | 4/4 | 4/4 |
| Code handles pagination | 16/16 | 15/16 | 16/16 |
| Model reviews each page | 10/16 | 10/16 | 12/16 |
| **Passed** | **34/40** | **33/40** | **36/40** |
| Invalid cursor attempts | 4 | 8 | 8 |
| Missing submissions | 1 | 3 | 1 |
| Duplicate submissions | 0 | 0 | 0 |
| Turn limits reached | 2 | 3 | 1 |
| Provider requests | 592 | 613 | 598 |

The 40 cases used seeds 45–46 for short work and 85–86 and 97–98 for long work. The focused run made 578 GPT-6 Luna and 20 Jev 1.14.0 requests. All returned HTTP 200. It passed both streaming and non-streaming short tasks. On a separate preview-only control, each version tested (original and focused) passed all eight cases with one lookup and zero submissions.

The earlier failure where Luna explicitly delegated a submission to the responder did not recur on the matched original or focused run. Each missed one submission because it ran out of turns. On the focused version, one case stopped after ten valid pages. Three others eventually submitted and gave the right answer after reusing a consumed cursor. The strict grader counted those three as failures. The data support checking task effects independently of the answer. They do not establish that prompt wording prevents early completion.

A smaller pilot on 24 code-driven cases had favored the broader rewrite 24/24 to 23/24. That result did not hold across the full set of task types. A separate change to the pagination instruction scored 9/16 on per-page review and was discarded. The [attempts and comparison data](evaluations/agent-handoff-2026-12-14.json) include the pilots and all failed attempts.

### Runtime fixes and verification

Two regression tests reproduced a separate bug. Ordinary evidence with fields named `kind` and `entries` could look like Ax's internal description of data held in the worker. The executor could then exceed its evidence budget, or an agent using separate sessions could lose the data before execution. Only the shared distiller's by-reference handoff now receives this exemption. The executor's `final` and the distiller's direct `respond` share the same size and observation checks. This removed a net 23 lines from the TypeScript implementation.

Portable runtimes now build summaries from the actual handoff data. They also stopped crediting the first method in the code, including `console.log`, as the source of every saved value. Explicit origins in restored state remain available. The new collision case checks both the executor's inventory and the value received by the responder.

All 280 scripted outcomes and non-summary stage counts matched. The focused prompt added 67 characters to the source template. Summary calls across these controls rose from 1,136 to 1,156. The Ax suite passed 4,426 tests with one skip. All 40 agentbench tests, 143 AxIR tooling tests and 74 fast Go compiler tests passed. Type checks, package builds and prompt synchronization passed. All 18 affected conformance cases ran successfully in each of Go, Python, Java, C++ and Rust. The general conformance check skipped the unrelated time-zone fixture because the local ICU version differed.
