---
aliases: ["/products/workflows/"]
title: Workflows
weight: 5
primitive: flow()
responsibility: Connect functions and agents into an application.
headline: Decide which steps run and when.
description: Every return starts with a ticket. Some need a lookup, some need a person. Use AxFlow to put those rules in code and run independent checks together.
question: Which path should the ticket take?
choices:
  - [Complete, "Order 481 · Damage", "Look up the order and check the returns policy in parallel. Combine both results before drafting an offer."]
  - [Missing ID, "Damage · Order unknown", "Ask for the order number. Skip the warehouse lookup until you have a valid ID."]
  - [Exception, "Outside the return window", "Pass the order and policy to a reviewer. Hold the replacement request until the reviewer approves it."]
diagram: flow-branches
alt: Triage splits into independent order and policy checks that join before a reply.
lesson: Make dependencies explicit
snippet: flow
codeHeading: Connect the steps of a flow
api: flow
examples: flows
test: Record start and end times for each step. Compare sequential and parallel runs with the same inputs. Check that the reply always waits for both lookups and a failed lookup blocks the offer.
reading: DSPy
reference: https://arxiv.org/abs/2310.03714
next: optimization
---
A flow describes how one computation feeds another. A signature can classify a ticket, ordinary code can enforce a return window, and an agent can investigate exceptions. Each step has a result the next step can use.

Independent work can overlap. When a reply needs two results, join those paths before drafting it. This makes the order of operations something you can test.
