# Quick Start

<img class="quick-start-mascot" src="/brand/axcee-mascot.webp" width="112" height="160" alt="The Ax mascot">

Build a small {{language}} program that reads a review and returns one label. Your app can use that label to flag unhappy customers for follow-up.

You’ll need a {{language}} development environment and an OpenAI API key. Model calls may incur charges. To try Ax’s input and output format without a key, [experiment with a sample ticket](/#quick-install).

## Install

{{quickStartInstallNote}}

```{{quickStartInstallFence}}
{{quickStartInstall}}
```

## Set Your API Key

Replace `sk-...` with your OpenAI key. Run this command in the same terminal as the program. The commands below use a macOS or Linux shell.

```{{shellFence}}
{{quickStartSetup}}
```

## First Program

The line with `->` is called a **signature**. Read it from left to right. You give the model a review and ask for a sentiment label. Save this as `{{quickStartFile}}`.

```{{fence}}
{{quickStartCode}}
```

## Run It

```{{shellFence}}
{{quickStartRunCommand}}
```

A typical result looks like this.

```text
{{quickStartOutput}}
```

Try replacing the review with “The left earbud broke after one day.” Run the program again. You’d expect a negative label. Ax checks that the label is allowed, and you can test whether it makes sense for the review.

If the request fails, check that you set the key in the same terminal and that your account has access to the model in the example. Keep the key out of source control.

## What Ax did

```mermaid
flowchart LR
  A["Review text"] --> B["Ask the model"]
  B --> C{"Allowed label?"}
  C -->|Yes| D["Return the label"]
  C -->|Retry if allowed| B
```

If the model keeps returning an invalid label, Ax stops at the retry limit and reports an error. Handle that error before using the label in your app.

## Where To Go Next

- [Extract fields from a real message](/building-blocks/generation/) to get an order number and an issue.
- [Test your answers](/building-blocks/evaluation/) to see which cases the program gets wrong.
- [Follow a request](/building-blocks/observability/) to see where time goes.
- [Browse runnable {{language}} examples]({{langRoot}}/examples/) or [see how Ax fits together]({{langRoot}}/how-ax-fits-together/).
