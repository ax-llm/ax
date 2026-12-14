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
---
An agent can choose its next tool after seeing a result. Borrowing an idea from recursive language models, AxAgent lets code inspect data in a runtime. A large inventory table can stay there while the model sees the few rows it needs.

Expose narrow tools such as stock lookup. Keep permission checks and final approval in your application. In a 250-row ledger audit, the agent matched the expected total, count and flagged IDs in all three verification runs. <a href="/typescript/agents/performance/" data-home-lang-href="agents/performance/">Inspect the task and measurements →</a>
