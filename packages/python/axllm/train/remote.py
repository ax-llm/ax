"""Train an agent that runs in another process, or in another Ax language.

Training engines are Python; many agents run in TypeScript, Go or another
Python process. The agent's process runs a *step server* (``ax-step/1``,
documented in ``docs/AGENT_TRAINING_STEP_PROTOCOL.md`` in the Ax repository): it owns the agent, the
support model, the runtime and the metric, and parks every call from a trained
stage for the trainer. This module has both ends in Python:

* :class:`RemoteAgent` names a step server. Pass it wherever ``axllm.train``
  takes a program (``rollout``, ``rollout_groups``, ``Episode``, the TRL,
  verl and Tinker adapters); the run then happens on the server, and the
  trainer only answers observations. ``metric`` and ``support`` are the
  server's, so leave them out.
* :class:`StepServer` serves an agent from a Python process.

The TypeScript and Go packages ship their own step servers.
"""

from __future__ import annotations

import json
import copy
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Iterable, Mapping

from .environment import finite
from . import Completion, Episode, _EpisodeWaitTimeout, Metric, Observation, Run, RunFn, Turn, default_stages

__all__ = [
    "PROTOCOL",
    "RETRYABLE",
    "REVISION",
    "EpisodeGone",
    "EpisodeTimeout",
    "NoCapacity",
    "NothingAwaiting",
    "RemoteAgent",
    "RemoteEpisode",
    "StepError",
    "StepServer",
]

PROTOCOL = "ax-step/1"
# The protocol's revision. 2 added finish_reason, extra result fields (run
# info), GET /step/examples and the info's revision; a revision-1 client
# still works against a revision-2 server.
REVISION = 3
# The result fields a client reads; a result's other fields are run info.
RESULT_FIELDS = frozenset(("episode_id", "done", "status", "score", "error", "prediction", "turns"))
# How a completion ended: "length" when the engine cut it off at its token limit.
FINISH_REASONS = ("stop", "length")


class StepError(RuntimeError):
    """A step server refused a call. ``code`` is the HTTP status, ``error`` the error code."""

    def __init__(self, code: int, error: str, message: str):
        super().__init__(f"{code} {error}: {message}")
        self.code, self.error, self.message = code, error, message


class EpisodeGone(StepError):
    """410: the episode ended (abandoned, finished, or reclaimed after sitting idle). Start it again."""


class NothingAwaiting(StepError):
    """409: the episode is not waiting for a completion (a duplicate or late step). Do not resend."""


class NoCapacity(StepError):
    """503: every episode slot is in use. Retry once another episode ends."""


class EpisodeTimeout(StepError):
    """504: the agent neither asked for a completion nor finished in time; the server ended it."""


_ERRORS = {410: EpisodeGone, 409: NothingAwaiting, 503: NoCapacity, 504: EpisodeTimeout}
# A run that failed this way can simply be started again.
RETRYABLE = (EpisodeGone, EpisodeTimeout, NoCapacity)


class RemoteAgent:
    """An agent served by a step server at ``url``."""

    def __init__(self, url: str, *, timeout: float = 600.0):
        self.url = url.rstrip("/")
        self.timeout = timeout
        self._info: dict[str, Any] | None = None

    _candidate: str | None = None

    def with_optimization(self, name: str) -> RemoteAgent:
        """Return an independent view of a server-registered instruction candidate."""
        if not isinstance(name, str) or not name or name not in (self.info().get("candidates") or []):
            raise ValueError("expected an advertised step server candidate name")
        view = copy.copy(self)
        view._candidate = name
        return view

    def _call(self, method: str, path: str, body: Mapping[str, Any] | None = None) -> dict[str, Any]:
        data = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(self.url + path, data=data, method=method,
                                         headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                return json.loads(response.read() or b"{}")
        except urllib.error.HTTPError as error:
            try:
                payload = json.loads(error.read() or b"{}")
            except ValueError:
                payload = {}
            finally:
                error.close()
            kind = _ERRORS.get(error.code, StepError)
            raise kind(error.code, str(payload.get("error", "")), str(payload.get("message", error.reason))) from None

    def info(self) -> dict[str, Any]:
        """The server's protocol, trained stages, capacity and reply contracts."""
        if self._info is None:
            info = self._call("GET", "/step/info")
            if info.get("protocol") != PROTOCOL:
                raise StepError(0, "protocol", f"the server speaks {info.get('protocol')!r}, not {PROTOCOL!r}")
            self._info = info
        return self._info

    @property
    def stages(self) -> tuple[str, ...]:
        return tuple(self.info().get("stages") or ())

    def get_reply_contract(self, stage: str = "executor") -> dict[str, Any]:
        return dict((self.info().get("reply_contracts") or {})[stage])

    @property
    def capacity(self) -> int:
        """How many episodes the server runs at once; 0 for no limit."""
        return int(self.info().get("capacity") or 0)

    def examples(self) -> list[dict[str, Any]]:
        """The examples the server offers (``GET /step/examples``).

        Raises :class:`StepError` with code 404 when the server offers none
        (or predates revision 2).
        """
        body = self._call("GET", "/step/examples")
        return [dict(example) for example in body.get("examples") or []]


class RemoteEpisode:
    """One run on a step server, with the interface of :class:`axllm.train.Episode`."""

    def __init__(self, agent: RemoteAgent, example: Mapping[str, Any], *, run_id: str | None = None):
        self.agent = agent
        self.example = dict(example)
        self.run_id = run_id
        self.episode_id: str | None = None
        self.run: Run | None = None
        # Each completion sent, and whether it answered a stage call. Helper
        # calls (no stage identity) have no turn, so they are not paired.
        self._completions: list[tuple[bool, Completion]] = []
        self._observation: Observation | None = None
        self._finished = False

    @property
    def done(self) -> bool:
        return self.run is not None

    def _handle(self, response: dict[str, Any]) -> Observation | None:
        self.episode_id = response.get("episode_id", self.episode_id)
        if type(response.get("done")) is not bool or (
                not response["done"] and not isinstance(response.get("observation"), Mapping)):
            self._discard()
            raise StepError(0, "protocol", "expected an observation or a terminal result")
        if not response["done"]:
            raw = response["observation"]
            self._observation = Observation(
                identity=dict(raw.get("identity") or {}), messages=list(raw.get("messages") or []),
                functions=raw.get("functions"), response_format=raw.get("response_format"),
                episode_id=self.episode_id, metadata=dict(raw.get("metadata") or {}))
            return self._observation
        self._finished = True
        status = response.get("status")
        if status is not None and status != ("failed" if response.get("error") is not None else "completed"):
            raise StepError(0, "protocol", "terminal status contradicts error")
        entries = response.get("turns") or []
        staged = [completion for is_stage, completion in self._completions if is_stage]
        if len(staged) != sum(bool(entry.get("from_trainer")) for entry in entries):
            raise StepError(0, "protocol", "trainer turn count does not match accepted stage completions")
        sent = iter(staged)
        turns = []
        for index, entry in enumerate(entries):
            # The server hands out the calls the trainer answers, in order, so
            # the n-th such turn is the n-th completion sent for a stage call.
            asked = bool(entry.get("from_trainer"))
            turns.append(Turn(index=index, record=dict(entry.get("record") or {}),
                              trained=bool(entry.get("trained")), completion=next(sent) if asked else None))
        info = {key: value for key, value in response.items() if key not in RESULT_FIELDS}
        self.run = Run(example=self.example, prediction=response.get("prediction"),
                       score=finite(response.get("score")), turns=turns, error=response.get("error"),
                       info=info)
        return None

    def reset(self) -> Observation | None:
        if self.episode_id is not None:
            raise RuntimeError("an episode runs once; make a new one for another run")
        body: dict[str, Any] = {"example": self.example}
        if self.agent._candidate is not None:
            body["candidate"] = self.agent._candidate
        if self.run_id:
            body["run_id"] = self.run_id
        return self._handle(self.agent._call("POST", "/step/reset", body))

    def step(self, completion: Completion | str) -> Observation | None:
        if self.episode_id is None or self._finished:
            raise RuntimeError("the episode is not waiting for a completion")
        completion = Completion.coerce(completion)
        try:
            response = self.agent._call("POST", "/step", {
                "episode_id": self.episode_id, "completion": completion.text,
                "finish_reason": completion.finish_reason or "stop",
                "prompt_tokens": completion.prompt_tokens or 0, "completion_tokens": completion.completion_tokens or 0})
        except StepError as error:
            # A bad request is rejected before the server consumes the observation.
            if error.code != 400:
                self._discard()
            raise
        except Exception:
            # Delivery may have succeeded. Never send another answer for this observation.
            self._discard()
            raise
        self._completions.append((bool(self._observation and self._observation.stage), completion))
        return self._handle(response)

    def _discard(self):
        try:
            self.abandon()
        except Exception:
            pass  # Preserve the original transport or protocol error.

    def abandon(self) -> None:
        if self.episode_id is None or self._finished:
            return
        self._finished = True
        try:
            self.agent._call("DELETE", f"/step/{self.episode_id}")
        except EpisodeGone:
            pass


class _Open:
    def __init__(self, episode: Episode, timeout: float):
        self.episode = episode
        self.lock = threading.Lock()
        self.deadline = time.monotonic() + timeout


class StepServer:
    """Serves an agent over ``ax-step/1`` from a Python process.

    ``program`` is a function returning a fresh agent (each episode runs its
    own). ``capacity`` caps open episodes (0: no cap); a reset beyond it is
    answered 503 at once. An episode nobody drives for ``timeout`` seconds is
    reclaimed.

    ``features`` are the client features prompts are rendered for (default:
    no native functions, no streaming); ``routes`` is
    :class:`axllm.train.PolicyAI`'s routing table. ``run`` replaces the
    agent's forward and ``metric`` (see :func:`axllm.train.rollout`); its
    ``info`` becomes extra fields of the result. ``program`` then only
    supplies the reply contracts. ``examples`` (a list, or a function
    returning one) is what ``GET /step/examples`` serves. ``stages`` defaults
    to :func:`axllm.train.default_stages` of the program, and a trainer's
    :class:`RemoteAgent` then trains the same stages by default.
    """

    def __init__(self, program: Any, *, metric: Metric | None = None, support: Any = None,
                 stages: Iterable[str] | None = None, features: Mapping[str, Any] | None = None,
                 forward_options: Mapping[str, Any] | None = None, error_score: float = 0.0,
                 timeout: float = 300.0, capacity: int = 0, routes: Mapping[str, str] | None = None,
                 run: RunFn | None = None, examples: Any = None, candidates=None,
                 prepare=None, metadata=None, physical_capacity=0, queue_size=0, queue_timeout=None):
        if hasattr(program, "forward"):
            raise TypeError("StepServer needs a function that returns a fresh agent: episodes run at once")
        if metric is None and run is None:
            raise TypeError("StepServer needs a metric or a run function")
        self.program, self.metric, self.support = program, metric, support
        self.stages = default_stages(program) if stages is None else tuple(stages)
        self.features, self.forward_options, self.error_score = features, forward_options, error_score
        self.timeout, self.capacity = float(timeout), int(capacity)
        self.routes, self.run, self.examples = routes, run, examples
        self._open: dict[str, _Open] = {}
        self._lock = threading.Condition()
        self._queue = []
        self._running = set()
        self._queue_size = int(queue_size)
        self._queue_timeout = finite(queue_timeout if queue_timeout is not None else timeout)
        if (min(capacity, queue_size, physical_capacity) < 0 or self._queue_timeout <= 0
                or (physical_capacity and capacity) or (queue_size and not capacity)):
            raise ValueError("invalid capacity or queue bounds")
        self.physical_capacity = physical_capacity or capacity
        self.prepare, self.metadata = prepare, copy.deepcopy(metadata or {})
        self.candidates = dict(candidates or {})
        if any(not isinstance(k, str) or not k.strip() or not callable(v) for k, v in self.candidates.items()):
            raise ValueError("invalid step candidate")
        self._next = 0
        self._contracts: dict[str, Any] | None = None
        self._http: ThreadingHTTPServer | None = None
        self._threads: list[threading.Thread] = []
        self._stopped = threading.Event()

    # -- protocol, independent of HTTP: (status, body) --

    def info(self) -> tuple[int, dict[str, Any]]:
        if self._contracts is None:
            agent = self.program()
            self._contracts = {stage: agent.get_reply_contract(stage) for stage in ("executor", "distiller")}
        return 200, {"protocol": PROTOCOL, "revision": REVISION, "stages": list(self.stages),
                     "capacity": self.physical_capacity, "reply_contracts": self._contracts,
                     "candidates": sorted(self.candidates), "metadata": self.metadata,
                     "support": self.support is not None, "features": self.features or {"functions": False, "streaming": False}}

    def list_examples(self) -> tuple[int, dict[str, Any]]:
        examples = self.examples() if callable(self.examples) else self.examples
        if examples is None:
            return 404, {"error": "not_found", "message": "this server offers no examples"}
        return 200, {"examples": [_plain(example) for example in examples]}

    def reset(self, body: Mapping[str, Any]) -> tuple[int, dict[str, Any]]:
        example = body.get("example")
        if not isinstance(example, Mapping):
            return 400, {"error": "invalid_body", "message": "reset takes {\"example\": {...}}"}
        run = self.run
        if "candidate" in body:
            name = body["candidate"]
            if not isinstance(name, str) or name not in self.candidates:
                return 400, {"error": "invalid_candidate", "message": "unknown candidate"}
            run = self.candidates[name]
        try:
            example, metadata = self.prepare(example) if self.prepare else (example, {})
            if not isinstance(example, Mapping) or not isinstance(metadata, Mapping):
                raise ValueError()
        except (ValueError, TypeError, KeyError):
            return 400, {"error": "invalid_example", "message": "example rejected"}
        except Exception:
            return 500, {"error": "episode_failed", "message": "could not prepare example"}
        options = dict(self.forward_options or {})
        if body.get("run_id"):
            options["usageContext"] = {**dict(options.get("usageContext") or {}), "runId": str(body["run_id"])}
        with self._lock:
            if self.capacity and (self._queue or len(self._running) >= self.capacity):
                if len(self._queue) >= self._queue_size:
                    return 503, {"error": "no_capacity", "message": "queue full"}
                ticket = object()
                self._queue.append(ticket)
                try:
                    if not self._lock.wait_for(lambda: self._stopped.is_set() or
                            (self._queue[0] is ticket and len(self._running) < self.capacity), self._queue_timeout):
                        return 503, {"error": "no_capacity", "message": "queue timed out"}
                finally:
                    self._queue.remove(ticket)
                    self._lock.notify_all()
            if self._stopped.is_set():
                return 503, {"error": "server_closed", "message": "server shutting down"}
            self._next += 1
            episode_id = f"step-{self._next}"
            episode = Episode(self.program, example, metric=self.metric, support=self.support, stages=self.stages,
                              features=self.features, forward_options=options, error_score=self.error_score,
                              timeout=self.timeout, routes=self.routes, run=run)
            entry = self._open[episode_id] = _Open(episode, self.timeout)
            entry.metadata = dict(metadata)
            self._running.add(episode)
            episode._on_finish = self._release
        with entry.lock:
            return self._advance(episode_id, entry, episode.reset)

    def step(self, body: Mapping[str, Any]) -> tuple[int, dict[str, Any]]:
        episode_id = str(body.get("episode_id") or "")
        completion = body.get("completion")
        if not isinstance(completion, str):
            return 400, {"error": "invalid_body", "message": "step takes {\"episode_id\", \"completion\"}"}
        finish_reason = body.get("finish_reason")
        if finish_reason is None:
            finish_reason = "stop"
        if finish_reason not in FINISH_REASONS:
            return 400, {"error": "invalid_body", "message": "finish_reason is \"stop\" or \"length\""}
        with self._lock:
            entry = self._open.get(episode_id)
        if entry is None:
            return 410, {"error": "episode_gone", "message": "That episode has ended or was reclaimed."}
        if not entry.lock.acquire(blocking=False):
            return 409, {"error": "nothing_awaiting", "message": "That episode is already answering a step."}
        try:
            if episode_id not in self._open:
                return 410, {"error": "episode_gone", "message": "That episode has ended or was reclaimed."}
            if not entry.episode._waiting:
                return 409, {"error": "nothing_awaiting", "message": "This episode is not waiting for a completion."}
            answer = Completion(completion, prompt_tokens=int(body.get("prompt_tokens") or 0),
                                completion_tokens=int(body.get("completion_tokens") or 0),
                                finish_reason=finish_reason)
            return self._advance(episode_id, entry, lambda: entry.episode.step(answer))
        finally:
            entry.lock.release()

    def abandon(self, episode_id: str) -> tuple[int, dict[str, Any]]:
        entry = self._close(episode_id)
        if entry is None:
            return 410, {"error": "episode_gone", "message": "That episode has ended or was reclaimed."}
        entry.episode.abandon(wait=False)
        return 200, {"episode_id": episode_id, "done": True, "status": "abandoned"}

    def _release(self, episode):
        with self._lock:
            self._running.discard(episode)
            self._lock.notify_all()

    def _close(self, episode_id: str) -> _Open | None:
        with self._lock:
            return self._open.pop(episode_id, None)

    def _advance(self, episode_id: str, entry: _Open, move: Any) -> tuple[int, dict[str, Any]]:
        try:
            observation = move()
        except _EpisodeWaitTimeout:
            self._close(episode_id)
            return 504, {"error": "episode_timeout",
                         "message": "The agent neither asked for a completion nor finished in time."}
        except Exception as error:  # noqa: BLE001 - reported to the trainer
            self._close(episode_id)
            entry.episode.abandon(wait=False)
            return 500, {"error": "episode_failed", "message": "episode could not be graded"}
        if episode_id not in self._open:
            # Abandoned (DELETE, reap or stop) while this request was in flight.
            return 410, {"error": "episode_gone", "message": "That episode has ended or was reclaimed."}
        entry.deadline = time.monotonic() + self.timeout
        public = {"metadata": entry.metadata} if entry.metadata else {}
        if observation is not None:
            return 200, {**public, "episode_id": episode_id, "done": False, "observation": {
                **public, "identity": observation.identity, "messages": observation.messages,
                "functions": observation.functions, "response_format": observation.response_format}}
        self._close(episode_id)
        run = entry.episode.run
        if run is None:
            return 410, {"error": "episode_gone", "message": "That episode has ended or was reclaimed."}
        info = {key: _plain(value) for key, value in run.info.items() if key not in RESULT_FIELDS}
        return 200, {
            **info, **public,
            "episode_id": episode_id, "done": True, "status": "failed" if run.error is not None else "completed",
            "score": run.score, "error": run.error, "prediction": _plain(run.prediction),
            "turns": [{"trained": turn.trained, "from_trainer": turn.completion is not None,
                       "finish_reason": turn.completion.finish_reason if turn.completion else None,
                       "record": _plain(turn.record)} for turn in run.turns],
        }

    def reap(self) -> int:
        """End episodes nobody has driven for longer than the timeout. Returns how many."""
        now = time.monotonic()
        with self._lock:
            stale = [key for key, entry in self._open.items() if entry.deadline < now and not entry.lock.locked()]
            entries = [self._open.pop(key) for key in stale]
        for entry in entries:
            entry.episode.abandon(wait=False)
        return len(entries)

    # -- HTTP --

    def start(self, host: str = "127.0.0.1", port: int = 0) -> str:
        """Serve on a background thread; returns the base URL."""
        server = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args: Any) -> None:
                pass

            def _send(self, status: int, body: dict[str, Any]) -> None:
                data = json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _body(self) -> dict[str, Any] | None:
                length = int(self.headers.get("Content-Length") or 0)
                if length > 1 << 22:
                    return None
                try:
                    value = json.loads(self.rfile.read(length) or b"{}")
                except ValueError:
                    return None
                return value if isinstance(value, dict) else None

            def do_GET(self) -> None:
                if self.path == "/step/info":
                    self._send(*server.info())
                elif self.path == "/step/examples":
                    self._send(*server.list_examples())
                else:
                    self._send(404, {"error": "not_found", "message": self.path})

            def do_POST(self) -> None:
                if self.path not in ("/step/reset", "/step"):
                    self._send(404, {"error": "not_found", "message": self.path})
                    return
                body = self._body()
                if body is None:
                    self._send(400, {"error": "invalid_body", "message": "the body must be a JSON object"})
                    return
                self._send(*(server.reset(body) if self.path == "/step/reset" else server.step(body)))

            def do_DELETE(self) -> None:
                episode_id = self.path[len("/step/"):] if self.path.startswith("/step/") else ""
                if not episode_id or "/" in episode_id:
                    self._send(404, {"error": "not_found", "message": self.path})
                    return
                self._send(*server.abandon(episode_id))

        self._http = ThreadingHTTPServer((host, port), Handler)
        self._http.daemon_threads = True
        serving = threading.Thread(target=self._http.serve_forever, name="axllm-step-server", daemon=True)
        reaping = threading.Thread(target=self._reap_loop, name="axllm-step-reaper", daemon=True)
        serving.start()
        reaping.start()
        self._threads = [serving, reaping]
        host, port = self._http.server_address[:2]
        return f"http://{host}:{port}"

    def _reap_loop(self) -> None:
        while not self._stopped.wait(1.0):
            self.reap()

    def shutdown(self, timeout=None) -> bool:
        """Stop admission, abandon open episodes and join callbacks within the timeout."""
        self._stopped.set()
        with self._lock:
            self._lock.notify_all()
            entries = list(self._open.values())
            self._open.clear()
        for entry in entries:
            entry.episode.abandon(wait=False)
        with self._lock:
            return self._lock.wait_for(lambda: not self._running, timeout)

    def stop(self) -> None:
        """Stop serving and abandon every open episode."""
        self.shutdown(0)
        if self._http is not None:
            self._http.shutdown()
            self._http.server_close()


def _plain(value: Any) -> Any:
    """``value`` as plain JSON data: insertion-order bookkeeping keys dropped."""
    if isinstance(value, Mapping):
        return {str(k): _plain(v) for k, v in value.items() if k != "__order"}
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    return str(value)
