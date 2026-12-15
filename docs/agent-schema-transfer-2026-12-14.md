# Do agents follow unfamiliar pagination contracts?

Two full runs with live GPT-6 Luna each passed 31 of 32 cases. In both runs every answer was correct and every synthetic ledger accepted exactly one correct write. Each run lost one short case because the agent attempted an invalid read. The tool rejected the request. A correct result can hide that extra work.

| Run | One page | Fourteen pages | Luna requests |
| --- | ---: | ---: | ---: |
| Development | 15/16 | 16/16 | 336 |
| Integration pilot | 1/1 | 2/2 | 35 |
| Integrated branch before the final lifecycle fixes | 15/16 | 16/16 | 344 |
| After lifecycle and tool validation fixes, selected cases 1, 13, 19 and 32 | 1/2 | 2/2 | 46 |

The last check deliberately repeated the two cases that had failed earlier. Case 1 still attempted an invalid read. These subsets overlap and cannot be pooled into an independent success rate. All 761 requests in this table returned HTTP 200 from Luna. These runs used no decision service.

## What the model had to infer

The [synthetic tools](../tools/agentbench/schema-tasks.ts) expose their own argument and result schemas. A meter returns a variable number of readings. The next start index advances by the number actually received. A freight service starts at the seal `intake` and returns the next seal in `routing.pass`. The agent must stop when `routing.complete` becomes true.

Each full run crossed both contracts with one or fourteen pages, inspection or direct data access and four seeds. Two seeds used streaming. The long cases failed the seventh read once before making progress. A pass required a valid sequence, the right total, one accepted write, the correct decision and the expected provider route.

The evidence supports letting the model follow the tool schema. It also shows why applications should validate positions and writes. These are small synthetic workloads. They do not establish that larger models will do better or that every language runtime behaves identically.

## Reproduction and coverage

See the [runner instructions](../tools/agentbench/README.md), [case results](evaluations/agent-schema-transfer-2026-12-14.json) and [open AxIR work](AXIR_BACKLOG.md). The five generated backends each passed the 47 affected conformance cases. Those fixtures exercise prompt and runtime behavior. The live model tests used the TypeScript agent.

Earlier development reports cover the [initial audit](agent-audit-2026-12-14.md), [live comparisons](agent-live-2026-12-14.md), [run boundaries](agent-audit-round-two-2026-12-14.md), [continuation](agent-continuation-2026-12-14.md), [interrupted reads](agent-read-recovery-2026-12-14.md), [runtime context](agent-runtime-context-2026-12-14.md) and [decision routing](agent-recovery-decisions-2026-12-14.md).
