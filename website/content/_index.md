---
title: "Ax"
description: "Build AI features and agents in your app with typed model calls, workflows, agents and evaluation tools. Native libraries for TypeScript, Python, Java, C++, Go, and Rust."
---

<!-- Shortcode calls must start at column 0: Hugo re-indents shortcode output
     to match call-site indentation, which corrupts pre/chroma content.
     scripts/check-website-links.mjs enforces this on the built HTML. -->

<div data-home-language-root data-active-language="typescript" data-home-stats data-repo="ax-llm/ax" data-npm-package="@ax-llm/ax">

{{< home-world >}}

<section class="home-section home-research-section" aria-labelledby="research">
<div class="home-section-heading home-section-heading-wide">
  <a class="axcee-link" href="/research/" aria-label="Explore the research map">{{< axcee "reading" >}}</a>
  <p class="home-section-label">Research</p>
  <h2 id="research">The papers behind Ax</h2>
  <p>Ax draws on <a href="/building-blocks/generation/">DSPy</a> for typed model calls, <a href="/building-blocks/agents/">Recursive Language Models</a> for agents that work through large inputs, and <a href="/building-blocks/optimization/">GEPA</a> for improving prompts with feedback.</p>
</div>
<div class="home-research-list">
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
      <p>Keep useful lessons from previous attempts in a playbook. <a href="/building-blocks/playbooks/">Explore playbooks →</a></p>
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
<div class="home-actions home-section-actions">
  <a href="/research/">Read the research map</a>
</div>
</section>

{{< building-blocks >}}

<section class="home-section home-quick-install" aria-labelledby="quick-install" data-ticket-lab>
<div class="home-section-heading home-section-heading-wide">
  <p class="home-section-label">Quick start</p>
  <h2 id="quick-install">Your first AI feature in 5 minutes.</h2>
  <p>Try the example below without an account or an API key. Then pick your language and a model provider to run it yourself.</p>
</div>
<div class="world-start">
<div>
  <h3>1. Try a support ticket</h3>
{{< ticket-lab >}}
</div>
<div class="world-install">
  <h3>2. Run it in your language</h3>
  <p>Choose a provider, then open <strong>Full runnable code</strong> for the key name and run command. The setup guide uses OpenAI.</p>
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
<div class="home-agent-strip" id="coding-agent-skills">
  <h3>Using Codex, Claude Code, Cursor, or another coding assistant?</h3>
  <p>Give it the Ax guides and examples for your language. In TypeScript, <a href="#ax-improve">see how it can fix bugs in your AI agent</a> with <code>ax-improve</code>.</p>
{{< home-install field="skillsCommand" class="home-install-skills" label="Install Ax agent skills" >}}
  <a class="home-agent-strip-link" href="/typescript/skills/" data-home-lang-href="skills/">Browse agent skills</a>
</div>
</section>

<section class="home-section home-foundations" aria-labelledby="why-ax">
<div class="home-section-heading">
  <p class="home-section-label">Next steps</p>
  <h2 id="why-ax">What can you build from here?</h2>
</div>
<nav class="ticket-next" aria-label="Extend the ticket example">
  <a href="/building-blocks/mcp/"><img width="76" height="76" src="/products/mcp.webp" alt="" loading="lazy"><span><strong>Connect your apps →</strong>Discover the tools your store already has.</span></a>
  <a href="/building-blocks/agents/"><img width="76" height="76" src="/products/agents.webp" alt="" loading="lazy"><span><strong>Build an agent →</strong>Let AI look up the order and check stock.</span></a>
  <a href="/building-blocks/events/"><img width="76" height="76" src="/products/events.webp" alt="" loading="lazy"><span><strong>React to changes →</strong>Start an investigation when stock changes.</span></a>
  <a href="/building-blocks/workflows/"><img width="76" height="76" src="/products/workflows.webp" alt="" loading="lazy"><span><strong>Build a workflow →</strong>Check whether a damaged order qualifies for a replacement.</span></a>
  <a href="/building-blocks/decisions/"><img width="76" height="76" src="/products/decisions.webp" alt="" loading="lazy"><span><strong>Make a decision →</strong>Route a request with a specialized model.</span></a>
  <a href="/building-blocks/evaluation/"><img width="76" height="76" src="/products/evaluation.webp" alt="" loading="lazy"><span><strong>Test the reply →</strong>Catch a delivery promise the store can’t keep.</span></a>
</nav>
</section>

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
<div class="world-decision" id="decisions">
  <h3>“The box is crushed. The headphones are fine.”</h3>
  <p>Should you send a replacement? A keyword search finds “crushed.” A decision model can answer the question you actually care about. <strong>Did the customer say the headphones broke?</strong></p>
  <p>You can start with a single model. Add a specialist and <strong>AxFlow</strong> can send it the yes or no questions. <strong>AxAgent</strong> can ask it which tools might help, while your main model investigates and writes back.</p>
  <p><a href="/building-blocks/decisions/#demo">Change the message and see who does what →</a></p>
</div>
</section>

<section class="home-section home-audio-section" aria-labelledby="audio">
<div class="home-section-heading">
  <a class="axcee-link" href="/typescript/examples/audio/" data-home-lang-href="examples/audio/" aria-label="Browse audio examples">{{< axcee "listening" >}}</a>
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

<section class="home-section world-flow" aria-labelledby="workflows">
<div class="home-section-heading">
  <p class="home-section-label">Workflows · AxFlow</p>
  <h2 id="workflows">Can we replace these headphones?</h2>
  <p>A workflow connects an AI task to the rest of your app. AI finds the order number in a message. Your store checks the delivery date. Your code checks what the return policy allows.</p>
</div>
{{< flow-result >}}
<p id="flows-as-diagrams" class="return-more">You can also <a href="/building-blocks/workflows/#code">write a workflow as a Mermaid diagram</a> or <a href="/building-blocks/workflows/#delivery">check stock and delivery at the same time</a>.</p>
</section>

<section class="home-section" aria-labelledby="connect-your-apps">
<div class="home-section-heading">
  <p class="home-section-label">MCP &amp; Tools</p>
  <h2 id="connect-your-apps">Connect the store you already have.</h2>
  <p>Your warehouse knows what’s in stock. The shipping service knows which deliveries can arrive on time. Give your AI a connection to those services instead of putting all their information into a prompt.</p>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <h3>One connection, many capabilities.</h3>
    <p>With the Model Context Protocol (MCP), Ax discovers the server’s tools, reads its resources and preserves structured or multimodal results. The same live connection works with AxGen, AxAgent and AxFlow.</p>
    <p>Your app controls which tools are allowed to run, while Ax manages the protocol connection, authentication, progress and cancellation.</p>
    <p><a href="/building-blocks/mcp/">Explore a connected inventory server →</a></p>
  </div>
  <div>
{{< svg "mcp-bridge" "A native MCP connection exposes tools, resources and prompts" >}}
  </div>
</div>
</section>

<section class="home-section home-agent-section home-chapter-start" data-home-foundation="rlm" aria-labelledby="agents-that-work">
<div class="home-section-heading home-agent-heading">
  <a class="axcee-link" href="/typescript/agents/" data-home-lang-href="agents/" aria-label="Explore Ax agents">{{< axcee "delivery" >}}</a>
  <p class="home-section-label">Agents · AxAgent</p>
  <h2 id="agents-that-work">Can the headphones arrive before Friday?</h2>
  <p>“My headphones broke. I fly on Friday. Can you get me a new pair in time?” Give an AI agent a goal and a few tools. Change the stock below and see how it changes its plan.</p>
</div>
{{< agent-story >}}
<div class="home-section-heading">
  <h3>Three tools, one question</h3>
  <p>A tool is a function you share with the agent. These three let it find the order, check stock and compare delivery dates. Your checkout still controls the purchase. <a href="/typescript/examples/short-agents/" data-home-lang-href="examples/short-agents/">Try a short agent example →</a></p>
</div>
<div class="home-agent-code">
{{< home-language-controls >}}
{{< home-code topic="agent" group="agent" >}}
</div>
<div class="home-section-heading">
  <h3>How does it figure that out?</h3>
  <p>AxAgent can write and run code between questions. It can hold a stock list in its workspace (the runtime session), filter out empty warehouses and compare the remaining dates. This way of working comes from <a href="https://arxiv.org/abs/2512.24601">Recursive Language Models (RLM)</a>.</p>
</div>
<div class="home-agent-layout">
  <div class="home-chart-panel">
{{< svg "rlm-loop" "RLM loop" >}}
  </div>
  <div class="home-agent-feature-grid">
    <article><h3>Find the right tools</h3><p>Discovery lets the agent look up shipping tools when it needs a quote, even if your app has hundreds of functions.</p></article>
    <article><h3>Pick up where it left off</h3><p>Context maps help the agent find an earlier result, like the product number it needs after a customer changes the deadline.</p></article>
    <article><h3>Remember a preference</h3><p>Save a customer’s preferred pickup location in memory. Give the agent skills that explain how your store handles replacements.</p></article>
    <article><h3>Learn from missed deadlines</h3><p>If the agent offers Friday, show it examples where that’s too late. Use <code>agent.optimize(...)</code> to try clearer instructions.</p></article>
  </div>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <p class="home-section-label">Specialists</p>
    <h3>What if the order is a gift?</h3>
    <p>The same agent can ask a returns specialist about gift receipts and a shipping specialist about delivery dates. You choose which tools each one gets.</p>
    <a href="/typescript/agents/standard/" data-home-lang-href="agents/standard/">Connect a second agent →</a>
  </div>
  <div>
{{< svg "agent-tree" "How one agent finds functions, other agents and connected services" >}}
  </div>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <p class="home-section-label">Long-horizon agents</p>
    <h3>What if a storm grounds every flight?</h3>
    <p>Now the job is finding every order at risk. Let code work through the shipping list in batches. The agent can keep its place, look for another route and bring you the orders that need attention.</p>
    <p><a href="/typescript/agents/long-horizon/" data-home-lang-href="agents/long-horizon/">See how context management works →</a></p>
  </div>
  <div>
{{< svg "context-growth" "Keeping records in the workspace can reduce how much the model needs to read each turn" >}}
  </div>
</div>
<div class="home-actions home-section-actions">
  <a href="/building-blocks/agents/">Build the delivery agent</a>
  <a class="home-button-secondary" href="/typescript/agents/micro/" data-home-lang-href="agents/micro/">Start with one tool</a>
  <a class="home-button-secondary" href="/building-blocks/agents/#make-it-yours">Try a different idea</a>
</div>
</section>

<section class="home-section" aria-labelledby="event-driven-ai">
<div class="home-section-heading">
  <p class="home-section-label">Events · AxEventRuntime</p>
  <h2 id="event-driven-ai">What if the warehouse runs out of stock overnight?</h2>
  <p>A customer shouldn’t have to message the store again just to find out their replacement is unavailable. Let a notification start an investigation when the stock actually changes.</p>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <h3>Only wake AI when it needs to work.</h3>
    <p>Route an authenticated stock update to an agent that can find affected orders. Record progress without a model call, refresh changed catalogs, or resume a program when its long-running task finishes.</p>
    <p>Ax keeps the incoming event, routing policy and program state separate. Your app chooses when a notification is allowed to start work.</p>
    <p><a href="/building-blocks/events/">Try four different notifications →</a></p>
  </div>
  <div>
{{< svg "event-pipeline" "An event inbox routes notifications to observe, invalidate, wake or resume" >}}
  </div>
</div>
</section>

<section class="home-section home-improvement-section" aria-labelledby="improve-replies">
<div class="home-section-heading">
  <p class="home-section-label">Evaluation and playbooks</p>
  <h2 id="improve-replies">“Before Friday” was the part it missed.</h2>
  <p>The store offered Friday delivery. The customer leaves Friday morning. How do you catch that mistake and help the next customer?</p>
</div>
<div class="home-resource-row home-resource-row-tight learning-pair">
  <div>
    <img src="/products/evaluation.webp" alt="" width="112" height="112" loading="lazy">
    <h3>Turn the mistake into a test.</h3>
    <p>Keep two requests side by side. Friday delivery fails “before Friday” and passes “by Friday”. Run both whenever you change your AI feature.</p>
    <a href="/building-blocks/evaluation/">Score three replies →</a>
  </div>
  <div>
    <img src="/products/playbooks.webp" alt="" width="112" height="112" loading="lazy">
    <h3>Keep the lesson for next time.</h3>
    <p>Give the program feedback. Ax can save a tip in its playbook and use it on the next order, even when the deadline changes to Monday.</p>
    <a href="/building-blocks/playbooks/">Try a lesson on a new order →</a>
  </div>
</div>
</section>

<section class="home-section home-chapter-start" id="ax-improve" aria-labelledby="improve-title">
<div class="home-section-heading">
  <a class="axcee-link" href="/typescript/agents/improve/" aria-label="Try the agent debugging walkthrough">{{< axcee "detective" >}}</a>
  <p class="home-section-label">TypeScript · ax-improve</p>
  <h2 id="improve-title">Fix bugs in your AI agent</h2>
  <p>You ask “Where’s my parcel?” and your bot says “Your order is packed.” You wanted a tracking update.</p>
  <p>Show Codex or Claude Code what happened. The <code>ax-improve</code> skill helps it fix the code or instructions that caused the mistake and save a test that checks whether the bot looks up the parcel.</p>
  <p>Want your bot to get more delivery questions right? <a href="#optimize-frontiers">See how GEPA tries different instructions</a>.</p>
  <div class="world-actions"><a href="/typescript/agents/improve/">Try the walkthrough →</a></div>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
{{< ax-improve-demo >}}
  </div>
  <div>
    <h3>Did the skill help?</h3>
{{< ax-improve-results >}}
  </div>
</div>
<div class="ax-improve-prompt-list">
  <h3>What to tell Codex or Claude Code</h3>
  <ul class="improve-prompts">
{{< improve-prompt "When I asked where my parcel was, the bot said the order was packed. Make it look up tracking and add a test." >}}
{{< improve-prompt "When a tracking number is missing, my bot makes one up. It should ask for the number. Fix it and add a test." >}}
  </ul>
</div>
</section>

<section class="home-section home-optimization-section" aria-labelledby="optimize-frontiers">
<div class="home-section-heading">
  <p class="home-section-label">Optimization · GEPA</p>
  <h2 id="optimize-frontiers">Find better instructions for your bot</h2>
  <p>Say you want your bot to get more delivery questions right. Give GEPA some questions and a way to check the replies. It tries different wording for the bot’s instructions and looks for a version that gets more of them right.</p>
</div>
{{< score-replies >}}
<p><a href="/building-blocks/optimization/">See how GEPA works →</a></p>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <h3>Check which answers got better</h3>
    <p>Save a few customer messages for the final check. Try the old and new instructions on those same messages. Which answers improved? Did any get worse? You choose when to switch.</p>
    <p><a href="/typescript/concepts/optimization/" data-home-lang-href="concepts/optimization/">Read optimization docs</a> or <a href="/typescript/api/optimize/" data-home-lang-href="api/optimize/">open the optimize API</a>.</p>
  </div>
  <div>
{{< svg "pareto-frontier" "GEPA Pareto frontier" >}}
  </div>
</div>
<p class="home-inline-note"><a href="https://github.com/ax-llm/ax/blob/main/src/examples/typescript/optimization/gepa-optimization.ts">Run the GEPA email classifier</a> to measure the original and tuned prompts on the same three validation messages. This small example demonstrates the measurement method.</p>
</section>

<section class="home-section home-training-section" aria-labelledby="train-your-model">
<div class="home-section-heading">
  <p class="home-section-label">Train your own model · RL</p>
  <h2 id="train-your-model">Teach a small model your exact job.</h2>
  <p>Once you have a reliable test and enough examples, you can use them to train a smaller model for that job.</p>
</div>
<div class="home-resource-row home-resource-row-tight">
  <div>
    <h3>Practice with a scorecard.</h3>
    <p>Ax runs your program several times and scores the attempts with a rule you provide. A trainer uses those scores to make good answers more likely. This is reinforcement learning.</p>
    <p>You can use Tinker from Thinking Machines to train and serve a model. Your program can stay in any Ax language.</p>
    <p><a href="/typescript/training/" data-home-lang-href="training/">Learn how training works</a> or <a href="/typescript/training/tinker/" data-home-lang-href="training/tinker/">try it on Tinker</a>.</p>
  </div>
  <div>
{{< svg "training-loop" "The Ax training loop" >}}
  </div>
</div>
</section>

<section class="home-section home-production-section" aria-labelledby="production-ready">
<div class="home-section-heading">
  <p class="home-section-label">Observability &amp; Control</p>
  <h2 id="production-ready">See what happened and what it cost.</h2>
  <p>Your app took five seconds to answer. Was it the model or the warehouse? A trace shows how long each step took. <a href="/building-blocks/observability/">Find the slow step →</a></p>
</div>
<div class="home-stats" aria-label="Ax production highlights">
  <div><strong>1000+</strong><span>tests</span></div>
  <div><strong>40+</strong><span>OTel metrics</span></div>
  <div><strong>15+</strong><span>LLM providers</span></div>
  <div><strong>6</strong><span>languages</span></div>
</div>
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
    <p>See which calls retried, count the tokens each model used and set a limit on how often your app can call it.</p>
    <p><a href="/typescript/concepts/telemetry/" data-home-lang-href="concepts/telemetry/">Read telemetry docs</a>.</p>
  </div>
  <div>
{{< svg "production-loop" "Production telemetry loop" >}}
  </div>
</div>
</section>

<section id="deeporg" class="home-section home-deeporg" aria-labelledby="deeporg-title">
<div class="home-deeporg-story">
  <p class="product-kicker">Built with Ax · DeepORG</p>
  <h2 id="deeporg-title">Which customers might cancel, and why?</h2>
  <p>DeepORG’s AI agent can flag accounts with falling usage in Snowflake, failed payments in Postgres and unresolved tickets in Zendesk.</p>
  <p>See the queries behind the answer. Then ask, “Alert me when another account shows the same signs.”</p>
  <div class="world-actions">
    <a href="https://deeporg.io/?utm_source=axllm.dev&amp;utm_medium=referral&amp;utm_campaign=homepage">See DeepORG in action <span aria-hidden="true">→</span></a>
  </div>
</div>
<figure class="home-deeporg-quote">
  <blockquote cite="https://deeporg.io/#deployment-proof">“I deployed DeepORG at a large Silicon Valley company, where it works across Snowflake, Postgres, and other databases spanning <strong>5,000+ tables</strong> and <strong>100 billion rows</strong>.”</blockquote>
  <figcaption>
    <img src="/people/amit-deshmukh.webp" width="64" height="64" loading="lazy" decoding="async" alt="">
    <div><strong>Amit Deshmukh</strong>Forward Deployed Engineer, OpenNeko</div>
  </figcaption>
</figure>
<div class="home-deeporg-training">
  <h3>Train a smaller model on your team’s questions</h3>
  <p><strong>Ax Go</strong> runs DeepORG’s agent and its reinforcement learning environment. Your database scores each practice answer. <strong>Ax Python</strong> uses those scores to train the model. <a href="https://deeporg.io/train/?utm_source=axllm.dev&amp;utm_medium=referral&amp;utm_campaign=homepage">Explore DeepORG training →</a></p>
</div>
</section>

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
