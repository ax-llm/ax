---
aliases: ["/products/generation/"]
title: Generation
weight: 2
primitive: ax()
responsibility: Turn a message into fields like an order number and an issue.
headline: Turn a message into data your app can use.
description: Your customer writes a paragraph. Your app needs an order number and a reason. Describe those fields in a signature and AxGen checks the result.
question: What’s in the message?
inputLabel: Customer message
resultLabel: Fields your app gets
choices:
  - label: Damage
    input: "My headphones arrived cracked. Can you replace order #481 before Friday?"
    result: '{ "orderId": 481, "issue": "damage" }'
  - label: Delay
    input: "Where’s order 502? It’s a week late."
    result: '{ "orderId": 502, "issue": "delay" }'
  - label: Missing ID
    input: "The left ear cup is cracked."
    result: '{ "issue": "damage" }'
diagram: signature-runtime
alt: AxGen turns a signature and examples into a model request, validates the response and can retry.
lesson: Give the model a contract
snippet: ticket
codeHeading: Extract the ticket fields
api: ax
examples: generation
test: Send messages with missing IDs, extra numbers and unfamiliar issues. Check the extracted values against labels as well as checking their types. A number can pass validation and still be the wrong order.
reading: DSPy Assertions
reference: https://arxiv.org/abs/2312.13382
next: decisions
guide:
  why: "Use a signature when another part of your app needs to act on the answer. A shipping form can read `orderId` directly, and a missing value can trigger a follow-up question. Both paths are explicit in the same function."
  build: "Build an extractor you can trust"
  steps:
    - title: "Start from the next line of code."
      body: "If your router switches on `issue`, list exactly the cases it handles. Include `other` so a billing complaint has somewhere to go."
    - title: "Represent missing information."
      body: "The `?` in `orderId?:number` lets the field be absent. Check for that before calling the order service. A made-up default like zero would look like a real number."
    - title: "Check the business rule separately."
      body: "Use `addAssert()` when the model can repair a mistake with feedback. Check account ownership against your database in application code before returning any order details."
  experiment: "A valid number can still be wrong"
  setup: "“I bought 2 pairs of headphones on order #481. Both arrived cracked.” Compare possible replies from a model. Which errors can a signature catch?"
  insight: "The signature catches an unsupported label. The application can also check the order reference against the message and the signed-in customer’s records. A retry is only useful when the model has enough information to correct itself."
  related: "decisions"
  link: "Use evidence for a bounded choice"
---
A **signature** describes what goes in and what comes back. For this ticket, use `message:string -> orderId?:number, issue:class "damage, delay, other"`. An optional field lets the app ask for missing information.

Ax extends DSPy signatures with types and constraints. AxGen builds the prompt, parses the response and can send validation feedback to the model for a retry. Your code receives fields it can use directly.

If two valid replies differ in quality, you can [score several drafts or refine one with feedback](https://github.com/ax-llm/ax/blob/main/docs/REFINE.md). Use [evaluation](/building-blocks/evaluation/) to check that the extra calls improve the answer.
