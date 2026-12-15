# Standard Agents

The workhorse tier: real workflows with namespaced tools, specialist child agents, structured outputs, and clarification when the request is ambiguous. Same harness as [micro]({{langRoot}}/agents/micro/), more of it switched on.

## Tools, Namespaces, And Child Agents

Host functions are tools. Child agents are also callables. Both live in the `functions` list, and namespaces keep the call surface readable: `kb.findPolicy(...)`, `email.sendEmail(...)`, `team.writer(...)`.

{{agentToolsExample}}

Use a child agent when a specialist should have its own signature, tools, runtime, or identity. Pass parent fields explicitly, or use input update callbacks when many child calls need shared values.

{{< svg "agent-tree" "Agent tree" >}}

## Scaling The Tool Catalog

Small tool sets should stay flat — `functions: [findPolicy, writer, mcpClient]` — with every schema in the actor prompt. Flat inline tools are also the most reliable shape: the actor sees exact parameter names on every turn, which matters most on smaller models.

When the catalog grows past what belongs in one prompt, group tools into modules. A group has `namespace`, `title`, optional `description`, optional `selectionCriteria`, optional `alwaysInclude`, and `functions`. The actor sees module summaries first and calls `discover(...)` to load concrete schemas only when a module is actually needed.

{{agentDiscoveryExample}}

```mermaid
flowchart LR
  A[Module summaries] --> B{Actor needs details?}
  B -->|yes| C[discover module]
  C --> D[Function schemas enter prompt]
  D --> E[Call namespaced tool]
  B -->|no| F[Answer or inspect]
```

That is the trick behind very large Ax tool catalogs: the prompt carries the map, not every schema. This especially helps smaller models, which should not have to rank hundreds of function definitions in one prompt. An advisory relevance ranker flags the modules, skills, and memories most likely to matter for the current task, so the actor discovers the right module first. You usually don't set `functionDiscovery` yourself: `autoUpgrade` (ON by default) turns it on automatically once the inline tool docs get large. Set it explicitly to force the behavior either way.

The default ranker and smart-upgrade behavior are shared by the generated language packages as well as TypeScript; the Smart Defaults Agent in the [long-agent examples]({{langRoot}}/examples/long-agents/) is the copyable cross-language form.

Keep the top-level `functions` shape either flat or grouped — mixed plain functions and groups are rejected. In grouped mode, put `fn()` tools, MCP providers, and runtime providers inside groups; expose child agents with `childAgent.getFunction()`. MCP servers plug in as ordinary tools — see [MCP]({{langRoot}}/concepts/mcp/).

## Interpreting Results Before Acting

The TypeScript agent pauses after discovery so the next block is generated with the newly loaded instructions. Calling an undiscovered function loads its exact documentation and pauses before executing it.

TypeScript tools default to `resultPolicy: 'inspect'`: their results reach the next model turn before dependent tool calls or completion. Initialized runtime variables survive the pause, so the agent can continue from completed work. Mark a tool with `fn(...).resultPolicy('data')` only when its return contract permits deterministic chaining without interpreting new prose or caveats. Local computation and data-tool chains can share a turn. Native background tools already deliver results through their model tool loop.

Independent tool calls can use the runtime primitive `batch([{ name: 'namespace.function', args: { ... } }, ...])`. Every argument is supplied before dispatch. The runtime runs the calls with bounded concurrency and returns outcomes in input order: `{ name, status: 'fulfilled', value }` or `{ name, status: 'rejected', error }`. Successful siblings remain available after an ordinary tool error. Inspection results require a new model turn before dependent work; successful data-only batches may continue in the same turn. In discovery mode, all missing contracts are loaded before any batch member executes.

No particular `console.log(...)` call is required: tool observations are included automatically. Complete results are preserved when they fit the output budget; larger results remain in runtime variables for narrower inspection. With the `full` context preset, the fresh output budget stays constant as history grows. Paused submitted programs remain in raw agent state, while model-facing replay shows recorded calls, results and available binding names instead of an unexecuted program suffix. Code from before a pause is never replayed automatically. In `AxJSRuntime`, pending calls and their continuations remain part of the current execution, including when generated code forgets `await`. The wait is bounded by the execution timeout; late callbacks cannot start calls in a later execution.

With TypeScript's default `checkpointed` preset, the newest observation stays visible at its normal display limit. Large older paused results appear as excerpts, and the agent reuses its history summaries across turns. Full tool values remain available in the runtime.

The [TypeScript observation-boundary example](/typescript/examples/short-agents/observation-boundaries/) demonstrates result review with Gemini Flash-Lite and in-memory tools. The example uses the TypeScript tool and runtime contracts.

## Continue after a failed read

You define the tool contract. AxAgent can see inline tool documentation or discover a specific function to load its argument and return fields. Describe how to start, advance and stop. Here are two contracts for the same job.

| Tool | First request | Next request | Stop when |
| --- | --- | --- | --- |
| Meter readings | `startIndex: 0` | Add `page.changes.length` to the index | The index reaches `page.readingCount` |
| Freight manifest | `seal: "intake"` | Copy `page.routing.pass` into `seal` unchanged | `page.routing.complete` is true |

In the JavaScript runtime, a saved variable such as `page` can hold the full result while the model sees a preview. The agent can inspect a field on the next turn. A failed read can leave earlier changes in place. If the seventh read fails after six successes, keep the six results and retry only the seventh read when it is safe. With the default inspection policy, allow a turn to review each result. Use the data policy only if code can determine the next step entirely from the contract.

**A missing receipt needs a different check.** An order can succeed even if the caller times out. Look it up by request ID before considering another attempt. Enforce approval and duplicate prevention in the service that owns the order. A saved code block shows what was attempted. Only a receipt or a check against the service can confirm the effect.

In TypeScript, budget for discovery, reads, retries and completion. If the executor runs out of turns, catch `AxAgentTurnLimitError` and inspect `getState()` for available progress. Check the service for any writes. A turn limit is separate from a clarification request.

Test both a one-page job and a job long enough to cross a checkpoint. Record the arguments sent to each tool, count committed writes and verify the answer independently. A correct total can hide a repeated request.

## Preload context before the first turn

If an agent keeps spending its first turns looking up the same guide, account credit and ledger schema, try the [TypeScript context selection example](/typescript/examples/long-agents/context-selection/). Pass one decision service as `decisionOptions: { ai: selector }`. The selector can load a namespace index, individual function contracts, skill guides and memories before Luna starts. Loading docs never runs a tool. Luna can still discover anything missing.

This is opt-in. The service receives short task text, catalog descriptions and excerpts from static memories. AxAgent makes at most one selection request per run and counts it against `maxSubAgentCalls`. Later turns keep ordinary discovery and adaptive context management. On self-contained tasks the extra request can cost more time than it saves.

### Which decisions are worth a call?

| Task | Practical approach |
| --- | --- |
| Find a useful document | Search locally first. Score the shortlist against the question when exact words favor stale or unrelated matches. |
| Select tools or skills | Start with a single selection over a small catalog. For large catalogs, measure how often the correct tool survives namespace selection. |
| Check a generated answer | Give the judge the source and ask separate questions about missing fields and unsupported claims. Validate IDs, dates and totals in code. |
| Route or escalate | Map a small set of labels to services you allow. Measure unnecessary escalations as well as missed errors. |

These are application decisions. The automatic agent selector only preloads context. It never changes the generation model, grants permission to use a tool or approves a write. In our [Luna evaluation](https://github.com/ax-llm/ax/blob/main/docs/agent-enterprise-audit-2026-12-15.md), both services caught incorrect invoice fields. Neither reliably verified long sums.

## Choose who makes the decision

Start with one model. Compute totals in code and give the responder the original wording of any notice, including exceptions such as “unless already approved.” In TypeScript, set `responderOptions: { ai: jev }` to opt into Jev for a supported final signature such as `escalate:boolean`. If the decision authorizes an action, check it before the tool runs. The responder runs after the action.

The [TypeScript decision example](/typescript/examples/short-agents/decision-responder/) uses Luna alone by default. Pass `--with-jev` and set `TYPESAFE_API_KEY` to compare the same task with a Jev responder.

### Check a finished answer

The [TypeScript verification flow](/typescript/examples/flows/verified-routing/) checks the tool receipts before asking a model anything. If the evidence is complete, a reviewer reads the original notice without seeing the draft. On disagreement, the application can ask one approved specialist to read the same notice. Neither reviewer has tools. An unclear decision or unresolved disagreement goes to a person.

In [68 live Luna runs](https://github.com/ax-llm/ax/blob/main/docs/agent-verification-2026-12-15.md), three correct answers hid an invalid tool sequence. The receipt check caught all three. Both reviewers sometimes agreed with deliberately wrong answers, so keep permissions, totals and deadlines in application code.

## Clarification And Resume

Agents ask instead of guessing. When required information is genuinely missing, `forward()` and `streamingForward()` throw a structured clarification error; the host saves state, asks the user, restores, and resumes. Use clarification when the missing fact changes the action, side effect, recipient, policy, or output contract.

Use one agent instance per concurrent request. Wait for the run to finish before restoring saved state. Calling `stop()` cancels the active run. If the agent is idle, it cancels the next run before the first model request. In Go use `Stop()`. In Rust, obtain `agent.stop_token()` before starting the run so another thread can cancel it. Check for any completed writes before you resume.

## Chain-Of-Evidence Citations

Answers can be required to point at the evidence that grounds them. With `citations: true`, the responder gains an optional `evidenceCitations` output listing the evidence ids the answer relies on — the keys of the evidence object the actor curated, plus the ids of loaded memories. Citations are validated against the ids that actually exist; an invalid citation re-prompts the responder through the standard validation-retry loop, and runs without evidence skip validation entirely. Use `citations: { surface: 'hidden', onCitations }` to keep the result shape pristine and read citations from the callback.

Be precise about the guarantee: validation proves every citation points at evidence that exists — the model cannot claim support from a source it never collected. It does not verify that the answer's claims match the cited evidence's content; that judgment stays with you (or a judge you add). Citation granularity follows how the actor curates evidence: one big `notes` blob yields one coarse citation, while separate keys per fact yield precise ones. TypeScript and all five generated language packages share this validation behavior; observer callback spelling follows each language's API.

Lineage: Self-RAG (citation-aware generation) and Attributed QA (attribution as a measurable property) — see the [Research Map](/research/).

## The Knobs That Matter Here

| Option | What it does |
| --- | --- |
| `functions` | Flat tools/child agents, or grouped discovery modules |
| `functionDiscovery` | Module summaries + on-demand `discover(...)` for big catalogs (auto-enabled by `autoUpgrade` for large catalogs) |
| `autoUpgrade` | Smart defaults, ON: auto-enable discovery for big catalogs, keep oversized inputs runtime-only |
| `citations` | Opt-in: answers must cite the evidence ids they rely on, validated in-pipeline |
| `agentIdentity` | Name, description, and namespace when this agent is someone's child |
| `maxTurns` | Turn budget per actor stage in TypeScript (default 8) |

## When To Graduate

Bulky input fields, long runs, repeated questions over the same material, or cross-run memory all point at the [long-horizon tier]({{langRoot}}/agents/long-horizon/) — context fields, context policies, maps, memory, and skills.

Runnable code: [agent examples]({{langRoot}}/examples/short-agents/), [Tools]({{langRoot}}/concepts/tools/), and the [agent() API]({{langRoot}}/api/agent/).

Attached MCP clients stay available to an agent’s own stages. Child inheritance selects which clients cross the delegation boundary; `none` and an empty allowlist pass no parent clients. A child’s explicitly configured clients take precedence. Run cancellation reaches pending MCP tools in delegated children, and closed parent callbacks reject later invocations.

Imported MCP tools retain the run’s cancellation context. Built-in HTTP requests close when cancelled. A custom transport can implement the optional context-aware send method; an older transport may finish later, and its late result is discarded. Cancellation does not undo an external action.
