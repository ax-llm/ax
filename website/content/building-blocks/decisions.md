---
aliases: ["/products/decisions/"]
title: Decisions
weight: 3
primitive: Decision model
responsibility: Turn a question into an answer your code can use.
headline: The box is crushed. Are the headphones broken?
description: The party is on Friday. Does the customer need a new pair, a gift box or a little help checking? Add an optional decision model to answer questions like these while your main model works out a solution and writes back.
question: Can we save the birthday?
tickets:
  - label: Cracked ear cup
    message: "The left ear cup on order #481 is cracked. Can I get another pair before Friday?"
    route: Replacement
    reason: "The headphones themselves are broken. The store confirms the order is still covered."
    tools: "Stock lookup and delivery estimates"
    finding: "The closest warehouse is sold out. Another has three pairs. Express arrives Thursday."
    reply: "I found a pair that can arrive Thursday. Would you like me to arrange a replacement?"
  - label: Crushed box
    message: "The box for order #481 is crushed. The headphones are fine. Can I get a new gift box before Friday?"
    route: Packaging
    reason: "Only the packaging needs replacing. The store can supply a gift box separately."
    tools: "Gift packaging guide and store pickup"
    finding: "The guide lists the right box size. The local shop has one available today."
    reply: "You can keep the headphones. Our local shop has a matching gift box. Shall I reserve it for pickup?"
  - label: Still sealed
    message: "The box for order #481 is crushed. I haven’t opened it yet. These are for a birthday on Friday."
    route: Clarification
    reason: "The customer hasn’t seen the headphones yet. The app pauses the replacement process."
    reply: "Could you check whether the headphones are damaged too? That will help me find the quickest fix before Friday."
specialist: |
  import { ai, agent, flow } from '@ax-llm/ax'

  const specialist = ai({
    name: 'typesafe',
    apiKey: process.env.TYPESAFE_API_KEY!
  })
flowExample: |
  const question =
    'message:string -> route:class "replacement, packaging, clarification"'

  const triage = flow<{ message: string }>({
    decisionModel: specialist
  })
    .node('sort', question)
    .execute('sort', ({ message }) => ({ message }))
    .returns(({ sortResult }) => sortResult)
agentExample: |
  const support = agent('message:string -> reply:string', {
    functions: tools,
    functionDiscovery: true,
    decisionOptions: {
      ai: specialist,
      mode: 'rank'
    }
  })
diagram: decision-policy
alt: Compare the probability of damage to a cutoff, then flag damage or request review.
lesson: How sure is sure enough?
snippet: decisionEvidenceExample
codeHeading: Which help article answers the question?
api: ai
examples: generation
test: Start with one model. Try the same messages with a specialist, including a crushed box, a broken ear cup and a request with no deadline. Did the app take the right path? Did the agent find the right tools? Compare the time and cost of the whole task, including the extra calls.
reading: On Calibration of Modern Neural Networks
reference: https://arxiv.org/abs/1706.04599
next: agents
guide:
  why: "There are two different questions here. Does the customer report any damage? Yes, the box is crushed. Do the headphones need replacing? We still don’t know."
  build: "Three questions you can ask in code"
  steps:
    - title: "Is the item broken?"
      body: "A `boolean` gives you yes or no. Add `(evidence)` to keep the probability of yes. If you need to handle a refusal yourself, use `refusal return` and check the status before reading the probability."
    - title: "Who can help?"
      body: "A `class` picks from labels you define, such as replacement, packaging or clarification. Your code can send each label to a different step."
    - title: "Which guide fits best?"
      body: "A `score` rates each guide on a scale you describe. A guide to pairing headphones might mention the right product. A guide to replacing a cracked ear cup actually answers the question."
  experiment: "What does one fewer false alarm cost?"
  setup: "Each row shows a reviewed ticket and its original probability of damage. Start at 0.70, then try 0.77. Watch which tickets move to the review queue."
  insight: "At 0.70 the app flags three tickets, including an intact package at 0.76. At 0.77 the false alarm disappears, but the damaged package at 0.72 also goes to a person. The queue grows from three tickets to five."
  related: "workflows"
  link: "Build the replacement workflow"
---
Save the probability alongside the outcome. Later you can ask whether roughly 72 out of 100 reports scored near 0.72 really described damage. Check again when you switch models.

The [evidence guide](/typescript/concepts/signatures/#decision-evidence-and-reranking) explains how to tell whether the provider supplied a probability directly or a generative model estimated it.
