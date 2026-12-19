---
aliases: ["/products/training/"]
title: Training
weight: 7
primitive: Training
responsibility: Specialize a model for one task and test it in Ax.
headline: Train for the task you repeat.
description: If most tickets start with the same classification, a smaller specialist may be worth training. Keep the signature fixed so you can compare it with your current model.
question: How does a model learn to spot damage?
sequence: true
inputLabel: Training example
resultLabel: What happens
choices:
  - label: Collect
    input: "“My headphones arrived cracked.”"
    result: Label it as damage
    why: A reviewer checks the label before training.
  - label: Split
    input: "Order #481 has three messages. Order #513 has two."
    result: "Train on #481, test on #513"
    why: Keep the entire test order out of training.
  - label: Train
    input: "For “cracked”, the model tries both “delay” and “damage”."
    result: Reward “damage”
    why: The correct answer scores a point. The trainer uses these scores to update the model.
  - label: Compare
    input: "Both models see “the case is dented” from order #513 for the first time."
    result: Compare their answers
    why: Check which model spots the damage on orders it has never seen.
diagram: model-training
alt: Reviewed examples teach a specialist, then fresh orders test both the baseline and the specialist.
lesson: Change one part of the application
snippet: provider
codeHeading: Choose a client for evaluation
api: ai
examples: generation
test: Test rare labels as well as common ones. Divide the training and hosting cost by the expected number of tickets, then add inference cost. A smaller model only pays off if quality holds up at your volume.
reading: Distilling the Knowledge in a Neural Network
reference: https://arxiv.org/abs/1503.02531
next: axir
guide:
  why: "Consider training when the same task runs at high volume and you can score attempts reliably. A specialist can learn the distinctions reviewers make every day. Keep rare cases and a fallback model in the evaluation from the start."
  build: "Train one skill at a time"
  steps:
    - title: "Reserve whole orders for testing."
      body: "Group related messages before splitting the data. Remove private details and check that a label can be inferred from the text you keep. A reply that says only “yes” rarely tells you the issue."
    - title: "Score attempts with the same rule."
      body: "In the Python Tinker integration, `make_program` constructs the classifier and `metric` rewards the reviewed label. `grpo_train` samples groups of attempts. Mixed rewards let the trainer distinguish better answers within a group."
    - title: "Serve the checkpoint behind the same client."
      body: "Use the served model ID with the endpoint’s credentials. Run the original model and the specialist on reserved orders, compare per-label errors and latency, then route a small share of traffic before expanding."
  experiment: "Can a model recognize the test order?"
  setup: "Six messages come from three orders. A follow-up often repeats details from the first message. Compare a split by message with one that keeps each order together."
  insight: "An overlap can inflate the score because the model has already seen the case. Choose the split that matches deployment. For a new merchant, consider holding out entire merchants too."
  related: "optimization"
  link: "Try improving instructions first"
---
First try improving the instructions with [optimization](/building-blocks/optimization/). If the same mistakes persist and you have enough reviewed examples, use a training service to fine-tune a model. Distillation is another option when a larger model can supply examples for a smaller one.

With the [Ax Python integration for Tinker](https://github.com/ax-llm/ax/blob/main/website/content-src/templates/training-tinker.md), Ax scores attempts using your metric and Tinker updates the weights. Serve the checkpoint and compare it with the original model on the same held-out tickets. In the local example, replace `your-model-id` with the ID of the model you serve.
