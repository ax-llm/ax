# General purpose agent harness research

Research and local evaluation dated 14 November 2026.

A general agent needs to observe new evidence before making dependent decisions, retain exact information it may need later, and use computation where it reduces work. Action format, context management, and orchestration should be evaluated separately. None of the papers below establishes that one fixed combination wins across models and tasks.

| Research | Mechanism and evidence | Implication for Ax |
| --- | --- | --- |
| [Recursive Language Models](https://arxiv.org/html/2512.24601v3) | Moves large input into an external REPL environment. The model inspects it through code, observes results, and can delegate semantic work to model subcalls. Results concern long-context workloads; decomposition and model capability matter. | Preserve interactive code and selective subcalls. A mandatory distiller/executor/responder pipeline is a separate design choice. |
| [CodeAct](https://arxiv.org/html/2402.01030v4) | Executes code over multiple turns, using environmental feedback and debugging. Its 2024 comparisons favor code on many tool tasks, with variation across models. Prompted JSON baselines are not equivalent to all current native function-calling implementations. | Include a single-loop code arm as well as a native-tool arm. Compare complete capabilities and feedback, not just output syntax. |
| [Context Language Models](https://arxiv.org/html/2609.37725v1) | Lets models edit their active context, mirrored as files. Context editing, learned context-management skills, weight training, and serving-cache changes are distinct experiments. Compute measures are not hosted API bills. | Context editing can coexist with either code or native tools. Treat the hosted-model technique separately from RL and cache-engine improvements. |
| [You don't need long context](https://arxiv.org/html/2611.05306v1) | Studies selective retrieval, threshold compaction, and per-action state compaction. Aggressive compaction is model dependent: Qwen3 Coder Next's SWE-bench accuracy falls from 53.0% to 3.6% at the tightest setting. Several headline savings use hypothetical context-optimized pricing; one GPT SWE setting instead raises nominal API cost from $167.68 to $203.12. | Test context policies under actual request/token accounting. Avoid imposing a small fixed context threshold on every model. Preserve retrievable exact evidence when summaries discard details. |
| [The Complexity Trap](https://arxiv.org/html/2508.21433v3) | Within software-agent evaluations, hiding older tool observations can compete with LLM summaries at substantially lower cost than retaining full history. The evidence is concentrated on software tasks. | Include simple observation masking before adding a model-based memory manager. |
| [HarnessDev](https://arxiv.org/html/2609.01437v1) | Evaluates generated harnesses on held-out tasks and fixed execution models. Improvements can be unstable and transfer only partly across tasks and models. | Freeze the harness before confirmation runs. Evaluate task-family and model transfer separately from development-set gains. |

CLM is particularly relevant to the context problem. Its [reference harness](https://github.com/facebookresearch/context-language-models/blob/main/clm/clm_harness/README.md) itself uses a native Bash tool: code execution and structured tool calling coexist. It pins authoritative initial messages, validates context changes, and exposes budget information. A bounded editable-notes experiment captures only part of this mechanism; it is not a reproduction of unrestricted live-context editing. The [suffix-cache implementation](https://github.com/facebookresearch/context-language-models/blob/main/suffix_cache_reuse/README.md) requires serving changes and cannot be reproduced by changing Ax prompts against an ordinary hosted API.

The local comparison uses four arms:

1. Current staged Ax, with normal discovery and context defaults.
2. A retained-history native function-calling loop.
3. The same native loop with a persistent JavaScript computation tool.
4. A single loop whose business actions run through code, with interpretation boundaries and explicit independent batching.

The staged arm compares a complete product configuration, including its prompts, stages, and result exposure. Native versus native-plus-code isolates adding computation more closely: both receive identical full business-result envelopes. The code-only arm also changes how results enter context, so its results cannot isolate the effect of action syntax alone. All arms use the same underlying tools, fixture seeds, model, configured request ceiling, output-token ceiling, tool-call ceiling, timeout, and bounded host-call concurrency. Semantic helper calls share the model-request budget. Ordinary tool failures return observable evidence. The original timeout and accounting limitations, and their corrections, are described below.

Eight local task families cover direct answers, pagination and arithmetic, conflicting policy evidence, conditional booking, error recovery, large-data aggregation, semantic triage with superseding revisions, and a forward-only update stream with a late report request. Judges inspect actual final state and action timing, including exactly-once writes and reading evidence before submission. Ground truth is not available to the model. Offline tests validate the judges and the evaluation adapters before live runs.

Context experiments hold the action arm fixed and compare full history, observation masking, rolling summaries, and bounded editable notes. Exact archived results must remain equally retrievable when comparing context policies. Summary/helper requests count toward the same budget; a run that never triggers compaction does not test compaction quality.

These fixtures screen mechanisms. They reuse a small set of language and world structures, even when seeds change IDs, ordering, values, and applicable updates. Repeated seeds are not independent task families, and this is not a published-benchmark reproduction. Report all attempts, per-family outcomes, requests, tokens, latency, and failures rather than selecting successful runs. Token totals are not dollar bills.

The next external evaluation should combine [AppWorld](https://github.com/stonybrooknlp/appworld), which validates application state and unintended changes, with [ToolSandbox](https://github.com/apple/ToolSandbox) or [tau2-bench](https://arxiv.org/html/2506.07982v1), which add dependencies and user coordination. That combination covers capabilities omitted by a software-only or search-only benchmark. Hold out task families and at least one model when selecting a default.

The design candidate is one adaptive decision loop with native tools, optional code, exact retrievable artifacts, bounded semantic delegation, and context reduction when needed. This is a hypothesis to test against the staged design, not a conclusion that RLM is flawed or that a new universal default is already justified.

The completed study contains **310 agent runs**, plus six direct provider-schema probes. [Machine-readable results](evaluations/agent-harness-2026-11-14.json) retain every comparison phase, configurations, outcomes, metrics, source hashes, and references to raw traces. Development smoke tests are separate from these counts.

| Phase | Runs | Purpose |
| --- | ---: | --- |
| Initial architecture matrix | 192 | Eight families, two seeds, four arms, three models |
| Complete code-arm rerun | 48 | Correct an ambiguous async tool contract across every task/model/seed |
| Context-policy matrix | 32 | One stream family, two seeds, two arms, four policies, two models |
| Hybrid contract checks | 6 | New-seed checks after documenting unwrapped saved-result values |
| Complete GPT native/hybrid rerun | 32 | Verify the confirmed Responses optional-argument fix across every task/seed |

The following table uses the complete corrected code rerun and complete corrected GPT native/hybrid rerun; other cells use the initial matrix. These are sequential development phases, not one immutable randomized trial. Original results remain in the artifact, including the initial code scores of 11/16, 16/16, and 15/16, and the provider-confounded GPT native/hybrid scores of 12/16 each.

| Model | Staged Ax | Native calls | Native plus code | Single code loop |
| --- | ---: | ---: | ---: | ---: |
| Gemini 3.5 Flash-Lite | 13/16 | 8/16 | 16/16 | 15/16 |
| Gemini 4 Hydrogen | 14/16 | 13/16 | 16/16 | 16/16 |
| GPT-6.1 Sol | 16/16 | 15/16 | 16/16 | 16/16 |

One Hydrogen staged failure is an infrastructure/deadline outlier: the report was written correctly, but the final response did not complete. It must not be interpreted as a reasoning failure or evidence of routine stage overhead.

The hybrid attained the highest observed reliability, with a substantial token tradeoff. Flash-Lite averaged 81,234 reported total tokens per hybrid case, versus 22,981 for staged Ax and 41,693 for the corrected code loop. The corrected code loop used fewer model requests than staged Ax on all three models: 5.56 versus 10.06, 3.88 versus 5.31, and 4.56 versus 6.50. These averages include failed runs. Token categories have different prices, and some original usage is missing, so these are not dollar-cost comparisons.

Failures exposed mechanisms more useful than a single aggregate score. Native loops made arithmetic errors without computation. Staged Flash-Lite exhausted its shared budget by classifying cases through many individual subqueries. The corrected code loop's remaining Flash-Lite failure submitted an incorrect classification twice before correcting it; the task required exactly one submission. A fresh model turn is necessary for some decisions but does not guarantee sound interpretation or timely verification.

The direct provider probe established a separate production bug. All three requests omitting `strict` were normalized to `strict: true`, with the optional cursor made required and an empty cursor generated. All three requests specifying `strict: false` retained optionality and generated `{}`. This matches [OpenAI's documented Responses behavior](https://developers.openai.com/api/docs/guides/function-calling#strict-mode). Ax now explicitly disables strict normalization for function tools while preserving their schemas; strict structured response formats are unchanged. The new provider tests cover nested optional fields and a complete pagination loop. Generated-language parity is recorded in the AxIR backlog.

The context comparison used a **24,000-character soft trigger**, ten stream pages, and seeds 301/302. It was not a fixed token window. Full and compacted conditions all had exact archive retrieval. Results were strongly model dependent:

| Model and action arm | Full history | Masking | Rolling summary | Editable notes |
| --- | ---: | ---: | ---: | ---: |
| Flash-Lite native | 0/2 | 0/2 | 0/2 | 0/2 |
| Flash-Lite hybrid | 1/2 | 0/2 | 1/2 | 0/2 |
| Hydrogen native | 2/2 | 1/2 | 0/2 | 2/2 |
| Hydrogen hybrid | 2/2 | 2/2 | 0/2 | 2/2 |

Hydrogen's editable notes retained success with 33.5% fewer reported tokens in the native arm and 28.1% fewer in the hybrid arm, compared with full history. Flash-Lite did not gain reliability. Rolling summaries introduced additional calls, lost state, or exhausted budgets. Trace audits verified tool/result pairing, byte-exact archive retrieval, and summary inputs drawn from observed evidence. Some hybrid failures involved confusion about unwrapped saved values, clarified afterward; these cells do not isolate context-policy effects perfectly. Two examples per condition are screening evidence, not a CLM reproduction or a general ranking.

The six later hybrid contract checks passed 5/6 on seed 401. They verify that the clarified contract is usable, not that documentation alone eliminates reasoning errors. All historical failures remain recorded.

Two original attempts exceeded the configured 300-second deadline, taking approximately 912 and 888 seconds. Their cause is unresolved; normal latency comparisons must not use those outliers as stage or action-format overhead. Original failure traces also contain at least ten missing usage records, including seven helper calls still pending when a run was recorded. The final evaluator races calls against cancellation, drains outstanding work within a bounded period, retains usage arriving during cleanup, and explicitly reports unknown usage and unsettled requests. It cannot enforce elapsed time while its process or event loop is suspended. All corrected code runs and the final GPT native/hybrid rerun report complete usage accounting.

The implementation includes 55 focused harness/fixture regression tests and two provider regressions. The complete library suite passes **4,232 tests with one skipped**; library/examples type checks, spelling, documentation generation, and website checks pass. The experimental driver is [agent-harness-eval.ts](../src/examples/agent-harness-eval.ts). It does not replace the production agent architecture.

To reproduce the architecture comparison against the final source, run from the repository root with provider keys in the normal environment:

```bash
EVAL_MODELS=google-gemini:gemini-3.5-flash-lite,google-gemini:gemini-4-hydrogen,openai:gpt-6.1-sol \
EVAL_ARMS=staged,native,hybrid,code EVAL_SEED_BASE=201 EVAL_REPEATS=2 \
EVAL_CONTEXT_MODES=full npm run tsx src/examples/agent-harness-eval.ts
```

The context comparison is separate:

```bash
EVAL_TASKS=streaming-state-reconciliation EVAL_ARMS=native,hybrid \
EVAL_CONTEXT_MODES=full,mask,rolling,editable EVAL_SEED_BASE=301 EVAL_REPEATS=2 \
EVAL_STREAM_PAGES=10 EVAL_CONTEXT_CHARS=24000 \
npm run tsx src/examples/agent-harness-eval.ts
```

The external follow-up is complete: [192 held-out AppWorld and ToolSandbox attempts](agent-harness-heldout-2026-11-14.md) compare the current staged agent with the native-plus-code loop under frozen budgets. The strongest repeated gain was larger-model efficiency; smaller-model ToolSandbox quality improved, while smaller-model AppWorld reliability remained poor. The study includes paired uncertainty estimates, collateral checks, and complete usage accounting. It supports further development of the loop, but does not establish a universal new default or isolate a context-policy improvement.
