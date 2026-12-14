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
---
TypeScript supplies the reference behavior. The Ax compiler reads shared runtime definitions written in AxIR and generates native libraries for the other five languages. You install the library for your language and use its own types, functions and tooling.

The compiler builds Ax itself. Your application stays in its original language. Coverage can differ across packages, so check the examples and API for your target.
