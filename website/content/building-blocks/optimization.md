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
lesson: Learn from failed runs with GEPA
snippet: optimize
codeHeading: Score candidate programs
api: optimize
examples: optimization
test: Freeze a test set before tuning. Run the original and selected programs on those same tickets. Report correct replies, cost and latency together, including cases where both failed.
reading: GEPA
reference: https://arxiv.org/abs/2507.19457
next: training
guide:
  why: "When a prompt change fixes one customer’s problem, how do you know what else it broke? A metric turns that question into a repeatable experiment. Ax can search for better instructions while you decide which mistakes matter."
  build: "Make a prompt change earn its place"
  steps:
    - title: "Write a score before tuning."
      body: "For a promise to arrive before Friday, check `arrivalDay < 5` when Monday is day one. Include Thursday, Friday and Saturday. In a real app, use a calendar and the customer’s time zone."
    - title: "Give the optimizer a budget."
      body: "Pass the program, training examples and metric to `optimize()`. Supply separate `validationExamples` for selection and set `maxMetricCalls` high enough to score the validation set. Count model calls separately."
    - title: "Inspect the cases that changed."
      body: "Compare the candidate with the original on untouched orders. Look at wins, losses and ties. Save the chosen program with its evaluation results so you can reproduce the decision or roll it back."
  experiment: "A better average can hide a costly mistake"
  setup: "Two prompts answer the same six tickets. How much should a late promise cost compared with declining a delivery the team could have made? Change that penalty and see which prompt you would ship."
  insight: "A single score encodes a business decision. Inspect regressions separately, especially when a broken promise has consequences you cannot trade for a few more correct replies."
  related: "training"
  link: "Decide when to train a specialist"
---
Start with [a test you trust](/building-blocks/evaluation/). Give Ax a program, labeled examples and a scoring function. GEPA examines traces of failures, proposes revised instructions and evaluates the candidates. The signature stays the same.

A candidate may fix deadline handling while making returns worse. GEPA can keep several promising candidates so you can compare them. Set a budget for evaluations and test the winner on cases the optimizer never saw.
