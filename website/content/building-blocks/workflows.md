---
aliases: ["/products/workflows/"]
title: Workflows
weight: 5
primitive: flow()
responsibility: Connect functions and agents into an application.
headline: Decide which steps run and when.
description: Every return starts with a ticket. Some need a lookup, some need a person. Use AxFlow to put those rules in code and run independent checks together.
question: Where should this return go?
inputLabel: Customer message
resultLabel: Workflow
choices:
  - label: Complete
    input: "“Order #481 arrived cracked yesterday.”"
    result: Check the order and policy
    why: Run both checks together before offering a replacement.
  - label: Missing ID
    input: "“My headphones arrived cracked.”"
    result: Ask for the order number
    why: The lookup waits until the customer replies.
  - label: Exception
    input: "“Can I return order #481 after the 30-day limit?”"
    result: Send to a reviewer
    why: A person needs to approve the exception.
diagram: flow-branches
alt: Triage splits into independent order and policy checks that join before a reply.
lesson: Make dependencies explicit
snippet: flow
codeHeading: Connect the steps of a flow
api: flow
examples: flows
test: Check that a ticket without an order number skips the lookup. Then compare two runs on the same labeled tickets. Count incorrect offers, reviews and model calls before comparing cost per resolved case.
reading: DSPy
reference: https://arxiv.org/abs/2310.03714
next: optimization
guide:
  why: "Use a flow when you can draw the dependencies before a request arrives. An order lookup and a policy lookup can start together. A refund decision must wait for both. That distinction can save time without relaxing a single business rule."
  build: "Draw the dependencies, then write the flow"
  steps:
    - title: "Name the results downstream code needs."
      body: "Use `.node()` to register a model task and `.execute()` to supply its inputs. A node named `triage` writes `triageResult` into the flow state. Check for a missing ID before doing any lookup."
    - title: "Separate independent work from decisions."
      body: "In the example, the two reads share only an order ID, so `Promise.all()` can start them together inside `.map()`. If the policy depends on the order’s region, fetch the order first."
    - title: "Return a small, stable answer."
      body: "Compute eligibility in code and use `.returns()` to expose the route. Keep refund submission outside the lookup steps. A failed policy request should block an offer until the rule is known."
  experiment: "What actually gets faster in parallel?"
  setup: "An order lookup takes 300 ms. The final decision takes 100 ms and needs both results. Change the policy lookup time and compare the two schedules."
  insight: "The shorter lookup disappears from the wait when the reads overlap. Both calls still run and both may incur costs. This timing model assumes independent reads with no scheduling overhead."
  related: "agents"
  link: "Hand an exception to an agent"
---
A flow describes how one computation feeds another. A signature can classify a ticket, ordinary code can enforce a return window, and an agent can investigate exceptions. Each step has a result the next step can use.

Independent work can overlap. When a reply needs two results, join those paths before drafting it. Keep the same input and output fields as you change the steps inside. A run report tells you which steps ran, which were skipped and where you spent tokens.
