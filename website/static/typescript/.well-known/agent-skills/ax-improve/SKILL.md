---
name: ax-improve
description: Fix a reported behavior in a TypeScript Ax agent, generator or flow and leave a small regression test.
---

# Fix an Ax program

Reproduce the reported bug, make the smallest fix, then leave one fast test
that catches it. Start with the application's existing entry point, tests and
fixtures.

1. **Reproduce once.** Run the reported case or replay it with a local fixture.
   Identify the expected answer or action from the project's rules, an
   existing fixture or a user correction. Follow the execution to the first
   wrong decision. A tool request, a call to its handler and a committed
   change are separate events. Use local fakes for services that write data
   or send messages.
2. **Fix the cause.** Patch the tool handler, routing, schema or instruction
   that produced the failure. As soon as you have a reliable reproduction,
   make the fix and rerun that case. For a deterministic bug in routing or a
   handler, call the real function with fake backends. This can establish the
   fix without setting up a model mock or a new evaluation harness.
3. **Keep a small regression test.** Use the project's test runner, or
   `node:test` if it has none. Cover the reported case and one nearby case
   that should still behave as before. For example, check that delivery uses
   the carrier and an order question still uses the order system. Assert the
   returned result and the relevant calls or effects. Run the test against
   the original code once to confirm it detects the bug, then run it with
   the fix and run any existing nearby tests. Leave a command that works in CI.

Report what changed, what you verified and the command to rerun the test.
Keep customer details and private references out of fixtures and logs.

## When a fix needs a broader comparison

For changes to prompts, models or workflows whose behavior depends on model
judgment, reuse the project's existing evals. Compare the old and new versions
on identical inputs and starting state. Check the failures by case as well as
the total. For a cost or latency request, record usage or timings alongside
the correctness checks.

If you need a new paired eval, see [Ax environments](references/ax-train.md). Use
`env.compare` with `verifyPairs: true` and forward `runOptions` to collect
diagnostics. Reserve fresh cases for the final comparison. See
[observability](references/ax-agent-observability.md) if you need to inspect model turns
or tool calls.
