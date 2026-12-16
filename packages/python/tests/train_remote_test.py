"""axllm.train against an agent behind a step server (ax-step/1).

The server is the Python StepServer over real HTTP; the agent behind it is a
real agent with a scripted support model, so every reply is parsed and
refused exactly as in-process. Each test checks that a remote run comes back
the same as the in-process one, and that the status codes mean what the
protocol says.
"""

import json
import os
import sys
import threading
import time
import unittest
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))

from train_test import EXAMPLE, REFUSED, Support, exact, make_agent, make_helper_agent, reply  # noqa: E402

from axllm.train import (  # noqa: E402
    Episode,
    default_stages,
    lockstep_rollouts,
    rollout,
    rollout_groups,
    sft_records,
    training_sequence,
)
from axllm.train.remote import (  # noqa: E402
    REVISION,
    EpisodeGone,
    EpisodeTimeout,
    NoCapacity,
    NothingAwaiting,
    RemoteAgent,
    RemoteEpisode,
    StepError,
    StepServer,
)

PASSING = "final('answer', {'answer': '5'})"


def episode_threads():
    return {thread for thread in threading.enumerate() if thread.name == "axllm-episode"}


class RemoteTest(unittest.TestCase):
    def own_server(self, server):
        # Stopping the server abandons its open episodes without waiting, and
        # an episode the server already let go of (a 504, a DELETE) may still
        # be busy in code. Wait for every episode thread this test started, so
        # none is still running when the next test looks at the threads.
        before = episode_threads()

        def join_episodes():
            deadline = time.monotonic() + 10
            for thread in episode_threads() - before:
                thread.join(max(0.0, deadline - time.monotonic()))
            self.assertEqual([thread for thread in episode_threads() - before if thread.is_alive()], [])

        self.addCleanup(join_episodes)
        self.addCleanup(server.stop)
        self.server = server
        return server.start()

    def serve(self, **options):
        options.setdefault("metric", exact)
        options.setdefault("support", Support())
        url = self.own_server(StepServer(make_agent, **options))
        self.program = make_agent()
        return RemoteAgent(url)

    def test_rejected_step_does_not_claim_the_accepted_turn(self):
        from axllm.train import Completion
        episode = RemoteEpisode(self.serve(), EXAMPLE)
        episode.reset()
        with self.assertRaises(StepError) as error:
            episode.step(Completion("rejected", finish_reason="invalid", completion_ids=[111]))
        self.assertEqual(error.exception.code, 400)
        episode.step(Completion(reply(self.program, PASSING), completion_ids=[222]))
        self.assertEqual(episode.run.score, 1)
        self.assertEqual(episode.run.trained_turns[0].completion_ids, [222])

    def test_unpaired_or_inconsistent_terminal_is_rejected(self):
        for extra in ({"status": "failed", "error": None}, {"turns": [{"from_trainer": True}]}):
            with self.assertRaisesRegex(StepError, "protocol"):
                RemoteEpisode(self.serve(), EXAMPLE)._handle({"done": True, "score": 1, **extra})
        episode = RemoteEpisode(self.serve(), EXAMPLE)
        episode.reset()
        episode.agent._call = lambda *_: {"done": True, "score": 1, "turns": []}
        with self.assertRaisesRegex(StepError, "protocol"):
            episode.step("unpaired")

    def test_malformed_response_cannot_claim_another_reply(self):
        episode = RemoteEpisode(self.serve(), EXAMPLE)
        episode.reset()
        call = episode.agent._call
        episode.agent._call = lambda method, path, body=None: {} if path == "/step" else call(method, path, body)
        with self.assertRaisesRegex(StepError, "protocol"):
            episode.step("sent")
        with self.assertRaises(RuntimeError):
            episode.step("second")
        self.assertFalse(self.server._open)

    def test_ambiguous_delivery_discards_episode(self):
        episode = RemoteEpisode(self.serve(), EXAMPLE)
        episode.reset()
        call = episode.agent._call
        def lost(method, path, body=None):
            if path == "/step":
                raise ConnectionError("lost response")
            return call(method, path, body)
        episode.agent._call = lost
        with self.assertRaises(ConnectionError):
            episode.step("sent")
        with self.assertRaises(RuntimeError):
            episode.step("do not replay")
        self.assertFalse(self.server._open)

    def test_callback_timeout_is_not_an_episode_deadline(self):
        def upstream(*args):
            raise TimeoutError("private upstream message")

        remote = self.serve(run=upstream, metric=None, timeout=5)
        with self.assertRaises(StepError) as error:
            RemoteEpisode(remote, EXAMPLE).reset()
        self.assertEqual((error.exception.code, error.exception.error), (500, "episode_failed"))
        self.assertNotIn("private", str(error.exception))

    def test_a_remote_run_matches_the_in_process_run(self):
        remote = self.serve()
        answers = [REFUSED, reply(self.program, PASSING)]
        local = rollout(make_agent, EXAMPLE, policy=lambda o, a=list(answers): a.pop(0), metric=exact,
                        support=Support())
        far = rollout(remote, EXAMPLE, policy=lambda o, a=list(answers): a.pop(0))
        self.assertEqual(far.score, local.score)
        self.assertEqual(far.score, 1.0)
        self.assertEqual(far.prediction, local.prediction)
        self.assertEqual([(t.stage, t.trained, t.accepted, t.correction) for t in far.turns],
                         [(t.stage, t.trained, t.accepted, t.correction) for t in local.turns])
        self.assertEqual([t.messages for t in far.turns], [t.messages for t in local.turns])
        self.assertEqual([t.completion.text for t in far.trained_turns], answers)
        self.assertEqual(sft_records([far]), sft_records([local]))
        self.assertEqual(self.server._open, {})

    def test_stages_default_to_the_servers(self):
        remote = self.serve(stages=["executor", "responder"], support=None)

        def policy(observation):
            if observation.stage == "distiller":
                return json.dumps({"pythonCode": "final('Answer the question', {})"})
            if observation.stage == "responder":
                return "Answer: 5"
            return reply(self.program, PASSING)

        run = rollout(remote, EXAMPLE, policy=policy)
        self.assertEqual(run.score, 1.0)
        self.assertEqual([turn.trained for turn in run.turns], [False, True, True])

    def test_run_info_examples_and_episode_ids(self):
        def run(client, example, options):
            prediction = make_agent().forward(client, {"question": example["question"]}, options)
            return {"prediction": prediction, "score": 1.0, "info": {"task_id": "t-1", "grade": {"exact": 1}}}

        remote = self.serve(run=run, metric=None, examples=[EXAMPLE])
        self.assertEqual(remote.info()["revision"], REVISION)
        self.assertEqual(remote.examples(), [EXAMPLE])
        seen = []
        result = rollout(remote, EXAMPLE, policy=lambda o: seen.append(o.episode_id) or reply(self.program, PASSING))
        self.assertEqual(result.info, {"task_id": "t-1", "grade": {"exact": 1}})
        self.assertTrue(seen[0].startswith("step-"))
        with self.assertRaises(StepError) as raised:
            self.serve().examples()
        self.assertEqual(raised.exception.code, 404)

    def test_a_run_graded_at_reset_is_a_run_with_no_turns(self):
        def run(client, example, options):
            if example.get("refuse"):
                # Graded at reset: no model call at all.
                return {"prediction": None, "score": 1.0, "info": {"passed": True, "decided": "reset"}}
            prediction = make_agent().forward(client, {"question": example["question"]}, options)
            return {"prediction": prediction, "score": 1.0, "info": {"passed": True}}

        remote = self.serve(run=run, metric=None)
        refuse = {**EXAMPLE, "refuse": True}

        def never(observation):
            raise AssertionError("no completion is requested for a run graded at reset")

        body = remote._call("POST", "/step/reset", {"example": refuse})
        self.assertEqual((body["done"], body["score"], body["turns"], "observation" in body),
                         (True, 1.0, [], False))
        run_ = rollout(remote, refuse, policy=never)
        self.assertEqual((run_.score, run_.turns, run_.trained_turns, run_.error, run_.info),
                         (1.0, [], [], None, {"passed": True, "decided": "reset"}))
        episode = Episode(remote, refuse)
        self.assertIsNone(episode.reset())
        self.assertTrue(episode.done)
        self.assertEqual(episode.run.score, 1.0)
        groups = rollout_groups(remote, [refuse], policy=never, n=2)
        self.assertEqual((groups[0].scores, groups[0].advantages), ([1.0, 1.0], [0.0, 0.0]))
        self.assertEqual(sft_records(groups), [])
        self.assertIsNone(training_sequence(groups[0].runs[0].turns))
        batches = []

        def batch(observations):
            batches.append(len(observations))
            return [reply(self.program, PASSING) for _ in observations]

        runs = lockstep_rollouts(remote, [refuse, EXAMPLE, refuse], policy=batch)
        self.assertEqual([(len(r.turns), r.info.get("decided")) for r in runs],
                         [(0, "reset"), (3, None), (0, "reset")])
        self.assertEqual(batches, [1])
        self.assertEqual(self.server._open, {})

    def test_lockstep_waves_fit_the_servers_capacity(self):
        remote = self.serve(capacity=1)
        examples = [EXAMPLE, EXAMPLE, EXAMPLE]
        batches = []

        def policy(observations):
            batches.append(len(observations))
            return [reply(self.program, PASSING) for _ in observations]

        runs = lockstep_rollouts(remote, examples, policy=policy)
        self.assertEqual([run.score for run in runs], [1.0, 1.0, 1.0])
        self.assertEqual(batches, [1, 1, 1])
        runs = lockstep_rollouts(remote, examples, policy=policy, wave=8)
        self.assertEqual(len(runs), 3)

    def test_retries_start_a_lost_run_again(self):
        remote = self.serve(capacity=1)
        holder = RemoteEpisode(remote, EXAMPLE)
        holder.reset()
        with self.assertRaises(NoCapacity):
            rollout(remote, EXAMPLE, policy=lambda o: reply(self.program, PASSING))
        threading.Timer(0.3, holder.abandon).start()
        run = rollout(remote, EXAMPLE, policy=lambda o: reply(self.program, PASSING), retries=4, retry_backoff=0.1)
        self.assertEqual(run.score, 1.0)
        # A run lost mid-way in a lock-step wave starts again; the others go on.
        lost = []

        def policy(observations):
            if not lost:
                lost.append(observations[0].episode_id)
                remote._call("DELETE", f"/step/{observations[0].episode_id}")
            return [reply(self.program, PASSING) for _ in observations]

        runs = lockstep_rollouts(remote, [EXAMPLE], policy=policy, retries=1, retry_backoff=0.0)
        self.assertEqual([run.score for run in runs], [1.0])
        self.assertEqual(len(lost), 1)

    def test_reply_contract_and_stages_come_from_the_server(self):
        remote = self.serve()
        self.assertEqual(remote.stages, ("executor",))
        self.assertEqual(remote.get_reply_contract("executor"), self.program.get_reply_contract("executor"))

    def test_without_stages_a_remote_program_trains_the_servers_stages(self):
        # The server trains the distiller and the executor; no trainer call
        # repeats them.
        remote = self.serve(stages=("distiller", "executor"))
        self.assertEqual(default_stages(remote), ("distiller", "executor"))
        distill = json.dumps({"pythonCode": "final('Answer the question', {})"})

        def policy(observation):
            return distill if observation.stage == "distiller" else reply(self.program, PASSING)

        run = rollout(remote, EXAMPLE, policy=policy)
        self.assertEqual(run.score, 1.0)
        self.assertEqual([(t.stage, t.trained) for t in run.turns],
                         [("distiller", True), ("executor", True), ("responder", False)])
        self.assertEqual(len(sft_records([run])), 2)
        same = rollout(remote, EXAMPLE, policy=policy, stages=["executor", "distiller"])
        self.assertEqual(same.score, 1.0)
        episode = Episode(remote, EXAMPLE)
        stages = []
        observation = episode.reset()
        while observation is not None:
            stages.append(observation.stage)
            observation = episode.step(policy(observation))
        self.assertEqual(stages, ["distiller", "executor"])
        runs = lockstep_rollouts(remote, [EXAMPLE] * 2, policy=lambda batch: [policy(o) for o in batch])
        self.assertEqual([run.score for run in runs], [1.0, 1.0])

    def test_settings_that_belong_to_the_server_are_refused(self):
        remote = self.serve()
        with self.assertRaisesRegex(ValueError, "metric, support"):
            rollout(remote, EXAMPLE, policy=lambda o: "x", metric=exact)
        with self.assertRaisesRegex(ValueError, "trains"):
            rollout(remote, EXAMPLE, policy=lambda o: "x", stages=["executor", "responder"])

    def test_groups_episodes_and_lockstep_take_a_remote_agent(self):
        remote = self.serve()
        groups = rollout_groups(remote, [EXAMPLE], policy=lambda o: reply(self.program, PASSING), n=3)
        self.assertEqual(groups[0].scores, [1.0, 1.0, 1.0])
        episode = Episode(remote, EXAMPLE)
        observation = episode.reset()
        self.assertEqual(observation.stage, "executor")
        self.assertIsNone(episode.step(reply(self.program, PASSING)))
        self.assertEqual(episode.run.score, 1.0)
        runs = lockstep_rollouts(remote, [EXAMPLE] * 3,
                                 policy=lambda batch: [reply(self.program, PASSING)] * len(batch))
        self.assertEqual([run.score for run in runs], [1.0] * 3)

    def test_a_load_of_a_url_is_a_remote_agent(self):
        from axllm.train import load

        remote = self.serve()
        self.assertIsInstance(load(remote.url), RemoteAgent)

    def test_status_codes(self):
        remote = self.serve(capacity=1)
        first = RemoteEpisode(remote, EXAMPLE)
        self.assertIsNotNone(first.reset())
        with self.assertRaises(NoCapacity):
            RemoteEpisode(remote, EXAMPLE).reset()
        first.abandon()
        with self.assertRaises(EpisodeGone):
            remote._call("POST", "/step", {"episode_id": first.episode_id, "completion": "x"})
        second = RemoteEpisode(remote, EXAMPLE)
        second.reset()
        # Two answers to one parked call: one is taken, the other is 409.
        statuses = []

        def answer():
            try:
                remote._call("POST", "/step", {"episode_id": second.episode_id,
                                               "completion": reply(self.program, PASSING)})
                statuses.append(200)
            except NothingAwaiting:
                statuses.append(409)
            except EpisodeGone:
                statuses.append(410)

        threads = [threading.Thread(target=answer) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(statuses.count(200), 1)
        self.assertIn(statuses[0] if statuses[0] != 200 else statuses[1], (409, 410))
        with self.assertRaises(EpisodeGone):
            remote._call("DELETE", f"/step/{second.episode_id}")

    def test_an_idle_episode_is_reclaimed(self):
        remote = self.serve(timeout=0.2)
        episode = RemoteEpisode(remote, EXAMPLE)
        episode.reset()
        parked = self.server._open[episode.episode_id].episode
        time.sleep(0.3)
        self.assertEqual(self.server.reap(), 1)
        with self.assertRaises(EpisodeGone):
            episode.step(reply(self.program, PASSING))
        # Reaping does not wait for the run; the parked agent stops at once.
        parked._thread.join(2)
        self.assertFalse(parked._thread.is_alive())

    def helper_server(self, **options):
        options.setdefault("metric", exact)
        url = self.own_server(StepServer(make_helper_agent, **options))
        self.program = make_helper_agent()
        return RemoteAgent(url, timeout=30)

    def test_completions_for_helper_calls_are_not_paired_with_turns(self):
        # No support: the trainer answers every call, helper calls included,
        # and only stage calls have turns.
        remote = self.helper_server()
        distilled = json.dumps({"pythonCode": "final('Answer the question', {})"})

        def policy(observation):
            return {"distiller": distilled, "executor": reply(self.program, "ask()"),
                    "responder": "Answer: 5"}.get(observation.stage, "Five.")

        run = rollout(remote, EXAMPLE, policy=policy)
        self.assertEqual(run.score, 1.0)
        self.assertEqual([(turn.stage, turn.completion.text) for turn in run.turns],
                         [("distiller", distilled), ("executor", reply(self.program, "ask()")),
                          ("responder", "Answer: 5")])

    def test_a_step_waiting_when_its_episode_is_abandoned_gets_410(self):
        remote = self.helper_server(support=Support())
        episode = RemoteEpisode(remote, EXAMPLE)
        episode.reset()
        caught = []

        def step():
            try:
                episode.step(reply(self.program, "slow(0.5)"))
            except Exception as error:  # noqa: BLE001 - asserted below
                caught.append(error)

        stepping = threading.Thread(target=step)
        stepping.start()
        time.sleep(0.1)
        started = time.monotonic()
        remote._call("DELETE", f"/step/{episode.episode_id}")
        self.assertLess(time.monotonic() - started, 0.3)
        stepping.join(5)
        self.assertEqual([type(error) for error in caught], [EpisodeGone])
        self.assertEqual(self.server._open, {})

    def test_a_timeout_answers_504_after_one_timeout(self):
        remote = self.helper_server(support=Support(), timeout=0.5)
        episode = RemoteEpisode(remote, EXAMPLE)
        episode.reset()
        started = time.monotonic()
        with self.assertRaises(EpisodeTimeout):
            episode.step(reply(self.program, "slow(1.5)"))
        self.assertLess(time.monotonic() - started, 0.9)
        self.assertEqual(self.server._open, {})

    def test_bad_requests(self):
        remote = self.serve()
        for method, path, body, code in [("POST", "/step/reset", {"example": "no"}, 400),
                                         ("POST", "/step", {"episode_id": "x"}, 400),
                                         ("GET", "/nope", None, 404)]:
            request = urllib.request.Request(remote.url + path, method=method,
                                             data=json.dumps(body).encode() if body is not None else None)
            with self.assertRaises(urllib.error.HTTPError) as caught:
                urllib.request.urlopen(request)
            self.assertEqual(caught.exception.code, code)


if __name__ == "__main__":
    unittest.main()
