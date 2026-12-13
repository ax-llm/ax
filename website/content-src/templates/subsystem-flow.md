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

In the [ticket example](https://github.com/ax-llm/ax/blob/main/src/examples/typescript/flows/decision-routing.ts),
the triage node asks for `blocked:boolean(evidence, threshold 0.9)` and a
topic. Ax keeps the probability and sets `blocked.value` when it reaches
0.9. The application computes `escalate = blocked.value && failuresIn5m >= 5`.
With the same model response of 0.94, four failures stay in the normal queue
and five trigger escalation. Both cutoffs are illustrative. Test them on your
own tickets.

Configure `flow({ decisionModel })` with a TypeSafe/Jev, OpenAI Decisions or
Gemini Decisions service and pass the writer to `forward()`. Ax routes triage
by its output types. A separate `reply:string` node goes to the writer.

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

Ticket triage, end to end — classify, draft, review with a capped revise loop, then send:

```text
flowchart TD
  %%ax triage: ticketText:string -> ticketClass:class "bug, billing, question", severityScore:number(min 1, max 5)
  %%ax draft: ticketText:string, ticketClass:string, severityScore:number -> replyText:string(max 400)
  %%ax review: replyText:string -> verdict:class "approve, revise", reviewNote?:string
  %%ax finalize: replyText:string, reviewNote?:string -> finalMessage:string

  triage[Triage ticket] --> draft --> review{verdict}
  review -->|approve| finalize
  review -->|revise, max 2| draft
```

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

Fan-out with capped revision — two sections join, then review can send the assembly back twice:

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

In TypeScript, passing the diagram to `flow()` compiles it into a runnable flow, and `String(wf)` renders any flow back to the same dialect — so `flow(String(wf))` round-trips (`wf.toString({ direction: 'LR' })` for render options). Because the signature grammar is text-complete, the diagram is the entire program — writable by hand, by an LLM, or exported from a design doc.

## Production Notes

Keep node contracts small and name fields by domain — auto-wiring and the execution plan both key off field names. Cap every loop. Trace flows like any program: node order, mappings, model calls, and tool activity all land in the shared telemetry surface. For work the model should plan itself, use `agent()`; keep `flow()` for orchestration the application must own.

See [flow() API]({{langRoot}}/api/flow/), [s() Signatures]({{langRoot}}/subsystems/s/), and [Optimization]({{langRoot}}/concepts/optimization/).
