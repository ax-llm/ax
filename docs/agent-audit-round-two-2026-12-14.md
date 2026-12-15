# AxAgent second audit · 14 December 2026

> Historical development notes from December 14. See the [follow-up audit](agent-schema-transfer-2026-12-14.md) for current results and commands. Mixed-provider runs now require `--with-jev`.

[Continuation fixes and new live results](agent-continuation-2026-12-14.md) cover interrupted writes, blocked retry loops and two additional long tasks.

**Resuming improved. Long tasks still need work.** The default system completed 48 of 56 cases after the changes, up from 46. Both runs returned the right Boolean 50 times. Scoring the actions revealed a difference that answer accuracy missed.

Keep the single default prompt and checkpointed context for now. For deterministic multi-page reads, the strongest result came from putting traversal in JavaScript and checking the final write. Keep decisions about write permissions and retries in the application.

[All 172 live attempts](evaluations/agent-lifecycle-2026-12-14.json) · [Test runner](../tools/agentbench/lifecycle-audit.ts) · [First audit](agent-audit-2026-12-14.md) · [Earlier context comparison](agent-live-2026-12-14.md)

## Same tasks before and after

Each row has two inputs with opposite answers, two execution modes, and two responder settings. Luna ran the actors. The responder used either Luna or a pinned Jev service. Each run had to produce the right answer, take the prescribed actions with valid arguments, reach the expected external state, and use the expected providers. We counted incomplete runs and errors as failures.

| Task | Before | Rerun | What the test checked |
|---|---:|---:|---|
| Tool discovery and ticket routing | 8/8 | 8/8 | Read the current issue, ignore older ones and route once |
| Delegation | 8/8 | 8/8 | A child looked up the correct case once |
| Memory and skills | 8/8 | 8/8 | Use both private values in one write |
| Semantic subquery | 8/8 | 8/8 | Classify a note and record the right category |
| Pause and resume | 5/8 | 8/8 | Open once, request approval, restore JSON into a fresh instance and submit once |
| Follow 16 route signs | 5/8 | 5/8 | Traverse in order and submit the correct subset of stamps |
| Schedule across 14 updates | 4/8 | 3/8 | Retry one temporary read failure and reserve the latest eligible slot |
| **Total** | **46/56** | **48/56** | **Six cases improved and four regressed** |

The input count is small. The same two seeds were repeated across conditions, and model behavior varied between runs. The 2-case gain does not establish a general accuracy improvement. The semantic baseline detected a subquery in emitted code. The rerun required one actual generation on the subquery execution path. The 56-case rerun followed the continuation fixes. Later child-evaluation and recursive-provider changes were tested separately.

- In the first pass, three resumed runs skipped submission. Two still gave the correct answer. A separate diagnostic repeat passed 7/8 before the clarification history change. In its failure, the saved reference and new approval were both visible. Luna treated a submit call in an untaken branch as a completed write. The rerun showed the reference in the restored executor prompt and exactly one submission in all eight cases.
- On the rerun, ordinary and streaming calls each passed 24/28. Luna-only passed 23/28 and Luna with Jev passed 25/28. The baseline had the opposite ordering, 24/28 and 22/28. The responder comparison gives no clear winner. Two pinned attempts in each pass stopped before reaching the responder.
- Four rerun failures hit the turn cap. Two of those had already invoked a write. Four more returned an answer despite an incomplete or invalid sequence. Two of those answers matched the expected Boolean. A retry should first check the external state or a durable receipt.
- In a separate test, 8/8 distiller subqueries used the designated second Luna client and recorded the correct category. Four also used Jev for the final answer. This checks service selection. The cross-provider model-key test uses controlled services.

## What helped on long tasks

These experiments used the same seeds, discovery settings, write contracts and turn limits. Each row adds one change. The first row is the long subset of the rerun. The other rows are separate attempts.

| Read strategy | Route | Schedule | Completed | Model requests | Luna input tokens |
|---|---:|---:|---:|---:|---:|
| Inspect each result on the next turn | 5/8 | 3/8 | 8/16 | 431 | 2,294,843 |
| Mark predictable reads as `resultPolicy: 'data'` | 6/8 | 3/8 | 9/16 | 250 | 979,054 |
| Also ask for an awaited loop, small accumulator, completeness check and receipt | 8/8 | 5/8 | 13/16 | 127 | 358,919 |

The last row used **84% fewer Luna input tokens** than the first. Counts include cached input and failed attempts. Request counts include Jev. Token counts are not a price estimate. The loop instruction combined several practices, so the experiment cannot tell which part helped most. The instruction was specific to these tasks. No second public prompt mode was added.

All three guided failures stopped at the injected error after eight valid reads. A thrown data-tool error still triggers the inspection boundary. In a separate eight-case scheduling test the host retried only the known transient read once, with the same cursor. **7/8 passed**. The failure occurred before the retry point. No writes were retried. This supports handling known, safe retries in the tool. It does not justify retrying arbitrary failures.

## Changes verified in TypeScript

| Problem reproduced | Change |
|---|---|
| One idle stop interrupted six consecutive requests | The coordinator owns a single cancellation signal. An idle stop applies once. A running stop cancels the current call. |
| Two simultaneous calls lost runtime evidence | An overlapping run or state replacement on the same agent fails immediately. Use separate instances for concurrent conversations. Iterator close, errors and execution denial release the instance. |
| Clearing or replacing state left old distiller history in prompts | Both stages reset when installing the canonical snapshot. |
| A distiller clarification returned state on the error but left the agent empty or stale | The agent and the error expose the same continuation in both execution modes. Paused history records actual tool names and error status. |
| An optimizer example could read the previous example or overwrite an existing conversation | Evaluations detach and restore both actors, including discovery and skills. A delegated AxAgent retains context within one example and restores its outside conversation after each call. External databases and arbitrary tool closures still need fixture isolation. |
| Evaluation skipped the global agent execution check | Evaluation enters the same execution scope as normal calls. Denial occurs before model dispatch. |
| Distillation ignored the recursive service and a different service inherited the parent's model key | Both stages honor `recursionOptions`. A distinct service gets its own generation defaults plus explicit overrides. Both stages share one subquery limit per run. |

[Run boundary tests](../src/ax/agent/agent.lifecycle.test.ts) and [distiller continuation tests](../src/ax/agent/agent.distillerClarification.test.ts) use controlled model responses and the real JavaScript worker. The library suite passed 4,374 tests with one skipped. The earlier scripted suite passed 272 normal checks and eight intentional turn-limit checks. The workspace package build, targeted TypeScript check and [AxIR backlog](AXIR_BACKLOG.md) validation passed. The portable implementations still need the recorded AxIR work.

## Independent development checks

The ToolSandbox adapter passed nine Python checks and two scripted scenarios. Both live attempts at each development task fell short of the adapter's exact similarity requirement. All four had zero minefield similarity.

| Development scenario | Initial similarity | With environment notes |
|---|---:|---:|
| Turn cellular off | 0.950 | 0.950 |
| Turn cellular on while low battery mode is active | 0.869 | 0.204 |

The first low-battery run attempted the change, checked battery mode, changed it and attempted cellular again. The second stopped after checking battery mode. A fixed user ended the conversation after the first reply, so these checks cannot assess multi-turn recovery. The development scenarios were reused and no held-out scores were collected. There is no basis here to predict larger-model performance.

## Evidence and reproduction

The working tree was based on `c468a0a02` with pre-existing changes. The evidence file retains 168 synthetic live attempts with per-request provider, model, status, streaming and available usage, plus four ToolSandbox attempts with model IDs and grading metrics. Synthetic runs recorded 1,928 responses from `gpt-6-luna` and 77 from `jev-1.14.0`, all HTTP 200. One baseline Luna response lacked input usage. ToolSandbox added 20 Luna responses. The JSON excludes credentials, prompts and generated code.

Run each command from the repository root. The live commands use project credentials and spend API credits. Each synthetic command accepts `--shard=1/4` through `--shard=4/4` in separate processes. Save each JSONL stream separately. The runner reports failures as rows, so count `pass` values even when the process exits successfully.

```sh
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --data-reads
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --guided-reads
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --retry-reads
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --distill
node --env-file=.env --import=tsx tools/agentbench/toolsandbox/dev-smoke.ts --live
```

The baseline and diagnostic runs are historical measurements. Running these commands now exercises the current implementation. The two highest-priority follow-ups are new unseen tasks with host-verified write receipts and longer tests with repeated interruptions, cancellation during outstanding operations and independent user turns.
