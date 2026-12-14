---
aliases: ["/products/generation/"]
title: Generation
weight: 2
primitive: ax()
responsibility: Describe a task with typed inputs and outputs.
headline: Turn a message into data your app can use.
description: Your customer writes a paragraph. Your app needs an order number and a reason. Describe those fields in a signature and AxGen checks the result.
question: What can you extract from a message?
choices:
  - [Damage, "“My headphones arrived cracked. Can you replace order #481 before Friday?”", '{ "orderId": 481, "issue": "damage" }']
  - [Delay, "“Where’s order 502? It’s a week late.”", '{ "orderId": 502, "issue": "delay" }']
  - [Missing ID, "“The left ear cup is cracked.”", '{ "issue": "damage" }']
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
---
A **signature** describes what goes in and what comes back. For this ticket, use `message:string -> orderId?:number, issue:class "damage, delay, other"`. An optional field lets the app ask for missing information.

Ax extends DSPy signatures with types and constraints. AxGen builds the prompt, parses the response and can send validation feedback to the model for a retry. Your code receives fields it can use directly.
