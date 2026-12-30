# Fix bugs in your AI agent

{{< axcee "detective" >}}

You ask “Where’s my parcel?” and your bot says “Your order is packed.” You
wanted a tracking update.

Codex and Claude Code can edit your project. Give one of them the question,
the reply, and what you expected. `ax-improve` guides it to try the question
again, fix the mistake in the code or the bot’s instructions, and save a test
that checks whether the bot looks up the parcel.

{{< ax-improve-demo >}}

Choose **Apply the fix** to see both questions pass. Choose
**Bring back the bug** to see the saved test catch it.

## What happens when you ask for a fix?

1. **Try the question again.** The bot checks the order and says “Packed.”
2. **Fix the mistake.** The assistant changes the code so the bot checks with
   the carrier when someone asks where a parcel is. The bot still checks the
   order when someone asks whether it’s packed.
3. **Save a test.** The test checks both questions. You can run it after
   changing the bot. If the old mistake comes back, the test fails.

## Did the skill help?

{{< ax-improve-results >}}

## Try it on your agent

Install the Ax TypeScript skill in your project if it isn't already available.

```{{shellFence}}
{{skillInstallCommand}}
```

Tell Codex or Claude Code what you asked, what the bot said, and what you
wanted it to do. If you use a real customer question, remove personal details.

```text
I asked “Where’s my parcel?” and my bot told me the order was packed.
I wanted a tracking update. Fix it and leave a test I can run.
```

Try the test command from the coding agent's reply. The test should pass with
the fix and fail when you restore the original behavior.
[Read the ax-improve skill](/typescript/skills/ax-improve/).

If your goal is to get more delivery questions right by changing the
instructions you give the bot, [see how GEPA tests different wording](/building-blocks/optimization/).
