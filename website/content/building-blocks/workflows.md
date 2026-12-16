---
aliases: ["/products/workflows/"]
title: Workflows
weight: 7
primitive: flow()
responsibility: Connect AI to your own code and decide what happens next.
headline: Handle a return, step by step.
description: A workflow is a series of steps your app follows to get a job done. With AxFlow, one step can ask AI to read a customer’s message and the next can check your store’s return policy.
question: What would you tell this customer?
requests:
  - label: Recent order
    anchor: complete
    message: "My headphones arrived cracked. Can you replace order #481?"
    order: 481
    days: 7
  - label: No order number
    anchor: missing-id
    message: "My headphones arrived cracked. Can I get a new pair?"
  - label: Older order
    anchor: exception
    message: "The left ear cup broke on order #502. Can I get a replacement?"
    order: 502
    days: 45
diagram: flow-branches
alt: With an order number, the app can look up the delivery date and the return policy at the same time. The reply needs both results.
lesson: Which steps can run together?
snippet: replyFlow
mermaid: true
codeHeading: Write a workflow as a diagram
api: flow
examples: flows
test: Try an order delivered exactly 30 days ago, then one delivered 31 days ago. With a 30-day policy, only the first qualifies. Leave out the order number and check that the store never gets a lookup request.
reading: the DSPy paper
reference: https://arxiv.org/abs/2310.03714
next: optimization
guide:
  why: "Once you have the order number, you can ask the store for the delivery date and the return policy at the same time. Wait for both answers before offering a replacement."
  build: "Where does AI help?"
  steps:
    - title: "Ask AI to find one thing."
      body: "Customers use different words. Give AI the message and ask for an order number. Leave it blank if they didn’t include one."
    - title: "Check the order in your app."
      body: "If there’s no number, ask for it. Otherwise, look up the order in the customer’s account. Use the store’s delivery date to count the days."
    - title: "Choose a reply."
      body: "Your return policy determines what you can offer. Once you know the answer, AI can help you say it in the customer’s language."
  experiment: "How long does the customer wait?"
  setup: "The order lookup takes 300 milliseconds. Choosing a reply takes another 100. Move the slider to make the policy lookup faster or slower."
  insight: "When both checks start together, you only wait for the slower one. You still make both calls."
  related: "agents"
  link: "Let an agent investigate an exception"
---
If the policy depends on the country you find in the order, the second check has to wait. Draw that connection in your workflow so each step has the information it needs.
