---
title: "Ax"
description: "Build AI features and agents with DSPy-style programming, RLM agents, and one compiled framework. Native libraries for TypeScript, Python, Java, C++, Go, and Rust."
---

<!-- Shortcode calls must start at column 0: Hugo re-indents shortcode output
     to match call-site indentation, which corrupts pre/chroma content.
     scripts/check-website-links.mjs enforces this on the built HTML. -->

<div data-home-language-root data-active-language="typescript">

<section class="home-hero">
<div class="home-hero-copy">
  <p class="home-kicker">DSPy-style programming. RLM-powered agents. One compiled framework.</p>
  <h1><span class="home-h1-line">Build AI features</span> <span class="home-h1-line">and agents</span> <span class="home-h1-line">in your app.</span></h1>
  <p class="home-lede">Define the inputs and outputs. Improve results using examples and evaluations. Build agents that work through data and tools using code. One shared framework brings it all to <strong>TypeScript, Python, Java, C++, Go, and Rust.</strong></p>
  <div class="home-proof-row" aria-label="Ax highlights">
    <span><i class="home-proof-dot proof-blue" aria-hidden="true"></i>Open-source AI library</span>
    <span><i class="home-proof-dot proof-violet" aria-hidden="true"></i>Validated outputs</span>
    <span><i class="home-proof-dot proof-teal" aria-hidden="true"></i>Cloud and local models</span>
    <span><i class="home-proof-dot proof-green" aria-hidden="true"></i>Native in six languages</span>
  </div>
  <div class="home-actions">
    <a href="/typescript/quick-start/" data-home-lang-href="quick-start/">Build your first AI feature</a>
    <a class="home-button-secondary" href="https://github.com/ax-llm/ax">GitHub</a>
    <div class="home-hero-stats" data-home-stats data-repo="ax-llm/ax" data-npm-package="@ax-llm/ax" aria-label="Project stats">
      <a href="https://github.com/ax-llm/ax" hidden><strong data-stat="stars"></strong><span>GitHub stars</span></a>
      <a href="https://www.npmjs.com/package/@ax-llm/ax" hidden><strong data-stat="downloads"></strong><span>npm downloads/week</span></a>
    </div>
  </div>
  <p class="home-skills-note">Coding with AI? <a href="/typescript/skills/" data-home-lang-href="skills/">Install the Ax skills</a> — give Claude Code, Cursor, and other coding assistants the Ax API guide for your language.</p>
</div>
<div class="home-hero-panel" aria-label="Example AI task and result">
  <div class="home-example-tabs" role="tablist" aria-label="Hero example">
    <button type="button" role="tab" data-home-example-tab="classifier" aria-selected="true">Classify a review</button>
    <button type="button" role="tab" data-home-example-tab="agent" aria-selected="false">Analyze a ledger</button>
  </div>
{{< home-code topics="classifier,agent" group="hero" >}}
{{< home-output topics="classifier,agent" title="Example result" >}}
  <p class="home-inline-note">Abridged examples. <a href="/typescript/quick-start/" data-home-lang-href="quick-start/">Run your first complete program</a> or <a href="/typescript/agents/performance/" data-home-lang-href="agents/performance/">explore the ledger audit</a>.</p>
</div>
</section>

<div class="home-language-bar" data-home-language-bar aria-label="Choose your language">
  <span class="home-language-bar-label">Ax in your language</span>
{{< home-language-controls variant="hero" >}}
</div>

<section class="home-section home-foundations" aria-labelledby="why-ax">
<div class="home-section-heading">
  <p class="home-section-label">Why Ax?</p>
  <h2 id="why-ax">Program it. Give it tools. Use it across your stack.</h2>
</div>
<div class="home-card-grid three-up">
  <article class="home-marketing-card" data-home-foundation="dspy">
{{< home-icon "list-checks" "icon-violet" >}}
    <p class="home-card-eyebrow">DSPy-style programming</p>
    <h3>Program and improve your AI.</h3>
    <p>Say what a task takes in and gives back. Ax writes the prompt, checks the reply, and can tune instructions and examples against your tests.</p>
    <a class="home-card-link" href="/typescript/concepts/dspy/" data-home-lang-href="concepts/dspy/">How DSPy-style programming works</a>
  </article>
  <article class="home-marketing-card" data-home-foundation="rlm">
{{< home-icon "brain" "icon-teal" >}}
    <p class="home-card-eyebrow">RLM agents</p>
    <h3>Give agents data they can work with.</h3>
    <p>Agents write small code steps to inspect data, calculate results, and call tools. Large inputs stay out of the prompt; only the evidence goes to the model.</p>
    <a class="home-card-link" href="/typescript/agents/" data-home-lang-href="agents/">See how RLM agents work</a>
  </article>
  <article class="home-marketing-card" data-home-foundation="compiled">
{{< home-icon "languages" "icon-blue" >}}
    <p class="home-card-eyebrow">One compiled framework</p>
    <h3>Learn once. Use it across your stack.</h3>
    <p>One shared core, compiled into native libraries for TypeScript, Python, Java, C++, Go, and Rust, so Ax fits the apps you already have.</p>
    <a class="home-card-link" href="#compiler-ir">How one framework becomes six libraries</a>
  </article>
</div>
</section>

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
  <article class="home-marketing-card" data-home-use-case="agents">{{< home-icon "bot" "icon-blue" >}}<h3>Build assistants that use your tools</h3><p>Let an agent look up information, calculate results, and work through several steps to answer a request.</p><a class="home-card-link" href="/typescript/agents/micro/" data-home-lang-href="agents/micro/">Build your first agent</a></article>
  <article class="home-marketing-card home-audio-card" data-home-use-case="voice">{{< home-icon "activity" "icon-amber" >}}<h3>Add voice to your app</h3><p>Turn recordings into text, generate spoken responses, or add a voice conversation.</p><a class="home-card-link" href="/typescript/examples/#llm-media" data-home-lang-href="examples/#llm-media">Explore voice examples</a></article>
  <article class="home-marketing-card" data-home-use-case="workflows">{{< home-icon "list-checks" "icon-teal" >}}<h3>Automate a sequence of tasks</h3><p>Extract information, analyze it, and produce a report. Use workflows to connect steps, branches, and parallel work.</p><a class="home-card-link" href="/typescript/subsystems/flow/" data-home-lang-href="subsystems/flow/">Build a workflow</a></article>
</div>
</section>

<section class="home-section home-quick-install" aria-labelledby="quick-install">
<div class="home-section-heading">
  <p class="home-section-label">Get started</p>
  <h2 id="quick-install">Quick install</h2>
  <p>Pick your language and install its native library. The quick start walks you through setting a model API key and running your first program.</p>
</div>
<div class="home-quick-install-bar">
{{< home-language-controls >}}
</div>
{{< home-install >}}
<div class="home-agent-strip">
  <h3>Help your coding agent write Ax</h3>
  <p>Ax <strong>skills</strong> give Claude Code, Cursor, and other coding assistants the API guide and examples for your language.</p>
{{< home-install field="skillsCommand" class="home-install-skills" label="Install Ax agent skills" >}}
  <a class="home-agent-strip-link" href="/typescript/skills/" data-home-lang-href="skills/">Browse agent skills</a>
</div>
</section>

<section id="deeporg" class="home-section home-deeporg" aria-labelledby="deeporg-title">
<div class="home-deeporg-header">
  <div class="home-deeporg-heading">
    <p class="home-section-label">AI for your company's data</p>
    <h2 id="deeporg-title">Connect your databases, APIs, and files to AI with DeepORG.</h2>
    <p>Ask questions across your data in plain English. DeepORG (formerly GraphJin) connects the data and enforces your access rules; its built-in agent uses Ax to investigate and answer.</p>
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

<section class="home-section home-code-story home-chapter-start" aria-labelledby="why-signatures">
<div class="home-section-heading">
  <p class="home-section-label">Your first AI call · DSPy</p>
  <h2 id="why-signatures">Describe the input and output. Ax handles the model call.</h2>
  <p>A signature is a short description of the inputs you provide and the outputs you want. In the review example, text goes in and a sentiment label comes back.</p>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <h3>Get results your app can use.</h3>
    <p>Ax builds the prompt from your fields, calls the model, and checks the reply. If a field is missing or has the wrong type, it retries with feedback, so your code gets typed values instead of raw text.</p>
    <p>Validation checks the format. When correctness matters, measure the answers too with evaluations.</p>
  </div>
  <div>
{{< svg "signature-runtime" "How Ax runs a signature" >}}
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
    <p>Add limits, formats, and nested objects right in the signature text. Ax checks every reply against them.</p>
  </article>
  <article class="home-code-card">
    <div class="home-card-icon icon-blue" aria-hidden="true">Z</div>
    <h3>Structured schema output</h3>
{{< home-code topic="signatureSchema" group="signature-schema" compact="true" label="Structured schema output" >}}
    <p>Use a supported schema builder to define the output shape and constraints, such as a score from one to ten.</p>
  </article>
</div>
<div class="home-resource-row home-resource-row-tight home-flow-mermaid" id="flows-as-diagrams">
  <div>
    <p class="home-section-label">Flows as diagrams</p>
    <h3>Write a whole workflow as a Mermaid diagram.</h3>
    <p>Each step's signature goes on a <code>%%ax</code> line. Ax connects the steps by field name, turns labelled arrows into branches, and runs the diagram as one program. <code>String(flow)</code> turns it back into a diagram.</p>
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

<section class="home-section home-agent-section home-chapter-start" aria-labelledby="agents-that-work">
<div class="home-section-heading home-agent-heading">
  <p class="home-section-label">Agents · RLM</p>
  <h2 id="agents-that-work">Build agents that work through data and tools.</h2>
  <p>An agent works through a task over several steps. Following the RLM approach, it writes and runs code against your data and tools, then decides what to do next. Large inputs stay in its runtime session; only selected evidence goes to the model.</p>
  <p>See it in the <a href="https://github.com/ax-llm/ax/blob/main/src/examples/agent-grounded-audit.ts">grounded-audit example</a>, where an agent audits a 250-row ledger and its answer is checked against ordinary code. <a href="/typescript/agents/performance/" data-home-lang-href="agents/performance/">See the measurements</a>.</p>
</div>
<div class="home-agent-code">
{{< home-code topic="agent" group="agent" >}}
</div>
<div class="home-agent-layout">
  <div class="home-chart-panel">
{{< svg "rlm-loop" "How an Ax agent works through data" >}}
  </div>
  <div class="home-agent-feature-grid">
    <article><h3>Find the right tools</h3><p>Connect your functions and MCP servers. Discovery loads only the tools a step needs, even when many are available.</p></article>
    <article><h3>Keep track of the task</h3><p>Context maps and summaries help the agent find relevant information without rereading the whole conversation.</p></article>
    <article><h3>Reuse useful knowledge</h3><p>Add memory for information worth recalling and skills for instructions the agent can use again.</p></article>
    <article><h3>Improve against your tests</h3><p>Optimization with <code>agent.optimize(...)</code> uses examples and scoring criteria to evaluate changes to agent behavior.</p></article>
  </div>
</div>
<div class="home-card-grid three-up home-agent-tier-grid">
  <article class="home-marketing-card home-agent-tier-card">{{< home-icon "zap" "icon-blue" >}}<h3>Answer using a few tools <span>Micro agents</span></h3><p>Start with a small task, the functions it needs, and the fields you want in the reply.</p><p><a href="/typescript/agents/micro/" data-home-lang-href="agents/micro/">Micro agents</a></p></article>
  <article class="home-marketing-card home-agent-tier-card">{{< home-icon "bot" "icon-teal" >}}<h3>Coordinate tools and specialists <span>Standard agents</span></h3><p>Let an agent find relevant tools, delegate work to specialist agents, and ask for clarification.</p><p><a href="/typescript/agents/standard/" data-home-lang-href="agents/standard/">Standard agents</a></p></article>
  <article class="home-marketing-card home-agent-tier-card">{{< home-icon "brain" "icon-green" >}}<h3>Work through larger tasks <span>Long-horizon agents</span></h3><p>Keep useful state, memory, and instructions available as an agent works through a longer job.</p><p><a href="/typescript/agents/long-horizon/" data-home-lang-href="agents/long-horizon/">Long-horizon agents</a></p></article>
</div>
<div class="home-actions home-section-actions">
  <a href="/typescript/agents/" data-home-lang-href="agents/">Build an agent</a>
  <a class="home-button-secondary" href="/typescript/concepts/mcp/" data-home-lang-href="concepts/mcp/">MCP guide</a>
  <a class="home-button-secondary" href="/typescript/concepts/optimization/" data-home-lang-href="concepts/optimization/">Optimization guide</a>
</div>
</section>

<section class="home-section home-audio-section" aria-labelledby="audio">
<div class="home-section-heading">
  <p class="home-section-label">Audio</p>
  <h2 id="audio">Build text, voice, and realtime AI apps.</h2>
  <p>Turn recordings into transcripts, generate spoken responses, or build a voice conversation. Choose a model and audio API that support the experience you need.</p>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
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
</section>

<section class="home-section home-optimization-section" aria-labelledby="optimize-frontiers">
<div class="home-section-heading">
  <p class="home-section-label">Improve with evaluations · DSPy</p>
  <h2 id="optimize-frontiers">Improve your AI against examples of good results.</h2>
  <p>Give Ax example tasks and a way to score the results. Its optimizers test changes to instructions and examples so you can compare answer quality, speed, and cost.</p>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <h3>Choose the results that fit your app.</h3>
    <p>GEPA keeps every version that no other version beats on both cost and quality, so you can pick the tradeoff you want. Check your pick on fresh tasks and save its configuration for reuse. Optimization is a training step you run, not something that happens on every request.</p>
    <p><a href="/typescript/concepts/optimization/" data-home-lang-href="concepts/optimization/">Read optimization docs</a> or <a href="/typescript/api/optimize/" data-home-lang-href="api/optimize/">open the optimize API</a>.</p>
  </div>
  <div>
{{< svg "pareto-frontier" "GEPA keeps the best tradeoffs" >}}
  </div>
</div>
</section>

<section class="home-section home-model-section" aria-labelledby="use-any-model">
<div class="home-section-heading">
  <p class="home-section-label">LLM providers</p>
  <h2 id="use-any-model">Choose the model that fits your app.</h2>
  <p>Use OpenAI, Claude, Gemini, or a supported local model through <code>ai()</code>. Keep your task’s inputs and outputs while trying different models. Available features, such as voice, depend on the provider.</p>
  <p>In TypeScript, Ax also supports <strong>Typesafe’s Jev models</strong> for yes/no decisions and classification, with scores and probabilities. <a href="/typescript/subsystems/ai/#typesafe-jev" data-home-lang-href="subsystems/ai/#typesafe-jev">Explore Jev support</a>.</p>
</div>
<div class="home-provider-layout home-provider-layout-simple">
  <div>
    <div class="home-provider-strip" aria-label="Supported provider examples">
      <span>OpenAI</span>
      <span>Claude</span>
      <span>Gemini</span>
      <span>Typesafe / Jev · TypeScript</span>
      <span>OpenAI-compatible</span>
      <span>Local</span>
    </div>
{{< home-code topic="provider" group="provider" compact="true" label="Provider setup" >}}
    <p class="home-inline-note">Need routing, embeddings, audio, or context caching? <a href="/typescript/concepts/llms/" data-home-lang-href="concepts/llms/">Read the LLM guide</a>.</p>
  </div>
  <div class="home-provider-visual">
{{< svg "provider-router" "One program, many model providers" >}}
  </div>
</div>
</section>

<section class="home-section home-production-section" aria-labelledby="production-ready">
<div class="home-section-heading">
  <p class="home-section-label">Understand your app in production</p>
  <h2 id="production-ready">See what happened and what it cost.</h2>
  <p>Follow model calls and tool use, investigate errors, and track response times and estimated costs. Ax integrates with OpenTelemetry so you can inspect AI work alongside the rest of your application.</p>
</div>
<div class="home-stats" aria-label="Ax production highlights">
  <div><strong>1000+</strong><span>tests</span></div>
  <div><strong>40+</strong><span>OTel metrics</span></div>
  <div><strong>15+</strong><span>LLM providers</span></div>
  <div><strong>6</strong><span>languages</span></div>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <h3>Trace a result back to the steps that produced it.</h3>
    <p>Each model call, tool call, and agent step is recorded with its time, tokens, estimated cost, and any error. Add rate limits, provider routing, and redaction when you need them.</p>
    <p><a href="/typescript/concepts/telemetry/" data-home-lang-href="concepts/telemetry/">Read telemetry docs</a>.</p>
  </div>
  <div>
{{< svg "production-loop" "Example trace of an agent run" >}}
  </div>
</div>
</section>

<section class="home-section home-compiler-section" aria-labelledby="compiler-ir">
<div class="home-section-heading">
  <p class="home-section-label">AxIR compiler</p>
  <h2 id="compiler-ir">One framework, compiled into native libraries.</h2>
  <p>TypeScript is the reference runtime. The AxIR compiler keeps shared Ax behavior in a portable intermediate representation and emits native libraries for Python, Java, C++, Go, and Rust, each with its language’s own names, errors, and builders.</p>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <h3>Shared behavior. APIs that fit your language.</h3>
    <p>Use Ax in a Python service, a TypeScript app, or a Go backend with the same concepts. The <code>axir verify</code> checks run the same fixtures against every generated library; the docs list any differences in host runtimes and transports.</p>
  </div>
  <div>
{{< svg "axir-compiler" "AxIR compiles one core into native libraries" >}}
  </div>
</div>
{{< backend-badges >}}
</section>

<section class="home-section home-research-section" aria-labelledby="research">
<div class="home-section-heading home-section-heading-wide">
  <p class="home-section-label">The ideas behind it</p>
  <h2 id="research">Built on DSPy, GEPA, ACE, RLM, and PEEK.</h2>
  <p>The papers behind the programming model, optimization, and agents on this page.</p>
</div>
<div class="home-research-list home-research-compact">
  <article class="home-paper-item">
    <div class="paper-item-main">
      <div class="paper-title-row"><span class="paper-logo-mark paper-logo-arxiv" aria-label="arXiv"><span>ar</span><strong>X</strong><span>iv</span></span><h3><a href="https://arxiv.org/abs/2310.03714">DSPy: Compiling Declarative Language Model Calls into Self-Improving Pipelines</a></h3></div>
      <p class="paper-authors">Omar Khattab et al.</p>
      <p>Declarative modules, signatures, examples, and self-improving LLM pipelines shape Ax's programming model.</p>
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
      <p>Constraints, validation, and self-refinement inform Ax signatures, schemas, retry feedback, and output reliability.</p>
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
      <p>Reflective prompt evolution and Pareto tradeoffs map directly to Ax optimization for generators, flows, and agents.</p>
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
      <p>Evolving context playbooks via generation, reflection, and curation map to Ax's ACE optimizer for agents and programs.</p>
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
      <p>External runtime loops and recursive model calls inform AxAgent's runtime state, execution boundary, and small-context turns.</p>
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
      <p>Persistent context maps and orientation caches are the product instinct behind Ax memory, skills, and context management.</p>
    </div>
    <div class="paper-item-meta">
      <a class="paper-arxiv-link" href="https://arxiv.org/abs/2605.19932">arXiv 2605.19932</a>
      <div class="paper-logo-row"><span class="paper-logo-mark paper-logo-mit">MIT</span><span class="paper-logo-mark paper-logo-stanford">Stanford</span></div>
    </div>
  </article>
</div>
<div class="home-actions home-section-actions">
  <a href="/research/">Read the research map</a>
</div>
</section>

<section class="home-section home-academy-cta" aria-labelledby="home-academy-title">
<article class="home-editorial-callout">
{{< home-icon "list-checks" "icon-violet" >}}
  <div class="home-editorial-callout-copy">
    <p class="home-section-label">Ax Academy</p>
    <h2 id="home-academy-title">Learn Ax step by step.</h2>
    <p>A free course in your browser, with short lessons, practice exercises, and review tailored to what you need next. Take it one lesson at a time; the full course is about six hours.</p>
  </div>
  <div class="home-actions home-editorial-callout-actions"><a href="/typescript/academy/" data-home-lang-href="academy/">Start Ax Academy</a></div>
</article>
</section>

<section class="home-section home-final-cta" aria-labelledby="get-started">
<div class="home-section-heading">
  <p class="home-section-label">Start now</p>
  <h2 id="get-started">Build your first AI feature today.</h2>
  <p>Choose your language, install Ax, and run a small task. Add tools, agents, and optimization when you need them.</p>
</div>
<div class="home-actions">
  <a href="/typescript/quick-start/" data-home-lang-href="quick-start/">Build your first AI feature</a>
  <a class="home-button-secondary" href="/typescript/how-ax-fits-together/" data-home-lang-href="how-ax-fits-together/">How Ax fits together</a>
  <a class="home-button-secondary" href="/typescript/examples/" data-home-lang-href="examples/">Examples</a>
  <a class="home-button-secondary" href="https://github.com/ax-llm/ax">GitHub</a>
</div>
<p class="home-inline-note">Built by <a href="https://x.com/intent/follow?screen_name=dosco">@dosco</a> — follow on X for new releases and to chat about Ax.</p>
</section>

</div>
