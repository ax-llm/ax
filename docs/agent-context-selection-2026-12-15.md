# AxAgent context selection with Luna, December 15, 2026

**Preloading helped when Luna needed a guide, an account credit and tool documentation.** OpenAI Decisions had the lowest median time on both ledger tasks. Jev reduced the number of Luna calls on both tasks, but its long runs took longer overall. Keep selection opt-in. These small synthetic workloads give us a reason to try it on discovery-heavy agents. They do not establish a general ranking.

## Live results

The main comparison used two account variants and ran each twice per configuration. The short job read one entry. The long job followed seven single-use references, with each tool result requiring inspection before the next call. The self-contained control asked for a sum and ran twice per configuration. Time includes selection, actor turns, tools and the final response. Each cell reports **successful jobs and median seconds**, including unsuccessful jobs in the timing.

| Agent | One read | Seven reads | Self-contained |
| --- | ---: | ---: | ---: |
| Luna | 4/4 · 24.6 s | 3/4 · 31.7 s | 2/2 · 5.5 s |
| Luna + Jev | 4/4 · 16.7 s | 4/4 · 38.2 s | 2/2 · 17.9 s |
| Luna + OpenAI Decisions | 4/4 · 13.3 s | 4/4 · 24.5 s | 2/2 · 4.8 s |

All 30 answers were numerically correct. In one long run Luna alone read the fifth reference without storing its value, then tried to read it again. The tool rejected the duplicate. Luna recovered using the previous observation. The run failed the exact-use requirement even though it returned 331.

## What changed

Both selectors loaded the right guide, credit, ledger namespace index and just the `ledger.read` contract in all eight ledger jobs each. Neither selected `ledger.estimate`, the archive or contacts. Luna alone also loaded the other account's credit on all eight jobs. Both selectors declined the arithmetic task. That still cost a request and saved no Luna calls.

These totals cover the eight ledger jobs per configuration. Input counts include cached reads. Token counts include the decision provider and are useful for comparing volume, not billing across providers.

| Agent | Luna calls | Decision calls | All calls | Input tokens | Output tokens |
| --- | ---: | ---: | ---: | ---: | ---: |
| Luna | 90 | 0 | 90 | 297,804 | 9,961 |
| Luna + Jev | 61 | 12 | 73 | 223,125 | 8,186 |
| Luna + OpenAI Decisions | 57 | 12 | 69 | 223,551 | 5,420 |

On the long tasks the second decision call reviewed four older observations at executor turn eight. Jev voted to retain 16 of 16. OpenAI Decisions voted to retain 15 of 16. We saw little evidence that this review helped here. In a separate run with a single shared subquery slot, the initial selection used the slot and the history review skipped. All six long jobs passed. Median times were 30.95 s for Luna, 28.13 s with Jev and 29.16 s with OpenAI Decisions. The slot also caps `llmQuery`. The workload used no such calls. Two cases per configuration cannot isolate a small effect reliably.

## Method and limits

The [benchmark](../tools/agentbench/context-decisions.ts) used live OpenAI generation with `gpt-6-luna`, Typesafe with `jev-1.14.0`, and OpenAI Decisions with `gpt-6-luna`. Each agent had zero or one selector. We checked usage by provider because the OpenAI services reported the same model name. The fixtures, identifiers and account data were synthetic. The second variant reversed catalog order, changed the account and changed the formula. Requests for each case ran concurrently across configurations. Network variance, caching and parallel load can all affect timings.

The [51 completed runs](evaluations/agent-context-selection-2026-12-15.csv) include 30 main runs, six single-slot runs and a separate 15-run pilot with only one ledger function. The pilot preceded independent namespace selection and did not log namespace IDs. A partial debugging attempt was stopped when the automatic loader incorrectly triggered the manual discovery pause. It is excluded from the results. In the corrected implementation AxAgent renders the registered schemas without invoking a callable or spending an actor turn.

The [large-catalog follow-up](agent-enterprise-audit-2026-12-15.md) led to removing periodic history review. The current benchmark runs only initial selection. These earlier figures describe the original experiment. Use this command to exercise the same ledger tasks with the current implementation.

```sh
node --env-file=.env --import=tsx tools/agentbench/context-decisions.ts --live --with-jev --with-openai-decisions
```
