# flow() Workflows

Use `flow()` to compose typed programs into a multi-step workflow the application owns: explicit nodes, explicit state, deterministic branching, loops, and parallel execution.

```{{fence}}
{{flowCode}}
```

Each node is a typed program built from a signature. The flow graph determines what runs next. In TypeScript, independent steps run in parallel automatically when their state reads and writes do not conflict.

Python, Go, Java, C++, and Rust execute independent nodes concurrently when their clients and programs provide owned workers. Custom implementations without that capability use a serial group and report the fallback in execution traces. Each node retains its own conversation and pending tools; successful results merge in plan order.

## What It Does

`flow()` builds a workflow from typed nodes and mappings. Node results land in application-owned state, an execution planner groups independent steps for parallel execution, and the final mapping selects the public result.

```mermaid
flowchart LR
  A["Typed nodes"] --> B["Flow graph"]
  C["Application state"] --> B
  B --> D["Execution plan"]
  D --> E["Parallel groups"]
  E --> F["Node programs"]
  F --> C
  C --> G["Returns mapping"]
  G --> H["Typed result"]
```

## Judgments as programming primitives

Start with the line of code you want to write. If it needs to know whether a
customer is blocked, give that question a name and a return type.

> “there will be more types, and they will map into programming primitives.”
>
> — Diogo Almeida, TypeSafe AI co-founder, [Latent Space, 58:21](https://latent.space/p/jev/)

Almeida describes three ways to use a model's answer in ordinary code.

| What the program needs | Ax output | How code uses it |
| --- | --- | --- |
| Does the customer report being blocked? | `blocked:boolean` | Test a condition with `if`. |
| What is the ticket about? | `topic:class "checkout, delivery, returns"` | Select a handler with `switch`. |
| How relevant is a search result? | `relevance:score "Unrelated, Partial, Direct"` | Sort results or apply a cutoff on the rubric. |

> “Jev makes judgments, code makes decisions.”
>
> — Allie Laabs, TypeSafe, [Don’t Call It a Decision Model](https://typesafe.ai/blog/dont-call-it-a-decision-model)

Suppose a customer writes “I click Pay and nothing happens.” The model can
interpret that report. Your checkout system already knows how many payments
failed in the last five minutes. Keep that count in code.

## Automatic decision routing (TypeScript)

Imagine sorting requests into replacement, packaging and clarification.
A specialist can pick the label. Your main model can then write the reply.
Keep these in separate steps so AxFlow can choose a model for each one.
[Switch the specialist on and off](/building-blocks/decisions/#demo) to
see how this differs from helping an agent choose tools.

In the [ticket example](https://github.com/ax-llm/ax/blob/main/src/examples/typescript/flows/decision-routing.ts),
the triage node asks for `blocked:boolean(evidence, threshold 0.9)` and a
topic. Ax keeps the probability and sets `blocked.value` when it reaches
0.9. The application computes `escalate = blocked.value && failuresIn5m >= 5`.
With the same model response of 0.94, four failures stay in the normal queue
and five trigger escalation. Both cutoffs are illustrative. Test them on your
own tickets.

Configure `flow({ decisionModel })` with a TypeSafe/Jev, OpenAI Decisions or
Gemini Decisions service and pass the writer to `forward()`. Ax routes triage
by its output types. Only routine tickets reach the writer. The flow returns `{ escalate: true }`
on escalation and omits the optional `reply`. The payment count stays out of
both model prompts.

Use `sig.isDecisionModelCompatible()` to check all outputs or
`sig.getOutputFields().map(axIsDecisionModelField)` to inspect each one.
Required scalar booleans, classes and rubric scores qualify with or without
evidence. Jev can also locate boxes in images. Ax checks provider limits
before dispatch. An optional, array, nested or freeform output keeps the
whole node on the writer. Tool calls and explicit node selections retain
their configured service.

Set `axGlobals.decisionModel` for all flows, override it on a flow or a
single run, or pass `decisionModel: false` to opt out. Run the example with
`npm run example -- ts flows/decision-routing`.

## Set a contract for callers

Declare which fields the flow accepts and returns. Ax checks those fields
before calling a model and before returning the answer. Explicit bindings
connect a node's inputs to named values in the workflow.

The Python, Go, Java, C++, and Rust sequential flow examples show the public
signature, field bindings, and completed run report. Their Flow APIs also
support ordered list execution, terminal streaming, and policy replay.

## Plan and inspect a run (TypeScript)

Declare `flow({ signature: 'ticket:string, failuresIn5m:number -> escalate:boolean, reply?:string' })` to give callers one contract even as the implementation changes. Ax checks inputs, outputs and cached results. Tool schemas expose public inputs. If a failure count must come from a trusted service, bind it in your application before letting a model invoke the operation.

Use `.executeFields('triage', { ticket: 'ticket' })` for a direct mapping. In a callback, `{ reads: ['ticket'] }` declares **every** field the mapper reads. After a branch merges, use `draftResult?.reply` because the draft may have been skipped.

| Question | Where to look |
| --- | --- |
| Which steps could run together? | `getExecutionPlan({ detail: true })` shows dependencies, groups, decision eligibility, guards and limits. Look for `unhandled` outcomes. |
| What ran on this ticket? | Pass `onProgress` to `forward()` for path, branch, skip and completion events. The actual provider depends on the request. |
| What did it cost? | `onRun` receives the run ID, status, events, duration and usage. Apply your own provider prices to the usage. A whole-flow cache hit has no new model calls. |

[Run the ticket example](/typescript/examples/flows/#typescript-decision-routing) and look for a skipped `root/draft` on escalation. For incremental output, put `.returnsNode('reply')` immediately after executing the final generator. With a single sample, `streamingForward()` can then forward its deltas. An arbitrary `.returns(...)` projection yields the completed result once. Progress events are separate from the answer.

For a variable number of documents, `.executeEach()` limits concurrent calls and returns results in input order. Give each item a unique, opaque ID because it appears in progress paths. Pass an `abortSignal` to `forward()` to cancel pending work.

{{flowRuntimeExample}}

## Follow a list through a flow

Suppose a customer sends three documents. You want to check each one and show
the answers in the same order as the attachments. Give each document a short,
opaque ID. A name or email address would appear in the progress log.

```mermaid
flowchart LR
  A["3 documents"] --> B{"Unique IDs?"}
  B -->|No| C["Stop before any model call"]
  B -->|Yes| D["Check A and B"]
  D --> E["Check C"]
  E --> F["Return A, B, C in order"]
  D -.-> G["Run report"]
  E -.-> G
```

With a concurrency limit of two, the first two checks can run together. Even
when B finishes first, A stays first in the result. The report tells you which
checks ran and how many tokens they used. It leaves the document text out.

In Python, Go, Java, C++ and Rust, paths start at each document. For a document
like `{"id": "A", "body": "Invoice"}`, bind the generator’s `text` input to
`body` and use `id` as the ID field. A step called `check` writes a list of
`{ id, output }` pairs to `checkResult`. Its progress paths include the item
ID, for example `root/items/A/check`.

| Task | Python, C++, Rust | Java | Go |
| --- | --- | --- | --- |
| Bind fields | `execute_fields` | `executeFields` | `ExecuteFields` |
| Check each document | `execute_each` | `executeEach` | `ExecuteEach` |
| Return the final generator's output | `returns_node` | `returnsNode` | `ReturnsNode` |
| Read the latest run report | `get_last_run_report` | `getLastRunReport` | `GetLastRunReport` |
| Record and replay a rule | `AxFlowPolicy` | `AxFlow.Policy` | `AxFlowPolicy` |

Set the flow's `signature` option (`with_signature` in Rust) to declare which
fields may cross its public boundary. Ax checks the inputs before looking in
the cache. It checks the result even when it came from the cache. A cache hit
has its own report with zero new model usage.

## Compare rules and models

[Change the checkout rule](/building-blocks/workflows/examples/#replay) on eight synthetic tickets. Raising the cutoff from 0.60 to 0.90 removes two false escalations and adds four reviews. Two of those reviews are real incidents in the sample. Count the delay and cost of that extra work before choosing a cutoff.

Run the [offline TypeScript example](https://github.com/ax-llm/ax/blob/main/src/examples/ax-flow-policy-replay.ts) from a repository checkout. It uses scripted provider responses and simulated prices.

```bash
node --import=tsx src/examples/ax-flow-policy-replay.ts
```

1. **Change only a rule.** Use `axFlowPolicy(version, decide)` with a pure synchronous function. Record only the evidence it needs with `rule.record(id, input)`. Call `newRule.replay(records)` to find changed IDs without model or tool calls. Coverage counts unchanged routes. The downstream outcome of a changed route is unknown.
2. **Change a model.** Fix the rule and use `axCompareFlowModels` with a path such as `root/triage`, named candidates and held-out examples. This runs the flow again. Replace external actions with test doubles. Pinned services take priority. Supply `score`, `price` and `accept` to reject unacceptable outcomes before ranking by cost per resolution and then p95 latency. The helper leaves the deployed flow unchanged.

## Search for an execution plan

In TypeScript, keep the typed workflow and let Ax test different ways to run it. Run `npm run tsx src/examples/ax-flow-execution.ts` for an offline demonstration, or try the [two-model search](/typescript/examples/flows/#search-for-an-execution-plan) with OpenAI. The second example makes real provider calls.

The [ticket routing demonstration](/building-blocks/workflows/examples/#execution) starts with a model that handles every request. A smaller model gets both long investigations wrong. Ax tests whether a rule based on ticket length can save tokens while still routing every ticket correctly. It checks that rule once on separate examples. An input outside the observed range uses the original model.

```typescript
const bindings = {
  revision: 'triage-v1',
  models: { small },
  features: ({ ticket }: { ticket: string }) => ({ length: ticket.length }),
};

const result = await optimize(triage, {
  ...bindings,
  ai: primary,
  replaySafe: true,
  examples,
  validationExamples,
  metric: (answer, row) => Number(answer.queue === row.expected?.queue),
  objective: 'tokens',
  constraints: { minQuality: 1, maxQualityRegression: 0 },
  budget: { maxEvaluations: 100 },
});

if (result.plan) {
  const selected = axApplyExecutionPlan(triage, result.plan, bindings);
  console.log(await selected.forward(primary, { ticket: 'Refund status' }));
}
```

Use separate, labeled `{ input, expected }` examples for search and validation. Replace external actions with fixtures before setting `replaySafe`. A single evaluation runs the program once and may invoke several models or tools. The budget includes baseline, validation and fallback attempts. The original program stays in place unless your application explicitly chooses a recommended plan.

| Developer choice | What Ax measures or preserves |
| --- | --- |
| `objective` | Minimize mean tokens, mean cost with a `price(report)` callback, or p95 latency with `'latency'`. Latency limits are evaluation criteria. Use an abort signal for a live deadline. |
| `paths` and `constraints.requiredPaths` | Limit which nodes can change and require named paths to complete on every case. A pinned service keeps its assignment. |
| `decisionModels` | Try named services on compatible generator outputs. Ax checks the actual request before sending it. |
| `rewrites` | Opt into `fuse` for a linear chain, `split` for a multi-output call, or `omitOptional` for selected optional inputs. Use a public signature, signature-defined generators, `executeFields` and `returnsNode`. Opaque callbacks stay in place. |
| `escalation` | Set `{ replaySafe: true, accept }` for repeatable work. If the predicate rejects a completed draft, Ax runs the original once. Guarded streaming buffers the draft so a rejected answer never reaches the user. |

Inspect `result.trials`, `result.training` and `result.validation` before deployment. Store `result.plan` as JSON and bind it to trusted services locally. Update `revision` when models, callback behavior, tools or guards change. Treat signature descriptions and routing metadata as application data.

### Save a plan in Python, Go, Java, C++ or Rust

Give Ax a workflow, two model choices, and examples with answers you can check.
Ax tries the choices within a budget and checks the best candidate on separate
examples. If it recommends a plan, save that plan as JSON. Pass it to a later
run with the same model names and workflow revision.

Run the invoice currency example in [Python](/python/examples/flows/#save-an-axflow-execution-plan),
[Go](/go/examples/flows/#save-an-axflow-execution-plan),
[Java](/java/examples/flows/#save-an-axflow-execution-plan),
[C++](/cpp/examples/flows/#save-an-axflow-execution-plan), or
[Rust](/rust/examples/flows/#save-an-axflow-execution-plan). It searches for a
model that gets the answers right with fewer tokens. When the search keeps
the original, the example runs the original workflow.

The example also gives a decision model one question to answer before a
saved plan returns an answer. It asks whether the currency matches the
invoice. A rejected draft stays out of the response stream. A repeatable
workflow can opt into a single retry on the original model, and Ax checks
that retry too.

### Apply the same search to an agent

The TypeScript agent runs its distiller, executor and responder through AxFlow for both `forward()` and `streamingForward()`. Streamed answers arrive from the responder. A direct answer marks the executor as skipped. Both modes support `onProgress` and `onRun`.

Start with `paths: ['root/distiller']` and score the final answer. A shorter context can drop the one fact the executor needs. Provide `createProgram` to construct a fresh agent with isolated tools, memory and sessions for each evaluation. The same search can try `root/executor` and `root/responder`. Use `agent.optimize()` to tune instructions.

The [account balance benchmark](/building-blocks/workflows/benchmark/) keeps the executor mandatory. This sketch assumes you provide the two model services, a fresh agent factory, the example sets, a grading function and a price calculator.

```typescript
const bindings = { revision: 'ledger-v1', models: { luna } }
const result = await optimize(ledgerAgent, {
  ...bindings,
  ai: astra,
  createProgram: createIsolatedLedgerAgent,
  replaySafe: true,
  examples, validationExamples,
  metric: gradeSettlement,
  objective: 'cost',
  price: costInUSD,
  constraints: {
    requiredPaths: ['root/executor'],
    minQuality: 1,
  },
  budget: { maxEvaluations: 20 },
})

// Inspect the result. Applying a plan leaves the original intact.
console.table(result.validation)
const candidate = result.plan
  ? axApplyExecutionPlan(ledgerAgent, result.plan, bindings)
  : ledgerAgent
```

For a stateless, read-only task, `specialize: { stateless: true }` and separate `specializationExamples` let Ax try a single generator with demonstrations from a recurring successful stage sequence. Supply an escalation predicate that can reject the shortcut and call the original agent. Keep the private `result.demos` separate from the plan and pass them back in the bindings. A task that must perform an action should keep that path required.

For context-heavy tasks, supply one `decisionModel` in the search bindings and `contextModes: ['rank', 'preload']`. The first strategy suggests relevant items. The second loads the chosen tool documentation, skills and memories. Leave `decisionOptions` unset on the agent to compare these candidates with manual discovery. Keep credentials and tool permissions in your application.

An agent with no declared context fields or distiller configuration can opt into `rewrites: { skipDistiller: { stateless: true } }`. Only use this for independent requests. Required stages and pinned models still apply. Restored sessions keep their distiller.

[Inspect the live ledger measurements](/building-blocks/workflows/benchmark/#plans) for an example of selecting stage models and comparing the result with decision-assisted preloading.

### Compare measured assignments in six languages

Give each assignment the same cases and record mean quality, mean tokens, p95 latency in milliseconds and optionally mean cost. Supply a minimum quality and an objective of `tokens`, `cost` or `latency`. The selector reports the winning candidate’s zero-based index, or −1 when the original wins or nothing qualifies. Compare the winner with the original on independent data before deployment.

| Language | Selection function |
| --- | --- |
| TypeScript | `axSelectExecution` |
| Python | `AxFlow.select_execution` |
| Go | `ax.SelectExecution` |
| Java | `AxFlow.selectExecution` |
| C++ | `AxFlow::select_execution` |
| Rust | `AxFlow::select_execution` |

Use paths from the run trace to assign models for a single call. In TypeScript, pass service objects in `nodeModels`, for example `{ nodeModels: { 'root/triage': small } }`. Python, Go, Java, C++ and Rust accept model names or configured router keys instead, for example `{ "nodeModels": { "root/triage": "fast" } }`. Use `nodeDecisionModels` for decision-compatible flow nodes. An explicit model assignment takes priority over automatic decision routing. Keep any fixed model or service on the step itself.

Python, Go, Java, C++ and Rust also search and save plans, try supported graph rewrites, and bind named model choices. Use the execution-plan example above for each language’s API.

### Try a shorter run for a read-only agent

If a three-stage agent often answers the same kind of question, Ax can try
teaching one generator to answer it in one model call. Give Ax a separate
set of teacher examples. It runs the full agent on them and uses examples
from the most common successful run. Ax recommends the shorter run only if
it meets your quality target and improves your chosen metric on fresh
validation examples. If the shorter answer fails your guard, Ax uses the
full agent for that request.

In Python, Go, Java, C++ and Rust, use the agent’s execution flow with
`createProgram`, `specializationExamples` and `specialize.stateless`.
Return a fresh agent execution flow from the factory for each evaluation.
Keep the returned `demos` with your local bindings. They stay out of the
saved plan and go into the specialist’s prompt. Use this only for read-only
tasks that can be answered from the supplied inputs.

The [Python invoice example](/python/examples/flows/#teach-an-agent-to-answer-in-one-model-call)
uses two teacher examples and checks the selected plan on a fresh invoice.

### Use a decision model before and after generation

A question about a code change might need a coding model. A long investigation might need a stronger reasoning model. To try this in TypeScript, add one `decisionModel` and a `routing` policy to the bindings passed to both `optimize` and `axApplyExecutionPlan`. Only named services are eligible. If no route clears the threshold or the top scores tie, the original model handles the request.

```typescript
const bindings = {
  revision: 'assistant-v1',
  decisionModel,
  models: { coding, reasoning },
  routing: {
    path: 'root/responder',
    query: ({ question }: { question: string }) => question,
    when: {
      coding: 'Does the request primarily require writing or debugging code?',
      reasoning: 'Does this require a multi-step mathematical argument?',
    },
    minProbability: 0.85,
  },
};
```

For extraction, verify each field against its source. The [invoice example](/typescript/examples/flows/#rerank-documents-and-verify-extracted-fields) ranks three documents with `axRerank`, then asks `axDecisionChecks` whether the draft has the right amount and currency. Correct digits alone would let a USD invoice pass against a CAD receipt.

The [Python decision example](/python/examples/flows/#rank-invoice-previews-and-check-the-result)
does the same work on three short previews. Go uses `DecisionChecks` and
`Rerank`. Java uses `Ax.decisionChecks` and `Ax.rerank`. Python, C++ and
Rust use `ax_decision_checks` and `ax_rerank`. Pass the fields the judge
needs as preview text. Keep record IDs and metadata in the candidate
objects so the judge only sees the previews and the query.

To require checks during execution, add `verification` to the bindings. Provide `evidence(input, output)` to select the text the service may see, `checks` with a question for each condition, and `onFailure: 'reject'` to block failed or refused checks. On a repeatable read-only task, `onFailure: 'escalate'` with `replaySafe: true` lets Ax try the original program once. The original must also pass. No draft is streamed before verification. Each decision contributes to measured usage and latency.

A model can flag suspected instruction overrides or unsupported claims. Keep permissions, schema validation and required approvals in application code. A probability is one signal for that policy.

## Decision routing in Python, Go, Java, C++ and Rust

Use a model name or a configured router key for `decisionModel`. For a router
alias, pass a descriptor such as `{"model":"triage","provider":"typesafe"}` to
check the provider's request constraints before dispatch. The alias must exist
on the client passed to the flow. Choose the main model separately with
`model`. A run overrides the flow default, and `false` disables routing.
Rust uses `with_decision_model` on the builder. The other packages accept
the setting in flow options. The branching flow example in each language
shows the classifier and writer using separate model selections.

A flow owns its cache entries. Reuse the same flow instance across calls for
cache hits. An explicit parallel group collects results in declaration order.
If a branch fails, the merge does not run.

## Async flow examples (TypeScript)

These runnable examples use the same `flow()` and `ax()` APIs with GPT-6 Astra:

- `flows/astra-parallel-tools`: independent background lookups whose results stay in separate node conversations until the join.
- `flows/astra-targeted-control`: instructions and reasoning updates applied only to a review node; the completed baseline is preserved.
- `flows/astra-cancel-pending`: a controller cancels two pending lookups, and the flow rejects instead of reporting completion.

Run one with `npm run example -- ts flows/astra-parallel-tools`. The examples require an OpenAI API key. The generated-language galleries contain controlled and concurrent Astra flow examples. Python, Go, Java, C++, and Rust run independent nodes concurrently when their clients and programs supply owned workers. Built-in providers, routers, and balancers support this automatically; custom implementations without the capability use a serial group and emit a `flow_parallel_fallback` trace. Full session acceptance remains tracked in the AxIR backlog.

## Core Call Shape

```text
wf = flow(options)
  .node(name, signature)
  .execute(name, stateToInputs)
  .returns(stateToOutput)
result = wf.forward(aiClient, inputs)
```

## Common Patterns

- Give every node a typed contract; auto-wiring and parallelism both come from field names and declared reads/writes.
- Use `class` decision outputs to branch; downstream nodes consume the decision as a plain `string`.
- Keep loops capped: feedback edges and while loops both take an explicit max.
- Expose a finished workflow as a tool with `toFunction()`, and tune the whole flow with the shared optimizer surface.

### Rich node contracts

Node signatures accept the full string grammar — constraint bags, class decisions, optional fields, and nested objects:

```text
triage: ticketText:string -> ticketClass:class "bug, billing, question", severityScore:number(min 1, max 5)
draft: ticketText:string, ticketClass:string, severityScore:number -> replyText:string(max 400)
audit: replyText:string -> approved:boolean, flaggedSpans:object{ spanText:string, reasonNote:string }[]
```

### Branch on a typed decision

Classify once, then feed the typed route into the responder. The checked-in example is provider-backed and runnable.

{{flowBranchExample}}

### Parallel fan-out and join

Independent research and audience nodes share the same input, so the planner runs them together before the join consumes both results.

{{flowParallelExample}}

### Draft, critique, revise

Each stage consumes named output from the previous stage, making the refinement order explicit and observable.

{{flowRefineExample}}

## Mermaid Source

A whole flow can be written as — or exported to — a mermaid flowchart. Node contracts travel in `%%ax` comment directives (any mermaid renderer ignores them), data auto-wires by field name to the nearest upstream producer, labeled edges out of a decision diamond become branches, and a back-edge is a capped loop.

Decision branch — a class diamond routes to per-branch responders, then re-joins:

```text
flowchart TD
  %%ax classify: requestText:string -> routeClass:class "support, sales"
  %%ax supportReply: requestText:string -> replyText:string(max 300)
  %%ax salesReply: requestText:string -> replyText:string(max 300)
  %%ax send: replyText:string -> deliveredReply:string

  classify{routeClass}
  classify -->|support| supportReply
  classify -->|sales| salesReply
  supportReply --> send
  salesReply --> send
```

Fan-out / fan-in — two perspectives feed a judge. Independent perspectives run in parallel. Generated runtimes use owned workers, with a traced serial fallback for custom clients or programs that cannot supply them:

```text
flowchart TD
  %%ax outline: topicText:string -> questionText:string
  %%ax proponent: questionText:string -> proArgument:string
  %%ax skeptic: questionText:string -> conArgument:string
  %%ax judge: proArgument:string, conArgument:string -> verdictSummary:string

  outline --> proponent & skeptic
  proponent & skeptic --> judge
```

### Guarded exits and retries

A labeled edge is a condition even when it is the only exit. Remove the label to run a step unconditionally. A boolean with evidence branches on its `value`. With `boolean(evidence, refusal return)`, add a `|refused|` edge for review. A skipped terminal contributes no fields.

In this example, `max 2` means **two attempts total**, including the first draft. A second request to revise takes the `exhausted` exit. Only approval reaches `finalize`. Without an exhaustion handler the rejected draft still cannot take the approval edge.

```text
flowchart TD
  %%ax draft: ticketText:string, prior?:string, note?:string -> replyText:string(max 400)
  %%ax review: replyText:string -> verdict:class "approve, revise", reviewNote?:string
  %%ax finalize: replyText:string, reviewNote?:string -> finalMessage:string

  %%ax handoff: replyText:string -> reviewSummary:string
  draft --> review{verdict}
  review -->|approve| finalize
  review -->|revise, max 2| draft
  review -->|exhausted| handoff
```

In TypeScript, pass the diagram as `flow(diagram, { carry: { draft: { prior: 'draft.replyText', note: 'review.reviewNote' } } })`. Python, Java, C++, Go and Rust accept the same carry mapping in their Mermaid bindings. The first draft omits those optional inputs. The next receives the previous draft and any review note. The handoff produces a summary. Your application controls delivery.

### More diagrams

Three-way branch and re-join — triage routes to one of three handlers before delivery:

```text
flowchart TD
  %%ax triage: ticketText:string -> ticketClass:class "bug, billing, question"
  %%ax bugHandler: ticketText:string -> replyText:string(max 300)
  %%ax billingHandler: ticketText:string -> replyText:string(max 300)
  %%ax questionHandler: ticketText:string -> replyText:string(max 300)
  %%ax send: replyText:string -> deliveredReply:string

  triage{ticketClass}
  triage -->|bug| bugHandler
  triage -->|billing| billingHandler
  triage -->|question| questionHandler
  bugHandler --> send
  billingHandler --> send
  questionHandler --> send
```

Judge panel — three independent drafts fan out, then converge on one verdict:

```text
flowchart TD
  %%ax outline: topicText:string -> outlineText:string
  %%ax draftA: outlineText:string -> draftAText:string
  %%ax draftB: outlineText:string -> draftBText:string
  %%ax draftC: outlineText:string -> draftCText:string
  %%ax judge: draftAText:string, draftBText:string, draftCText:string -> verdictText:string

  outline --> draftA & draftB & draftC
  draftA & draftB & draftC --> judge
```

Escalation ladder — a quality gate either sends the first answer or falls back to level two:

```text
flowchart TD
  %%ax l1Answer: ticketText:string -> answerText:string
  %%ax qualityGate: answerText:string -> verdict:class "pass, escalate"
  %%ax l2Answer: ticketText:string -> answerText:string
  %%ax send: answerText:string -> deliveredAnswer:string

  l1Answer --> qualityGate{verdict}
  qualityGate -->|pass| send
  qualityGate -->|escalate| l2Answer --> send
```

Itinerary planner — rich contracts stay attached to a simple linear graph:

```text
flowchart TD
  %%ax parse: requestText:string -> destinationName:string, stayWindow:dateRange, travelerCount:number(min 1, max 12), budgetUsd?:number(min 0)
  %%ax plan: destinationName:string, stayWindow:dateRange, travelerCount:number, budgetUsd?:number -> itineraryItems:object{ dayNumber:number(min 1), activityText:string }[]
  %%ax price: itineraryItems:object{ dayNumber:number, activityText:string }[], travelerCount:number -> estimatedTotalUsd:number(min 0), bookingNotes?:string(max 300)

  parse --> plan --> price
```

Fan-out with capped revision — two sections join, with at most one more assembly attempt after review:

```text
flowchart TD
  %%ax outline: briefText:string -> outlineText:string
  %%ax sectionA: outlineText:string -> sectionAText:string
  %%ax sectionB: outlineText:string -> sectionBText:string
  %%ax assemble: sectionAText:string, sectionBText:string -> articleText:string
  %%ax review: articleText:string -> verdict:class "approve, revise", reviewNote?:string
  %%ax publish: articleText:string, reviewNote?:string -> publishedArticle:string

  outline --> sectionA & sectionB
  sectionA & sectionB --> assemble --> review{verdict}
  review -->|approve| publish
  review -->|revise, max 2| assemble
```

In TypeScript, `flow(diagram)` compiles a diagram and `String(wf)` renders the graph. Use `wf.toString({ direction: 'LR' })` for a horizontal layout. Keep host callbacks and carry bindings alongside the diagram and supply them again when loading it.

## Production Notes

Keep node contracts small and name fields by domain — auto-wiring and the execution plan both key off field names. Cap every loop. Trace flows like any program: node order, mappings, model calls, and tool activity all land in the shared telemetry surface. For work the model should plan itself, use `agent()`; keep `flow()` for orchestration the application must own.

See [flow() API]({{langRoot}}/api/flow/), [s() Signatures]({{langRoot}}/subsystems/s/), and [Optimization]({{langRoot}}/concepts/optimization/).
