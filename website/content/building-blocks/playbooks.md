---
title: Playbooks
weight: 9
primitive: playbook()
responsibility: Reuse lessons from mistakes and feedback on future requests.
headline: Teach it once. Use it again.
description: "You corrected a delivery promise yesterday. Today a different customer asks for a replacement before Monday. How do you help the agent remember what went wrong?"
question: What should carry over to the next order?
inputLabel: Sample interaction
resultLabel: What the program can use
sequence: true
choices:
  - label: Find the mistake
    input: “I need it before Friday.” The assistant offers Friday.
    result: The assistant included the deadline
    why: Save the request and the answer together so a reviewer can point out exactly what went wrong.
  - label: Give feedback
    input: “Before Friday means Thursday or earlier. Friday is too late.”
    result: A lesson for future requests
    why: "A possible playbook entry is “For ‘before’, offer only dates earlier than the named day.” It applies to other weekdays too."
  - label: Try a new order
    input: “I need it before Monday.” The store can deliver on Sunday or Monday.
    result: “Sunday works. Shall I reserve it?”
    why: The program can use the lesson on a new order. Check that it still accepts Monday when the customer says “by Monday.”
lesson: Give your program a notebook
snippet: playbook
codeHeading: Grow a playbook from examples
codeIntro: "These excerpts use a program, a model, sample answers and a scoring function. Start with the runnable example for setup. The TypeScript example uses review sentiment so you can try the same idea on a different task."
examples: optimization
reference: /typescript/concepts/playbook/
reading: the playbook guide
next: optimization
test: "Try the original failure, a similar request with a different date, and a case the program handled correctly before. Compare the same cases with and without the lesson."
guide:
  why: "A playbook is a set of written tips that Ax includes when it asks the model for an answer. You can read, save and revise the tips. The model’s weights stay the same."
  build: Put a correction to work
  steps:
    - title: Start with one job
      body: "Attach a playbook to the program that drafts delivery replies. Keep unrelated tasks separate so a shipping rule stays out of your refund policy."
    - title: Add a lesson
      body: "Give Ax a specific correction with `update()`, or use `evolve()` to learn from a batch of scored examples. Inspect the resulting guidance before sharing it."
    - title: Check it on fresh cases
      body: "Save a copy of the old playbook. Test the new one on orders it hasn’t seen. Restore the previous version if it makes other answers worse."
  experiment: Which lesson would you keep?
  setup: "The original correction was about Friday. Now the customer needs headphones before Monday. The store can offer Sunday or Monday."
  insight: "A playbook helps the model reason. Keep firm rules such as checking dates and authorizing purchases in your application code."
  related: evaluation
  link: Check whether a new lesson helped
---
Use a playbook for lessons that apply across cases. Keep a customer’s address in their own account and look up changing facts like stock when you need them.

Ax uses **Agentic Context Engineering (ACE)** to turn feedback into guidance. With verified agent evolution, Ax tests proposed lessons against separate examples and can roll back a change that hurts results. A single feedback update skips that verification.
