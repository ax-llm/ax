---
title: Events
weight: 6
primitive: eventRuntime()
responsibility: Start or resume AI programs when something changes.
headline: Let your AI notice when things happen.
description: "A warehouse runs out of headphones while customers are waiting. Rather than asking an AI to check stock every minute, give your app a way to respond when the inventory actually changes."
question: A notification arrives. What should Ax do?
inputLabel: Incoming event
resultLabel: What the configured route does
choices:
  - label: Stock changes
    input: "East warehouse now has 0 blue headphones."
    result: "Wake · start an inventory agent"
    why: "An authenticated stock-change route starts a new investigation. The agent can find affected orders and suggest alternatives."
  - label: Tool catalog changes
    input: "The inventory server adds a new stock lookup."
    result: "Invalidate · refresh the catalog"
    why: "Update the available tools. No language model call is needed."
  - label: Task progress
    input: "The warehouse export is 60% complete."
    result: "Observe · record progress"
    why: "Save the update for the application or draw a progress bar. No model call is needed."
  - label: Task finishes
    input: "Warehouse export job #42 is complete."
    result: "Resume · continue the waiting program"
    why: "If the task is correlated to an owned continuation, resume it with the result instead of starting over."
diagram: event-pipeline
alt: An event passes through an inbox and explicit route; observe and invalidate do not invoke a model, while wake and resume run a typed program.
lesson: Run AI only when it needs to work
snippet: events
codeHeading: Wake a program from an event
examples: mcp
reference: /typescript/concepts/event-runtime/
reading: the Event Runtime developer guide
test: "Send the same event twice, an event from an unknown sender and a completion for a waiting job. Verify the agent runs only when the route permits it, and that an output delivery failure does not repeat a completed model call."
next: workflows
guide:
  why: "An event is a small record of something that happened. AxEventRuntime separates receiving it from deciding what to do. You choose which signals matter, who is allowed to send them and what happens next."
  build: Connect an event to an AI program
  steps:
    - title: Receive the signal
      body: "Publish application events, a verified webhook, a queue delivery, a timer, or a subscribed MCP notification. Supply identity from your authenticated application state."
    - title: Choose a route
      body: "Match the event type, source and identity. Map its data to the signature of your AxGen, AxAgent or AxFlow. Only wake and resume invoke a model."
    - title: Save and continue
      body: "Use a suitable event store to persist work. Correlate a returning job to its original run. Save the output before delivering it to a sink like a database or queue."
  experiment: Should the inventory agent wake up?
  setup: "A stock-change rule requires authentication and a new stock event. Try a valid notification, a duplicate delivery, or a notification from an unknown sender."
  insight: "Routes control when models run. Durable store and authenticated identity policies are application choices; don’t assume a notification alone authorizes work."
  related: mcp
  link: Connect the inventory server with MCP
---
Instead of running a model in a webhook or notification callback, Ax uses an **inbox, routing rules, typed targets, and output sinks**. This keeps event ingestion separate from model execution and lets your app choose whether to observe, invalidate, wake or resume work.

An agent can register a continuation before a long-running operation finishes. When its completion event comes back, an explicit resume route restores the owning run. The runtime can redrive failed output delivery independently without repeating an already completed model call. Uncertain side effects are not blindly retried.

The in-memory event store is volatile; TypeScript also offers an optional SQLite store from `@ax-llm/ax-tools` for cooperating workers on one local disk. Generated Python, Go, Rust, Java and C++ runtimes expose the single-worker event state machine and host-owned scheduling. Persistent multi-worker operation requires a conforming store. See the [Event Runtime developer guide](/typescript/concepts/event-runtime/) for exact delivery and state guarantees.
