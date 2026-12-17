---
aliases: ["/products/axir/"]
title: AxIR
weight: 13
primitive: AxIR
responsibility: See how Ax keeps six language libraries in sync.
headline: One framework. Six native languages.
description: Imagine your website uses TypeScript and your order system uses Go. If a reply is missing the order number, both should catch it. AxIR helps us keep those checks consistent.
question: Will Go catch the same error as TypeScript?
sequence: true
inputLabel: Example
resultLabel: What Ax does
choices:
  - label: Reference
    input: "A reply is missing a required order number."
    result: Record the error
    why: TypeScript rejects the reply. That becomes the expected result.
  - label: Compile
    input: "The shared AxIR rules say how to check required fields."
    result: Generate native code
    why: Go and four other languages get the same check.
  - label: Verify
    input: "Give Go the same reply with no order number."
    result: Go rejects it too
    why: If Go accepts it, the test fails.
diagram: axir-compiler
alt: Shared runtime definitions produce five native packages checked against TypeScript fixtures.
lesson: Why should the language matter?
snippet: quickStart
codeHeading: Compare native quick starts
api: ax
examples: generation
test: Give both versions of your app the same message with a missing order number. Do they both ask for the missing detail? Check how many times each one calls the model.
reading: AxIR compiler design
reference: https://github.com/ax-llm/ax/blob/main/docs/COMPILER.md
next: models
guide:
  why: "If one app accepts a missing order number and another rejects it, your customer might see an order confirmation for a request the warehouse never received."
  build: "How we keep the libraries in sync"
  steps:
    - title: "Save an example."
      body: "We record what the model said and what Ax should do next. For a missing order number, that might mean asking for a correction."
    - title: "Write the rule once."
      body: "We describe the check in AxIR. The Ax compiler turns that description into code for five other languages."
    - title: "Run the same check."
      body: "We feed every library the same recorded replies. Each one must produce the expected result in the same number of attempts."
  experiment: "Would this implementation pass?"
  setup: "An app asks whether “I like it” sounds positive or negative. The AI replies “neutral,” which isn’t a choice. Try three ways to handle that mistake."
  insight: "Guessing positive happens to work here. Checking that the app asked for a correction catches the shortcut."
  related: "generation"
  link: "See how validation works in a program"
---
AxIR is the language we use to describe rules that Ax libraries share. We check the results against TypeScript. You install the library for your language and write your app as usual.

Some features arrive in one language first. Check the [examples for your language](/typescript/examples/) when choosing a library.
