# ax() Generation

Use `ax()` to create a structured generation program from a signature.

```{{fence}}
{{axCode}}
```

Generation owns prompt construction, parsing, validation, retries, tools, streaming folds, traces, usage, demos, and field processors. It is the smallest useful Ax program.

## What It Does

`ax()` turns a signature into a runnable program. The program receives typed inputs, sends a provider request, parses structured outputs, validates fields, retries on parse or assertion failures, records traces/usage, and can call tools across multiple steps.

```mermaid
flowchart LR
  A["Signature"] --> B["Prompt render"]
  B --> C["Provider call"]
  C --> D["Streaming parse"]
  D --> E["Validate + assert"]
  E -->|pass| F["Typed output"]
  E -->|fail| G["Correction feedback"]
  G --> C
```

## Core Call Shape

```text
program = ax(signature, options)
result = program.forward(aiClient, inputs, runOptions)
```

Use `streamingForward()` when you need incremental output. Use `forward()` when the caller needs one parsed result object.

Merge streaming deltas per sample within a version and reset the merged output
when the version changes. If a stream fails mid-answer, a retry can continue
the version by replaying the same output. A retry that diverges or finishes with
less output starts a new version.

## Multi-Sampling

Set the target's `sampleCount` / `sample_count` option to ask a supported provider for N candidates. AxGen keeps the provider result index, parses and validates every structured candidate, then returns candidate 0 unless you attach a result-picker callback. The picker receives all `{ index, sample }` candidates and returns the winning list index; an index outside `0..N-1` is rejected.

OpenAI-compatible Chat maps the count to `n`, and Gemini maps it to `candidateCount`. Anthropic does not support this request shape and rejects counts greater than one explicitly.

## Structured Output Portability

The prompt always names every exact output wire key and shape; the provider schema is enforcement, not the only copy of the contract. In automatic mode, Ax uses strict `json_schema` when the model supports it. Without native schema support, a single required string or code field uses validated `json_object`; richer outputs use the synthetic `__axOutput` function when function calling is available, then fall back to validated `json_object` when it is not.

The JSON-object path rejects prose, Markdown fences, invented keys, missing fields, and invalid values, then uses the configured bounded validation retry. Structured-output provenance is available at `providerMetadata.ax.structured_output_rung`.

## Common Patterns

- Inline a string signature for small tasks.
- Pass a reusable `s()` signature when the contract is shared.
- Add tools when the program needs host data or side-effect boundaries.
- Add validation through fluent fields or Standard Schema where supported.
- Add assertions for whole-output invariants that should retry with feedback.
- Add streaming assertions for unsafe partial text.
- Use field processors for post-processing or streaming transforms.

### Tool-backed generation

{{axToolsExample}}

### MCP-backed generation

MCP servers become ordinary Ax functions after initialization. Use this when a direct `ax()` program needs a small set of external tools, prompts, or resources but does not need a full agent loop.

{{axMCPExample}}

For large MCP servers, keep the direct `ax()` path narrow. Prefer an agent with discovery when the server exposes many tools or when the model must plan multiple calls.

### Streaming output

{{axStreamingExample}}

### Date fields

`date`, `datetime`, `dateRange` and `datetimeRange` outputs take LLM-friendly text: `YYYY-MM-DD`; ISO 8601 with `Z` or an offset; or `YYYY-MM-DD HH:mm Zone` with an IANA zone name, `UTC`/`GMT`, an offset, or an abbreviation at its literal offset (`PST` is -08:00 all year; ambiguous ones such as `BST`, `IST` and `CST` are rejected with a correction). `PST`/`PDT` and `CDT` follow US usage; for Philippine time (`PST`) or Cuban daylight time (`CDT`), give an IANA name (`Asia/Manila`, `America/Havana`) or a UTC offset. A value the parser cannot read is a validation error that is retried with a correction. TypeScript returns `Date` values, and `{ start, end }` of them for ranges. The generated packages return the ISO 8601 text of those values when you set `parseDates` / `parse_dates`; without it they keep the model's text until the next major version.

{{axDatesExample}}

## Production Notes

Keep signatures small and specific. Put provider and model policy in `ai()` or forward options. Trace parse failures, retries, tool calls, max-step exits, token usage, and final parsed output shape. For tasks that need planning, memory, clarification, or delegation, move up to `agent()`.

See [ax() API]({{langRoot}}/api/ax/), [Tools]({{langRoot}}/concepts/tools/), [Signatures]({{langRoot}}/concepts/signatures/), and [MCP]({{langRoot}}/concepts/mcp/).
