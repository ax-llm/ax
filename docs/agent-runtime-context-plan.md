# AxAgent runtime context experiment

> Historical development notes from December 14. See the [follow-up audit](agent-schema-transfer-2026-12-14.md) for current results and commands. Mixed-provider runs now require `--with-jev`.

Completed on December 14, 2026. See the [results and decision](agent-runtime-context-2026-12-14.md). The public API and defaults are unchanged.

Can Luna reliably use a value returned by one tool in a later call if Ax shows the current workspace more clearly or repeats less history? Keep one executor prompt, the existing tool contracts and the distinction between `inspect` and `data`. Ax should never have to know which field advances a workflow.

## What prompted the experiment

The [last live audit](agent-read-recovery-2026-12-14.md) passed 12 of 16 model-reviewed sequences, 16 of 16 code-driven sequences and 8 of 8 short tasks. Three failed sequences still produced the right final answer. Grade the calls and their effects independently of the answer.

I replayed the recorded executor code for the four failed cases from the [comparison](evaluations/agent-handoff-2026-12-14.json) against the original synthetic tools. All 51 executor outputs through the first bad call in each case matched the recorded outputs. The table describes locally reconstructed inputs just before those calls. The distiller and summarizer were simulated, so these are estimates of prompt composition.

| Case | First bad turn | Checkpoint in replay | Action log characters | Repeated archive text |
| --- | ---: | --- | ---: | ---: |
| long5 | 6 | No | 10,678 | 78% |
| long9 | 15 | No | 16,805 | 64% |
| fresh1 | 18 | Yes | 17,316 | 61% |
| fresh9 | 12 | Yes | 6,808 | 58% |

The last column counts complete occurrences of a 12-character synthetic ID followed by a space, the word “obsolete” and a trailing space, divided by action log length. It excludes the rest of the prompt. This fixture deliberately includes large irrelevant strings.

All four displayed the new value in the latest result, the old value as a standalone variable, and only field names for the saved object. Tool documentation included the input signature and described the return fields. All four reported critical context pressure. Failures occurred before and after checkpoints. Compare against successful cases before assigning a cause.

## 1. Make the failure reproducible

Extend the [existing lifecycle audit](../tools/agentbench/lifecycle-audit.ts) and [continuation fixtures](../tools/agentbench/continuation-tasks.ts). Start with a failed and a successful sequence using the same tool. Capture the actual model-facing inputs for synthetic fixtures only. Measure each section separately, including the checkpoint, recent code, tool results and runtime inventory. Record whether the next required value and its source variable are visible. The fixture alone knows which value is correct.

Freeze the exact code and results for deterministic replay. Then let Luna choose the next action from identical starting states. Include cases where reusing the prior argument is correct after a transient failure, and cases where a new argument is required after success. A model that always chooses the newest string should fail this test.

## 2. Test two independent changes

| Variant | Live Runtime State | Action log |
| --- | --- | --- |
| A | Current | Current |
| B | Small field values | Current |
| C | Current | Remove proven duplicate results |
| D | Small field values | Remove proven duplicate results |

**B. Show useful values within the existing budget.** In the [worker preview](../src/ax/funcs/worker.runtime.ts) and [runtime formatter](../src/ax/agent/runtime.ts), show short primitives on plain objects and lengths or shapes for large values. Keep the existing eight-entry and 1,200-character limits. Reserve room for variable names before spending space on detail. Make omissions explicit. Describe the inventory accurately as a bounded preview in the [field description](../src/ax/agent/agentInternal/signatureBuilders.ts). Treat displayed content as data. Avoid exposing previously hidden runtime-only values, invoking getters or custom serialization, or traversing entire collections. Start with already observed tool results. Fall back to keys when the origin or visibility is uncertain.

**C. Show one copy of each result.** In [observation rendering](../src/ax/agent/agentInternal/turnObservations.ts), check where the same result appears as both the tool observation and the interpreter output. The existing duplicate check compares formatted text. Test whether independent truncation defeats it. Suppress a second copy only when its origin is established. Preserve explicit logs, projections, errors, warnings, receipts and distinct calls with identical values. Leave dependency tracking, snapshots and checkpoint rules alone.

If older results still dominate, run a separate follow-up on compacting older successful outputs while keeping required code. Include a case where the only important evidence is in an earlier result. Do not combine that change with C.

## 3. Check transfer and cost

1. Run deterministic regressions for failed assignments, overwritten variables, pause and resume, wide objects, cycles, getters, field order, hidden values, mixed log output and tight budgets. Check the actual prompt after compaction. Compare all 280 scripted outcomes with the baseline, including expected stops.
2. Pilot A–D on the same 16 model-reviewed cases per variant. Alternate variant order. Hold the executor, responder routing, streaming, tool policies, failures and turn limits fixed per pair. Use real Luna for execution and real Jev on the same assigned Boolean responses. Record provider versions and distinguish provider errors from task failures.
3. Compare the simplest promising variant with a fresh baseline on held-out inputs. Run two paired rounds of 40 cases per version. Each round covers 16 model-reviewed reads, 8 code-driven reads, 8 short tasks including clarification and read-only requests, and 8 other workflows such as job polling and cross-tool revision updates. Vary field names, object order, payload size and whether the return shape is declared. Keep at least one long case with little irrelevant text.

## 4. Decide what to keep

The primary outcome is the proportion of tasks with the correct call sequence, effects and answer. Report paired wins, losses and ties by family. Also count stale arguments, missing or duplicate writes, turn limits, unnecessary inspections, summary calls, input tokens and elapsed time per task.

Prefer the smallest change that improves strict completion on fresh cases across both rounds without harming controls. A tie can justify a simpler implementation with a repeatable token saving. Reject any new unintended writes, hidden-data disclosure or lost required evidence. If results are mixed, keep the current behavior and report the uncertainty. A pilot alone cannot establish a win.

Before shipping, remove experiment switches, update the agent documentation, mirror portable behavior in AxIR, run the affected fixtures across all five generated targets and verify prompt synchronization. No public preview knobs, cursor detection, extra model calls or automatic retries.
