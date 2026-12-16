---
aliases: ["/products/agents/"]
title: Agents
weight: 4
primitive: agent()
responsibility: Solve an open-ended problem with tools and code.
headline: Give an agent the tools to investigate.
description: A customer wants replacement headphones before Friday. The answer depends on stock, shipping and the order history. Give the agent a goal and the tools it can use.
question: Can we deliver before Friday?
sequence: true
inputLabel: What the agent finds
resultLabel: Next move
choices:
  - label: Find order
    input: "Order #481 is for blue headphones. It’s still covered."
    result: Check stock
    why: The replacement needs to match the model and color.
  - label: Check stock
    input: "West has none in blue. East has three pairs."
    result: Ask East for delivery dates
    why: Only East can ship a matching pair.
  - label: Check delivery
    input: "Standard arrives Friday. Express arrives Thursday."
    result: Offer express
    why: "“We can deliver Thursday. Should I arrange that?”"
diagram: rlm-loop
alt: The agent selects tools and runs code on runtime state before returning an answer.
lesson: Let the next step depend on the last result
snippet: agent
codeHeading: Apply the same pattern to a ledger
api: agent
examples: short-agents
test: Try one page and then fourteen. Interrupt the seventh read. Check which calls ran, whether the agent counted each item once and whether the service recorded exactly one approved order. A correct reply alone can hide a duplicate write.
reading: Recursive Language Models
reference: https://arxiv.org/abs/2512.24601
next: workflows
guide:
  why: "Use an agent when the next useful question depends on a result you have yet to see. A successful stock check leads to a delivery quote. An empty warehouse sends the search elsewhere. If the steps are always the same, a flow is easier to test."
  build: "Give the agent a job and a boundary"
  steps:
    - title: "Define what counts as a useful answer."
      body: "Ask for a warehouse, an arrival date and the evidence behind the offer. Allow an explicit no-match outcome so the agent can stop when nothing qualifies."
    - title: "Expose small, read-only tools."
      body: "Use `fn()` for order, stock and shipping lookups. Describe the arguments and return fields, including how to request more rows and how to recognize the last page. Scope each call to the signed-in customer."
    - title: "Keep the final action separate."
      body: "Ask the agent for a proposal. Validate price and availability again in your service after the customer approves. The agent can compare quotes without having permission to place an order."
  experiment: "What should the agent do next?"
  setup: "West can deliver Wednesday and East can deliver Thursday. Change the stock or interrupt a request. Watch which parts of the job the agent can reuse."
  insight: "This simulation distinguishes a failed lookup from a missing receipt. A lookup can be safe to repeat. A lost receipt can mean the order already went through."
  related: "workflows"
  link: "Wrap an agent in a predictable flow"
---
An agent can choose its next tool after seeing a result. Borrowing an idea from recursive language models, AxAgent lets code inspect data in a runtime. A large inventory table can stay there while the model sees the few rows it needs.

Expose narrow tools such as stock lookup. Keep permission checks and final approval in your application. In a 250-row ledger audit, the agent matched the expected total, count and flagged IDs in all three verification runs. <a href="/typescript/agents/performance/" data-home-lang-href="agents/performance/">Inspect the task and measurements →</a>
