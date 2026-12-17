---
title: Events
weight: 6
primitive: eventRuntime()
responsibility: Start or resume work when something changes.
headline: Let your AI notice when things happen.
description: "A warehouse runs out of headphones while customers are waiting. Have the warehouse tell your app when stock changes. That saves the AI from checking every minute."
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
    why: "Check that job #42 belongs to this account. Give the result to the agent waiting for it so the agent can pick up where it left off."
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
      body: "Have the warehouse send a message when stock changes. Check who sent it and which account it belongs to."
    - title: Choose a route
      body: "A progress report can update a screen. An empty shelf might need an agent to check which orders are affected."
    - title: Save and continue
      body: "Save the job number and where the agent stopped. When a result comes back, match it to the right account and job before continuing."
  experiment: Should the inventory agent wake up?
  setup: "A stock-change rule requires authentication and a new stock event. Try a valid notification, a duplicate delivery, or a notification from an unknown sender."
  insight: "Your app decides who can send a stock update. Save the events you’ve handled so the same alert can’t start a second investigation."
  related: mcp
  link: Connect the inventory server with MCP
---
Think of an **inbox** for your app. A rule called a **route** decides which messages deserve attention. A progress update can just change a progress bar. A stock alert can start an investigation.

A waiting agent can save where it stopped. When the warehouse finishes its job, a matching completion event can continue that run. If sending a finished answer fails, Ax can retry delivery separately.

The default in-memory store loses its contents on restart. See the [event runtime guide](/typescript/concepts/event-runtime/) for storage options, including local SQLite in TypeScript and the worker requirements for other languages.
