# AxAgent batch decision audit, December 15, 2026

**Keep the decision helper opt-in.** Jev cut median elapsed time for repeated classifications in this sample. Luna alone made fewer errors. Adding a second look at low-confidence labels recovered some accuracy and used up the time saved.

## Full-agent comparison

The [benchmark](../tools/agentbench/README.md#batch-decisions) sent the same task to GPT-6 Luna in all three configurations. Each 64-record job read eight pages, classified each record, saved the ordered labels exactly once and reported the receipt count. The actor chose its own code, question and labels. No task instructed it to use Jev. All tools and [records](../tools/agentbench/batch-tickets.json) were synthetic. The model calls were live.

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
