---
aliases: ["/products/agents/"]
title: Agents
weight: 5
primitive: agent()
responsibility: Give AI a goal and let it choose which tools to use.
headline: Give your agent a deadline.
description: "“My headphones broke. I fly on Friday. Can I get a new pair before then?” Give an AI agent three ways to look things up. It can find the order, check stock and figure out which warehouse can beat the deadline."
question: "Which warehouse should we ship from?"
scenarios:
  - label: East only
    anchor: east
    west: 0
    east: 3
    winner: east
    reply: "I can get a blue pair to you on Thursday with express shipping. Would you like that?"
  - label: Both in stock
    anchor: both
    west: 2
    east: 3
    winner: west
    reply: "West can get a blue pair to you on Wednesday. Shall I arrange that?"
  - label: Sold out
    anchor: empty
    west: 0
    east: 0
    winner: none
    reply: "I’m sorry, both warehouses are out of blue headphones. I can’t promise a replacement before Friday."
diagram: rlm-loop
alt: "The agent runs code, looks at the result and chooses whether to try another tool or reply."
lesson: How does the agent know what to try next?
snippet: agent
codeHeading: Give the agent three tools
api: agent
examples: short-agents
test: "Try an empty store. Did the agent skip shipping quotes? Try a Friday delivery. Did it catch that Friday is too late? Check which tools actually ran, even when the reply sounds right."
reading: Recursive Language Models
reference: https://arxiv.org/abs/2512.24601
next: events
guide:
  why: "A tool is a function in your app. The agent can call one, read the result and use what it learned to pick another. In this store, it needs the product number from the order before it can look up stock."
  build: "What do you have to build?"
  steps:
    - title: "Give it a goal"
      body: "Ask for the earliest replacement before Friday. Include the order number so the agent can find the right model and colour."
    - title: "Connect your store"
      body: "Describe what each function does, what it needs and what it returns. Your app decides which orders the customer can see."
    - title: "Decide where it stops"
      body: "Give the agent permission to look things up. Keep the function that places an order in your checkout, where the customer can confirm."
  experiment: "The connection drops. Try again?"
  setup: "Suppose the agent checks stock and the customer later confirms an order. Pick where the connection fails. Retrying the wrong step could send two pairs."
  insight: "The agent can save a successful lookup for the next step. If a purchase may have gone through, check the order before trying again."
  related: "workflows"
  link: "Put the agent inside a workflow"
---
AxAgent lets the AI write and run small pieces of code as it goes. It can keep the stock list in a workspace, compare dates there and pass just the best option to the model writing the reply. That’s the idea behind **Recursive Language Models (RLM)**.

If your store already exposes an MCP server, [connect it instead of writing every tool by hand](/building-blocks/mcp/). To react to a notification without waiting for another customer message, use [Events](/building-blocks/events/).

A warehouse may return a long list of stock and a link to the next page. Ax keeps the beginning and end of a long preview and marks the gap. The agent can use the saved list to count stock and follow the link to keep looking.

An agent can keep track of earlier results with a context map, look up a saved preference in memory, or load a skill that explains your store’s return policy. [See how it handles longer tasks](/typescript/agents/long-horizon/).

When your app gives an agent many tools or skills, an optional decision model can suggest which ones to look at first. Your app still decides what the agent can access. [Try the Python example](https://github.com/ax-llm/ax/blob/main/src/examples/python/long-agents/rank-agent-hints.py).

Could a smaller model read the results while a stronger one plans the work? [See how Ax tested different models at each stage](/building-blocks/workflows/benchmark/) and what happened to cost and speed.

You can inspect the stages an agent is set up to run and see which stages ran or were skipped afterward. [The streaming example prints both](/python/examples/short-agents/streaming-agent/).
