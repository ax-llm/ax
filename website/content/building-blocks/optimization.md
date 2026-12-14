---
aliases: ["/products/optimization/"]
title: Optimization
weight: 6
primitive: optimize()
responsibility: Improve a program against measured outcomes.
headline: Find out which change helped.
description: “Before Friday” rules out a Friday delivery. A fluent reply can still get that wrong. Score the promise against real dates and use failures to improve the instructions.
question: Which instruction keeps the promise?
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
---
Give Ax a program, labeled examples and a scoring function. GEPA examines traces of failures, proposes revised instructions and evaluates the candidates. The signature stays the same.

A candidate may fix deadline handling while making returns worse. GEPA can keep several promising candidates so you can compare them. Set a budget for evaluations and test the winner on cases the optimizer never saw.
