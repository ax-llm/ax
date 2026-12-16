# agent() Agents

Use `agent()` to build either a short tool-using agent or a long-horizon RLM agent with a typed final response.

```{{fence}}
{{agentCode}}
```

Agents coordinate tools, child agents, runtime sessions, memories, skills, context policies, discovery, recall, shared fields, traces, usage, and final typed responses.

Pick the path by task shape:

- **Short agents:** quick tool calls, small child-agent composition, and compact final responses.
- **Long-horizon agents:** RLM runtime execution, context policy, context maps, memory, skills, and optimizer artifacts.

See [short agent examples]({{langRoot}}/examples/short-agents/) and [Advanced Start]({{langRoot}}/advanced-start/) for the broader Ax path.

{{< svg "agent-tree" "Agent tree" >}}

In TypeScript, `getExecutionPlan({ detail: true })` exposes the distiller, executor and responder used by both delivery modes. Use `onRun` to inspect completed or skipped stages and their usage. [Evaluate a different model for one stage](/typescript/subsystems/flow/#apply-the-same-search-to-an-agent) with a fresh agent per example.

To route a single stage, use `nodeModels` with `root/distiller`, `root/executor` or `root/responder` on either a regular or streaming call. Use a service object in TypeScript and a model name or router key in the generated packages. Stage settings take priority. In TypeScript, passing `ai` to the agent constructor also fixes the distiller and executor services. Pass the default service to the call to keep those stages available for search.

## Help the agent find the right tool (TypeScript) {#decision-options}

“Can it arrive before Friday?” is a delivery question, even if the word
“shipping” never appears. AxAgent already ranks tools locally. With a large
catalog, try giving a decision model the job of suggesting what to read first.

- Use `decisionOptions: { ai: specialist, mode: 'rank' }` for hints. Ax can rerank tool groups, skills and memory previews, then compare tools inside promising groups.
- Use `decisionOptions: { ai: specialist }` to preload selected context, including tool instructions, before the first turn.
- Leave the option out when the agent already has everything it needs. This avoids extra model calls.

Ranking can use up to two calls. Preloading uses at most one. The selector receives task text and candidate descriptions or previews.
Choosing a tool gives the agent no new permissions and runs nothing.
AxFlow’s `decisionModel` setting and the agent’s final responder are separate.

[Try the birthday delivery story](/building-blocks/decisions/#demo) ·
[Run the context selection example](/typescript/examples/long-agents/#preload-the-right-context-for-luna) ·
[Check a draft against its source](/typescript/subsystems/flow/#use-a-decision-model-before-and-after-generation)

## What It Does

`agent()` creates a structured agent program. The agent planner/executor/responder loop can call tools, delegate to child agents, inspect runtime state, ask for clarification, discover tools or skills, recall memory, and finish with a typed output object.

Actor code stages request one exact `javascriptCode` field. Native-capable providers use strict `json_schema`; providers without native schema support use validated `json_object`, so DeepSeek Agent execution does not depend on provider-visible tools. Generated-language distiller and executor stages make one validation correction attempt by default through `validation_retries`; an explicit zero disables the retry.

## Core Call Shape

```text
helper = agent(signature, options)
result = helper.forward(aiClient, inputs)
```

## Common Patterns

- Start with a signature that names the final answer fields.
- Add `fn()` tools for host data and side effects.
- Add child agents to the same callable list as tools.
- Use namespaces to keep tool calls readable.
- Enable discovery when available tools are too numerous to include in full.
- Save and restore state around clarification.
- Use context policies for long-running sessions.

### Short agent

{{agentMinimalExample}}

### Stream the answer

`streamingForward()` runs the distiller and the executor first, then streams the responder's answer as field deltas. A clarification or an executor error surfaces before any delta. Each delta carries a `version`: merge the deltas of one version (strings append, other values replace) and start over when the version changes. The citation check runs when the answer completes; an answer that cites evidence the run never gathered is sent back for a correction, which streams as a new version, and `onCitations` fires after the stream ends.

{{agentStreamingExample}}

### Namespaced tools and discovery

Use a flat `functions` list for small stable sets: local `fn()` tools, child agents, MCP clients, and runtime providers can all live beside each other. The actor sees those callables directly.

{{agentToolsExample}}

Use grouped functions when the catalog is large or easier to reason about by domain. Each group gives the actor a namespace plus module-level selection criteria; with `functionDiscovery: true`, concrete schemas are loaded only after the actor calls `discover(...)`. You rarely need to set the flag yourself: `autoUpgrade` (ON by default) enables discovery automatically once the inline tool docs get large, and likewise keeps oversized input values runtime-only with a truncated prompt preview when they aren't declared in `contextFields`. Explicit settings always win; pass `autoUpgrade: false` to opt out.

{{agentDiscoveryExample}}

For the cross-language smart-default path, see the Smart Defaults Agent in the [long-agent examples]({{langRoot}}/examples/long-agents/).

Grouped mode keeps big catalogs out of the prompt until needed. Keep the top-level list either flat or grouped. If a child agent belongs inside a group, pass `childAgent.getFunction()` inside the group's `functions` list.

### Memory, skills, and context policy

{{agentMemoryExample}}

{{agentContextPolicyExample}}

### Connect MCP servers

MCP clients can be passed as tool providers after initialization. Use the flat form when the server exposes a small, obvious tool set.

{{agentMCPFlatExample}}

Use grouped discovery when an MCP server has many tools, prompts, or resources. The group gives the actor a namespace and selection criteria before it asks to see detailed schemas.

{{agentMCPGroupedExample}}

## Production Notes

Trace actor turns, tool calls, child-agent calls, clarification, discovery, recall, context growth, token usage, and final typed outputs. Keep host functions narrow and typed. Let fatal infrastructure errors bubble; let task uncertainty become clarification or a typed final answer.

See [Tools]({{langRoot}}/concepts/tools/), [agent() API]({{langRoot}}/api/agent/), and [MCP]({{langRoot}}/concepts/mcp/).
