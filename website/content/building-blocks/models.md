---
aliases: ["/products/models/"]
title: Models
supporting: true
weight: 1
primitive: ai()
responsibility: Connect to a model and use its native features.
headline: Switch models. Keep your function.
description: A support ticket might arrive by email, voice or photo. Connect the right model for the job and keep the same inputs and outputs in your app.
question: What does this ticket need?
choices:
  - [Voice, OpenAI, "Transcribe the voice message and pass the text to the same extraction function you use for email. For a live conversation, use the realtime API."]
  - [Long policy, Gemini, "Cache a shared returns policy for repeated questions. Check the model’s minimum cache size and storage price first."]
  - [Complex case, Claude, "Give a reasoning model more thinking time to reconcile conflicting warranties. Track the extra latency."]
diagram: provider-router
alt: A single AI client connects the same program to different provider APIs.
lesson: Keep the provider controls you need
snippet: provider
codeHeading: Connect a provider
api: ai
examples: generation
test: Run the same set of tickets through two clients. Compare valid answers, median latency and cost per correct answer. Include retries in the total.
reading: Ax provider guide
reference: /typescript/concepts/llms/
next: generation
---
An Ax program receives its model when you run it. That lets you compare providers without rewriting the program. The client handles the provider’s request format, streaming events and usage reporting.

For the local example, replace `your-model-id` with the model served at that address. Use the endpoint’s own credentials if it requires authentication.

Model capabilities vary. Check support for audio, caching, tools and reasoning controls before enabling them. A local OpenAI-compatible endpoint can handle text while a hosted model handles voice.
