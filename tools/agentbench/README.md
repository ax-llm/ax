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

## Decisions and interrupted tasks

Jev is opt-in even when `TYPESAFE_API_KEY` is set. Pass `--with-jev` to include decision routes. Only shards that select Jev require that key. `--luna-only` is an explicit spelling of the default. The standalone `--jev-only` check is available on `agent-audit.ts` for a decision-only flow.

```sh
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --resume-judgments --shard=1/16
node --env-file=.env --import=tsx tools/agentbench/lifecycle-audit.ts --live --judgments --with-jev --shard=1/56
```

Run each experiment separately. [Earlier results](../../docs/agent-recovery-decisions-2026-12-14.md) include development runs with both providers. Their original shard numbers and experimental prompts belong to those runs.

## Batch decisions

`batch-decisions.ts` runs a paid evaluation with synthetic tickets and notices. Luna reads pages, selects its own strategy and saves one ordered list of labels. Set `OPENAI_API_KEY` for Luna. Add `--with-jev` and set `TYPESAFE_API_KEY` to compare the same tasks concurrently with Jev available and with Jev plus selective review.

```sh
node --env-file=.env --import=tsx tools/agentbench/batch-decisions.ts --live --short
node --env-file=.env --import=tsx tools/agentbench/batch-decisions.ts --live --with-jev
node --env-file=.env --import=tsx tools/agentbench/batch-decisions.ts --live --with-jev --harder
```

The first command checks two single records. The second runs 18 jobs covering one and 64 records. The third runs nine jobs using three orderings of 32 ambiguous tickets. Each line of output contains one result. Check `calls` for actual model use. The program exits with a nonzero status for any wrong label, out-of-order read, invalid write, wrong receipt or failed run. See the [December batch audit](../../docs/agent-batch-decisions-2026-12-15.md) for scoring and limitations.

### Compare OpenAI Decisions with Jev

Add `--with-openai-decisions` to enable the OpenAI Decisions endpoint using `OPENAI_API_KEY`. Both OpenAI endpoints report `gpt-6-luna` here. Use `calls[].provider` in full runs to distinguish the actor from OpenAI Decisions. Each decision service needs its own opt-in flag.

```sh
node --env-file=.env --import=tsx tools/agentbench/batch-decisions.ts --live --with-jev --with-openai-decisions --no-review
node --env-file=.env --import=tsx tools/agentbench/batch-decisions.ts --live --with-jev --with-openai-decisions --no-review --harder
```

Append `--fixed` to either command to call `llmDecide` directly in the runtime with identical questions, label definitions and record order. This isolates the decision services and skips the Luna-only baseline. It uses two orderings of each 64-record fixture or three orderings of the harder fixture. Remove `--no-review` to include separate runs with Luna review below 0.95. Errors such as a provider refusal count as failed batches and have no label score.

## Python recovery check

With Python 3.10 or newer, install the generated package with its QuickJS runtime in your test environment. Set `OPENAI_API_KEY` before running the live check.

```sh
python -m pip install './packages/python[runtime-quickjs]'
python tools/agentbench/python-recovery.py --live
```

This sends paid requests to GPT-6 Luna. The model reads a synthetic meter through the tool's declared `handler`. The check grades the total and the exact sequence of handler calls. In the fourteen-reading case only index 6 should appear twice. Each result is a JSON line. A failed check produces a nonzero exit code.
