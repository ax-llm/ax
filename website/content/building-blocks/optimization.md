---
aliases: ["/products/optimization/"]
title: Optimization
weight: 10
primitive: optimize()
responsibility: Use scored examples to find better instructions.
headline: Let Ax try better instructions.
description: “Before Friday” rules out a Friday delivery. A fluent reply can still get that wrong. Score the promise against real dates and use failures to improve the instructions.
question: Which rule respects “before Friday”?
diagram: pareto-frontier
alt: Candidate instructions trade cost against quality along a Pareto frontier.
lesson: How does Ax improve a prompt?
snippet: optimize
codeHeading: Try a new set of instructions
api: optimize
examples: optimization
test: Save some orders for the final test. Try both versions on each one. Which mistakes disappeared? Did either version introduce a new mistake or make the customer wait longer?
reading: GEPA
reference: https://arxiv.org/abs/2507.19457
next: training
guide:
  why: "Suppose you add “Never promise Friday delivery.” That fixes “before Friday” but turns away a customer who said “by Friday.” Give Ax both requests so it can catch that mistake."
  build: "Teach Ax what a good reply looks like"
  steps:
    - title: "Show the difference."
      body: "A Thursday delivery works for both customers. A Friday delivery works only for the second. Give each correct decision one point."
    - title: "Let Ax try again."
      body: "Ax looks at the mistakes and tries new wording. Set a limit on how many answers it can score so you control how long the experiment runs."
    - title: "Read the replies."
      body: "Try a new request like “I fly Friday morning.” Read what each version promises before you pick one."
  experiment: "A better average can hide a costly mistake"
  setup: "Two prompts answer the same six tickets. How much should a late promise cost compared with declining a delivery the team could have made? Change that penalty and see which prompt you would ship."
  insight: "Look at the replies that changed. One broken promise might matter more to your store than several missed sales."
  related: "training"
  link: "Decide when to train a specialist"
---
Say you want your bot to get more delivery questions right. Give **GEPA** some questions and [a way to check the replies](/building-blocks/evaluation/). It tries different wording for the bot’s instructions and looks for a version that gets more of them right. You decide which one to keep.

If you can point to one thing your TypeScript bot did wrong, like saying an order was packed when you asked for tracking, [use ax-improve to fix the mistake and save a test](/typescript/agents/improve/).

Already happy with the instructions? [Model search](/building-blocks/workflows/#search) tries different models at each step of a TypeScript flow or agent while keeping your quality target in place.
