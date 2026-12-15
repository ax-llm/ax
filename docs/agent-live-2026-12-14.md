# AxAgent live audit · 14 December 2026

> Historical development notes from December 14. See the [follow-up audit](agent-schema-transfer-2026-12-14.md) for current results and commands. Mixed-provider runs now require `--with-jev`.

[Second audit](agent-audit-round-two-2026-12-14.md) covers streaming, cancellation, continuation, evaluation isolation, recursive routing and a second set of long tasks.

**Keep one default prompt.** For this workload, the largest improvement came from letting Luna process deterministic pages in JavaScript and validating the filing arguments before writing. The final variant completed all eight 18- and 36-page tasks in a median of two executor calls. Five earlier runs across the experiments returned the right decision after writing the wrong report.

The [139 live attempts](evaluations/agent-live-2026-12-14.json) include pilots, failures, reproductions and follow-ups. The providers returned 1,465 successful responses identifying `gpt-6-luna` and 53 identifying `jev-1.14.0`. Four additional Jev requests returned HTTP 400 on deliberately oversized inputs. Successful calls reported 8,693,873 input tokens, including 3,261,749 reported cache hits, and 195,293 output tokens. Counts exclude the separately run [public example](../src/examples/typescript/short-agents/decision-responder.ts), which returned `escalate: true`.

## Follow-up with argument validation

**Keep checkpointed as the default.** The [32 additional live attempts](evaluations/agent-policy-2026-12-14.json) used two new seeds, the existing default prompt and the balanced context budget. Both policies ran each seed with Luna alone and with Jev as the final responder. The services returned 391 successful responses from `gpt-6-luna` and 16 from `jev-1.14.0`. This follow-up is separate from the 139 earlier attempts.

| Task | Checkpointed | Adaptive | Checkpointed input tokens | Adaptive input tokens |
|---|---:|---:|---:|---:|
| Route the current customer issue | 4/4 | 4/4 | 46,517 | 44,359 |
| Reserve the latest valid slot across 14 out-of-order updates and a transient read failure | 4/4 | 2/4 | 473,528 | 516,927 |
| Follow 16 route signs and submit the ordered subset of stamps | 4/4 | 3/4 | 462,858 | 512,519 |
| Process 18 ledger pages in a loop and file once | 4/4 | 4/4 | 54,590 | 59,283 |
| **Total** | **16/16** | **13/16** | **1,037,493** | **1,133,088** |

The table sums provider input tokens across attempts, including cache hits. Adaptive consumed 9.2% more input and 29.9% more output on this mix. It made 17 checkpoints, three model summaries and seven explicit inspection calls. Checkpointed made one checkpoint with no model summaries. Two adaptive runs exhausted their turn limits, one after making a correct reservation and the other before submitting the stamp list. A third completed with the right decision after two invalid cursor reads. These samples do not isolate which context feature caused a failure.

The [TypeScript validator](../src/ax/dsp/toolArguments.ts) now checks declared argument schemas in ordinary AxGen calls and AxAgent runtime dispatch as well as native chat sessions. The new ledger runs used loop guidance with the earlier fixture guard disabled. **Two attempts submitted a non-finite total.** Both received field feedback, recomputed the amount and completed with exactly one correct filing. A schema cannot establish whether a well-typed reference belongs to the right invoice. Keep that check and duplicate protection in the application, as in [validated-write.ts](../src/examples/typescript/short-agents/validated-write.ts).

Run the [task fixtures](../tools/agentbench/policy-tasks.ts) with the following command. Omit `--live` for the scripted regression. The live measurements used eight separate workers with `--shard=1/8` through `--shard=8/8`. The optional `--trace` flag records submitted code and synthetic errors locally.

```sh
node --env-file=.env --import=tsx tools/agentbench/agent-audit.ts --live --policy-comparison
```

## Main comparison

The [harness](../tools/agentbench/agent-audit.ts) used live, non-streaming model calls with synthetic notices, records and tools. A ledger task required reading every page once in order, ignoring voided entries, applying one final adjustment, and filing once with the correct total and reference. The last page revealed which earlier reference to use. Filing returned the current notice even when the report was wrong. Success also required the right Boolean, expected provider routing and successful HTTP responses.

| Original task | Passed | What happened |
|---|---:|---|
| Direct Jev decision via AxFlow | 2/2 | One Jev call each |
| AxAgent with notice only | 3/4 | One clarification |
| Same notice with direct response disabled | 1/2 | Both tried to call unavailable discovery, one asked for clarification |
| One-page ledger | 4/4 | All four writes were exact |
| 18-page ledger | 14/16 | One wrong reference and one timeout |
| 1,400 rows in runtime | 4/4 | Both responders worked |
| 1,400 rows with automatic promotion | 4/4 | Both responders worked |
| 1,400 rows forced inline | 2/4 | Luna succeeded twice, Jev rejected both |
| **Total** | **34/40** | Original outcomes retained |

### Context management and the worker fix

Each 18-page policy ran on both seeds with each responder. Luna handled the distiller and executor in all 16. The two responder routes each finished 7/8. The incorrect filing preceded Jev's involvement. Luna submitted the integer index in place of the referenced string.

| Balanced preset | Complete | Median input tokens per attempt | Checkpoint events | Summary model calls |
|---|---:|---:|---:|---:|
| Full | 4/4 | 222,362 | 0 | 0 |
| Checkpointed | 3/4 | 133,475 | 0 | 0 |
| Adaptive | 4/4 | 128,712 | 4 | 1 |
| Lean | 3/4 | 119,668 | 10 | 7 |

Adaptive used about 42% fewer input tokens than full replay here. Its advantage over checkpointed was about 4%. Lean's median includes a partial run. The three completed lean runs had a median of 132,364. All seven lean summary calls came from one run. Test a minimum amount of new information before generating another summary.

**Fixed a deadlock in [AxJSRuntime](../src/ax/funcs/jsRuntime.ts).** The lean run stopped after 12 reads, waiting 300 seconds overall. The worker awaited the host's `inspectRuntime()` while the host queued its inspection behind that same execution. A real-worker [regression test](../src/ax/funcs/jsRuntime.integration.test.ts) reproduced the timeout. The runtime now dispatches a read-only inspection requested directly by the host callback while leaving outside requests queued.

The unchanged failed case passed on retry, though Luna skipped inspection that time. Eight fresh runs explicitly requested inspection under adaptive and lean. All eight issued the call and progressed. Adaptive finished 4/4 and lean 3/4. The remaining run made seven inspection calls and ten summaries, then exhausted 24 turns at 15 reads. It made zero writes and never called the responder. The [agent test](../src/ax/agent/agent.test.ts) also checks that inspection returns a saved variable.

### Runtime data and irreversible actions

Only the deterministic reader used `resultPolicy('data')` in these follow-ups. The filing tool kept its inspection boundary. Each row below covers the same two lengths, two seeds and two responder routes with checkpointed context.

| Variation | Complete | Median executor calls | Median input tokens | Median seconds |
|---|---:|---:|---:|---:|
| Allow chaining reads | 5/8 | 9.5 | 38,178 | 22.9 |
| Also request one loop and a reference check | 7/8 | 2 | 9,052 | 8.6 |
| Also check arguments before filing | 8/8 | 2 | 9,239 | 9.2 |

By comparison, ordinary inspected reads took a median 20 executor calls at 18 pages in the main run and 38 at 36 pages in the Luna-only prompt control. One unguarded data run correctly filed on its last turn but had no turns left to finish. Check external state before retrying a turn-limit failure.

The guard checks read completion, duplicate writes, a safe integer total and a nonempty reference string. It never sees the correct answer. It blocked one attempt using `page.amount` instead of `page.row.amount`. Luna corrected its code and filed once. This original guard lives in the fixture. The follow-up above tests framework validation with the fixture guard disabled. Both approaches still need application checks for well-typed but incorrect values.

### Decision routing and large inputs

- Use AxFlow for an isolated supported decision. With only `axGlobals.decisionModel`, the four extra AxAgent controls made zero Jev requests. Three completed through Luna and one asked for clarification. For an AxAgent decision, set `responderOptions: { ai: jev }`. All successful Jev calls requested `jev-latest`.
- Keep large fields in the runtime with `contextFields: ['records']` or use automatic promotion. The main medians were 4,108 and 5,492 input tokens. The two successful Luna inline runs each used over 74,000.
- Two more forced-inline reproductions also returned 400. The last captured `max_tokens_exceeded`. With automatic promotion still disabled, `responderOptions: { ai: jev, excludeFields: ['records'] }` reduced Jev's non-system input from 104,072 and 104,085 characters to 490 and 406. Both decisions passed. Luna still read the full input.
- The initial override probes passed 5/8. Two failures used all 256 Luna output tokens before a Jev request, and another was a clarification. In 12 follow-ups varying the primary model override or output cap, an explicit human-review question passed 6/6 and the vague request passed 5/6. A low cap alone did not consistently reproduce the failure.

### One prompt

These benchmark-only edits affected the distiller and executor templates with discovery disabled and no memory catalog. Each condition used Luna alone on two seeds at 0, 1, 18 and 36 pages.

| Prompt variation | Notice only | Ledger | Fixed executor characters |
|---|---:|---:|---:|
| Shipped default | 1/2 | 6/6 | 11,175 |
| Remove email example | 2/2 | 6/6 | 10,809 |
| Remove discovery and recall guidance | 0/2 | 6/6 | 10,426 |
| Remove both | 1/2 | 5/6 | 10,060 |

The combined cut lost a 36-page total. The small difference for the email example came entirely from clarifications on short notices. Test the example on semantic delegation tasks before cutting it. The [earlier scripted audit](agent-audit-2026-12-14.md) covers the research rationale and the identical request hashes for the retired detailed mode.

## Scope and reproduction

The working tree had pending changes on top of `c468a0a02`. Two seeds flip the label and vary data within a small set of synthetic tasks. The comparison uses one attempt per configuration with concurrent workers, cache reuse and a 300-second deadline per attempt. Multi-page runs allow page count plus six executor turns. Median timings are directional. The results cannot establish superiority on another task family or model size.

Run from the repository root with the project environment. Each invocation below incurs provider usage. The default live matrix has 40 attempts. Add `--shard=1/4` through `--shard=4/4` for separate processes. Add `--trace` only for local debugging of synthetic actor actions.

```sh
node --env-file=.env --import=tsx tools/agentbench/agent-audit.ts --live
node --env-file=.env --import=tsx tools/agentbench/agent-audit.ts --live --split-prompts
node --env-file=.env --import=tsx tools/agentbench/agent-audit.ts --live --guarded-data
```

Additional independent selectors are `--pilot`, `--diagnostics`, `--handoff`, `--global-route`, `--narrow`, `--inspect`, `--data-pages` and `--guided-data`. The two inline reproductions used `--shard=18/40`. The unchanged lean retry used `--shard=13/40`. Each line of live output describes one attempt. Count the `pass` field, retain errors and review the actual report checks. The saved measurements omit actor code and include request hashes, HTTP outcomes and provider-reported usage.
