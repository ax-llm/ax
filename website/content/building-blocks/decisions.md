---
aliases: ["/products/decisions/"]
title: Decisions
weight: 3
primitive: Decision model
responsibility: Answer a bounded question with measurable evidence.
headline: Know when to ask for a second look.
description: Does the message report damage? Ask a yes or no question, inspect the evidence and choose when to route a case to a person.
question: How much evidence is enough?
diagram: decision-policy
alt: Compare the probability of damage to a threshold in code, then flag damage or request review.
lesson: Separate the score from the policy
snippet: decisionEvidenceExample
codeHeading: Request decision evidence
api: ai
examples: generation
test: Label a set of messages by hand. Try several thresholds and count false alarms, missed cases and tickets sent for review. Choose the threshold on validation data and check it once on fresh cases.
reading: On Calibration of Modern Neural Networks
reference: https://arxiv.org/abs/1706.04599
next: agents
---
A decision model can weigh a small set of possible answers. On supported providers, Ax exposes evidence alongside the answer for compatible fields such as booleans and classes. Keep open-ended explanations in a separate generation step.

A score of 0.8 does not guarantee 80% accuracy on your data. Compare scores with real outcomes before you automate a decision. Your application owns the review policy.
