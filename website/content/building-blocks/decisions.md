---
aliases: ["/products/decisions/"]
title: Decisions
weight: 3
primitive: Decision model
responsibility: Answer a bounded question with measurable evidence.
headline: Which tickets need a second look?
description: A customer says the box is crushed. Should you flag damage or ask a person to check? Move the cutoff to see how the same evidence can lead to a different action.
question: What happens at the cutoff?
diagram: decision-policy
alt: Compare the probability of damage to a threshold in code, then flag damage or request review.
lesson: Separate the score from the policy
snippet: decisionEvidenceExample
codeHeading: Rank help articles for a refund question
api: ai
examples: generation
test: Have reviewers label past tickets using the same definition of damage. Choose a cutoff on a validation set, then measure false flags, genuine reports sent for review and total queue size on fresh tickets. Test a refusal and a probability exactly at the cutoff. Repeat calibration when you change models.
reading: On Calibration of Modern Neural Networks
reference: https://arxiv.org/abs/1706.04599
next: agents
guide:
  why: "A crushed box tells you something about the packaging. It tells you very little about the item inside. Decide which question matters before you label tickets. Here, damage to either the box or its contents counts."
  build: "From a ticket to a review queue"
  steps:
    - title: "Read the evidence."
      body: "With `boolean(evidence)`, Ax returns the yes/no answer in `value` and the probability of yes in `probability`. `provenance.source` tells you whether the provider supplied the evidence directly (`native`) or Ax asked a generative model for it (`elicited`)."
    - title: "Handle refusals explicitly."
      body: "By default, a refusal raises `AxDecisionRefusalError`. The demo uses `refusal return` so the app can check `status` first. Only an answered ticket can pass the cutoff. A refusal goes straight to review."
    - title: "Route the work in AxFlow."
      body: "Set `decisionModel` to route compatible questions to a specialist. Keep `reply:string` in a separate step. If you ask for prose alongside the decision, the main model handles both. [Explore routing in six languages](/typescript/subsystems/flow/#automatic-decision-routing-typescript)."
    - title: "Check a draft against its source."
      body: "A receipt says CAD 42. A draft says USD 42. Ask separately whether the amount and currency match. A failing check can block the draft or trigger one verified retry. [Try the invoice example](/typescript/examples/flows/#rerank-documents-and-verify-extracted-fields)."
  experiment: "What does one fewer false alarm cost?"
  setup: "Each row shows a reviewed ticket and its original probability of damage. Start at 0.70, then try 0.77. Watch which tickets move to the review queue."
  insight: "At 0.70 the app flags three tickets, including an intact package at 0.76. At 0.77 the false alarm disappears, but the damaged package at 0.72 also goes to a person. The queue grows from three tickets to five."
  related: "workflows"
  link: "Put the review rule in a workflow"
---
Move the cutoff from 0.72 to 0.73 and the ticket goes to a person. Save each probability with the model version and the outcome. You can then replay new cutoffs without another model call and check whether roughly 72% of reports near 0.72 really describe damage.

Choose the output that fits the question. A **boolean** answers yes or no. A **class** picks one label, such as damage, delay or other. A **score** places an answer on an ordered scale. In the help article example below, `relevant.value` answers whether an article qualifies and `relevance.value` ranks it from 0 (irrelevant) to 3 (direct answer).
