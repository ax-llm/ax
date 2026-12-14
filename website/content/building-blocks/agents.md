---
aliases: ["/products/agents/"]
title: Agents
weight: 4
primitive: agent()
responsibility: Solve an open-ended problem with tools and code.
headline: Give an agent the tools to investigate.
description: A customer wants replacement headphones before Friday. The answer depends on stock, shipping and the order history. Give the agent a goal and the tools it can use.
question: Can we get a replacement there in time?
choices:
  - [Find order, "Look up order 481", "The order contains blue headphones. The return window is open. Check stock for this exact model."]
  - [Check stock, "Compare two warehouses", "The closest warehouse is out of blue. A second warehouse has three pairs. Ask for its delivery options."]
  - [Check delivery, "Compare dates in code", "Standard arrives Friday. Express arrives Thursday. Offer express and ask for confirmation before placing the order."]
diagram: rlm-loop
alt: The agent selects tools and runs code on runtime state before returning an answer.
lesson: Let the next step depend on the last result
snippet: agent
codeHeading: Apply the same pattern to a ledger
api: agent
examples: short-agents
test: Replay an out-of-stock case and a failed lookup. Inspect which tools ran, whether the reply cites a real delivery option and whether any action happened without confirmation.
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
      body: "Use `fn()` for order, stock and shipping lookups. Scope each call to the signed-in customer. Let runtime code filter the inventory and pass only the relevant options back to the model."
    - title: "Keep the final action separate."
      body: "Ask the agent for a proposal. Validate price and availability again in your service after the customer approves. The agent can compare quotes without having permission to place an order."
  experiment: "Watch a tool result change the plan"
  setup: "Two warehouses carry the same item. West can deliver Wednesday and East can deliver Thursday. The customer needs it before Friday. Change stock and follow a possible sequence of calls."
  insight: "When both warehouses are empty, asking for a delivery quote would waste a call. If the agent already has enough evidence to answer, it can stop. This example simulates one search strategy."
  related: "workflows"
  link: "Wrap an agent in a predictable flow"
---
An agent can choose its next tool after seeing a result. Borrowing an idea from recursive language models, AxAgent lets code inspect data in a runtime. A large inventory table can stay there while the model sees the few rows it needs.

Expose narrow tools such as stock lookup. Keep permission checks and final approval in your application. In a 250-row ledger audit, the agent matched the expected total, count and flagged IDs in all three verification runs. <a href="/typescript/agents/performance/" data-home-lang-href="agents/performance/">Inspect the task and measurements →</a>
