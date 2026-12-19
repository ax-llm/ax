---
aliases: ["/products/decisions/"]
title: Decisions
weight: 3
primitive: Decision model
responsibility: Answer a bounded question with measurable evidence.
headline: Know when to ask for a second look.
description: Does the message report damage? Ask a yes or no question, inspect the evidence and choose when to route a case to a person.
question: Should a person check this claim?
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
guide:
  why: "A support team may change its review policy every week. Keeping the score alongside the answer lets the team try different cutoffs against saved cases without paying for another model call."
  build: "Turn one score into a review policy"
  steps:
    - title: "Ask one precise question."
      body: "Decide whether damage to the box counts or only damage to the item. Give reviewers and the model the same definition. Label a set of past tickets using that definition."
    - title: "Keep the evidence."
      body: "Ask for `boolean(evidence)` and read `damaged.probability` on an answered result. Store the score, model version and eventual outcome. Route refusals or missing evidence to a separate path."
    - title: "Pick a cutoff on reviewed cases."
      body: "Replay the scores with several cutoffs. Count incorrect flags and the cases that need a person. Choose a policy that fits the team’s capacity, then verify it on fresh cases."
  experiment: "How many tickets reach a person?"
  setup: "These six sample tickets have already been reviewed. Each bar shows a model score. The vertical line marks the cutoff. At or above the cutoff the app flags damage automatically. Everything else goes to a person."
  insight: "The intact package at 0.76 is a false alarm at the original cutoff. Raising the cutoff can prevent that error, but a higher cutoff also sends genuine damage reports to the queue."
  related: "workflows"
  link: "Put the review rule in a workflow"
---
A decision model can weigh a small set of possible answers. On supported providers, Ax exposes evidence alongside the answer for compatible fields such as booleans and classes. Keep open-ended explanations in a separate generation step.

A score of 0.8 does not guarantee 80% accuracy on your data. Compare scores with real outcomes before you automate a decision. Your application owns the review policy.
