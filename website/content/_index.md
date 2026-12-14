---
title: "Ax"
description: "Build AI features and agents in your app with typed model calls, workflows, agents and evaluation tools. Native libraries for TypeScript, Python, Java, C++, Go, and Rust."
---

<!-- Shortcode calls must start at column 0: Hugo re-indents shortcode output
     to match call-site indentation, which corrupts pre/chroma content.
     scripts/check-website-links.mjs enforces this on the built HTML. -->

<div data-home-language-root data-active-language="typescript" data-home-stats data-repo="ax-llm/ax" data-npm-package="@ax-llm/ax">

{{< home-world >}}

{{< building-blocks >}}

<section class="home-section home-quick-install" aria-labelledby="quick-install" data-ticket-lab>
<div class="home-section-heading home-section-heading-wide">
  <p class="home-section-label">Quick start</p>
  <h2 id="quick-install">Your first AI feature in 5 minutes.</h2>
  <p>Turn a customer message into an order number and an issue your app can route. Try a message without an order number to see what changes.</p>
</div>
<div class="world-start">
<div>
  <h3>1. Try a support ticket</h3>
{{< ticket-lab >}}
</div>
<div class="world-install">
  <h3>2. Build it in your language</h3>
  <div class="home-quick-install-bar">
{{< home-language-controls >}}
    <label class="ticket-provider"><span class="sr-only">Model provider</span>
      <select data-example-provider>
        <option value="openai" data-key="OPENAI_API_KEY">OpenAI</option>
        <option value="google-gemini" data-key="GOOGLE_API_KEY">Gemini</option>
        <option value="anthropic" data-key="ANTHROPIC_API_KEY">Anthropic</option>
      </select>
    </label>
  </div>
{{< home-install >}}
  <div class="home-hero-panel" aria-label="Ticket code">
    <div class="world-example-controls">
      <div class="home-example-tabs" role="group" aria-label="Code to display">
        <button type="button" data-home-example-tab="ticket" aria-pressed="true">Snippet</button>
        <button type="button" data-home-example-tab="complete" aria-pressed="false">Full runnable code</button>
      </div>
      <a href="/typescript/quick-start/" data-home-lang-href="quick-start/">Setup guide →</a>
    </div>
{{< ticket-code >}}
  </div>
</div>
</div>
<details class="world-more"><summary>Using Claude Code, Cursor, or another coding assistant?</summary>
<div class="home-agent-strip">
  <p>Give your coding assistant the Ax API guide and examples for your language.</p>
{{< home-install field="skillsCommand" class="home-install-skills" label="Install Ax agent skills" >}}
  <a class="home-agent-strip-link" href="/typescript/skills/" data-home-lang-href="skills/">Browse agent skills</a>
</div>
</details>
</section>

<section class="home-section home-foundations" aria-labelledby="why-ax">
<div class="home-section-heading">
  <p class="home-section-label">Next steps</p>
  <h2 id="why-ax">What can you build from here?</h2>
</div>
<nav class="ticket-next" aria-label="Extend the ticket example">
  <a href="/building-blocks/agents/"><img width="76" height="76" src="/products/agents.webp" alt="" loading="lazy"><span><strong>Add tools →</strong>Let an agent look up the order and check stock.</span></a>
  <a href="/building-blocks/workflows/"><img width="76" height="76" src="/products/workflows.webp" alt="" loading="lazy"><span><strong>Build a workflow →</strong>Check inventory and the return policy in parallel.</span></a>
  <a href="/building-blocks/optimization/"><img width="76" height="76" src="/products/optimization.webp" alt="" loading="lazy"><span><strong>Improve accuracy →</strong>Test delivery promises against real customer requests.</span></a>
</nav>
</section>

<div class="home-guides">
<details class="world-more"><summary>Providers and model capabilities</summary>
<section class="home-section home-model-section" aria-labelledby="use-any-model">
<div class="home-section-heading">
  <p class="home-section-label">LLM providers</p>
  <h2 id="use-any-model">Use each model’s native features.</h2>
  <p>Use <code>ai()</code> to connect to a hosted model or a local endpoint. Choose OpenAI for a realtime voice conversation, Gemini to reuse cached context, or Claude to control how much thinking a task gets. Check feature support for your chosen model and SDK.</p>
  <p>For yes or no questions and classification, <strong>Typesafe’s Jev models</strong> can return probabilities alongside decisions. <a href="/typescript/subsystems/ai/#typesafe-jev" data-home-lang-href="subsystems/ai/#typesafe-jev">Explore Jev support and examples</a>.</p>
</div>
<div class="home-provider-layout home-provider-layout-simple">
  <div>
    <div class="home-provider-strip" aria-label="Supported provider examples">
      <span>OpenAI</span>
      <span>Claude</span>
      <span>Gemini</span>
      <span>Typesafe / Jev</span>
      <span>OpenAI-compatible</span>
      <span>Local</span>
    </div>
{{< home-code topic="provider" group="provider" compact="true" label="Provider setup" >}}
    <p class="home-inline-note">Need routing, embeddings, audio, or context caching? <a href="/typescript/concepts/llms/" data-home-lang-href="concepts/llms/">Read the LLM guide</a>.</p>
  </div>
  <div class="home-provider-visual">
{{< svg "provider-router" "Provider router map" >}}
  </div>
</div>
</section>

</details>
<details class="world-more"><summary>Voice, transcription and realtime audio</summary>
<section class="home-section home-audio-section" aria-labelledby="audio">
<div class="home-section-heading">
  <p class="home-section-label">Audio</p>
  <h2 id="audio">Build text, voice, and realtime AI apps.</h2>
  <p>Turn recordings into transcripts, generate spoken responses, or build a voice conversation. Choose a model and audio API that support the experience you need.</p>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <h3>Choose what your app needs to hear or say.</h3>
    <ul class="home-method-list">
      <li><code>ai.transcribe(...)</code> for batch speech-to-text.</li>
      <li><code>ai.speak(...)</code> for batch text-to-speech.</li>
      <li><code>speech:audio</code> for a program that returns generated speech alongside other fields.</li>
      <li><code>.chat()</code> audio config for conversational or realtime audio turns.</li>
      <li>Agents can transcribe audio inputs and work with the resulting text.</li>
    </ul>
    <p><a href="/typescript/concepts/llms/" data-home-lang-href="concepts/llms/">Read the LLM guide</a> or <a href="/typescript/examples/#llm-media" data-home-lang-href="examples/#llm-media">open media examples</a>.</p>
  </div>
  <div>
{{< home-code topic="audio" group="audio" >}}
  </div>
</div>
<div class="home-card-grid three-up">
  <article class="home-marketing-card">{{< home-icon "activity" "icon-blue" >}}<h3>Transcribe and speak</h3><p>Turn a recording into text or generate an audio file from a written response.</p></article>
  <article class="home-marketing-card">{{< home-icon "message-circle" "icon-teal" >}}<h3>Conversational audio</h3><p>Build a spoken conversation using a provider’s supported audio chat or realtime API.</p></article>
  <article class="home-marketing-card">{{< home-icon "brain" "icon-green" >}}<h3>Agent audio</h3><p>Give an agent a recording to work from and return a spoken response.</p></article>
</div>
</section>
</details>

<details class="world-more"><summary>Signatures and validation</summary>
<section class="home-section home-code-story home-chapter-start" aria-labelledby="why-signatures">
<div class="home-section-heading">
  <p class="home-section-label">Your first AI call · DSPy</p>
  <h2 id="why-signatures">Describe the input and output. Ax handles the model call.</h2>
  <p>A signature is a short description of the inputs you provide and the outputs you want. In the ticket example, text goes in and an order number and issue come back. Ax extends DSPy signatures with constraints, nested fields and multimodal inputs.</p>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <h3>Get results your app can use.</h3>
    <p>Ax parses the response into fields, checks their types and constraints, and can retry with feedback when validation fails. These checks enforce the requested format; evaluate the answers too when correctness matters.</p>
    <div class="home-badge-row"><span>Validation</span><span>Streaming</span><span>Tools</span><span>Traces</span><span>Optimization</span></div>
  </div>
  <div>
{{< svg "semantic-network" "Signature contract network" >}}
  </div>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <p class="home-section-label">Signature pipeline</p>
    <h3>Ax handles the steps around the model call.</h3>
    <p>Your signature supplies the prompt fields and output checks. Ax calls the model, reads its response, and returns the declared fields. You can also stream results and inspect the steps when something goes wrong.</p>
  </div>
  <div>
{{< svg "signature-runtime" "Signature to runtime pipeline" >}}
  </div>
</div>
<div class="home-signature-grid">
  <article class="home-code-card">
    <div class="home-card-icon icon-violet" aria-hidden="true">S</div>
    <h3>Signature syntax</h3>
{{< home-code topic="signatureString" group="signature-string" compact="true" label="Signature syntax" >}}
    <p>Name the inputs and outputs in one line. Use arrays, dates, numbers, and other field types to describe the result you need.</p>
  </article>
  <article class="home-code-card">
    <div class="home-card-icon icon-teal" aria-hidden="true">R</div>
    <h3>Rules in the signature</h3>
{{< home-code topic="signatureRich" group="signature-rich" compact="true" label="Rules in the signature" >}}
    <p>Limits, formats, and nested objects, checked on every reply.</p>
  </article>
  <article class="home-code-card">
    <div class="home-card-icon icon-blue" aria-hidden="true">Z</div>
    <h3>Structured schema output</h3>
{{< home-code topic="signatureSchema" group="signature-schema" compact="true" label="Structured schema output" >}}
    <p>Use a supported schema builder to define the output shape and constraints, such as a score from one to ten.</p>
  </article>
</div>
</section>

</details>
<details class="world-more"><summary>Eight examples of typed inputs and outputs</summary>
<section class="home-section" aria-labelledby="declare-capabilities">
<div class="home-section-heading">
  <p class="home-section-label">Patterns</p>
  <h2 id="declare-capabilities">Small tasks start with a few fields.</h2>
  <p>These signature examples describe a task’s inputs and outputs. Run the program with a model and input values, as shown in the quick start. Choose your language to see the equivalent syntax.</p>
</div>
<div class="home-pattern-grid">
  <article>{{< home-icon "tags" "icon-violet" >}}<h3>Classification</h3><p>Categorize text into predefined classes.</p>
{{< home-code topic="patterns.classification" group="pattern-classification" compact="true" label="Classification" >}}
  </article>
  <article>{{< home-icon "file-text" "icon-teal" >}}<h3>Extraction</h3><p>Pull structured data from unstructured text.</p>
{{< home-code topic="patterns.extraction" group="pattern-extraction" compact="true" label="Extraction" >}}
  </article>
  <article>{{< home-icon "message-circle" "icon-green" >}}<h3>Question answering</h3><p>Answer questions with provided context.</p>
{{< home-code topic="patterns.qa" group="pattern-qa" compact="true" label="Question answering" >}}
  </article>
  <article>{{< home-icon "image" "icon-amber" >}}<h3>Ask about an image</h3><p>Provide a photo and a question about it.</p>
{{< home-code topic="patterns.multimodal" group="pattern-multimodal" compact="true" label="Image questions" >}}
  </article>
  <article>{{< home-icon "shield" "icon-rust" >}}<h3>Make a decision</h3><p>Ask the model for a yes-or-no result based on the inputs.</p>
{{< home-code topic="patterns.decision" group="pattern-decision" compact="true" label="Decision" >}}
  </article>
  <article>{{< home-icon "zap" "icon-blue" >}}<h3>Generate text</h3><p>Turn a topic into text. Use the streaming API to receive it incrementally.</p>
{{< home-code topic="patterns.generation" group="pattern-generation" compact="true" label="Text generation" >}}
  </article>
  <article>{{< home-icon "languages" "icon-violet" >}}<h3>Translation</h3><p>Translate text into the language you request.</p>
{{< home-code topic="patterns.translation" group="pattern-translation" compact="true" label="Translation" >}}
  </article>
  <article>{{< home-icon "list-checks" "icon-teal" >}}<h3>Summarize a document</h3><p>Return a summary and key points from one task.</p>
{{< home-code topic="patterns.summarization" group="pattern-summarization" compact="true" label="Summarization" >}}
  </article>
</div>
</section>
</details>

<details class="world-more"><summary>Workflows and business rules</summary>
<section class="home-section world-flow" aria-labelledby="workflows">
<div class="home-section-heading">
  <p class="home-section-label">AxFlow</p>
  <h2 id="workflows">Keep business rules in code.</h2>
  <p>Let a model read the message. Use ordinary code to decide which orders qualify for a replacement. AxFlow connects those steps and can run independent checks in parallel.</p>
</div>
<ol class="world-route">
  <li><strong>AxGen</strong>Extract the order number</li>
  <li><strong>AxFlow</strong>Check the return policy</li>
  <li><strong>AxAgent</strong>Find a delivery option</li>
  <li><strong>AxGen</strong>Draft a reply for approval</li>
</ol>
<a href="/typescript/subsystems/flow/" data-home-lang-href="subsystems/flow/">Build a workflow →</a>
<div class="home-resource-row home-resource-row-tight home-flow-mermaid" id="flows-as-diagrams">
  <div>
    <p class="home-section-label">Flows as diagrams</p>
    <h3>Write a whole workflow as a Mermaid diagram.</h3>
    <p>Put each step's signature on a <code>%%ax</code> line. Ax wires the steps by field name and turns labelled arrows into branches.</p>
    <p><a href="/typescript/subsystems/flow/#mermaid-source" data-home-lang-href="subsystems/flow/#mermaid-source">See the flow diagram format</a>.</p>
  </div>
  <div>
{{< svg "flow-mermaid" "The support flow as a diagram" >}}
  </div>
  <div class="home-flow-code">
{{< home-code topic="flowMermaid" group="flow-mermaid" compact="true" label="Flow from a diagram" >}}
  </div>
</div>
</section>

</details>
<details class="world-more"><summary>Agents, tools and memory</summary>
<section class="home-section home-agent-section home-chapter-start" data-home-foundation="rlm" aria-labelledby="agents-that-work">
<div class="home-section-heading home-agent-heading">
  <p class="home-section-label">AxAgent · Recursive Language Models</p>
  <h2 id="agents-that-work">Build agents that work through data and tools.</h2>
  <p>An agent works through a task over several steps. With the RLM approach, the agent writes and runs code against data and tools, then uses the results to decide what to do next. Large inputs can stay in its runtime session, with selected evidence passed to the model.</p>
  <p>Try the <a href="https://github.com/ax-llm/ax/blob/main/src/examples/agent-grounded-audit.ts">grounded-audit example</a>: an agent audits a 250-row ledger and checks its totals and flagged transactions against an answer calculated in ordinary code. The published results describe this specific task and the models tested. <a href="/typescript/agents/performance/" data-home-lang-href="agents/performance/">See the measurements</a>.</p>
</div>
<div class="home-card-grid three-up home-agent-tier-grid">
  <article class="home-marketing-card home-agent-tier-card">{{< home-icon "zap" "icon-blue" >}}<h3>Answer using a few tools <span>Micro agents</span></h3><p>Start with a small task, the functions it needs, and the fields you want in the reply.</p><p><a href="/typescript/agents/micro/" data-home-lang-href="agents/micro/">Micro agents</a></p></article>
  <article class="home-marketing-card home-agent-tier-card">{{< home-icon "tools" "icon-teal" >}}<h3>Coordinate tools and specialists <span>Standard agents</span></h3><p>Let an agent find relevant tools, delegate work to specialist agents, and ask for clarification.</p><p><a href="/typescript/agents/standard/" data-home-lang-href="agents/standard/">Standard agents</a></p></article>
  <article class="home-marketing-card home-agent-tier-card">{{< home-icon "brain" "icon-green" >}}<h3>Work through larger tasks <span>Long-horizon agents</span></h3><p>Keep useful state, memory, and instructions available as an agent works through a longer job.</p><p><a href="/typescript/agents/long-horizon/" data-home-lang-href="agents/long-horizon/">Long-horizon agents</a></p></article>
</div>
<div class="home-agent-code">
{{< home-code topic="agent" group="agent" >}}
</div>
<div class="home-agent-layout">
  <div class="home-chart-panel">
{{< svg "rlm-loop" "RLM loop" >}}
  </div>
  <div class="home-agent-feature-grid">
    <article><h3>Find the right tools</h3><p>Discovery lets the agent load the tools it needs as it works, even when many are available.</p></article>
    <article><h3>Keep track of the task</h3><p>Context maps and summaries help the agent find relevant information without rereading the whole conversation.</p></article>
    <article><h3>Reuse useful knowledge</h3><p>Add memory for information worth recalling and skills for instructions the agent can use again.</p></article>
    <article><h3>Improve against your tests</h3><p>Use <code>agent.optimize(...)</code> with examples and scoring criteria to evaluate changes to agent behavior.</p></article>
  </div>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <p class="home-section-label">Function discovery</p>
    <h3>Connect tools and specialist agents as the job grows.</h3>
    <p>Group related tools and give specialist agents focused jobs. The main agent can discover those capabilities when it needs them.</p>
  </div>
  <div>
{{< svg "agent-tree" "Agent function discovery tree" >}}
  </div>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <p class="home-section-label">Context policy</p>
    <h3>Keep the work available between steps.</h3>
    <p>Store intermediate results in the runtime and use summaries to track progress. Context policies control how much of the conversation the model sees on later turns.</p>
  </div>
  <div>
{{< svg "context-growth" "Context growth chart" >}}
  </div>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <p class="home-section-label">MCP and tools</p>
    <h3>Connect your AI to tools and services.</h3>
    <p>Tools let your AI call functions in your application. MCP (Model Context Protocol) is a standard way to connect tools from other services. Ax can use both in a task or an agent.</p>
    <p><a href="/typescript/concepts/mcp/" data-home-lang-href="concepts/mcp/">Read the MCP guide</a> or <a href="/typescript/concepts/tools/" data-home-lang-href="concepts/tools/">open the tools guide</a>.</p>
  </div>
  <div>
{{< svg "mcp-bridge" "MCP bridge" >}}
  </div>
</div>
<div class="home-actions home-section-actions">
  <a href="/typescript/agents/" data-home-lang-href="agents/">Build an agent</a>
  <a class="home-button-secondary" href="/typescript/agents/performance/" data-home-lang-href="agents/performance/">Performance &amp; measurements</a>
  <a class="home-button-secondary" href="/typescript/concepts/optimization/" data-home-lang-href="concepts/optimization/">Optimization guide</a>
</div>
</section>
</details>
</div>

<section class="home-section home-optimization-section" aria-labelledby="optimize-frontiers">
<div class="home-section-heading">
  <p class="home-section-label">Optimization · GEPA</p>
  <h2 id="optimize-frontiers">Did the new prompt actually help?</h2>
  <p>The customer asked for delivery <strong>before Friday</strong>. Try both instructions and see which one keeps that promise.</p>
</div>
{{< score-replies >}}
<p>Ax can run this experiment for you. Its GEPA optimizer uses failed cases to propose and test new instructions. <a href="/building-blocks/optimization/">See how optimization works →</a></p>
<details class="world-more"><summary>Compare accuracy, latency and cost</summary>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <h3>Choose the results that fit your app.</h3>
    <p>Compare accuracy, cost and latency on held-out cases, then test the winner on fresh examples. Save the version you want to ship. Tuning happens separately from production requests.</p>
    <p><a href="/typescript/concepts/optimization/" data-home-lang-href="concepts/optimization/">Read optimization docs</a> or <a href="/typescript/api/optimize/" data-home-lang-href="api/optimize/">open the optimize API</a>.</p>
  </div>
  <div>
{{< svg "pareto-frontier" "GEPA Pareto frontier" >}}
  </div>
</div>
<p class="home-inline-note"><a href="https://github.com/ax-llm/ax/blob/main/src/examples/typescript/optimization/gepa-optimization.ts">Run the GEPA email classifier</a> to measure the original and tuned prompts on the same three validation messages. This small example demonstrates the measurement method.</p>
</details>
</section>

<details class="world-more"><summary>Train a model with your own examples</summary>
<section class="home-section home-training-section" aria-labelledby="train-your-model">
<div class="home-section-heading">
  <p class="home-section-label">Train your own model · RL</p>
  <h2 id="train-your-model">Teach a small model your exact job.</h2>
  <p>The same examples and score can train an open model, not just its prompt. Try it free on Tinker.</p>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <h3>Practice with a scorecard.</h3>
    <p>Ax runs your program many times, scores every try with your metric, and a trainer makes the model more like its best tries. That is reinforcement learning, and nobody has to label answers.</p>
    <p>Tinker from Thinking Machines trains and serves small open models like Inkling 2 Mini, and its free tier covers training. Your program can stay in any Ax language.</p>
    <p><a href="/typescript/training/" data-home-lang-href="training/">Learn how training works</a> or <a href="/typescript/training/tinker/" data-home-lang-href="training/tinker/">try it free on Tinker</a>.</p>
  </div>
  <div>
{{< svg "training-loop" "The Ax training loop" >}}
  </div>
</div>
</section>
</details>

<section class="home-section home-production-section" aria-labelledby="production-ready">
<div class="home-section-heading">
  <p class="home-section-label">Production</p>
  <h2 id="production-ready">See what happened and what it cost.</h2>
  <p>Follow a request from the first model call to the last tool result. OpenTelemetry traces show where time went, what failed and how many tokens each step used.</p>
</div>
<div class="home-stats" aria-label="Ax production highlights">
  <div><strong>1000+</strong><span>tests</span></div>
  <div><strong>40+</strong><span>OTel metrics</span></div>
  <div><strong>15+</strong><span>LLM providers</span></div>
  <div><strong>6</strong><span>languages</span></div>
</div>
<details class="world-more"><summary>Tracing, costs, reliability and controls</summary>
<div class="home-card-grid production-grid">
  <article class="home-marketing-card">{{< home-icon "activity" "icon-blue" >}}<h3>Follow a request</h3><p>OpenTelemetry traces connect model calls, tool calls, and agent steps.</p></article>
  <article class="home-marketing-card">{{< home-icon "bar-chart" "icon-teal" >}}<h3>Spot slow or failing steps</h3><p>Track response times, token usage, and errors as your app runs.</p></article>
  <article class="home-marketing-card">{{< home-icon "zap" "icon-violet" >}}<h3>Show results as they arrive</h3><p>Stream output fields and check their format and constraints with validation and retry feedback.</p></article>
  <article class="home-marketing-card">{{< home-icon "dollar" "icon-green" >}}<h3>Track estimated costs</h3><p>See the estimated model cost of a request and compare it with answer quality.</p></article>
  <article class="home-marketing-card">{{< home-icon "globe" "icon-amber" >}}<h3>Work across your stack</h3><p>Use the shared Ax programming model from each of the six native libraries.</p></article>
  <article class="home-marketing-card">{{< home-icon "shield" "icon-rust" >}}<h3>Control how requests run</h3><p>Configure rate limits, provider routing, redaction, and error handling for your app.</p></article>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <p class="home-section-label">Operate Ax systems</p>
    <h3>Trace a result back to the steps that produced it.</h3>
    <p>Use the telemetry guide to connect Ax’s traces and metrics to your monitoring tools.</p>
    <p><a href="/typescript/concepts/telemetry/" data-home-lang-href="concepts/telemetry/">Read telemetry docs</a>.</p>
  </div>
  <div>
{{< svg "production-loop" "Production telemetry loop" >}}
  </div>
</div>
</details>
</section>

<section id="deeporg" class="home-section home-deeporg" aria-labelledby="deeporg-title">
<div class="home-deeporg-header">
  <div class="home-deeporg-heading">
    <p class="home-section-label">AI for your company's data</p>
    <h2 id="deeporg-title">Connect your databases, APIs, and files to AI with DeepORG.</h2>
    <p>Ask questions across your data in plain English. DeepORG (formerly GraphJin) enforces your access rules, and its agent runs on Ax.</p>
  </div>
  <div class="home-actions home-deeporg-actions">
    <a href="https://deeporg.io/start/quick-start/">Try DeepORG with sample data</a>
    <a class="home-button-secondary" href="https://deeporg.io/agentic/server-agent/">How DeepORG uses Ax</a>
    <a class="home-button-secondary" href="https://github.com/dosco/deeporg">Source code</a>
  </div>
</div>
<div class="home-deeporg-demo">
  <div class="home-deeporg-command-row" aria-label="DeepORG setup commands">
    <div class="home-deeporg-command" aria-label="Install DeepORG"><span>$</span><code><span class="home-install-command">npm install -g deeporg</span></code></div>
    <div class="home-deeporg-command" aria-label="Start DeepORG and open its setup page"><span>$</span><code><span class="home-install-command">deeporg</span></code></div>
    <div class="home-deeporg-command home-deeporg-command-wide" aria-label="Add DeepORG to Claude Code as an MCP server"><span>$</span><code><span class="home-install-command">claude mcp add --transport http --scope user deeporg http://127.0.0.1:8080/api/v1/mcp</span></code></div>
  </div>
  <div class="home-deeporg-terminal" aria-label="DeepORG example conversation">
    <div class="home-panel-title">Example question and answer</div>
<pre><code>Q: which customers churned last month,
   and what did they have in common?&#10;
A: 9 of 12 churned accounts were on the Starter plan.
   7 opened a support ticket in their final 30 days.
   Median tenure: 4 months.</code></pre>
  </div>
</div>
</section>

<details class="world-more"><summary>How AxIR builds and checks native packages</summary>
<section class="home-section home-compiler-section" aria-labelledby="compiler-ir">
<div class="home-section-heading">
  <p class="home-section-label">AxIR compiler</p>
  <h2 id="compiler-ir">One framework, compiled into native libraries.</h2>
  <p>TypeScript is the reference runtime. The AxIR compiler represents shared Ax behavior in a portable intermediate representation and emits native libraries for Python, Java, C++, Go, and Rust. Each library uses its language’s own names, errors, and builders, with shared checks for supported behavior.</p>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <p class="home-section-label">Compiler pipeline</p>
    <h3>Shared behavior. APIs that fit your language.</h3>
    <p>Use Ax in a Python service, a TypeScript app, or a Go backend while working with the same concepts. The compiler emits APIs shaped for each language from the shared core.</p>
  </div>
  <div>
{{< svg "axir-compiler" "AxIR compiler pipeline" >}}
  </div>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <p class="home-section-label">Verified across languages</p>
    <h3>Language support comes with checks you can inspect.</h3>
    <p>The <code>axir verify</code> checks cover generated packages and their shared behavior. Runnable examples, documentation, and capability manifests show what each language supports, including differences in host runtimes and transports.</p>
  </div>
  <div>
{{< svg "language-matrix" "Language package matrix" >}}
  </div>
</div>
{{< backend-badges >}}
</section>
</details>

<section class="home-section home-research-section" aria-labelledby="research">
<div class="home-section-heading home-section-heading-wide">
  <p class="home-section-label">The ideas behind it</p>
  <h2 id="research">From research to production.</h2>
  <p><a href="/building-blocks/generation/">DSPy</a> inspired the signature you used to read the ticket. <a href="/building-blocks/agents/">Recursive Language Models</a> let an agent inspect inventory in code. <a href="/building-blocks/optimization/">GEPA</a> helps improve the delivery instructions.</p>
</div>
<details class="world-more"><summary>Explore six research papers and their uses in Ax</summary>
<div class="home-research-list home-research-compact">
  <article class="home-paper-item">
    <div class="paper-item-main">
      <div class="paper-title-row"><span class="paper-logo-mark paper-logo-arxiv" aria-label="arXiv"><span>ar</span><strong>X</strong><span>iv</span></span><h3><a href="https://arxiv.org/abs/2310.03714">DSPy: Compiling Declarative Language Model Calls into Self-Improving Pipelines</a></h3></div>
      <p class="paper-authors">Omar Khattab et al.</p>
      <p>Give a model call named inputs and typed outputs. <a href="/typescript/concepts/dspy/" data-home-lang-href="concepts/dspy/">Program with DSPy →</a></p>
    </div>
    <div class="paper-item-meta">
      <a class="paper-arxiv-link" href="https://arxiv.org/abs/2310.03714">arXiv 2310.03714</a>
      <div class="paper-logo-row"><span class="paper-logo-mark paper-logo-stanford">Stanford</span></div>
    </div>
  </article>
  <article class="home-paper-item">
    <div class="paper-item-main">
      <div class="paper-title-row"><span class="paper-logo-mark paper-logo-arxiv" aria-label="arXiv"><span>ar</span><strong>X</strong><span>iv</span></span><h3><a href="https://arxiv.org/abs/2312.13382">DSPy Assertions: Computational Constraints for Self-Refining Language Model Pipelines</a></h3></div>
      <p class="paper-authors">Arnav Singhvi et al.</p>
      <p>Validate the shape of an answer and send feedback when it fails. <a href="/typescript/concepts/signatures/" data-home-lang-href="concepts/signatures/">Define a signature →</a></p>
    </div>
    <div class="paper-item-meta">
      <a class="paper-arxiv-link" href="https://arxiv.org/abs/2312.13382">arXiv 2312.13382</a>
      <div class="paper-logo-row"><span class="paper-logo-mark paper-logo-stanford">Stanford</span></div>
    </div>
  </article>
  <article class="home-paper-item">
    <div class="paper-item-main">
      <div class="paper-title-row"><span class="paper-logo-mark paper-logo-arxiv" aria-label="arXiv"><span>ar</span><strong>X</strong><span>iv</span></span><h3><a href="https://arxiv.org/abs/2507.19457">GEPA: Reflective Prompt Evolution Can Outperform Reinforcement Learning</a></h3></div>
      <p class="paper-authors">Lakshya A. Agrawal et al.</p>
      <p>Use scored examples to improve instructions for a generator, flow or agent. <a href="/typescript/concepts/optimization/" data-home-lang-href="concepts/optimization/">Tune a program →</a></p>
    </div>
    <div class="paper-item-meta">
      <a class="paper-arxiv-link" href="https://arxiv.org/abs/2507.19457">arXiv 2507.19457</a>
      <div class="paper-logo-row"><span class="paper-logo-mark paper-logo-stanford">Stanford</span><span class="paper-logo-mark paper-logo-berkeley">Berkeley</span></div>
    </div>
  </article>
  <article class="home-paper-item">
    <div class="paper-item-main">
      <div class="paper-title-row"><span class="paper-logo-mark paper-logo-arxiv" aria-label="arXiv"><span>ar</span><strong>X</strong><span>iv</span></span><h3><a href="https://arxiv.org/abs/2510.04618">Agentic Context Engineering: Evolving Contexts for Self-Improving Language Models</a></h3></div>
      <p class="paper-authors">Qizheng Zhang et al.</p>
      <p>Keep useful lessons from previous attempts in a playbook. <a href="/typescript/concepts/playbook/" data-home-lang-href="concepts/playbook/">Explore playbooks →</a></p>
    </div>
    <div class="paper-item-meta">
      <a class="paper-arxiv-link" href="https://arxiv.org/abs/2510.04618">arXiv 2510.04618</a>
      <div class="paper-logo-row"><span class="paper-logo-mark paper-logo-stanford">Stanford</span></div>
    </div>
  </article>
  <article class="home-paper-item">
    <div class="paper-item-main">
      <div class="paper-title-row"><span class="paper-logo-mark paper-logo-arxiv" aria-label="arXiv"><span>ar</span><strong>X</strong><span>iv</span></span><h3><a href="https://arxiv.org/abs/2512.24601">Recursive Language Models</a></h3></div>
      <p class="paper-authors">Alex L. Zhang, Tim Kraska, Omar Khattab.</p>
      <p>Let an agent use code to inspect a large dataset in small pieces. <a href="/typescript/agents/performance/" data-home-lang-href="agents/performance/">Try the ledger audit →</a></p>
    </div>
    <div class="paper-item-meta">
      <a class="paper-arxiv-link" href="https://arxiv.org/abs/2512.24601">arXiv 2512.24601</a>
      <div class="paper-logo-row"><span class="paper-logo-mark paper-logo-mit">MIT</span><span class="paper-logo-mark paper-logo-stanford">Stanford</span></div>
    </div>
  </article>
  <article class="home-paper-item">
    <div class="paper-item-main">
      <div class="paper-title-row"><span class="paper-logo-mark paper-logo-arxiv" aria-label="arXiv"><span>ar</span><strong>X</strong><span>iv</span></span><h3><a href="https://arxiv.org/abs/2605.19932">PEEK: Context Map as an Orientation Cache for Long-Context LLM Agents</a></h3></div>
      <p class="paper-authors">Zhuohan Gu et al.</p>
      <p>Improve context management by keeping a map of the information an agent may need again. <a href="/typescript/agents/long-horizon/" data-home-lang-href="agents/long-horizon/">Build a long-running agent →</a></p>
    </div>
    <div class="paper-item-meta">
      <a class="paper-arxiv-link" href="https://arxiv.org/abs/2605.19932">arXiv 2605.19932</a>
      <div class="paper-logo-row"><span class="paper-logo-mark paper-logo-mit">MIT</span><span class="paper-logo-mark paper-logo-stanford">Stanford</span></div>
    </div>
  </article>
</div>
<div class="world-decision"><h3>Decision models as programming primitives</h3>
<p>For a choice like “Is this item damaged?”, use a decision model to return a boolean or a class. Keep a generative model for the written reply. <a href="/typescript/subsystems/ai/#typesafe-jev" data-home-lang-href="subsystems/ai/#typesafe-jev">Explore Jev</a> or <a href="https://github.com/ax-llm/ax/blob/main/src/examples/typescript/flows/decision-routing.ts">see the TypeScript routing example</a>.</p></div>
</details>
<div class="home-actions home-section-actions">
  <a href="/research/">Read the research map</a>
</div>
</section>

<details class="world-more"><summary>More things you can build</summary>
<section class="home-section home-use-cases" aria-labelledby="included">
<div class="home-section-heading">
  <p class="home-section-label">What can you build?</p>
  <h2 id="included">Start with something useful.</h2>
  <p>Add one AI feature to your app, then combine it with tools and other steps as your needs grow.</p>
</div>
<div class="home-capability-grid">
  <article class="home-marketing-card" data-home-use-case="extraction">{{< home-icon "file-text" "icon-teal" >}}<h3>Turn documents into usable data</h3><p>Extract names, dates, and amounts from text into fields your application can use.</p><a class="home-card-link" href="/typescript/examples/generation/" data-home-lang-href="examples/generation/">Try structured extraction</a></article>
  <article class="home-marketing-card" data-home-use-case="classification">{{< home-icon "tags" "icon-violet" >}}<h3>Sort messages automatically</h3><p>Categorize incoming requests, customer feedback, or reviews using the labels you choose.</p><a class="home-card-link" href="/typescript/quick-start/" data-home-lang-href="quick-start/">Build a classifier</a></article>
  <article class="home-marketing-card" data-home-use-case="answers">{{< home-icon "message-circle" "icon-green" >}}<h3>Answer questions using your content</h3><p>Give the model relevant documents and a question to build an assistant for your own content.</p><a class="home-card-link" href="/typescript/examples/generation/" data-home-lang-href="examples/generation/">Explore question answering</a></article>
  <article class="home-marketing-card" data-home-use-case="agents">{{< home-icon "tools" "icon-blue" >}}<h3>Build assistants that use your tools</h3><p>Let an agent look up information, calculate results, and work through several steps to answer a request.</p><a class="home-card-link" href="/typescript/agents/micro/" data-home-lang-href="agents/micro/">Build your first agent</a></article>
  <article class="home-marketing-card home-audio-card" data-home-use-case="voice">{{< home-icon "activity" "icon-amber" >}}<h3>Add voice to your app</h3><p>Turn recordings into text, generate spoken responses, or add a voice conversation.</p><a class="home-card-link" href="/typescript/examples/#llm-media" data-home-lang-href="examples/#llm-media">Explore voice examples</a></article>
  <article class="home-marketing-card" data-home-use-case="workflows">{{< home-icon "list-checks" "icon-teal" >}}<h3>Automate a sequence of tasks</h3><p>Extract information, analyze it, and produce a report. Use workflows to connect steps, branches, and parallel work.</p><a class="home-card-link" href="/typescript/subsystems/flow/" data-home-lang-href="subsystems/flow/">Build a workflow</a></article>
</div>
</section>
</details>

<section class="home-section home-academy-cta" aria-labelledby="home-academy-title">
<article class="home-editorial-callout">
{{< home-icon "list-checks" "icon-violet" >}}
  <div class="home-editorial-callout-copy">
    <p class="home-section-label">Ax Academy</p>
    <h2 id="home-academy-title">Learn Ax step by step.</h2>
    <p>Practice with short, free lessons in your browser. The full course takes about six hours.</p>
  </div>
  <div class="home-actions home-editorial-callout-actions"><a href="/typescript/academy/" data-home-lang-href="academy/">Start Ax Academy</a></div>
</article>
</section>

<section class="home-section home-final-cta" aria-labelledby="get-started">
<div class="home-section-heading">
  <h2 id="get-started">Build your first AI feature.</h2>
</div>
<div class="home-actions">
  <a href="/typescript/quick-start/" data-home-lang-href="quick-start/">Get started →</a>
  <a class="home-button-secondary" href="/typescript/how-ax-fits-together/" data-home-lang-href="how-ax-fits-together/">How Ax fits together</a>
  <a class="home-button-secondary" href="/typescript/examples/" data-home-lang-href="examples/">Examples</a>
  <a class="home-button-secondary" href="https://github.com/ax-llm/ax">GitHub</a>
</div>
<div class="home-hero-stats" aria-label="Project stats">
      <a href="https://github.com/ax-llm/ax" hidden><strong data-stat="stars"></strong><span>GitHub stars</span></a>
      <a href="https://www.npmjs.com/package/@ax-llm/ax" hidden><strong data-stat="downloads"></strong><span>npm downloads/week</span></a>
    </div>
<p class="home-inline-note">Built by <a href="https://x.com/intent/follow?screen_name=dosco">@dosco</a> and <a href="https://github.com/ax-llm/ax/graphs/contributors">the Ax community</a>.</p>
</section>

</div>
