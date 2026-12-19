# Ax stage factorial and feedback fixes — 2026-11-15

The useful improvement is better feedback and state preservation; removing stages is a workload-dependent speed trade-off. The fixes raised Flash Lite's ToolSandbox similarity from 58.54 to 77.29 while reducing mean execution time by 44.3% and actor tokens by 62.8%. They did not enable Flash Lite to solve AppWorld: every configuration scored 0/24. These results do not support a claim of better performance across the board.

The full patched pipeline had the highest observed Hydrogen AppWorld success, 19/24, versus 15/24 without the responder, 14/24 without the distiller and 16/24 with a single loop. Most of that difference appeared on challenge tasks. A single loop was 14.6–25.5% faster on average across the four benchmark/model groups, but did not consistently preserve quality or save tokens. Neither two-stage configuration provided a consistent compromise.

Recommendation: retain the three generic correctness fixes and leave the production architecture default unchanged. A shorter loop is a promising efficiency option for some workflows, but this experiment does not establish a reliable rule for choosing it automatically. Stage instructions and handoffs matter together; these results neither prove that three prompts are intrinsically necessary nor show that native tool calling is better, since all four stage configurations use the same code interface.

Completed 340 of 340 scheduled held-out episodes. AppWorld uses canonical binary task success; ToolSandbox uses canonical continuous similarity. Full-score rates, repeat reliability, failures and all resource measurements are retained in the [aggregate artifact](evaluations/agent-stage-factorial-heldout-2026-11-15.json).

The old control uses the prior experiment’s frozen core. The other four configurations share the same patched core. Code execution, discovery, tool catalogs, result policies, observation boundaries, output bounds and budgets are identical across those four configurations.

Task quality. Models are Gemini 3.5 Flash Lite and Gemini 4 Hydrogen. AppWorld cells show successful episodes; ToolSandbox cells show similarity on a 0–100 scale, not the percentage of tasks fully solved:

| Configuration | Flash Lite / AppWorld | Hydrogen / AppWorld | Flash Lite / ToolSandbox | Hydrogen / ToolSandbox |
| --- | --- | --- | --- | --- |
| Old three-stage control | 0/24 | 18/24 | 58.54 | 93.36 |
| Fixed three-stage | 0/24 | 19/24 | 77.29 | 93.04 |
| Distiller + executor | 0/24 | 15/24 | 74.07 | 93.28 |
| Executor + responder | 0/24 | 14/24 | 64.98 | 93.56 |
| Single code loop | 0/24 | 16/24 | 83.16 | 92.58 |

Mean execution time in seconds, including environment setup and visible dialogue, before settlement and grading (`actorFinishedMs`):

| Configuration | Flash Lite / AppWorld | Hydrogen / AppWorld | Flash Lite / ToolSandbox | Hydrogen / ToolSandbox |
| --- | --- | --- | --- | --- |
| Old three-stage control | 63.5 | 157.4 | 25.3 | 42.0 |
| Fixed three-stage | 59.9 | 180.9 | 14.1 | 29.7 |
| Distiller + executor | 65.3 | 158.6 | 14.2 | 30.6 |
| Executor + responder | 56.9 | 153.1 | 12.8 | 24.4 |
| Single code loop | 51.2 | 148.2 | 11.2 | 22.1 |

Mean known actor tokens per episode, in thousands, including all stages and helpers:

| Configuration | Flash Lite / AppWorld | Hydrogen / AppWorld | Flash Lite / ToolSandbox | Hydrogen / ToolSandbox |
| --- | --- | --- | --- | --- |
| Old three-stage control | 473.7 | 589.4 | 44.9 | 26.4 |
| Fixed three-stage | 505.2 | 572.4 | 16.7 | 22.4 |
| Distiller + executor | 475.9 | 595.8 | 16.9 | 23.1 |
| Executor + responder | 511.5 | 555.5 | 12.8 | 16.5 |
| Single code loop | 435.5 | 573.6 | 13.6 | 17.0 |

Paired quality differences in points on a 0–100 scale, with descriptive 95% bootstrap intervals. Repetitions are averaged within each family before resampling; these are exploratory intervals without multiplicity correction.

| Contrast | Flash Lite / AppWorld | Hydrogen / AppWorld | Flash Lite / ToolSandbox | Hydrogen / ToolSandbox |
| --- | --- | --- | --- | --- |
| Fixed full pipeline minus old control | +0.00 [+0.00, +0.00] | +4.17 [+0.00, +12.50] | +18.76 [+0.17, +44.38] | -0.32 [-1.30, +0.63] |
| Remove distiller from fixed pipeline | +0.00 [+0.00, +0.00] | -20.83 [-41.67, -4.17] | -12.32 [-35.87, +7.84] | +0.52 [-0.12, +1.34] |
| Remove responder from fixed pipeline | +0.00 [+0.00, +0.00] | -16.67 [-37.50, +0.00] | -3.23 [-29.70, +19.51] | +0.24 [-1.07, +1.77] |
| Single loop minus fixed full pipeline | +0.00 [+0.00, +0.00] | -12.50 [-25.00, +0.00] | +5.87 [-2.08, +19.60] | -0.46 [-2.45, +1.61] |
| Distiller on minus off, averaged over responder | +0.00 [+0.00, +0.00] | +8.33 [-2.08, +18.75] | +1.61 [-6.04, +10.58] | +0.09 [-0.73, +1.22] |
| Responder on minus off, averaged over distiller | +0.00 [+0.00, +0.00] | +4.17 [-4.17, +12.50] | -7.48 [-16.13, -0.24] | +0.37 [-1.15, +1.89] |
| Distiller × responder interaction | +0.00 [+0.00, +0.00] | +25.00 [+4.17, +50.00] | +21.41 [-7.73, +61.05] | -1.22 [-2.63, -0.15] |

The distiller main effect averages its contribution with and without a responder. The responder main effect averages its contribution with and without a distiller. The interaction measures how much those contributions depend on each other. The aggregate artifact also contains paired time/token intervals, complete-grade sensitivity and ToolSandbox domain sensitivity.

The clearest stage-removal quality warning is Hydrogen AppWorld: removing the distiller lowered success by 20.83 points, with a descriptive interval of −41.67 to −4.17. The positive 25-point interaction suggests the two stages help each other in these implementations; their contributions are not simply additive. This is exploratory evidence from 12 families, not a universal architectural law.

Hydrogen AppWorld success by split:

| Configuration | Normal | Challenge |
| --- | --- | --- |
| Old three-stage control | 12/12 | 6/12 |
| Fixed three-stage | 12/12 | 7/12 |
| Distiller + executor | 12/12 | 3/12 |
| Executor + responder | 11/12 | 3/12 |
| Single code loop | 12/12 | 4/12 |

On ToolSandbox, the fixed full pipeline's improvement for Flash Lite is partial progress: its exact full-score rate remained 3/10. Distiller + executor and executor + responder each fully solved 2/10; the single loop fully solved 3/10. Hydrogen fully solved 4/10 in every configuration. For the Flash Lite patch contrast, resampling the four domains instead of five families gives an interval of 0.00 to +31.26 points, so the large observed gain still needs broader confirmation. The Hydrogen patch contrast was −0.32 points, with an interval spanning zero, and mean execution time fell 29.3%; that time interval also spans zero.

Removing the distiller on Hydrogen ToolSandbox reduced mean execution time from 29.7 to 24.4 seconds and actor tokens by 26.4%, with a +0.52-point quality difference whose interval spans zero. This makes it an efficiency candidate for that workload, while its AppWorld regression prevents a general recommendation. Removing only the responder did not reduce mean ToolSandbox execution time for either model.

All 340 episodes received usable canonical grades. There were no worker, environment, provider, simulator, grading or cleanup failures and no unknown usage or unresolved model requests. Agent failures were retained and graded. They occurred only on AppWorld:

| Configuration | Flash Lite budget exhaustions | Hydrogen budget exhaustions | Hydrogen agent errors |
| --- | --- | --- | --- |
| Old three-stage control | 19 | 6 | 0 |
| Fixed three-stage | 16 | 5 | 0 |
| Distiller + executor | 10 | 6 | 2 |
| Executor + responder | 15 | 7 | 0 |
| Single code loop | 11 | 7 | 1 |

Fewer exhausted budgets did not translate into Flash Lite AppWorld success. The aggregate results do not diagnose the remaining cause, and no held-out failure traces were inspected. A change to the shared execution/observation interface remains a development-task investigation; it is not justified to call the small-model issue solved.

The patch corrects three generic behaviors: failed discovery no longer claims invented functions were loaded; bounded structured previews preserve readable values and share unused space with nested data; distiller clarification saves runtime bindings before closing the shared session. Preview sizing also stops before traversing a complete large array. Each core bug has a regression that fails against the old core. The combined held-out patch contrast does not identify the contribution of each fix separately.

Selection excluded every family used in either earlier study or development, including ToolSandbox paraphrase, dialogue and augmentation siblings. AppWorld contributes six normal and six challenge families. Only five unused local ToolSandbox families remained, and all five are included: three single-tool, one multiple-tool and one insufficient-information family, using two base, two distractor and one scrambled variant. The selection has no separate multiple-user-turn category; remaining eligibility overlapped another selected normalized family. Each task has two attempts on each actor model, using environment seeds 301 and 302; model sampling is not seeded. External-service tasks requiring unavailable credentials are excluded.

The task interface is `task, notes -> answer:string`. These benchmarks emphasize tool workflows and environment state; they do not establish performance on long-document analysis, software engineering, multimodal work or complex typed output schemas. Both actor models are from one provider family. Five ToolSandbox families provide limited evidence; a zero difference or a narrow interval on a floor-scoring group is not evidence of equivalence.

All five configurations ran through one deterministic shuffled queue with four isolated workers. Limits were 64 actor requests, 8,192 output tokens/request, 256 business calls, 600 seconds, 24 dialogue rounds and 32 separately metered simulator requests. Runtime observations were bounded at 3,000 characters and final evidence at 50,000 characters, with full trajectory replay, discovery enabled, relevance ranking disabled and direct response disabled. ToolSandbox used GPT-6.1 Sol as its separate user simulator and a fixed clock. Canonical environment termination can end a run before a responder call.

Development-only diagnosis and offline checks preceded sealing. Eight discovery-probe episodes and 72 stage-development/smoke episodes are retained separately. No held-out instructions, trajectories, individual outcomes, simulator goals or evaluator details were inspected to tune the patch or prompts. The [predeclared protocol](../tools/agentbench/factorial/PROTOCOL.md) and analysis code define the contrasts and failure treatment.

Validation passed: the broad regression run (8,617 tests), shared-session/clarification checks (797 tests), final bounded-preview and stage checks (42 tests), three statistics tests, TypeScript and formatting checks, website and API documentation checks, AxIR package/backlog checks and generated examples. These test runs overlap and their counts should not be added. The new regressions verify discovery recovery across unrelated tool domains, a fresh model turn before dependent work, readable bounded nested observations, bounded traversal of large arrays, and clarification state retained across continuation. Existing stage tests verify that deterministic work remains batchable. The portable changes are covered by two AxIR backlog entries; this work does not claim that generated language implementations have been ported.

Implementation and regression links: [stage configurations](../tools/agentbench/orchestration/arms.ts), [stage parity tests](../tools/agentbench/orchestration/arms.test.ts), [discovery recovery](../src/ax/agent/agent.discoveryRecovery.test.ts), [observation previews](../src/ax/agent/agent.observationPreview.test.ts), [clarification continuation](../src/ax/agent/agent.distillerClarification.test.ts), and [paired analysis](../tools/agentbench/factorial/aggregate.py). All changes remain local; no production default was changed.

Integrity: 68 complete matched five-arm sets; 0 missing episodes; 0 worker failures; source unchanged: True. Control-audit violations: `{"actorRequestCap": 0, "businessCallCap": 0, "catalogMismatch": 0, "missingCatalogFingerprint": 0, "nativeFunctionExposure": 0, "outputTokenCap": 0, "simulatorRequestCap": 0, "unexpectedStage": 0}`.

Manifest SHA-256: `aa174557b717776d93a444d28e98f3ceee74ba0b476fe37a98a15b7843960387`. Old-core source SHA-256: `5d9c6e75c4801d555e2249310c451dea62094bb487d31d1170a679ea96d10328`. Fixed-core source SHA-256: `2fba24de5c22aae7cea1b5799df557d33fe0f3e90c10a22057bbc7da27e5053d`. Full source archives and private trajectories remain under `/tmp/ax-heldout/factorial-v1/`; archive hashes are in the aggregate artifact.
