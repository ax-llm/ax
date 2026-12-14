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
test: Check that a missing order number skips the lookup and a failed policy check blocks the offer. Then try two models on the same labeled tickets. Count incorrect offers and manual reviews before comparing cost per resolution.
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

Independent work can overlap. When a reply needs two results, join those paths before drafting it. Keep the same inputs and outputs as you change the steps inside. A run report shows which steps ran, which were skipped and where you spent tokens.
