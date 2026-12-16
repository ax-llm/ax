# How Ax Fits Together

Start with [one model call](/building-blocks/generation/). A customer sends a message and your program pulls out the order number. If that solves your problem, you’re done.

## The Map

| What you want to do | What to use |
| --- | --- |
| Choose the model that reads the message | [Models](/building-blocks/models/) |
| Decide which team should handle it | [Decisions](/building-blocks/decisions/) |
| Look up the order in your store | [MCP & Tools](/building-blocks/mcp/) |
| Follow your return policy step by step | [Workflows](/building-blocks/workflows/) |
| Let AI decide which warehouses to check | [Agents](/building-blocks/agents/) |
| Act when an item comes back in stock | [Events](/building-blocks/events/) |
| Catch broken promises before launch | [Evaluation](/building-blocks/evaluation/) |
| Reuse feedback on future orders | [Playbooks](/building-blocks/playbooks/) |
| Test better instructions or teach a specialist model | [Optimization](/building-blocks/optimization/) or [Training](/building-blocks/training/) |
| Find slow calls and track usage | [Observability & Control](/building-blocks/observability/) |
| Understand how Ax supports six languages | [AxIR](/building-blocks/axir/) |

## s() — One Signature

A signature is the compact contract at the center of Ax. The same string is parsed at runtime and, in TypeScript, at the type level. Ax turns it into the prompt fields, output schema, validators, and host-language types used by the rest of the program.

```mermaid
flowchart LR
  text["Signature string"] --> prompt["Prompt fields"]
  text --> schema["Output schema"]
  text --> validation["Validators"]
  text --> types["Host types"]
```

Use [`s()`]({{langRoot}}/subsystems/s/) when you want to inspect, reuse, or build that contract directly.

## ai() — Any Model Behind One Client

`ai()` selects a provider, model, credentials, and deployment profile behind one client boundary. Programs do not have to own that choice: the client is supplied to `forward()`, which lets one program move between providers, routers, local models, and test clients without rewriting its signature.

```mermaid
flowchart LR
  openai["OpenAI profile"] --> client["ai() client"]
  claude["Claude profile"] --> client
  gemini["Gemini profile"] --> client
  local["Local profile"] --> client
  client --> program["Program forward"]
```

See the [`ai()` subsystem]({{langRoot}}/subsystems/ai/) for models, profiles, routing, media, and usage.

## ax() — A Typed Call

`ax()` is the smallest executable Ax program. It renders a prompt from the signature, calls the supplied model, parses the response as it streams, validates every declared field, and returns typed output. If validation fails, Ax can retry with the exact error as model feedback.

```mermaid
flowchart LR
  input["Typed inputs"] --> render["Render prompt"]
  render --> model["Call model"]
  model --> parse["Streaming parse"]
  parse --> validate["Validate fields"]
  validate --> output["Typed outputs"]
  validate -->|retry with feedback| model
```

Start with the [`ax()` subsystem]({{langRoot}}/subsystems/ax/) when one model call can do the job.

## flow() — Programs Composed Of Programs

`flow()` connects programs into an explicit graph. A node can run any AxProgrammable: an `ax()` generator, an `agent()`, or another nested flow. Inputs and outputs move through named state rather than a pile of ad hoc callbacks.

The flow grammar is text-complete, so `flow(mermaidString)` compiles a Mermaid diagram into a running program. The diagrams on this page use the same notation you can use to describe a flow.

```mermaid
flowchart TB
  request["Request"] --> genNode["AxGen node"]
  request --> agentNode["AxAgent node"]
  genNode --> nested["Nested AxFlow node"]
  agentNode --> nested
  nested --> merge["Typed result merge"]
```

See [`flow()` composition]({{langRoot}}/subsystems/flow/) for branches, parallel nodes, nested programs, and Mermaid compilation.

## agent() — Three Stages On A Runtime

`agent()` adds a runtime-backed loop for work that needs tools, large data, or multiple steps. A distiller narrows the task and evidence, an executor writes small code steps against a runtime session, and a responder turns the gathered evidence into the declared typed output.

Data lives in the runtime session: a web-worker JavaScript runtime in TypeScript, goja in Go, and QuickJS-backed profiles in the other native packages. The model receives compact descriptors and tool results instead of raw datasets.

```mermaid
flowchart LR
  distiller["Distiller AxGen"] --> executor["Executor AxGen"]
  executor --> runtime["Runtime session"]
  runtime --> executor
  executor -->|evidence descriptor only| responder["Responder AxGen"]
  distiller -->|"respond() skips executor"| responder
  responder --> output["Typed result"]
```

Ax uses a workflow to connect these three stages. Agents also expose `getFunction()`, so one agent can become a typed tool of another. Read [Agent Internals]({{langRoot}}/agents/internals/) for the full boundary.

## {{optimizeName}} — Improve With Evals

Optimization means running a program against examples, scoring the results with a metric, reflecting on failures, and evolving instructions or demonstrations. GEPA keeps a Pareto frontier instead of hiding quality, cost, latency, and brevity behind one score.

```mermaid
flowchart TB
  program["Run program"] --> score["Score with metric"]
  score --> reflect["Reflect on failures"]
  reflect --> evolve["Evolve instructions"]
  evolve --> program
  score --> frontier["Pareto frontier"]
```

Because the optimizer accepts a programmable root, it can improve a generator, flow, or agent. See [Optimization]({{langRoot}}/concepts/optimization/).

## playbook() — Evolving Context

`playbook()` grows a curated set of strategies from program runs and feedback. Ax includes the guidance in later requests. Test new tips on fresh examples before you rely on them.

```mermaid
flowchart LR
  runs["Program runs"] --> feedback["Outcomes and feedback"]
  feedback --> curate["Curate strategies"]
  curate --> playbook["Evolving playbook"]
  playbook --> next["Next program run"]
```

Use [Playbooks]({{langRoot}}/concepts/playbook/) when the system should learn durable operating guidance from experience.

## AxIR — How Ax supports six languages

Ax maintainers use TypeScript as a reference when testing the other five libraries. AxIR describes shared behavior and generates native code for Python, Java, C++, Go and Rust. Each library uses the conventions of its own language.

```mermaid
flowchart LR
  ts["TypeScript conformance"] --> verify["axir verify"]
  modules["AxIR modules"] --> core["Core runtime model"]
  core --> python["Python package"]
  core --> java["Java package"]
  core --> cpp["C++ package"]
  core --> go["Go package"]
  core --> rust["Rust package"]
  python --> verify
  rust --> verify
```

`axir verify` compiles targets, runs generated examples, checks capability manifests, and exercises conformance fixtures before a backend earns its place on the site.

## Where To Go Next

- [Run the Quick Start]({{langRoot}}/quick-start/)
- [Build an agent]({{langRoot}}/agents/)
- [Read the FAQ]({{langRoot}}/faq/)
- [Browse runnable examples]({{langRoot}}/examples/)
