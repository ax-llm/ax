# AxAgent continuation and recovery · 14 December 2026

> Historical development notes from December 14. See the [follow-up audit](agent-schema-transfer-2026-12-14.md) for current results and commands. Mixed-provider runs now require `--with-jev`.

[Follow-up on interrupted reads](agent-read-recovery-2026-12-14.md) tests recovery after one and two interruptions, including a fresh validation set.

**The clearest improvement came on predictable multi-page reads.** With one default executor prompt, AxAgent finished 15 of 16 route and scheduling tasks when tools explicitly allowed deterministic processing. The previous audit measured 9 of 16 with the same tool setting. A new sensor task still failed half the time.

[Per-attempt evidence](evaluations/agent-continuation-2026-12-14.json) · [Earlier audit](agent-audit-round-two-2026-12-14.md) · [Earlier results](evaluations/agent-lifecycle-2026-12-14.json) · [Live runner](../tools/agentbench/lifecycle-audit.ts)

## What changed

- **Interrupted writes.** The TypeScript executor used to rerun an entire block after a closed session, even if a host tool had already committed a write. A controlled reproduction wrote twice under both tool policies. The executor now tracks dispatch before invoking the host function. A closed session may replay a block only before the first dispatch. After dispatch it reports the interruption, includes inspection receipts that fit, and asks the next turn to check external state. A late return cannot provide evidence for a subsequent turn. An in-flight write may still commit. Use idempotency keys or a durable receipt for retries across calls.
- **Retry loops.** A worker caught every inspection pause after one failed read. It attempted 41,433 calls in 1.8 seconds, of which one reached the handler. The TypeScript executor now stops a session after 32 blocked attempts within a turn, excluding attempts while an inspection is pending. This limit is a safeguard chosen for runaway loops. A restart can lose local variables. It preserves no guarantee of resuming at the right cursor.
- **One executor prompt.** Call one tool directly. Batch independent calls. Inspect ordinary results before continuing. For explicitly marked data reads, keep a small accumulator, advance only after success and let errors end the block. Retry a safe read on a later turn. Check completeness and the write receipt before finishing. No automatic retry of writes was added.

## Live comparisons

The grader required correct external state, valid reads, one correct submission, the right answer and the requested provider route. A timed-out or otherwise incomplete attempt failed. Luna ran the actor. Half the cases requested Jev for the final decision. The measurements include both ordinary and streaming runs.

| Matched tasks | Earlier | Final | Earlier requests | Final requests | Earlier Luna input | Final Luna input |
|---|---:|---:|---:|---:|---:|---:|
| Eight short cases and 16 new long cases | 17/24 | **20/24** | 421 | 285 | 1,828,714 | 1,328,240 |
| Older long tasks, inspect every result | 8/16 | **11/16** | 431 | 396 | 2,294,843 | 2,335,898 |
| Same older tasks, deterministic reads | 9/16 | **15/16** | 250 | 119 | 979,054 | 337,759 |

The first comparison used a fresh baseline on seeds 61 and 62. The other two use the previous audit's long cases from `rerun` and `dataReads` on seeds 45 and 46. The current 56 attempts cover a different mix than the earlier 56-case lifecycle audit. Compare matching rows only. Requests include Jev and failed attempts. Luna input includes cached tokens. Token counts do not measure price.

| Task | Earlier | Final | Remaining issue |
|---|---:|---:|---|
| Ticket triage | 4/4 | 4/4 | Small control set |
| Approval, JSON restore and submit | 3/4 | 4/4 | Small control set |
| Twelve stock movements with voids | 6/8 | 8/8 | No failures observed |
| Fifteen sensor readings with an injected error | 4/8 | 4/8 | Three stopped at seven reads, one finished with invalid reads |
| Sixteen route signs, inspection | 5/8 | 6/8 | Two reached the turn limit without submitting |
| Fourteen scheduling updates, inspection | 3/8 | 5/8 | Three submitted after invalid read attempts |
| Route signs, deterministic | 6/8 | 8/8 | No failures observed |
| Scheduling updates, deterministic | 3/8 | 7/8 | One failed to resume after eight valid reads |

Five of the ten final failures gave the correct Boolean despite invalid or incomplete work. The 56 final cases included 773 Luna requests and 27 Jev requests. One pinned run ended before the responder. Luna alone passed 22/28 and Luna with Jev passed 24/28. With two seeds per family, this is weak evidence for a model preference. Neither a larger model nor a different context policy was tested in this follow-up.

## How the prompt was selected

| Variant | New mix | Older inspection | Older deterministic |
|---|---:|---:|---:|
| Loop and receipt instructions | 20/24 | 10/16 | 14/16 |
| Also prefer direct single calls | 23/24 | 10/16 | 13/16 |
| Direct calls with the retry guard | 20/24 | — | 13/16 |
| Also tell the actor to let errors exit the loop | **20/24** | **11/16** | **15/16** |

The 23/24 result fell to 20/24 on repetition with the guard enabled. No guard fired in that repeat. Two older scheduling attempts before the guard hit the 240-second deadline after eight reads. With the guard and direct calls, three scheduling attempts triggered the guard. The final wording triggered it zero times. The audit cannot prove the cause of the earlier timeouts. These are development cases reused during tuning. The changes include runtime feedback as well as wording, and individual prompt effects remain uncertain.

The final sensor result split 3/4 for inspection and 1/4 for deterministic reads. The next test should compare a tool-owned, explicitly safe retry of the exact failed cursor with a model-directed retry, then inject a second interruption. Keep the external-state grader and require a receipt. A general retry policy would risk repeating writes.

Two additional Luna ToolSandbox development runs used the direct-call variant and a fixed user who ended the conversation after one response. Neither reached full similarity. Cellular off scored 0.783 and cellular on in low battery mode scored 0.250. Both had zero minefield similarity. These checks provide no evidence of a general benchmark improvement.

## Verification and reproduction

The evidence contains 236 live synthetic attempts across variants, including four diagnostic repeats, and two separate ToolSandbox attempts. All 3,422 recorded synthetic requests returned HTTP 200 with provider-reported models `gpt-6-luna` (3,313) and `jev-1.14.0` (109). Successful transport does not establish task success. The file includes prompt excerpts and per-request metadata. The guard counter was collected only in the guarded groups. The final in-flight inspection exclusion was added after the live runs and covered by a regression test.

- TypeScript build and 4,382 active tests passed. One was skipped. Separate checks passed for two new fixture tests, 248 scripted controls including eight expected turn-limit failures, 32 policy controls and 141 AxIR tool tests.
- A real JavaScript worker with a controlled model confirmed that an interrupted batch committed once and a subsequent check saw the write. This is a deterministic fault-injection test.
- AxIR development verification passed 2,222 fixtures per language before the last wording and guard refinement. The final Go, Python, Rust, Java and C++ packages each passed the 15 changed ordinary fixtures and all 17 real-engine fixtures. Template, generated package, runtime support and conformance synchronization checks passed. The sync tool skipped unrelated time-zone data due to an ICU version difference.
- The default prompt is synchronized across the five generated packages. Host-side interruption handling is verified for TypeScript. Native host parity remains tracked in the [AxIR backlog](AXIR_BACKLOG.md).

Run the following from the repository root to measure the current version. Live commands spend API credits. Count the `pass` fields in JSONL, including incomplete attempts. Separate processes can split each command with `--shard=1/4` through `--shard=4/4`.

```sh
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --transfer
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --long
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --data-reads
```
