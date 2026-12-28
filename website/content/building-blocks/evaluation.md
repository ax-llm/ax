---
title: Evaluation
weight: 8
primitive: Evaluation
responsibility: Check answers against examples before you ship a change.
headline: Would you send that reply?
description: "A customer needs headphones before Friday. Your app promises Friday delivery. The answer sounds helpful, but it misses the deadline. Turn that mistake into a test you can run again."
question: Which promises pass the test?
inputLabel: Customer request
resultLabel: Store offers Friday delivery
choices:
  - label: Before Friday
    input: “I leave Friday morning. Can I get them before Friday?”
    result: Fail · Friday is too late
    why: Thursday is the last acceptable day. A correct reply should explain that the store can’t meet the deadline.
  - label: By Friday
    input: “Can I have them by Friday?”
    result: Pass · Friday works
    why: For this store, “by Friday” includes Friday. A rule that always rejects Friday would fail this case.
  - label: No deadline
    input: “What’s the earliest delivery date?”
    result: Pass · Friday is the earliest
    why: The store has confirmed Friday is the first available date. There’s no deadline to enforce.
lesson: Turn one mistake into a repeatable check
snippet: deliveryMetric
codeHeading: Score a delivery promise
codeIntro: "If your program suggests a delivery day, you can score the date directly. Count Monday as day 1. A Friday offer scores 0 for “before Friday” and 1 for “by Friday”. Use calendar dates and the customer’s time zone in a real app."
examples: optimization
reference: /typescript/concepts/optimization/
reading: the guide to scoring and optimization
next: playbooks
test: "Include a request your app must decline and one it should accept. Keep some cases out of development so you can catch a fix that only works on familiar tickets."
guide:
  why: "An evaluation is a set of examples and a way to score the answers. Start with tickets you can judge yourself. Write down what a good answer must get right before you try a new model or prompt."
  build: Test your first change
  steps:
    - title: Collect a few cases
      body: "Save the customer’s words and the dates the warehouse actually offered. Remove personal details. Include easy cases and at least one that went wrong."
    - title: Decide what counts
      body: "Check the promise against the deadline. For an agent, also check the actions it took. Did it look up stock before promising a replacement?"
    - title: Run both versions
      body: "Give each version the same tickets and store data. Read the cases that changed. A higher total can hide a new mistake on a customer you used to help."
  experiment: Does one rule fit every ticket?
  setup: "Friday is the earliest delivery. Change how the app interprets the three requests above. Watch which customers get a correct answer."
  insight: "These three tickets explain the rule. Test more dates and unfamiliar wording before trusting it in production."
  related: optimization
  link: Use your scores to improve instructions
---
A **metric** is the function that gives each answer a score. Start with a rule you can check in code. You can also ask a reviewer or another model to judge qualities like clarity.

In a TypeScript project, try asking Codex or Claude Code “Our agent promised Friday delivery to someone leaving Friday morning. Fix the mistake and leave a test that still accepts ‘by Friday’.” See how the skill reproduces the bug, fixes it and keeps a test. [Try the ax-improve walkthrough](/typescript/agents/improve/).

Try [comparing two routing rules](/building-blocks/workflows/examples/#replay) with the same recorded predictions. You can see which tickets change queues without paying for new model calls.
