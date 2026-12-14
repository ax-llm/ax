---
aliases: ["/products/axir/"]
title: AxIR
supporting: true
weight: 8
primitive: AxIR
responsibility: Bring the same programming model to six native languages.
headline: One framework. Six native languages.
description: A TypeScript app and a Go service can use the same typed signature. AxIR lets Ax maintainers bring shared behavior to native packages you can call directly.
question: How does a feature reach your language?
choices:
  - [Reference, TypeScript, "Capture how the reference runtime handles a case, such as rejecting a missing required field. Store the input and expected behavior in a test fixture."]
  - [Compile, AxIR Core, "The compiler checks shared runtime definitions and emits source for Python, Java, C++, Go and Rust."]
  - [Verify, Native packages, "Run the same fixtures against each target. Check for differences in parsing, validation and error handling before release."]
diagram: axir-compiler
alt: Shared runtime definitions produce five native packages checked against TypeScript fixtures.
lesson: Share behavior across language boundaries
snippet: quickStart
codeHeading: Compare native quick starts
api: ax
examples: generation
test: From the repository root, run npm run axir:conformance:check to check fixtures and npm run test:axir for the compiler suite. Compare the supported capabilities before choosing a package.
reading: AxIR compiler design
reference: https://github.com/ax-llm/ax/blob/main/docs/COMPILER.md
next: models
guide:
  why: "Imagine a Go service and a Python evaluation job reading the same class field. If one accepts an unknown label while the other retries, their reports disagree. AxIR gives maintainers a way to test that behavior across native libraries."
  build: "Follow a change from reference to release"
  steps:
    - title: "Specify a behavior that users can observe."
      body: "Record the signature, input, scripted model replies and expected result in a conformance fixture. Include the number of requests. A correct value after an unnecessary retry still changes cost."
    - title: "Change the shared definition."
      body: "For a portable runtime change, edit the relevant definitions under `ir/axcore/` and regenerate with `npm run axir:generate-packages`. Keep host-specific integrations in their adapters."
    - title: "Compare the native result."
      body: "Run `npm run axir:verify:dev -- --targets python` for a focused check. Inspect mismatches in the output and call trace, then verify every affected target before release. Application developers can simply install their native package."
  experiment: "Would this implementation pass?"
  setup: "A real Ax fixture asks for positive or negative sentiment on “I like it.” The scripted replies are neutral, then positive. One validation retry is allowed. Inspect the expected trace against three possible implementations."
  insight: "Matching the final label alone misses a shortcut that guesses the result after one request. The fixture checks both the output and the request count without calling a live model."
  related: "generation"
  link: "See how validation works in a program"
---
TypeScript supplies the reference behavior. The Ax compiler reads shared runtime definitions written in AxIR and generates native libraries for the other five languages. You install the library for your language and use its own types, functions and tooling.

The compiler builds Ax itself. Your application stays in its original language. Coverage can differ across packages, so check the examples and API for your target.
