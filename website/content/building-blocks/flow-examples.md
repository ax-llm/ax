---
title: More ways to use AxFlow
description: Try three support workflows. Change a rule, compare models or describe your workflow with a diagram.
url: /building-blocks/workflows/examples/
layout: flow-study
build:
  list: never
---
<section id="diagrams" class="product-code">
  <p class="product-kicker">Flows as diagrams</p>
  <h2>Write a whole workflow as a Mermaid diagram.</h2>
  <p>Mermaid is a way to draw a flowchart with text. This one sorts messages into bug reports and billing questions. Each gets a different draft, then the same final edit.</p>
  <div class="return-diagram">
{{< svg "flow-mermaid" "A support ticket takes either the bug or the billing path before a final edit" >}}
  </div>
  <p>Each <code>%%ax</code> line describes what one step reads and writes. The arrows tell AxFlow which step runs next.</p>
{{< home-language-controls >}}
{{< home-code topic="flowMermaid" group="flow-mermaid" compact="true" label="Flow from a diagram" >}}
  <a href="/typescript/subsystems/flow/#mermaid-source" data-home-lang-href="subsystems/flow/#mermaid-source">See the diagram format →</a>
</section>
