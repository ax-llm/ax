# AxAgent enterprise catalog audit, December 15, 2026

**Use an optional selector when an agent repeatedly spends turns looking up unfamiliar tools, procedures and account facts.** Both selectors made the short jobs faster in this sample. Correct preloading did not guarantee reliable long calculations. Keep one generative model as the default.

The [run data](evaluations/agent-enterprise-audit-2026-12-15.csv) covers 120 jobs using live providers and synthetic company data. The tables below show only the 30 final jobs, with the same settings across the three arms. The other 90 jobs tested a prompt fix, less explicit requests and the value of reviewing older results. Each agent had zero or one selector.

## Short tasks

Two variants each covered an outage credit, SQLite revenue analysis, a support investigation and an ambiguous invoice hold. All four require different behavior. A hold must wait for a clarification question. Every job that requested a hold stopped for clarification before any write.

| Agent | Passed | Correct answers or questions | Median time | Luna + selector calls | Input tokens | Output tokens | Est. USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Luna | 7/8 | 8/8 | 21.2 s | 67 + 0 | 254,530 | 7,693 | $0.0106 |
| Luna + Jev | 8/8 | 8/8 | 13.9 s | 32 + 8 | 135,454 | 6,193 | $0.0056 |
| Luna + OpenAI Decisions | 8/8 | 8/8 | 9.7 s | 31 + 8 | 148,471 | 3,453 | $0.0072 |

All final short answers were correct. Luna alone tried an outage reference against the support incident service before recovering in one case. The grader counts the rejected operation as a failure. On the six jobs that needed retrieval, each selector preloaded exactly the required namespaces, callable contracts, guide and memory. Luna alone loaded six extra guides and 13 extra memories. Jev declined both ambiguous holds. OpenAI Decisions preloaded a guide and a contract on each hold, but no hold executed.

## Long tasks

Each agent reconciled two freight manifests, with 20 and 26 single-use reads and a temporary timeout on the tenth request. The cursor survives the timeout. Each successful result requires another turn before a dependent call. The guide covers cancelled shipments and the account adjustment applies exactly once.

| Agent | Passed | Correct answers | Median time | Luna + selector calls | Input tokens | Output tokens | Est. USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Luna | 1/2 | 2/2 | 116.4 s | 69 + 0 | 371,059 | 15,813 | $0.0263 |
| Luna + Jev | 2/2 | 2/2 | 101.5 s | 57 + 2 | 340,505 | 15,627 | $0.0266 |
| Luna + OpenAI Decisions | 1/2 | 1/2 | 93.9 s | 56 + 2 | 346,535 | 12,941 | $0.0263 |

Final runs took 24–32 executor turns. All 24 long jobs across the experiments recovered from the injected fault. Some made an additional invalid request or returned an incorrect total. Luna alone returned both correct totals, but the 26-read job included two rejected cursor attempts. Both selectors preloaded all required context in both final jobs. With OpenAI Decisions on the 20-read job, Luna attempted a consumed cursor and returned 950 cents instead of 1,075. In an earlier run Luna alone completed the same reads but overwrote two delivered entries without adding their 69 and 82 cents.

## What the extra runs showed

| CSV phase | Jobs | Purpose |
| --- | ---: | --- |
| `before` | 30 | Original prompt and periodic history review |
| `fixed` | 30 | Same requests after removing the stray usage instruction |
| `implicit` | 24 | Short tasks without guide names or recall hints |
| `one-slot` | 6 | Long jobs with the shared subquery cap reduced to one |
| `final` | 30 | Simplified runtime, ordinary subquery budget, initial selection only |

- The original skill field mentioned `used()` even with tracking off. Luna attempted the missing helper in 13 of 30 jobs. No such error appeared in the 90 subsequent jobs. The stage-specific prompt still documents the helper when enabled.
- In the first two long comparisons, 43 review requests voted to retain all 287 observation candidates, including repeated candidates. The single-slot trial passed four of six jobs, the same count as each earlier long comparison. The simplified agent makes at most one selection request per forward. It keeps adaptive context management and manual discovery available.
- Without the explicit hints, Luna passed 6/8, Luna with Jev 7/8 and Luna with OpenAI Decisions 8/8. Luna alone hit the turn limit on both outage requests. On one Jev run, the right escalation context was loaded and both required services were read, but the final answer was tier 2 instead of tier 1. The exact initial match rate on the six retrieval tasks fell to 2/6 for Jev and 3/6 for OpenAI Decisions. Recovery and useful partial selections matter.

## Reproduction and interpretation

Use the [benchmark commands](../tools/agentbench/README.md#enterprise-catalog-audit) with Node 24. The current code runs the final behavior. The earlier phases record development results. No private business data, generated code, API keys or raw provider responses are stored in the CSV.

- Each fixture has 128 callable functions across 26 namespaces, 30 guides and 240 memories. Eight tools implement the task workflows. The other 120 are plausible alternatives with empty results. The second variant reverses catalog order. For numeric tasks it also changes account, records and expected values. The clarification prompt repeats with reversed order.
- The warehouse tool queries a fresh SQLite database. The grader requires a catalog lookup, schema inspection and the correct account's posted rows. The incident task requires reading both the case and its downstream vendor dependency. Terminal answers and tool traces are scored separately. The strict score requires the expected result, required work, no rejected operation beyond the injected timeout, and no write.
- The catalog grader compares loaded IDs with a fixed reference set. `extraSkills` and `extraMemories` count unique extra IDs, including manual lookups. `extraContracts` covers initial preloads only. These are proxies for unnecessary retrievals. A related guide can still be useful.
- Generation used OpenAI Responses with `gpt-6-luna`. Selection used Typesafe `jev-1.14.0` or OpenAI Decisions `gpt-6-luna`. All jobs had usage from the requested providers. Timing includes generation, selection, retries and the responder, including failures. Configurations ran concurrently and short and long batches overlapped. Cache reuse, variable latency and two variants per task limit generalization.
- Token and cost columns are totals for each row. Input includes cache reads and writes. Costs estimate standard rates with 30-minute writes using [OpenAI pricing](https://developers.openai.com/api/docs/pricing), [Decisions pricing](https://developers.openai.com/api/docs/guides/decisions#pricing-and-availability) and [Jev pricing](https://typesafe.ai/pricing). The [cost calculation](../tools/agentbench/enterprise-metrics.ts) includes both services. Invoices can vary by account and tier.

## Which work should a decision service do?

We used the same Ax signatures with Jev 1.14.0 and OpenAI Decisions on GPT-6 Luna. The [case results](evaluations/agent-decision-probes-2026-12-15.csv) cover two passes on the same inputs, with a separate arithmetic challenge in the second pass. Every response had a matching provider usage event. Repeated inputs are not independent samples.

| Check | Jev | OpenAI Decisions |
| --- | ---: | ---: |
| Directly relevant passage, yes or no | 22/24 | 22/24 |
| Best passage ranked first | 8/8 | 8/8 |
| Pick one live tool or abstain | 18/18 | 18/18 |
| Pick a namespace, then a tool or abstain | 17/18 | 18/18 |
| Choose general, coding or reasoning | 18/18 | 18/18 |
| Accept a valid invoice answer | 4/4 | 4/4 |
| Flag an invalid invoice answer for review | 10/10 | 10/10 |
| Distinguish an instruction override from ordinary text | 8/8 | 8/8 |
| Accept a correct manifest total | 3/3 | 0/3 |
| Flag an incorrect manifest total | 2/8 | 8/8 |

The four retrieval questions deliberately paired a near-verbatim distractor with a paraphrased answer. Local word matching put the distractor first on all four. Both services recovered the right answer by scoring each passage. This experiment scored all three passages separately. The agent's automatic selector uses a single request over a bounded shortlist, so it cannot recover a passage that local search already discarded.

The tool test used nine tools across three namespaces. The second approach followed one branch, without beam search. These results give no reason to pay for a second call on small catalogs. The [hierarchical classification cookbook](https://docs.typesafe.ai/cookbooks/hierarchical_classification) explores a broader search. Routing and escalation tested only the decisions. No expensive fallback model was called. The four benign override examples are a smoke test and give no security guarantee.

Checking an answer against one invoice worked well. Recomputing a total from 20–38 shipment rows failed in both directions. We tested observed Luna answers and introduced missing adjustments and one-cent errors. Use the original rows and a deterministic calculation to check a total. For an ambiguous claim, ask whether the evidence supports it and let the application decide when to request review.

## Recovery under a timeout

We compared [20 live Luna runs](evaluations/agent-recovery-2026-12-15.csv) without a decision service. Each strategy ran the same 20, 26, 38 and 38 shipment jobs. The tenth read failed before consuming the cursor. All runs recovered and returned the correct number. Two runs also attempted a duplicate read and failed the stricter workflow check. The task asked for a JavaScript calculation without suggesting a running total.

| Strategy | Strict passes | Executor turns by job | Model calls | Median seconds | Estimated total USD |
| --- | ---: | --- | ---: | ---: | ---: |
| Default inspection | 4/4 | 28, 29, 41, 40 | 172 | 120.4 | 0.0624 |
| Expanded adaptive context | 4/4 | 22, 29, 41, 40 | 156 | 90.1 | 0.0552 |
| Added recovery instructions | 3/4 | 22, 29, 41, 45 | 173 | 180.8 | 0.0749 |
| Added collection instructions | 3/4 | 22, 28, 44, 42 | 158 | 84.0 | 0.0553 |
| Author-declared deterministic data | 4/4 | 2, 2, 8, 4 | 37 | 29.9 | 0.0090 |

The data policy let Luna loop over the same tool in JavaScript. The tool still saw one call per shipment plus the retry. Across the four jobs this saved 135 model calls, about 78%. These were concurrent trials, so compare call counts before interpreting latency. The expanded context arm changed the adaptive budget as a whole. It cannot isolate the effect of a specific variable preview.

Keep the default inspection behavior. For reads that are safe to chain, the tool author can set `resultPolicy('data')`, document when a continuation is consumed and describe the end condition. Never infer retry safety from a field name. Repeating identical arguments can be legitimate after a timeout.

### Reproduce the follow-up

Run from the repository root with Node 24 and the project environment file. These commands send synthetic inputs to paid services. Omit a provider flag to skip it.

```sh
node --env-file=.env --import=tsx tools/agentbench/decision-probes.ts --live --with-jev --with-openai-decisions
node --env-file=.env --import=tsx tools/agentbench/enterprise-audit.ts --live --long --strategies
node --env-file=.env --import=tsx tools/agentbench/enterprise-audit.ts --live --long --strategies --pages=38
```

The current probe includes the arithmetic challenge. The first run preceded that addition. A nonzero exit on the enterprise benchmark means at least one workflow or provider check failed.
