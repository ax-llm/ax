# AxAgent audits

Run these commands at the repository root after installing workspace dependencies. The tools, page contents and writes are synthetic. Live mode sends requests to the selected providers and incurs charges. Keep credentials in the local environment.

## Scripted checks

```sh
node --import=tsx tools/agentbench/agent-audit.ts
node --import=tsx tools/agentbench/agent-audit.ts --with-jev
npx vitest run --dir tools/agentbench
npx tsc --noEmit -p tools/agentbench
```

The first two commands exercise the real agent with scripted provider responses. The default checks 128 cases. The second checks 248 including decision routes. Each set includes eight cases that must stop at the turn limit without invoking the responder. The process exits with an error for unexpected outcomes.

## Runtime context comparison

`lifecycle-audit.ts` requires `--live` and `OPENAI_API_KEY`. It writes one JSON object per case to standard output. Start with one case.

```sh
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --schemas --shard=1/32
```

Omit the shard flag to run every selected case. Shards are one-based. Use a separate process for each shard and keep the same flags and denominator. Sharding happens after provider selection. Grade each row with `pass`. A successful provider response alone does not establish that the tool sequence was valid.

| Experiment | Luna by default | With `--with-jev` |
| --- | ---: | ---: |
| `--schemas` | 32 | 64 |
| `--context-round=0` | 8 | 16 |
| `--context-round=1` or `--context-round=2` | 20 each | 40 each |
| `--judgments` | 32 | 56 |
| `--resume-judgments` | 16 | 32 |

The [schema audit](../../docs/agent-schema-transfer-2026-12-14.md) exercises short and long tasks through two different pagination contracts. The context rounds compare how much state the agent sees after a read fails.

## Automatic context selection

Run Luna alone by default. Add either flag or both to compare independent agents, each with at most one selector. Live runs require `OPENAI_API_KEY`. Jev also requires `TYPESAFE_API_KEY`.

```sh
node --env-file=.env --import=tsx tools/agentbench/context-decisions.ts --live
node --env-file=.env --import=tsx tools/agentbench/context-decisions.ts --live --with-jev --with-openai-decisions
```

Use `--short` for the single-read and self-contained tasks or `--long` for seven single-use reads. The default runs both. Each JSON line includes the provider calls, time, loaded context, selections and answer. `verified` checks that the requested providers actually ran. `valid` requires the expected result and exact tool use. A failed check sets a nonzero exit status. Use `--trace` to include synthetic executor code. See the [live comparison](../../docs/agent-context-selection-2026-12-15.md).

## Enterprise catalog audit

Run on Node 24 with the same credentials and provider flags as the context selection benchmark. The default is Luna alone. Each case has a fresh SQLite database, a simulated catalog of 128 tools, 30 guides and 240 memories. No enterprise system is contacted. Each condition runs in its own agent with at most one decision service.

```sh
node --env-file=.env --import=tsx tools/agentbench/enterprise-audit.ts --live --with-jev --with-openai-decisions
node --env-file=.env --import=tsx tools/agentbench/enterprise-audit.ts --live --short --implicit --with-jev --with-openai-decisions
```

- Select `--short`, `--long`, or a single `--case=credit|warehouse|escalation|clarify|reconcile`. Use `--seed=0` or `--seed=1` to narrow to one variant.
- `--implicit` removes the guide names and memory hints. `--trace` includes generated code and synthetic observations.
- Each JSON line separates answer correctness, required work, rejected operations, timeout recovery and provider verification. A failed job or missing provider returns a nonzero status. The initial selection counts only when the expected provider actually ran. Token and cost estimates include both generation and selection. Cached input is part of total input.
- See the [live results and methodology](../../docs/agent-enterprise-audit-2026-12-15.md) for limitations and historical controls.

### Recovery strategies and decision probes

Run the same reconciliation inputs across five Luna configurations with `--long --strategies`. The default page counts are 20 and 26. Set `--pages=38` to run both seeds at 38 reads. Each strategy has an independent manifest and a timeout on the tenth read. The strategies intentionally run concurrently, so use the call counts and the strict workflow grade alongside elapsed time.

```sh
node --env-file=.env --import=tsx tools/agentbench/enterprise-audit.ts --live --long --strategies --pages=38
node --env-file=.env --import=tsx tools/agentbench/decision-probes.ts --live --with-jev --with-openai-decisions
```

The probes run each named decision service separately. They test document relevance and ranking, direct and hierarchical tool selection, model routing, invoice extraction checks, instruction overrides and arithmetic. They record the predicted label and expected label for each case. A routing or escalation decision never invokes an additional model. See [the results and limitations](../../docs/agent-enterprise-audit-2026-12-15.md#which-work-should-a-decision-service-do).

## Decisions and interrupted tasks

Jev is opt-in even when `TYPESAFE_API_KEY` is set. Pass `--with-jev` to include decision routes. Only shards that select Jev require that key. `--luna-only` is an explicit spelling of the default. The standalone `--jev-only` check is available on `agent-audit.ts` for a decision-only flow.

```sh
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --resume-judgments --shard=1/16
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --judgments --with-jev --shard=1/56
```

Run each experiment separately. [Earlier results](../../docs/agent-recovery-decisions-2026-12-14.md) include development runs with both providers. Their original shard numbers and experimental prompts belong to those runs.

## Python recovery check

With Python 3.10 or newer, install the generated package with its QuickJS runtime in your test environment. Set `OPENAI_API_KEY` before running the live check.

```sh
python -m pip install './packages/python[runtime-quickjs]'
python tools/agentbench/python-recovery.py --live
```

This sends paid requests to GPT-6 Luna. The model reads a synthetic meter through the tool's declared `handler`. The check grades the total and the exact sequence of handler calls. In the fourteen-reading case only index 6 should appear twice. Each result is a JSON line. A failed check produces a nonzero exit code.

## AxFlow execution search

Run from the repository root with Node 24, an OpenAI key and a Typesafe key.
This command sends paid requests to real model providers. The ledger,
account credits and guides are synthetic. No external money moves.

```sh
node --env-file=.env --import=tsx tools/agentbench/flow-search.ts --live --with-jev --with-openai-decisions > measurements.jsonl
```

To run the two parts independently, pass `--baselines` for the four fixed
configurations and `--optimized-only` for search, validation and a fresh
run of the selected assignment. Concatenate the output files. Each line is
a search observation, a selection report or a final test observation.
Use `node tools/agentbench/record-flow.mjs measurements.jsonl` to export
the public numeric measurements. Check the findings in the website copy
against the new sample before replacing a published study.

- Search compares all eight assignments of Astra and Luna to distiller,
  executor and responder. The reference uses Astra throughout. Each trial
  gets fresh state. A valid run follows every reference with no invalid
  calls and returns the exact amount. The executor is mandatory.
- Train on one single-entry and one seven-entry ledger, then check the
  original and the winner once each on independent ledgers. No test input
  is used for model selection. If validation fails, evaluate the original.
- Run each configuration on four further accounts, two per length. The two
  decision configurations preload skills, memories and tool docs on Luna.
  The automatic search changes model assignments only. It can select the
  same assignment as a fixed baseline. Those are fresh runs, not paired
  replays of the same responses.
- Time includes all model and tool calls. Tool counts include discovery.
  Retries count actor turns reporting an error. Extra context counts
  irrelevant loaded skills and memory entries. USD estimates use Ax catalog
  rates for input, output and cached tokens. Unpriced calls leave the total
  unknown. Search cost is separate from per-task estimates.
- The test set is small. Provider load, parallel requests and cache hits
  affect timing and price. Use representative samples and repeated runs
  before deploying a plan.

## Verify a completed answer

The [TypeScript example](../../src/examples/typescript/flows/verified-routing.ts) uses Luna only by default. Choose one reviewer. Add `--with-sol` to let a disagreement trigger one tool-free call to GPT-6.1 Sol. The example and the benchmark use paid services. Set `OPENAI_API_KEY` and, for Jev, `TYPESAFE_API_KEY`.

```sh
npm run tsx -- src/examples/typescript/flows/verified-routing.ts
npm run tsx -- src/examples/typescript/flows/verified-routing.ts --with-jev --with-sol
npm run tsx -- src/examples/typescript/flows/verified-routing.ts --with-openai-decisions --with-sol
```

For the [verification audit](../../docs/agent-verification-2026-12-15.md), collect the Luna answers once. The default is 68 jobs. Add `--round=initial`, `--round=holdout` or `--round=challenge` to limit collection. The collector exits nonzero on a provider error or invalid workflow. Keep rows with a Boolean answer and an invalid workflow to test that review stops. Resolve provider errors before replaying.

```sh
node --env-file=.env --import=tsx tools/agentbench/review-collect.ts --live > drafts.jsonl
node --env-file=.env --import=tsx tools/agentbench/review-replay.ts --live --drafts=drafts.jsonl --with-jev --with-openai-decisions --with-sol > original.jsonl
node --env-file=.env --import=tsx tools/agentbench/review-replay.ts --live --drafts=drafts.jsonl --with-jev --with-openai-decisions --with-sol --inject > injected.jsonl
```

Replay runs a no-review control plus a separate flow per selected reviewer. Each flow gets the same saved proposal. The original notice comes from the fixture. No replay invokes the worker or repeats a write. `--inject` tests only flipped correct proposals from complete one-page and long inspection jobs. Count the original and injected results separately. `verified` checks provider usage. Compare `reviewRequired` with `expected` to grade an automatic answer. `manual` and `incomplete` withhold the answer.
