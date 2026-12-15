# AxAgent audit · 14 December 2026

> Historical development notes from December 14. See the [follow-up audit](agent-schema-transfer-2026-12-14.md) for current results and commands. Mixed-provider runs now require `--with-jev`.

[Live Luna and Jev follow-up](agent-live-2026-12-14.md) covers the successful retry, the JavaScript inspection fix, and the measured effect of context policies, prompt changes and report validation. The measurements below use scripted provider responses.

## Follow-up after the TypeScript fixes

AxAgent now uses one default actor prompt. Remove the obsolete `promptLevel` property from TypeScript configurations. The prompt experiments remain private to the benchmark.

[Regression measurements](evaluations/agent-audit-fixes-2026-12-14.json) cover 248 scripted cases after retiring the 72 redundant detailed-mode cases. All 240 normal and diagnostic cases produced the correct fixture state and label. The eight intentionally under-budgeted runs stopped at eight reads with `AxAgentTurnLimitError`, zero writes and zero responder calls. Treat this as an incomplete run and check the saved state and external effects before retrying. The distiller can still pass partial context to the executor.

- No source probe labeled archive text as user intent. Changing a filler word from “item” to “user” left adaptive peak executor input unchanged at 12,844 characters. Task instructions stay in the original inputs and host guidance.
- Unrelated successful turns no longer resolve failures in replay, playbook feedback or evaluation. Matching retries use the recorded tool name and arguments, or the same completed local code.
- All four pinned-provider override probes sent `jev-latest` through the scripted adapter. Separate tests exercise forward, streaming and optimizer evaluation with the Typesafe adapter and simulated HTTP responses.
- The first live attempt failed DNS resolution for both provider hosts. The subsequent live rerun is tracked separately above.

The original audit below records the baseline before these changes.

## Evidence and limits

The TypeScript working tree had substantial pending changes on top of c468a0a02. [Raw measurements](evaluations/agent-audit-2026-12-14.json) contain 320 scripted runs followed by 32 prompt comparisons, 338 distinct configurations in total. Both provider hosts failed DNS resolution during that initial attempt.

The script drives real AxAgent code execution, context rendering, compaction, tool effects and provider serialization. It supplies correct programs, canned summaries and a substring classifier. It measures the information and overhead a model would encounter. It cannot establish reasoning accuracy, actual token bills, latency or whether a model would choose a good program. Character counts sum fixed instructions and non-system text across calls including summaries, before cache discounts. They exclude schema overhead. The two seeds flip the correct label and vary ledger values. They are variants of one task.

## Original defects

1. **Tool output becomes user intent.** In six of six source probes using checkpointed, adaptive or lean, an archive's “id blue-binders” appeared under “User constraints and preferences”. In [contextManager.ts](../src/ax/agent/contextManager.ts) the deterministic checkpoint extracts keywords from code and output. Only user-originated text should populate this section. Keep identifiers as attributed evidence. Separately, changing “item” to “user” in otherwise identical log filler raised adaptive peak executor input from 12,850 to 20,900 characters and dropped summary calls from eight to zero. Replace keyword-based retention with explicit provenance and dependencies.
2. **Unrelated success hides a failure.** Both adaptive and lean called a failed price lookup resolved after a successful print of 2 + 2, on both seeds. Error pruning checks the next turn's error flag. Require evidence of a retry or equivalent recovery. Otherwise retain a compact unresolved entry. Test a real retry alongside the unrelated success.
3. **Pinned Jev inherits primary options.** With responderOptions.ai set to Typesafe, passing model at forward time serialized gpt-6-luna to Jev twice. Passing modelConfig.maxTokens failed local validation twice. A standalone AxFlow generator used jev-latest in all four controls. [AxFlow](../src/ax/flow/flow.ts) cleans primary settings for automatically routed AxGen nodes. [AxAgent](../src/ax/agent/agentInternal/pipelineForward.ts) uses stage wrappers and a separate streaming path. Scope provider settings to their service in both paths, preserving explicit stage overrides, cancellation and usage callbacks. Only non-streaming was probed here.
4. **Turn exhaustion can look successful.** With the default cap, all eight 18-page attempts stopped after eight reads without filing. Four nevertheless returned the expected Boolean by coincidence. Grade the write, read order and answer together. Expose budget exhaustion as a distinct incomplete outcome before synthesizing a normal answer. Keep a bounded limit.
5. **Prompt verbosity is inert here.** All 72 default/detailed pairs produced identical request hashes. The RLM builders pass promptLevel but the shipped actor templates never branch on it. The two modes exercised the same prompt.

Global decision routing alone did not switch the agent's Boolean responder. This follows the AxGen-only routing check and is distinct from the pinned-provider bug. For an already isolated notice, the direct flow took one Jev request versus a distiller and a responder. For a ledger, keep Luna responsible for code and evidence selection. Route only a compatible final decision with sufficient evidence. Never silently redirect generative actor stages.

## Short and long runs

Direct response on an isolated notice took two calls and 9,378 characters versus three and 21,664 with the shortcut disabled. A one-page ledger required three executor turns to read, file and finish. The 18- and 36-page runs required 20 and 38 executor turns, with the budget explicitly raised. The final page reveals which early reference to file, plus a late adjustment. The runtime retained the original records even when replay was compacted.

| Balanced policy | 18 pages, chars | Summary calls | 36 pages, chars | Summary calls |
|---|---:|---:|---:|---:|
| Full | 833,046 | 0 | 2,630,526 | 0 |
| Checkpointed | 503,191 | 10 | 1,280,494 | 28 |
| Adaptive | 484,172 | 8 | 1,274,525 | 26 |
| Lean | 526,456 | 15 | 1,314,073 | 33 |

Adaptive's advantage over checkpointed shrank to 0.5% at 36 pages. At 18 pages adaptive expanded used 422,699 characters and one summary versus compact's 529,325 and 15 summaries. Small observations matter too. At 150 characters of archive per page, checkpointed exceeded full replay by 9.9%. Test a minimum incremental saving before re-summarizing, with observation masking as a cheap control.

| Checkpointed prompt | Direct | One page | 18 pages | 36 pages |
|---|---:|---:|---:|---:|
| Default | 9,378 | 58,045 | 503,191 | 1,280,494 |
| Remove email example | 9,001 | 56,570 | 490,162 | 1,260,877 |
| Remove discovery/recall guidance | 9,208 | 55,628 | 482,709 | 1,246,530 |
| Remove both | 8,831 | 54,153 | 469,627 | 1,226,860 |

Discovery was disabled and no memory catalog was configured. Gate those instructions on actual capabilities. Keep the inspection, batching, exact field names and completion contracts in all variants. The combined cut saves 1,115 fixed characters per executor request and changes checkpoint timing, so aggregate savings include fewer summaries.

## Research interpretation

- [RLM](https://arxiv.org/abs/2512.24601) motivates runtime access and selective delegation. On a 1,400-row JSON input, explicit runtime access cost 9,474 characters, auto-promotion 11,973 and forced inline 216,621. A helper added a request for a label the responder already receives evidence to decide. Test helpers on genuinely semantic subtasks. This lookup cannot establish their value.
- CodeAct and context research motivate feedback and testing simple masking against summaries. Prior Luna results improved AppWorld from 11/32 to 19/32 with bundled feedback changes, but challenge tasks only moved from 7/16 to 8/16. ToolSandbox moved from 0.732 to 0.817 with uncertainty spanning zero. Compact replay tied at 10/16 on AppWorld despite 68% fewer checkpoints. Keep feedback. Measure quality separately from summary frequency.
- [PEEK](https://arxiv.org/abs/2605.19932) concerns reusable orientation and [ACE](https://arxiv.org/abs/2510.04618) concerns accumulating lessons. Neither is equivalent to within-run compaction. The fresh-world runs here do not evaluate either. Test cold versus warm maps across repeated queries, change a source between queries to catch stale answers, and compare frozen versus evolving playbooks on held-out families. Keep test answers out of learning data.
- Stage factorial found faster single loops with variable quality across models. Luna is a useful first screen. Verify the winning configuration on another model before generalizing.

## Reproduction

Run from the repository root. The first two commands use scripted transports. The last two need provider access and incur usage. The live pilot uses both providers. The split run uses Luna alone.

```sh
node --import=tsx tools/agentbench/agent-audit.ts
node --import=tsx tools/agentbench/agent-audit.ts --split-prompts
node --env-file=.env --import=tsx tools/agentbench/agent-audit.ts --live --pilot
node --env-file=.env --import=tsx tools/agentbench/agent-audit.ts --live --split-prompts
```

Drop --pilot for the full live policy and route comparison. Preserve all outcomes, including timeouts. Inspect validWorld, validAnswer, routeMatched and actual stages separately. The scripted checks now fail on unexpected errors, incorrect routing, evidence misattribution, false resolution or synthesis after exhaustion. Use --live --diagnostics for the cross-provider override cases. Before changing defaults repeat on unseen families with multiple attempts, tracking incorrect writes, unsupported answers, provider-reported cached and uncached tokens, p50/p95 latency and cost per fully correct task.
