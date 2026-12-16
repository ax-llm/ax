---
title: Observability & Control
weight: 12
primitive: Observability & Control
responsibility: Find slow steps, track usage and limit model calls.
headline: Why did one reply take five seconds?
description: "A customer asks when their replacement will arrive. Your app looks up the order, checks stock and writes a reply. Follow the request to see where the customer spent those five seconds waiting."
question: Where did the time go?
inputLabel: Sample trace · 5 seconds total
resultLabel: What to investigate
choices:
  - label: Order lookup
    input: The store found order 481 in 0.2 seconds.
    result: 4% of the wait
    why: Even an instant order lookup would save only a fifth of a second.
  - label: Stock check
    input: The inventory service took 4 seconds to return two warehouses.
    result: 80% of the wait
    why: Check the inventory service first. Switching AI models would leave this delay in place.
  - label: Write reply
    input: The model took 0.8 seconds to draft the message.
    result: 16% of the wait
    why: Track the time and token count separately. A slow request and an expensive one can have different causes.
lesson: Follow a single request
snippet: telemetry
codeHeading: Connect your monitoring tools
codeIntro: "A tracer records the steps in a request. A meter counts things like calls and errors. A rate limiter controls when a call can start. These excerpts show how to connect your own hooks. The runnable examples include setup and cleanup."
examples: generation
reference: /typescript/concepts/telemetry/
reading: the telemetry guide
next: axir
test: "Run one successful request, a failed lookup and a request that your limiter blocks. Check that you can tell the three apart and that a blocked request never reaches the provider."
guide:
  why: "A trace is a timeline of one request. Each timed step is called a span. Here the steps run one after another, so their durations add up to the customer’s wait."
  build: Start with one slow request
  steps:
    - title: Trace the steps
      body: "Connect a tracer to Ax. Give your own store operations names like “Check stock” so you can find them alongside model calls."
    - title: Count the calls
      body: "Track retries and the tokens your provider reports. To estimate cost, apply that model’s prices for input, output and cached tokens."
    - title: Set a limit
      body: "Use a rate limiter to delay or reject calls before they reach the model. Decide what your customer sees when the limit is reached."
  experiment: Which change saves the most time?
  setup: "Try speeding up one step in the sample request. The other steps take just as long as before."
  insight: "These sample timings are sequential. When steps run in parallel, use the trace to see which one finishes last."
  related: evaluation
  link: Check the quality of a faster reply
---
Ax provides tracing, metrics and rate limiting hooks across six languages. In TypeScript you can connect OpenTelemetry and use `axGlobals.onUsage` to group reported token usage by feature or customer account.

Use opaque request IDs. Leave private messages out of trace labels. A usage callback reports calls that have already happened. Put any decision to block a call in the limiter.
