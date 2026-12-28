# Fix bugs in your AI agent

Your support agent tells someone their order is packed. They asked where the
parcel was. Show Codex or Claude Code what happened. It can fix the code and
add a test that catches the same mistake next time.

{{< ax-improve-demo >}}

Choose **Apply the fix** to see both questions pass. Choose
**Bring back the bug** to see the saved test catch it.

## What your coding agent does

1. **See the bug.** It tries the original request. Here, a question about a
   parcel went to the order system.
2. **Fix the code.** It changes the code so a parcel question goes to the carrier.
   Then it tries both questions again. An order question should still go
   to the order system.
3. **Add a test.** It saves both examples in your project. If a future change
   brings the bug back, the test fails. That’s what a regression test does.

Your Ax agent helps the customer. Your coding agent edits the project.
`ax-improve` is the guide your coding agent follows. When the bug is in the
code, the test can use simulated services and run without calling an AI model.

## Did the skill help?

{{< ax-improve-results >}}

## Try it on your agent

Install the Ax TypeScript skill in your project if it isn't already available.

```{{shellFence}}
{{skillInstallCommand}}
```

Give your coding agent a failing example and the expected behavior. You can
use a local fixture or remove customer details from a real case.

```text
My agent sends parcel questions to the order system when both references are present.
Fix it so parcel questions use the carrier and order questions still use the order system.
Leave a test for both cases and tell me how to run it.
```

Try the test command from the coding agent's reply. The test should pass with
the fix and fail when you restore the original behavior.
[Read the ax-improve skill](/typescript/skills/ax-improve/).

## When you want to compare bigger changes

If you're changing the instructions or trying a smaller model, compare both
versions on the same inputs. Check which cases got better or worse, and measure
usage and latency if those matter to the change.
[Run the broader comparison example](https://github.com/ax-llm/ax/blob/main/docs/ENVIRONMENTS.md#improve-an-existing-typescript-program).
