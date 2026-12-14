---
aliases: ["/products/training/"]
title: Training
weight: 7
primitive: Training
responsibility: Specialize a model for one task and test it in Ax.
headline: Train for the task you repeat.
description: “My headphones arrived cracked.” Can a smaller model recognize damage as reliably as your current model? Teach it with reviewed tickets, then compare both models on fresh orders.
question: How do you train a ticket classifier?
choices:
  - [Split, "Keep each order together", "Start with reviewed, de-identified tickets. Reserve whole orders before removing their IDs. A follow-up that repeats the original complaint could otherwise give away the answer."]
  - [Grade, "Can the grader catch a wrong answer?", "A reviewer labeled the ticket as damage. The classifier sees only the message. Check that the grader accepts damage and rejects delay before you spend money on training."]
  - [SFT, "Teach from verified replies", "Supervised fine-tuning (SFT) teaches the model to reproduce good replies. Run a teacher on the training tickets and keep accepted replies that match the reviewed labels. Only the reply contributes to the training loss."]
  - [GRPO, "Learn from different attempts", "Group relative policy optimization (GRPO) samples several replies to one ticket. Ax scores them against the same reviewed label. Tinker updates the weights when some attempts score better than others."]
  - [Compare, "Which orders got better or worse?", "Run the original model and the specialist on exactly the same held-out messages. A win means only the specialist got it right. Inspect losses individually, especially missed damage reports."]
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
next: axir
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

A larger model can also demonstrate the task for a smaller one. This is a form of [distillation](https://arxiv.org/abs/1503.02531). Check those demonstrations against reviewed answers before teaching from them.

Follow the [Python training walkthrough](/python/training/tinker/) to set up Tinker, or [compare training engines](/python/training/engines/) for local and hosted runs.
