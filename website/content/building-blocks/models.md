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
guide:
  why: "A voice note and an email can share the same ticket extractor. Give each channel the input handling it needs, then send the resulting text through one program. You can change the model for a single channel without touching the code that routes orders."
  build: "Add voice to an email queue"
  steps:
    - title: "Start with one text contract."
      body: "Define the fields your queue reads with `ax()`. Save a handful of messages and the expected fields, including at least one missing order number."
    - title: "Adapt the input at the edge."
      body: "Choose a client with transcription support for recordings. Pass the transcript into the same `extract.forward()` call as the email text. Keep the original audio reference for disputed transcriptions."
    - title: "Compare interchangeable clients."
      body: "Pass a second client to the extractor. Record whether the order number survived both steps and how long the whole request took. A cheap transcription that drops digits can cost you a second support call."
  experiment: "When does a separate transcription step pay off?"
  setup: "Imagine 100 tickets. A text call costs 1¢ and transcribing a voice note adds 4¢. A single model that handles either format costs 2¢ per ticket. Change the mix of voice notes and emails."
  insight: "The two routes break even at 25 voice notes. In production, compare cost per correctly routed ticket and include retries. These prices are illustrative."
  related: "generation"
  link: "Define the shared extractor"
---
An Ax program receives its model when you run it. That lets you compare providers without rewriting the program. The client handles the provider’s request format, streaming events and usage reporting.

For the local example, replace `your-model-id` with the model served at that address. Use the endpoint’s own credentials if it requires authentication.

Model capabilities vary. Check support for audio, caching, tools and reasoning controls before enabling them. A local OpenAI-compatible endpoint can handle text while a hosted model handles voice.
