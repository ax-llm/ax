---
aliases: ["/products/training/"]
title: Training
weight: 11
primitive: Training
responsibility: Teach a model a specific job with examples and rewards.
headline: Train for the task you repeat.
description: “My headphones arrived cracked.” Can a smaller model recognize damage as reliably as your current model? Teach it with reviewed tickets, then compare both models on fresh orders.
question: How does a model learn to spot damage?
sequence: true
inputLabel: Training example
resultLabel: What happens
choices:
  - label: Split
    input: "Order #481 has three messages. Order #513 has two."
    result: "Train on #481, test on #513"
    why: Keep the entire test order out of training.
  - label: Grade
    input: "“My headphones arrived cracked.”"
    result: Score the answers
    why: A reviewer confirmed damage. Give “damage” one point and “delay” zero.
  - label: SFT
    input: "A teacher model labels the cracked headphones as damaged."
    result: Learn from a good answer
    why: Supervised fine-tuning teaches the model to copy verified answers.
  - label: GRPO
    input: "The model tries several answers, including “delay” and “damage”."
    result: Reward the better attempts
    why: GRPO uses the scores to make “damage” more likely next time.
  - label: Compare
    input: "Both models see “the case is dented” from order #513 for the first time."
    result: Compare their answers
    why: Count a win if only the trained model spots the damage.
diagram: model-training
alt: A reviewer checks examples before training. Fresh orders test the original model and the specialist side by side.
lesson: Is the task ready for training?
snippet: provider
codeHeading: Connect to the model you trained
api: ai
examples: optimization
test: A classifier can get 99 of 100 tickets right and still miss the only damage report. Track misses for each label, inspect disagreements and measure latency. Add training and hosting costs to the cost of serving your expected ticket volume.
reading: "DeepSeekMath, the paper that introduced GRPO"
reference: https://arxiv.org/abs/2402.03300
next: observability
guide:
  why: "Training is worth exploring when a task repeats often and you can tell a good answer from a bad one. If two reviewers disagree about whether a crushed box counts as product damage, settle that question before training a model to make the call."
  build: "Choose what the model learns from"
  steps:
    - title: "Test the grader."
      body: "Try a correct answer and a plausible mistake. For an agent that can change records, inspect what changed. An agent that claims it issued a refund should pass only if the right customer received the right amount exactly once."
    - title: "Choose a starting point."
      body: "If the model rarely gets a ticket right, start with verified SFT examples. When some attempts succeed and others fail, try GRPO. If every attempt succeeds, introduce harder cases from the training set."
    - title: "Compare on fresh orders."
      body: "Use a validation set to choose instructions and checkpoints. Keep the final test orders untouched until you’ve chosen a candidate. Compare against the same baseline with the same signature and grader."
  experiment: "Has the model seen this order before?"
  setup: "Six messages come from three orders. A follow-up can repeat details from the first message. Change the split and watch which orders appear in both sets."
  insight: "Both splits hold out two messages. Only the order split tests an unfamiliar case. If you plan to serve a new merchant, consider holding out entire merchants too."
  related: "optimization"
  link: "Try improving instructions first"
---
Start with [instruction optimization](/building-blocks/optimization/). GEPA can improve the instructions while keeping the model fixed. If mistakes persist, use the same grader to test a change to the model’s weights.

An agent can get part of a job right. Give it credit for spotting a damaged item while still requiring the correct refund before you teach another model to copy its work. If every attempt earns the same score, GRPO has no reason to prefer one over another.

A refund agent might earn 0.95 for finding the right order and still pay the wrong customer. Ax keeps that score for learning, but a failed check keeps the answer out of verified examples and GEPA demonstrations. Compare two instruction sets on [the same held-out orders](/python/training/any-language/) before changing the model.

A larger model can also demonstrate the task for a smaller one. This is a form of [distillation](https://arxiv.org/abs/1503.02531). Check those demonstrations against reviewed answers before teaching from them.

Follow the [Python training walkthrough](/python/training/tinker/) to set up Tinker, or [compare training engines](/python/training/engines/) for local and hosted runs.
