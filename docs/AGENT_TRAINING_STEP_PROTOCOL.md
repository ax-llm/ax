# The Ax Step Protocol (`ax-step/1`)

This protocol lets a trainer in one process train the model behind an Ax agent
that runs in another process, often in another language. Training engines are
Python; many agents run in TypeScript or Go.

The agent's process runs a *step server*. The server owns the agent, the
model for the stages nobody trains (the *support* model), the code runtime
and the metric. The trainer acts as the model for the stages it trains. Each
call from such a stage is parked and handed to the trainer as an
*observation*. The trainer sends back the model's reply (the *completion*),
and the run continues. When the run ends, the server scores it with the
metric and returns the score along with the run's turn records.

| Language | Server | Client |
| :--- | :--- | :--- |
| Python | `axllm.train.remote.StepServer` | `axllm.train.remote.RemoteAgent` |
| TypeScript | `AxStepServer` (`handle()` works behind any HTTP server) | |
| Go | `train.StepServer` in `github.com/ax-llm/ax/packages/go/train` (an `http.Handler`) | |
| Java | `dev.axllm.ax.AxStepServer` (a JDK `HttpHandler`; `start()` serves it on the JDK's HTTP server) | |
| Rust | `axllm::train::StepServer` (`handle()` works behind any HTTP server; `start()` serves it on a small built-in one) | |
| C++ | `axllm::train::StepServer` in `axllm/train.hpp` (`handle()` works behind any HTTP server; `start()` serves it on a small built-in one, POSIX only) | |

In Python, pass a `RemoteAgent` anywhere `axllm.train` takes a program:
`rollout`, `rollout_groups`, `Episode`, `lockstep_rollouts`, and the TRL, verl
and Tinker adapters. The metric and support model live on the server, so leave
them out on the client; the trained stages default to the server's.
`lockstep_rollouts` sizes its waves to the server's capacity, and `retries=`
on `rollout`, `rollout_groups` and `lockstep_rollouts` starts a run again
(with a doubling back-off) when the server answers 410, 503 or 504.

## Revisions

The protocol is `ax-step/1`; `GET /step/info` also names its `revision`. A
client must accept any revision of `ax-step/1`, and a server must keep
working for a client of an earlier revision: every addition is optional.

| Revision | Adds |
| :--- | :--- |
| 1 | The original protocol. `GET /step/info` has no `revision`. |
| 2 | `finish_reason` on `POST /step` and on each result turn; a result's extra fields (run info); `GET /step/examples`; `revision` in `GET /step/info`. |
| 3 | Registered candidates, public metadata, advertised features and support, and validation errors. Earlier requests still select the baseline. |

Every body is JSON. Every error body is `{"error": "<code>", "message": "..."}`.

## `GET /step/info`

```json
{"protocol": "ax-step/1", "revision": 3, "candidates": ["gepa"], "metadata": {"fixture": "v1"}, "stages": ["executor"], "capacity": 8,
 "reply_contracts": {"executor": {...}, "distiller": {...}}}
```

- `revision`: the protocol revision (missing means 1).

- `stages`: the stages the trainer trains.
- `capacity` is the physical concurrency limit, including a pool managed by the application. Zero means no advertised limit.
- `candidates` lists allowed optimization names. An absent or empty list means baseline only.
- `metadata` carries public server information such as a fixture version.
- `support` indicates whether a support model is configured. `features` describes the model interface used to render prompts. It does not promise that a trained policy can handle every feature of the support model.
- `reply_contracts`: what `getReplyContract` returns for each code-writing
  stage, so the trainer can write valid replies.

## `POST /step/reset`

Send `{"example": {...}, "run_id": "optional", "candidate": "gepa"}`. Omit `candidate` for the baseline. Only send registered names discovered on this host. Inline artifacts and unknown names are rejected. The server assigns an independent `episode_id`. Use that ID on step and delete requests. A run ID is a label, never an episode handle.

The host can validate and normalize an example before admission with `prepare`. It returns a canonical example and public metadata. Only the canonical input fields go to the policy. Read public task identifiers from `observation.metadata` and the terminal `metadata` field, available as `run.info["metadata"]` in Python. Keep private references out of metadata, examples, turn records and tool responses. Raw message parts are preserved. Use Python `chat_messages` for text-only templates. It rejects unsupported media rather than silently dropping it.

This starts a run on the example. The server passes the example's input fields
to the agent and keeps the whole example for the metric. If you give a
`run_id`, it becomes `usageContext.runId`, and each call's stage identity
carries it.

The response is the first observation, or a finished result.

A server may grade an episode at reset, before the agent makes any model
call: a task it refuses outright, say, or one it decides without the model.
The reset response is then the result, with `done: true`, the `score`, any
run info and an empty `turns` list, and no `observation`. The episode is
already over: a step for it gets 410, and DELETE gets 410 too. The same
happens when a run fails before its first model call (`status: "failed"`).
This has been part of `ax-step/1` since revision 1, so it needs no new
revision; a client must handle it on every reset. The Python client turns it into a
`Run` with that score and info and no turns, and asks the policy for
nothing. GRPO groups, SFT records and the TRL, verl and Tinker adapters take
such a run as one with no trained turns: it keeps its place and score in its
group and carries no gradient. The Ax servers return one when their run
function returns before calling the model.

By default a full server answers 503 `no_capacity` immediately. A configured
bounded queue may instead hold the reset until a slot frees and
answer 503 if none frees within its timeout. Either way a client should keep
at most `capacity` episodes open at once: a client that opens a batch of
episodes before stepping any of them would otherwise wait on a slot it holds
itself. Ax's `lockstep_rollouts` keeps its waves within the capacity.

## `GET /step/examples` (revision 2, optional)

```json
{"examples": [{"task": "invoice-12"}]}
```

The examples the server offers to train on, each one a valid `example` for
`POST /step/reset`. A server that offers none answers 404 `not_found`, as
does a revision-1 server. In Python, `RemoteAgent.examples()` returns them.

## Seeded environment hosts

[Environment hosts](ENVIRONMENTS.md) serve one split at a time. The default is training.
The examples endpoint lists training descriptors such as
`{"split":"train","seed":0,"difficulty":1}`. Reset accepts only configured
seeds and bounded positive difficulty. A request outside this set fails before allocation.
Use a separate, access-controlled evaluation host for validation or test. These splits require the exact configured difficulty. The host creates the reference privately.

A completed result includes finite `score`, boolean `passed`, named boolean
`checks` and `objectives` with direction, value and scale. Only the prediction
and public turns should cross the boundary. A rejected policy attempt can
return `failed`. The step servers in all six languages return `episode_failed` for non-finite
scores, support-model outages and errors raised by a custom run callback.
A custom callback should return a graded result for an ordinary incorrect
answer. In Python and TypeScript it can also return an explicit `error` for
an unsuccessful policy attempt. Never treat a missing score or a server
error as a training reward.

## `POST /step`

Request: `{"episode_id": "...", "completion": "...", "finish_reason": "stop", "prompt_tokens": 0, "completion_tokens": 0}`.

This answers the parked call with the completion. The response is the next
observation or the result.

- `finish_reason` says how the completion ended: `"stop"` (the default when
  it is missing or null), or `"length"` when the trainer's engine cut it off
  at its token limit. Any other value is a 400 `invalid_body`. The agent
  takes a `"length"` completion as a cut-off reply, the same as one a
  provider cut off: nothing in it runs, and the agent asks again (the same
  prompt the first time; Ax's cut-off retry). Sent as `"stop"`, the same
  truncated text would be read as a malformed reply and corrected instead.
  The Python client sends `Completion.finish_reason`.
- The token counts are optional; the server reports them as the call's usage.

## `DELETE /step/{episode_id}`

This closes the episode ID and requests cancellation. The slot stays occupied through grading and cleanup. The response is
`{"episode_id": "...", "done": true, "status": "abandoned"}`.

## Observations and results

An observation:

```json
{"episode_id": "step-3", "done": false,
 "observation": {
   "identity": {"agentId": "root", "stage": "executor", "componentId": "agent.stage.executor", "turn": 0},
   "messages": [{"role": "system", "content": "..."}, {"role": "user", "content": "..."}],
   "functions": null,
   "response_format": null}}
```

`messages` is the prompt exactly as the agent sent it. Ax keeps a
`finishReason` on assistant messages in its own memory; the server drops it,
because no provider sends it to the model. `functions` and `response_format`
are what the request carried, if anything.

A result:

```json
{"episode_id": "step-3", "done": true, "status": "completed",
 "score": 1.0, "error": null, "prediction": {"answer": "5"},
 "turns": [{"trained": true, "from_trainer": true, "finish_reason": "stop", "record": {...}}],
 "passed": true, "grade": {"exact": 1}}
```

- Every field other than `episode_id`, `done`, `status`, `score`, `error`,
  `prediction` and `turns` is run info from the server's grader: a pass flag,
  a grade breakdown, a task id (revision 2). A client keeps them; Python puts
  them in `Run.info`. The Ax servers take them from their run function's
  `info`.

- `status` is `completed` when the metric scored the run. It is `failed` when
  the agent's own run failed. A failed run scores the server's error score
  (0 by default), and `error` says why.
- `turns` holds one entry per stage model call (distiller, executor,
  responder), in the order the calls were made. `record` is the turn record
  that `onTurnRecord` produced. `trained` says
  whether the call's stage is one being trained. `from_trainer` says whether
  the trainer answered the call. That is true for every trained call, and for
  every call when the server has no support model, and for the stages the
  server routes to the trainer. `finish_reason` is the
  `finish_reason` the trainer sent for that call, and null when the trainer
  did not answer it. A cut-off call's `record` has `accepted: false`, no
  `correction` and no `execution`.

  The trainer answered the calls marked `from_trainer` in order, so the n-th
  such turn is the n-th completion it sent for a stage call. That is how a
  client pairs the sampled token ids with each turn.

  Helper calls (`llmQuery`) carry no stage, so their
  observation's `identity` has no `stage`. They go to the support model when
  the server has one; otherwise the trainer answers them. Either way they have
  no turn record and no entry in `turns`, so a client leaves the completions
  it sent for them out of the pairing.

  The agent's summarizer calls carry the stage `summarizer`. They are staged
  turns like any other: they have turn records and entries in `turns`, and
  they are not trained unless a client asks for that stage.

## Status codes

| Code | Error | Meaning | What a trainer does |
| :--- | :--- | :--- | :--- |
| 400 | `invalid_example` | The host rejected the example or split. | Choose an advertised descriptor. |
| 400 | `invalid_candidate` | The candidate is unknown or malformed. | Consult `/step/info`. |
| 400 | `invalid_body` | The body is not the JSON this call takes. | Fix the request. |
| 404 | `not_found` | There is no such path. | Fix the URL. |
| 409 | `nothing_awaiting` | The episode exists but is not waiting for a completion, for example because of a duplicate or late step. | Do not resend. The response to the earlier step is the one that counts. |
| 410 | `episode_gone` | The episode has ended. It was abandoned, it finished, or the server reclaimed it after it sat idle past the server's timeout. A step that was waiting when the episode was abandoned gets this too. | Start the example again. |
| 503 | `no_capacity` | Every episode slot is in use. | Retry after another episode ends. |
| 504 | `episode_timeout` | The agent neither asked for a completion nor finished within the timeout, so the server ended the run. | Start the example again. |
| 500 | `episode_failed` | The server failed, for example because the metric raised an error. This is different from a failure in the agent's own run, which comes back as a `failed` result. | Report it. |

The server reclaims any episode that nobody drives for longer than its
timeout, so a trainer that crashes does not hold slots forever. The Python
server does this on its own. The TypeScript and Go servers do it when their
host calls `reap()` (`Reap`, or `ReapUntil(ctx)` in Go) now and then.

Abandoning, timing out or reclaiming an episode invalidates its ID immediately.
A running tool, grader or teardown may still own resources. The server releases
capacity when that work finishes. A callback that raises a timeout exception
is a grading failure (500). Only expiry of the server's own wait yields 504.

After a 400 response, correct the rejected request before recording the completion.
Pair each accepted stage completion with exactly one `from_trainer` turn. Helpers
have no stage and take no position in this sequence. If the connection fails and
delivery is uncertain, abandon the episode and start a fresh one.

## Server options

Each Ax server takes the same options (Python `StepServer(...)` keywords,
TypeScript `AxStepServer` options, Go and C++ `StepOptions` fields, Rust
`StepOptions` fields and builders, Java `AxStepServer.Options` methods). Java
takes `run` as the second constructor argument in place of the metric, and
Rust as `StepOptions::with_run_fn`:

| Option | Meaning |
| :--- | :--- |
| `program` | A function returning a fresh agent. With `run` it only supplies the reply contracts. |
| `metric` | Scores a finished run. Not needed with `run`. |
| `run` | Runs an episode instead of the agent's forward and the metric: it gets the model, the whole example and the forward options to pass to every forward (they carry the turn-record callback and the run id), and returns the prediction, the score and `info`. |
| `support` | Answers the stages nobody trains. |
| `stages` | The stages the trainer trains. Default `executor`. |
| `routes` | Who answers a stage nobody trains: a stage name, or `helper` for calls without a stage, mapped to `policy` (the trainer; recorded as not trained) or `support`. |
| `features` | The client features prompts are rendered for. Default: no native functions, no streaming. |
| `examples` | What `GET /step/examples` serves. |
| `capacity`, `timeout`, `error_score`, `forward_options` | As above. |

## Admission and shutdown

Use one admission controller. For a server-owned pool set a positive capacity. Add a finite queue size to wait in arrival order. A full queue or expired wait returns `503 no_capacity`. If a separate pool already provides bounded, cancelable waiting, leave the local capacity and queue at zero and set only physical capacity. The external pool must enforce that limit. Admission lasts through teardown, so DELETE may return before the next slot opens.

| Host | Queue bound and wait limit | External pool size | Cancel and join callbacks |
| --- | --- | --- | --- |
| Go | `QueueSize`, `QueueTimeout` | `PhysicalCapacity` | `Shutdown(ctx)` |
| TypeScript | `queueSize`, `queueTimeoutMs` | `physicalCapacity` | `await shutdown(signal)` |
| Python | `queue_size`, `queue_timeout` in seconds | `physical_capacity` | `shutdown(timeout)` |
| Java | `queue(size, duration)` | `physicalCapacity(size)` | `shutdown(duration)` |
| C++ | `queue_size`, `queue_timeout` | `physical_capacity` | `shutdown(milliseconds)` |
| Rust | `queue_size`, `queue_timeout` | `physical_capacity` | `shutdown(duration)` |

In Go a canceled HTTP request interrupts a pending reset or step. After a successful observation, the episode lives across requests until completion, DELETE, idle reaping or shutdown. TypeScript hosts can pass a request `signal` that aborts on premature disconnect. For portable cancellation use DELETE once the ID is known and run the idle reaper. A transport without disconnect notification relies on timeouts before the first observation.

Stop accepting requests and call the joining shutdown method **before** closing a shared pool. If it times out, leave the pool alive and wait again. Shutdown cannot forcibly stop user code. Go `Close` requests cancellation without waiting. A Go teardown receives a context independent of the canceled episode, so give blocking cleanup its own deadline. Stop the HTTP listener separately when your host owns it.

## Keep the prompts the same

A step server renders prompts for a client that advertises no native function
calling and no streaming, the same as `axllm.train`'s in-process policy
client. If you collect SFT data one way and train another way, keep those
features the same, or the prompts will differ.

## Checking a server

`node scripts/step-server-check.mjs` starts every server listed in
`scripts/step-server-check/servers.json`, each serving the same scripted
agent, and runs the Python client's contract test
(`scripts/step-server-check/client_test.py`) against it. No model is called.
It also runs the test against a deliberately broken server, which must fail.
CI runs it in the `Step Servers (ax-step/1)` job. To check a new server,
append one entry to `servers.json`; `scripts/step-server-check.mjs` says what
the server must serve.
