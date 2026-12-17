---
title: MCP & Tools
weight: 4
primitive: MCP
responsibility: Give AI access to the tools and data in your existing apps.
headline: Give your AI a way into your apps.
description: "Your store already knows what’s on the shelf. Connect it to Ax through MCP, a common way for apps to tell AI what information and actions they offer."
question: What can this inventory server do?
inputLabel: What you ask for
resultLabel: Sample server response
choices:
  - label: Discover tools
    input: "What can this store do?"
    result: "check_stock · get_delivery_date"
    why: "The server tells Ax which tools are available and what each one needs."
  - label: Read a resource
    input: "Read the latest inventory snapshot."
    result: "Blue headphones: East 3 · West 0"
    why: "A resource gives your program data from the server. It doesn’t have to execute a tool to read it."
  - label: Call a tool
    input: "Check stock for the blue headphones in East."
    result: "3 pairs available"
    why: "Ax asks the store to run the stock check and passes the result back to your app."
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
      body: "Connect Ax to the warehouse’s MCP server. Sign in with the account that should have access to this store."
    - title: Discover
      body: "Ask the server what it offers. If two warehouses both offer a stock check, give them distinct names so the agent knows which one to ask."
    - title: Give the program access
      body: "Choose which tools your agent can use. Your store still needs to check permissions before carrying out any request."
  experiment: Can the agent change the store?
  setup: "The customer has not confirmed a purchase. The server exposes both read-only and order-placing tools. Pick a requested operation and see what the store’s authorization rule allows."
  insight: "Check the customer’s permission before placing an order, even if the tool description says the action is safe."
  related: events
  link: React when the inventory changes
---
A **tool** performs an action, like checking stock. A **resource** provides information, like an inventory list. A **prompt** is a set of instructions the server can share.

If you already have a function in your app, [turn it into a tool](/typescript/concepts/tools/) with `fn()`. If the warehouse runs an MCP server, Ax can discover what it offers, handle sign-in and report progress on long jobs.

For online stores, Ax also supports the [Universal Commerce Protocol](https://github.com/ax-llm/ax/blob/main/docs/MCP_UCP.md#ucp) for catalogs, carts, checkout and orders. See [MCP subscriptions](/typescript/concepts/mcp-subscriptions/) for transport options and language-specific features.
