# RLM feedback on current Ax main

On November 17, 2026, both implementations ran the same three stages with GPT-6 Luna. The control used Ax main at [5706a70](https://github.com/ax-llm/ax/commit/5706a70d2270b68bced7d3946dede3753bcba099). The candidate applied the local observation and recovery changes to that commit in an isolated checkout. Both inherited the new 12,000-character ceiling, checkpointed history, cut-off reply retries, and instructions for preserving the user's request. The earlier DeepSeek comparison froze an older core and explicitly set 3,000 characters with full history. [Earlier study](agent-feedback-flash-heldout-2026-11-16.md)

## Fresh task check

A fixed hash selected four AppWorld tasks from four new families, two normal and two challenge. The four ToolSandbox tasks were unused exact variants from four distinct non-device domains. The earlier study had already exhausted the locally available ToolSandbox families. The selector excluded task IDs found in 60 prior local study manifests and the current development tasks. Selection used catalog metadata and preceded any calls on these eight cases. Each implementation got one attempt per task. AppWorld counts complete tasks. ToolSandbox reports mean official similarity on a 0–1 scale.

| Suite | Current main | With feedback changes | Tasks improved / tied / worse | Mean actor requests |
|---|---:|---:|---:|---:|
| AppWorld | 2/4 | 3/4 | 1 / 3 / 0 | 47.0 → 34.8 |
| ToolSandbox | 0.733 | 0.741 | 2 / 2 / 0 | 17.8 → 12.0 |

Across the eight fresh pairs, three improved and five tied on their primary score. The AppWorld gain amounts to one additional completed task. Mean requests fell from 47.0 to 34.8 on AppWorld, but known actor tokens rose from 190,343 to 235,666 and mean time before grading rose from 133s to 156s. Two control attempts exhausted their request budget. On ToolSandbox, known actor tokens fell from 47,859 to 38,599 and mean time fell from 65s to 50s. Both arms passed all AppWorld preservation checks, and both averaged 0.25 on ToolSandbox's minefield metric. All 16 fresh episodes received valid grades and all actor usage was reported.

Four paired tasks per suite give only a directional check. Each AppWorld task changes the success rate by 25 percentage points. The benchmark measures the feedback changes together, including discovery, paused-program replay and execution recovery.

## Reproduced behavior

In a scripted three-stage run, the executor first submitted code that read a route, sent a parcel east, and ended the task. We varied the tool's response between west and north. Main sent east in the first turn both times. The candidate blocked that write, showed the returned route to a new executor turn, and sent exactly once to the returned destination in each case. This tests the runtime's guarantee even when the first program guesses the next action.

This pass also corrected two ways evidence could disappear inside the configured output limit. Batch results previously received equal space, so a short response could leave space unused while a longer response lost its routing instruction. The renderer now shares that space among the remaining responses. Its bounded size check also counted extra punctuation for nested containers, which caused an exactly fitting 20-row JSON array to lose its middle 15 rows. The regressions failed on yesterday's frozen candidate. They pass on the combined checkout alongside tests for discovery, deterministic batching, cut-off retries, and detached errors. A further test covers a batch result echoed as indented JSON so it consumes the output budget once.

## Development checks

Two previously used AppWorld tasks and two previously used ToolSandbox device tasks were run once per implementation. A first pass preceded the final duplicate-output correction. The second pass tested the same frozen candidate used for the fresh check. Both are retained.

First pass

| Suite | Current main | With feedback changes | Tasks improved / tied / worse | Mean actor requests |
|---|---:|---:|---:|---:|
| AppWorld | 0/2 | 2/2 | 2 / 0 / 0 | 57.5 → 29.0 |
| ToolSandbox | 0.853 | 0.941 | 1 / 0 / 1 | 11.5 → 11.0 |

Final pass

| Suite | Current main | With feedback changes | Tasks improved / tied / worse | Mean actor requests |
|---|---:|---:|---:|---:|
| AppWorld | 1/2 | 2/2 | 1 / 1 / 0 | 58.0 → 18.5 |
| ToolSandbox | 0.898 | 0.911 | 1 / 0 / 1 | 10.0 → 9.0 |

## Run conditions and artifacts

Both implementations used identical benchmark code, lazy discovery, disabled relevance ranking and direct response, a 64-request actor budget, 8,192 output tokens per request, 256 business calls, and a 600-second actor time limit. The common driver omitted the older explicit history and display overrides so the agent used the current defaults. ToolSandbox retained its existing user simulator. Matching task and environment seeds controlled the starting worlds. Model sampling was unseeded. The raw run directories contain the manifests, source fingerprints, request traces and grades. Timing includes local concurrency and provider load.

DeepSeek Flash returned HTTP 402 on the first request in all eight scheduled development episodes. There were zero actor responses and zero business calls. A Gemini Flash Lite availability probe also returned HTTP 402. The performance numbers above come from Luna. The final combined checkout passed 916 agent and JavaScript runtime tests, TypeScript type checking, and the generated prompt check. All scored runs used frozen sources and matched paired tool catalog fingerprints. [Aggregate metrics](evaluations/agent-feedback-luna-recheck-2026-11-17.json)
