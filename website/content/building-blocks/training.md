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
  - label: Set aside orders
    input: "Order #481 has three messages. Order #513 has two."
    result: "Train on #481, test on #513"
    why: Keep the entire test order out of training.
  - label: Score replies
    input: "“My headphones arrived cracked.”"
    result: Score the answers
    why: A reviewer confirmed damage. Give “damage” one point and “delay” zero.
  - label: Learn by example
    input: "A teacher model labels the cracked headphones as damaged."
    result: Learn from a good answer
    why: Supervised fine-tuning teaches the model to copy verified answers.
  - label: Learn by reward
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
test: A model can get 99 of 100 messages right and still miss the only damage report. Count the damaged items it missed and the good items it flagged by mistake.
reading: "DeepSeekMath, the paper that introduced GRPO"
reference: https://arxiv.org/abs/2402.03300
next: observability
guide:
  why: "Suppose your store handles thousands of damage reports a day. If a smaller model can sort them just as well, it could lower the cost of every shift."
  build: "Choose what the model learns from"
  steps:
    - title: "Check your answer key."
      body: "Show two people the same messages. If one labels a dented box as a damaged product and the other disagrees, settle that first."
    - title: "Choose a starting point."
      body: "If the model rarely gets it right, teach it with correct examples. If some attempts work, you can reward the better ones. If every attempt works, try harder cases."
    - title: "Compare on fresh orders."
      body: "Set aside entire orders. After training, give the original model and the new one the same messages from those orders. Did training help?"
  experiment: "Has the model seen this order before?"
  setup: "Six messages come from three orders. A follow-up can repeat details from the first message. Change the split and watch which orders appear in both sets."
  insight: "Two messages from the same order can give away the answer. Keep whole orders separate to see whether the model can help a new customer."
  related: "optimization"
  link: "Try improving instructions first"
---
First, [try clearer instructions](/building-blocks/optimization/). If the model still confuses a damaged box with damaged headphones, collect examples of both.

**Supervised fine-tuning (SFT)** teaches the model to copy answers you’ve checked. **Reinforcement learning** lets it learn from scores. One method, **GRPO**, compares several attempts at the same task and encourages the better ones.

[Try a training example in Python](/python/training/tinker/), [compare training options](/python/training/engines/) or [use examples from another language](/python/training/any-language/).
