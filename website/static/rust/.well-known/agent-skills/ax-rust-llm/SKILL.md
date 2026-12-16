---
name: "ax-rust-llm"
description: "Use when writing Rust code with `axllm` for using the generated Ax package, factory functions, package docs, examples, and API reference."
version: "25.6.12"
---
# Ax For Rust

Use this entry point when working with `axllm`. Read the guides relevant to the task before writing code. The guides are bundled locally; no additional skill installation is needed. Load more guides when a task crosses into another area.

## Choose A Guide

| Task | Read |
| --- | --- |
| Start a program, choose native factories, or find package docs and examples | [Quick reference](references/quickstart.md) |
| provider clients and model routing | [AxAI Providers](references/ax-rust-ai.md) |
| decision signatures and native questions | [Typesafe / Jev](references/ax-rust-typesafe.md) |
| audio and realtime provider mappings | [Ax Audio And Realtime](references/ax-rust-audio.md) |
| signatures, fields, schemas, and validation | [Ax Signatures](references/ax-rust-signature.md) |
| structured generation and tools | [AxGen Structured Generation](references/ax-rust-gen.md) |
| RLM agents and tools | [AxAgent](references/ax-rust-agent.md) |
| runtime sessions and actor-code execution | [AxAgent RLM Runtime](references/ax-rust-agent-rlm.md) |
| memory, recall, and dynamic skill loading | [AxAgent Memory And Skills](references/ax-rust-agent-memory-skills.md) |
| traces, logs, usage, and diagnostics | [AxAgent Observability](references/ax-rust-agent-observability.md) |
| agent evaluation and optimization artifacts | [AxAgent Optimize](references/ax-rust-agent-optimize.md) |
| choosing context maps, policy, optimization, and recall | [AxAgent Context Selection](references/ax-rust-agent-context.md) |
| workflow graphs and orchestration | [AxFlow](references/ax-rust-flow.md) |
| Pareto optimization and prompt evolution | [Ax GEPA](references/ax-rust-gepa.md) |
| evolving context playbooks | [Ax Playbook](references/ax-rust-playbook.md) |
| candidate improvement and evaluation feedback | [Ax Refinement Patterns](references/ax-rust-refine.md) |
| training the model behind a program | [Ax Training](references/ax-rust-train.md) |

For an agent with persistent recall, read the agent and memory guides. For a provider-backed workflow, read the AI, generation, and flow guides.

## Essential Conventions

- Use this language's native package API and examples; TypeScript call shapes are not interchangeable.
- Check the installed package version against the guide version before using an API from another release.
- Start with a focused guide. Use the package's `API.md`, `axir-api.json`, and `axir-capabilities.json` for exact signatures and supported surfaces.
- Specialist skills remain optional when separate skill entries are useful.
