# ToolSandbox adapter

This adapter runs the unmodified evaluator and execution environment from [Apple ToolSandbox](https://github.com/apple-aiml-research/ToolSandbox/tree/c8571d7854316d2e1c5f288e59fe1e34e53f6dd1). It is pinned to commit `c8571d7854316d2e1c5f288e59fe1e34e53f6dd1` (`tool_sandbox==0.0.1`). The bridge checks the imported checkout's revision and rejects tracked upstream modifications.

The installed development environment is Python 3.11.18 on macOS arm64. `requirements.lock` records all resolved dependencies; the benchmark source is installed separately from the pinned checkout. No production Ax dependency is added.

## Setup and offline checks

From the repository root:

```sh
bash tools/agentbench/toolsandbox/setup.sh
/tmp/ax-heldout/toolsandbox/venv/bin/python -m pytest -q tools/agentbench/toolsandbox/test_bridge.py
npm run tsx tools/agentbench/toolsandbox/dev-smoke.ts
```

Setup uses `/tmp/ax-heldout/toolsandbox` by default, separate from the AppWorld environment. Override `AX_TOOLSANDBOX_ENV` and `AX_TOOLSANDBOX_PYTHON` if needed. It installs the frozen dependency set, constructs a metadata-only scenario catalog, and runs the Python checks. Catalog construction can take several minutes. The scripted TypeScript smoke uses the public README `cellular_off` example and the predeclared development task `turn_on_cellular_low_battery_mode`, with fake terminating user responses. It makes zero model requests and is wiring validation rather than model-quality evidence.

For a live Luna development check, run `node --env-file=.env --import=tsx tools/agentbench/toolsandbox/dev-smoke.ts --live`. It uses the same fixed terminating user on those two scenarios. Inspect the reported evaluator metrics even when the process exits successfully. This check can spend API credits and does not estimate held-out performance.

The adapter module exports `createAdapter`. Its options are `python`, `catalog`, `worldTime`, and `timezone`. The default catalog is `/tmp/ax-heldout/toolsandbox/catalog.json`. The JSONL bridge supports `start`, `tool`, `agent_message`, `user_response`, `evaluate`, and `close` using the shared `{id,method,params}` / `{id,result|error}` protocol.

## Frozen study boundaries

* **Local-only scope:** the catalog identifies every exposed tool implemented by upstream `rapid_api_search_tools`. A scenario is eligible only if none are exposed, including distractors. No `RAPID_API_KEY` is available. All 1032 upstream variants are cataloged; 515 variants representing 95 base scenarios are locally eligible. Network-dependent and network-distractor cases are explicitly outside this study, not replaced after outcomes.
* **Held-out selection:** the upstream repository provides named scenarios, not an official train/test split. Catalog generation exports only IDs, categories, generator module, base scenario, conservative identifier-derived domain family, exposed tool names, external dependencies, and message cap. It never exports prompts, expected values, milestones, or minefields. The study selector must exclude the entire development domain and augmentation siblings, predeclare seeds and selected tasks, and avoid inspecting held-out task-wise traces or outcomes.
* **World clock:** the Python world is fixed at `2026-11-14T20:00:00Z`, corresponding to noon in `America/Los_Angeles`. This covers fixture construction and tool execution. Real model deadlines and accounting run in the separate JavaScript process. No extra clock hints enter actor prompts.
* **Tool concurrency:** the shared runner must use concurrency 1 for both arms. Upstream checks permutations of parallel native calls; asynchronous host callbacks cannot reliably reconstruct those generation-level batches. This study compares faithful sequential calls and does not measure native parallel batch performance.
* **Augmentation:** the selected scenario is constructed with its upstream generator, tool similarity ranking, distractor set, and augmentation flags. Its seeded tool-order shuffle is applied directly per episode instead of relying on the RNG state after constructing every upstream variant. The reconstructed tool set must exactly match the frozen catalog. This is a documented ordering adaptation, identical across arms.
* **User simulation:** the host provides a fixed independent GPT-6.1 Sol simulator for every actor model and arm, with a separate request cap and usage accounting. The bridge uses upstream `OpenAIAPIUser.to_openai_messages`, role visibility, private prompt/few-shot history, and allowed tools. Only the next user utterance reaches the actor. Only the simulated user can call `end_conversation`; actor tool schemas exclude it. The upstream user tool/response flow is retained, without the old upstream model aliases or SDK client.
* **Tool observations:** calls go through upstream `ExecutionEnvironment.respond`, preserving database snapshots, tool traces, Python exceptions, tool-name scrambling, and the official message cap. Both arms receive the same `{content,isError}` envelope containing the original Python representation. A private transport flag updates the session's `isTerminal()` predicate after each call, so the shared runner stops at the official cap before another model request. This flag never enters actor context. Evaluation seals subsequent actions and caches its result. No evaluator result enters model context.

## Scoring

`evaluate` returns `{metrics,details}` after execution ends. `details` is the unmodified upstream `EvaluationResult`, kept private. Numeric aggregate metrics include canonical `similarity`, `milestoneSimilarity`, `minefieldSimilarity`, and `turnCount`. The **primary outcome is mean canonical similarity**. Any nonzero minefield similarity nullifies canonical similarity, exactly as upstream specifies; upstream guardrail constraints penalize collateral state changes.

The `success` boolean means strictly `similarity == 1`, and must be labeled **exact full-score rate**. It is not a new semantic success judge. Upstream includes soft ROUGE comparisons of assistant utterances, so a correct paraphrase can receive slightly less than 1. `conversationEnded` currently means either the simulator terminated or the official message cap was reached, matching the upstream play-loop stop condition.

Official implementation references: [scenario loop](https://github.com/apple-aiml-research/ToolSandbox/blob/c8571d7854316d2e1c5f288e59fe1e34e53f6dd1/tool_sandbox/common/scenario.py), [user role conversion](https://github.com/apple-aiml-research/ToolSandbox/blob/c8571d7854316d2e1c5f288e59fe1e34e53f6dd1/tool_sandbox/roles/openai_api_user.py), [execution environment](https://github.com/apple-aiml-research/ToolSandbox/blob/c8571d7854316d2e1c5f288e59fe1e34e53f6dd1/tool_sandbox/roles/execution_environment.py), and [evaluator](https://github.com/apple-aiml-research/ToolSandbox/blob/c8571d7854316d2e1c5f288e59fe1e34e53f6dd1/tool_sandbox/common/evaluation.py).
