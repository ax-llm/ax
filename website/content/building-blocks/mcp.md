---
title: MCP & Tools
weight: 4
primitive: MCP
responsibility: Connect AI to the tools and data your applications already have.
headline: Give your AI a way into your apps.
description: "Your store already knows what’s on the shelf. Instead of rebuilding an integration for each AI feature, connect an MCP server and let Ax discover what the store can do."
question: What can this inventory server do?
inputLabel: What you ask for
resultLabel: Sample server response
choices:
  - label: Discover tools
    input: "What can this store do?"
    result: "check_stock · get_delivery_date"
    why: "The server supplies the names, descriptions and input schemas. Ax can discover them without a hand-written tool list."
  - label: Read a resource
    input: "Read the latest inventory snapshot."
    result: "Blue headphones: East 3 · West 0"
    why: "A resource gives your program data from the server. It doesn’t have to execute a tool to read it."
  - label: Call a tool
    input: "Check stock for the blue headphones in East."
    result: "3 pairs available"
    why: "Ax calls the selected tool through the live MCP client and preserves its structured result."
diagram: mcp-bridge
alt: An MCP connection exposes tools, resources and prompts from a server to an Ax program.
lesson: One connection, many capabilities
snippet: mcp
codeHeading: Connect a server and use its tools
examples: mcp
reference: /typescript/concepts/mcp/
reading: the MCP developer guide
next: agents
test: "Try a catalog that changes, a tool that returns an image, an expired token and a dropped connection. Test both successful and denied operations. Check the actual server calls, not just the agent’s reply."
guide:
  why: "The Model Context Protocol (MCP) is a shared way for an application to offer tools and information. Ax handles the connection so your AI code can work with a search service, a database connector or a store without learning each service’s wire protocol."
  build: Connect a server in three steps
  steps:
    - title: Connect
      body: "Use Streamable HTTP for a remote server, stdio for a local process where supported, or another supported transport. Authenticate the connection for the user or service that owns it."
    - title: Discover
      body: "Inspect tools, resource URIs, prompts and schemas. Give each connected client a distinct namespace so two tools with the same name can’t be confused."
    - title: Give the program access
      body: "Pass the live client through `mcp` to AxGen, AxAgent or AxFlow. Keep authorization in your app: discovery is not permission to execute."
  experiment: Can the agent change the store?
  setup: "The customer has not confirmed a purchase. The server exposes both read-only and order-placing tools. Pick a requested operation and see what the store’s authorization rule allows."
  insight: "Your app makes the authorization decision before a tool executes. Tool annotations can inform that decision, but are not proof of access or safety."
  related: events
  link: React when the inventory changes
---
**Tools** do things, like look up stock or create an order. **Resources** provide data, like a current stock list. **Prompts** are reusable instructions a server can share. Ax keeps all three connected to the native protocol rather than flattening them into text or losing tool identity in a generic function adapter.

Beyond straightforward tool calls, the MCP client handles authentication, OAuth, modern and legacy protocol negotiation, custom WebSocket and HTTP transports, long-running tasks, progress, cancellation, subscriptions and structured or multimodal results. Some advanced capabilities, including sampling and legacy inbound elicitation, are TypeScript-only. See [MCP subscriptions](/typescript/concepts/mcp-subscriptions/) for the precise protocol and lifecycle details.

You can also use a local function written with Ax’s `fn()` tool builder when you don't need a separate server. Choose a native MCP connection when another service already exposes one.
