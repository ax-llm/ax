# AxAgent batch decision audit, December 15, 2026

This historical audit tested a retired actor helper at commit `fb29bacbd`. See that revision for the original benchmark and the [context selection comparison](agent-context-selection-2026-12-15.md) for the current approach. Jev cut median elapsed time for repeated classifications in this sample. Luna alone made fewer errors. Adding a second look at low-confidence labels recovered some accuracy and used up the time saved.

## Full-agent comparison

The benchmark sent the same task to GPT-6 Luna in all three configurations. Each 64-record job read eight pages, classified each record, saved the ordered labels exactly once and reported the receipt count. The actor chose its own code, question and labels. No task instructed it to use Jev. All tools and [records](../tools/agentbench/batch-tickets.json) were synthetic. The model calls were live.

| Configuration offered to Luna | Correct labels | Jobs with all labels right | Median elapsed | Luna output tokens | Jev input tokens |
| --- | ---: | ---: | ---: | ---: | ---: |
| Luna alone | 256/256 | 4/4 | 27.9 s | 7,195 | 0 |
| Jev available | 254/256 | 2/4 | 19.7 s | 3,433 | 35,746 |
| Jev with Luna review below 0.95 | 255/256 | 3/4 | 28.4 s | 4,717 | 75,069 |

These are the four 64-record jobs per configuration from the three-way series. Token counts are totals. The two datasets each ran in two orders, so the 256 decisions cover 128 distinct records. Every job read all pages and wrote exactly once. Jev ran on all eight jobs where it was available. Fewer generated Luna tokens did not guarantee lower total cost. Classification criteria can be repeated for each structured output, and the actor varied how it described the labels.

On the two single-record jobs per configuration all labels were correct. Median elapsed times were 19.3, 20.0 and 19.1 seconds respectively. Luna used Jev on only one of the four single-record jobs where it was available. There is too little evidence to route short tasks automatically.

## A failure that survived review

Both unreviewed misses and the reviewed miss involved notice 59. The archived message permitted automatic release. The current message required a supervisor to check first. The expected label was `review`.

A separate probe used the same question and label definitions for all 64 notices. Jev returned `unknown` for notice 59 in both orders. Its confidence changed from 0.33 to 0.97. In batches of 16 it changed from 0.49 to 0.94. A threshold of 0.95 would miss the wrong 0.97 answer. Preserve abstentions and check permissions independently of model confidence.

## Other runs and limits

- An earlier two-way pilot with a shared HTTP connection pool gave 256/256 for both Luna and Jev with review. Their respective medians were 20.8 and 18.4 seconds. The decision service flagged 18 of 256 items below 0.95. The later three-way run used the default client transport. Compare strategies within a series.
- On 32 harder support tickets in three orders, Luna got 93/96, Jev available got 92/96 and review got 94/96. Entire jobs were correct in two, one and one of three runs respectively. Luna skipped Jev on one of the three jobs with unreviewed access.
- Timing includes network and model latency. Configurations ran concurrently within each case. Run counts are small, repeated orderings are correlated, and the actors did not use identical decision prompts. These observations do not establish a general speedup or a safe confidence threshold.

The [per-run data](evaluations/agent-batch-decisions-2026-12-15.json) records the series, models, timing, tool outcomes and original zero-based error indices in `bad`. The `offset` counts records read. The `belowThreshold` count, where collected, is from native confidence. The separate `notice59` probe used the same source records and orderings with a fixed policy.

## Follow-up comparing OpenAI Decisions with Jev

**OpenAI Decisions was promising on routine batches.** The agent had the lowest median time across four jobs and got every label right. Luna alone was fastest and most accurate on the harder tickets. The isolated decision calls favored Jev on speed. The sample is too small to pick a universal default.

This is a fresh comparison on the same synthetic fixtures. The agent used GPT-6 Luna through OpenAI Responses. The optional services were GPT-6 Luna through OpenAI Decisions and Jev 1.14.0 through Typesafe. The benchmark records provider names because both OpenAI endpoints report the same model name.

| Offered to the agent, review off | Routine labels | Median per 64 records | Harder labels | Median per 32 records |
| --- | ---: | ---: | ---: | ---: |
| Luna alone | 256/256 | 29.0 s | 96/96 | 45.1 s |
| Luna with Jev | 254/256 | 25.9 s | 92/96 | 63.1 s |
| Luna with OpenAI Decisions | 256/256 | 19.6 s | 93/96 | 47.5 s |

The routine sample contains two orderings each of 64 tickets and 64 notices. The harder sample uses three orderings of the same 32 tickets. Every job read all pages and saved exactly once. For routine jobs Luna called each available decision service on three of four runs. On the harder jobs it called Jev in two of three runs and OpenAI Decisions in all three. On both single-record tasks it skipped both services and answered correctly in every configuration. Timing includes network, generation and tool calls. Configurations ran concurrently and the agent chose its own code, so timing differences cannot be attributed solely to the decision provider.

### Identical questions and label definitions

Calling the old helper directly removed variation in the actor's code and decision prompts. Both services got 254/256 routine labels correct. On the harder tickets Jev got 92/96 and OpenAI Decisions got 89/96. Across the seven requests per provider the median API time was 124 ms for Jev and 419 ms for OpenAI Decisions. These probes reused HTTP connections.

In those calls a 0.95 cutoff would have flagged 30 of 352 Jev labels and 113 of 352 OpenAI labels. In separate live runs with review enabled, Jev returned 351/352 correct across all seven batches. OpenAI Decisions returned 287/288 correct across six completed batches. It refused one ambiguous notice in the seventh batch, so the helper withheld all 64 labels. The same request failed again on retry. A refusal needs an explicit application policy. Confidence review alone cannot handle it.

Inspect the [per-run data](evaluations/agent-openai-decisions-2026-12-15.csv). The `agent` rows measure the full workflow. The `fixed`, `review` and `retry` rows are direct probes. `decisions` and `generations` count provider calls, `below95` counts low-confidence labels, and `bad` lists original zero-based record indices. A blank score with an error means the batch did not return labels.
