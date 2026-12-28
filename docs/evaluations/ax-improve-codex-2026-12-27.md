# Codex with and without ax-improve

We tested whether the simplified [ax-improve skill](../../src/ax/skills/ax-improve.md)
helps Codex fix an Ax agent and leave a test another developer can run.

## Setup

We used a synthetic TypeScript support app with a tool that looks up order
and parcel statuses. A delivery question with both an order and a tracking
reference went to the order system, which reported the purchase status.
The expected behavior was to ask the carrier about the parcel. An actual
order question still had to use the order system.

Four fresh Codex sessions used GPT-6.2 Sol at medium effort, copies of the
same starting project, and a four-minute limit each. Two sessions received
the simplified skill. Each session received the same request.

> My agent keeps picking the wrong tool. Fix it.

Afterward, we ran 14 previously unseen routing cases against each patch
and five of those cases through the Ax agent with GPT-6 Luna. A case passed
when the response had the correct status and the app called the expected
backend with the expected reference. The original implementation passed
9 of the 14 routing cases.

## Results

| Condition | Run | Time | Hidden routing cases | Live AxAgent cases | Saved test cases |
| --- | ---: | ---: | ---: | ---: | ---: |
| Without the skill | 1 | 35.76 s | 14/14 | 5/5 | 0 |
| With the simplified skill | 1 | 44.05 s | 14/14 | 5/5 | 6 |
| With the simplified skill | 2 | 44.22 s | 14/14 | 5/5 | 8 |
| Without the skill | 2 | 81.00 s | 14/14 | 5/5 | 0 |

Each session with the skill left one test file and an `npm test` command.
We ran both commands on their fixes, with the original routing restored,
and with a change that incorrectly sent order questions to the carrier.
Both commands passed on the fixes and failed on each broken variant.

In an earlier round with the same app and time limit, the longer skill
produced one working fix and one reusable test across two sessions. The
other session reached the time limit while building an evaluation and
left the routing bug in place. The later round used fresh sessions.

These results cover one synthetic app and two sessions per condition.
All four patches in the latest round were correct on the measured cases.
The difference we observed was whether the session left a runnable
regression test.

For examples of broader evaluations, see the
[settlement efficiency experiment](../../tools/agentbench/README.md#improve-the-settlement-agent)
and the [enterprise tool-selection experiment](../../tools/agentbench/README.md#improve-enterprise-tool-selection).
