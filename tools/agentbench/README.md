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

## Improve the settlement agent

This [ax-improve](../../src/ax/skills/ax-improve.md) trial compares two versions of the [same agent](settlement.ts) with GPT-6 Luna. The baseline uses `resultPolicy: 'inspect'` on `ledger.read`. The candidate uses `'data'` so the executor can follow the deterministic `nextRef` chain within one turn. The formula, memory, task, tool handler, permission to read each reference once and turn limit stay fixed. Keep inspection for operations where a person or model must interpret a result before acting.

```sh
# Run the 36 grader probes offline.
node --import=tsx tools/agentbench/settlement-improve.ts

# Live commands use OPENAI_API_KEY and incur charges. Select on validation.
node --env-file=.env --import=tsx tools/agentbench/settlement-improve.ts --live --train
node --env-file=.env --import=tsx tools/agentbench/settlement-improve.ts --live

# After freezing the change, run the same eight test cases in both policy orders.
node --env-file=.env --import=tsx tools/agentbench/settlement-improve.ts --live --test
node --env-file=.env --import=tsx tools/agentbench/settlement-improve.ts --live --test --reverse
```

Each attempt must load the settlement guide and active credit, get the amount right, read all entries and avoid invalid accesses. The runner rejects a new failure on any check. Otherwise it requires more passing cases or a clean sweep with at least 20% fewer metered model calls. The first policy is the comparison baseline for the per-check output. The last line always judges `data` against `inspect`, including in reverse order. To revert, use `ledger.makeProgram('inspect')`, which remains the behavior of `settlement(...)`.

### Live results on December 20, 2026

The [paired runs](../../docs/evaluations/ax-improve-settlement-2026-12-20.csv) used `gpt-6-luna`, no decision service, non-streaming forwards and up to four concurrent worlds. The initial training baseline passed all four cases. Its seven-entry jobs took 13 and 14 model calls. We tested one change to reduce calls and froze it after validation.

| Split | Cases | Passes, inspect / data | Model calls, inspect / data | Tokens, inspect / data |
| --- | ---: | ---: | ---: | ---: |
| Paired training replay | 4 | 4 / 4 | 43 / 25 | 143,634 / 72,139 |
| Validation | 6 | 6 / 6 | 64 / 43 | 215,182 / 127,781 |
| Test A, inspect first | 8 | 8 / 8 | 93 / 59 | 311,227 / 175,455 |
| Test B, data first | 8 | 8 / 8 | 90 / 57 | 305,164 / 169,063 |

Both test trials used the same eight distinct synthetic ledgers in the Maple settlement scenario. Across both trials the candidate used 36.6% fewer calls and 44.1% fewer provider-reported tokens. Calls dropped from 115 to 58 on seven-entry jobs and from 68 to 58 on single-entry jobs. Each policy completed 64 ledger reads with zero invalid accesses. Mean time per job fell from 17.27 to 12.63 seconds, though network conditions, concurrent requests and caching can affect timings. This sample measures efficiency on one task family. Accuracy was already at the ceiling.

The run used Ax 25.6.15 at `21205f98b` with the local paired-comparison changes. SHA-256 prefixes for the held-out runs were `1d855bb98aed` for [the ledger](settlement.ts), `83b12c710b1d` for [the runner](settlement-improve.ts) and `d1744bd169f7` for [AxEnvironment](../../src/ax/train/environment.ts).

The runner now passes `runOptions` and uses `report.summary()` for usage totals. The recorded hashes describe the earlier run with a custom usage observer.

## Improve enterprise tool selection

The [enterprise comparison](enterprise-improve.ts) runs the [catalog agent](enterprise-tasks.ts) on implicit requests for interruption credits, support escalations and freight reconciliation. The agent has 128 tools, 30 guides and 240 memories. Each attempt gets a fresh synthetic database. The default agent stays unchanged.

On two training cases the agent tried to resolve an interruption through `support.incident` and exhausted its 14 turns. The candidate adds two sentences to the existing credit guide directing interruption lookups to `availability.outage` and reserving `support.incident` for tickets. Escalations require the real support and dispatch handoff. Freight requires 20 or 26 single-use reads and recovery from a timeout on read ten.

```sh
# Run 30 verifier probes without a key.
node --import=tsx tools/agentbench/enterprise-improve.ts

# Paid runs with OPENAI_API_KEY. Select on validation, then freeze the change.
node --env-file=.env --import=tsx tools/agentbench/enterprise-improve.ts --live --train
node --env-file=.env --import=tsx tools/agentbench/enterprise-improve.ts --live
node --env-file=.env --import=tsx tools/agentbench/enterprise-improve.ts --live --test
```

The verifier requires a correct answer, all required reads, valid accesses and zero writes. Probes exercise the handlers with a valid result, a wrong answer, missing reads, an invalid cursor and an unauthorized write. Training uses accounts 0–1, validation uses 2–3 and test uses 4–7. Each account has one task of each kind. The two test trials repeat the same 12 cases and reverse policy order. The runner exits nonzero if any trial has no additional passes or introduces any newly failed check.

### Enterprise results on December 20, 2026

The [72 attempts](../../docs/evaluations/ax-improve-enterprise-2026-12-20.csv) used `gpt-6-luna` with a 4,096 token output limit, no decision service, non-streaming forwards and up to six concurrent worlds.

| Split | Baseline passes | Guided passes | Fixed | Regressed | Model calls, baseline / guided |
| --- | ---: | ---: | ---: | ---: | ---: |
| Train | 3/6 | 6/6 | 3 | 0 | 121 / 98 |
| Validation | 4/6 | 6/6 | 2 | 0 | 117 / 97 |
| Test 1, baseline first | 8/12 | 12/12 | 4 | 0 | 241 / 188 |
| Test 2, guided first | 8/12 | 9/12 | 2 | 1 | 215 / 192 |

**Keep the original guide as the default.** On the second test trial, the candidate recovered from the timeout and completed all 20 reads on freight seed 26, but returned the wrong answer. The baseline passed that case. The candidate also missed two credit answers despite making the required reads. Across both trials credits improved from 1/8 to 6/8, escalations from 7/8 to 8/8 and freight fell from 8/8 to 7/8. Both policies avoided writes. A single changed control outcome on a stochastic model does not establish its cause. The preset rule rejected the change.

The candidate used 380 calls and 1,786,698 reported tokens versus 456 calls and 2,192,240 tokens. The eight candidate tool exceptions include one expected timeout per freight attempt. Training and validation recorded model calls with the application usage observer. Blank CSV fields indicate unavailable measurements. Test used scoped diagnostics. These cases are now known, so reserve new accounts for a future decision.

The test used Ax 25.6.15 at `21205f98b` with local comparison changes. SHA-256 prefixes were `ed5aa5a06756` for the fixture, `99a62b3bec8a` for the runner and `3f591e89779e` for [provider configuration](context-providers.ts).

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
