"""The ax-step/1 contract, checked from the Python client against one server.

``step-server-check.mjs`` starts each server in servers.json and runs this
test with ``AX_STEP_URL`` set to it. Every server serves the same scripted
agent (see step-server-check.mjs), so the same checks hold for each. The
policy is scripted too: no model is called.
"""

import json
import os
import threading
import time
import unittest
import urllib.error
import urllib.request

from axllm.train import Completion, check_reply, rollout
from axllm.train.remote import (
    EpisodeGone,
    NoCapacity,
    NothingAwaiting,
    RemoteAgent,
    RemoteEpisode,
    StepError,
)

URL = os.environ.get("AX_STEP_URL", "")
EXAMPLE = {"question": "What is 2 + 3?", "answer": "5"}
# A JSON reply without the code field: every agent refuses it and asks again.
REFUSED = json.dumps({"answer": "5"})


def raw(method, path, data=None):
    """One request as bytes, for the bodies RemoteAgent never sends."""
    request = urllib.request.Request(URL.rstrip("/") + path, data=data, method=method,
                                     headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as error:
        with error:
            return error.code, json.loads(error.read() or b"{}")


@unittest.skipUnless(URL, "set AX_STEP_URL to a step server")
class StepServerContract(unittest.TestCase):
    def setUp(self):
        self.remote = RemoteAgent(URL, timeout=60)
        self.contract = self.remote.get_reply_contract("executor")
        final = 'final("answer", {"answer": "5"})'
        self.code = f"await {final}" if self.contract["language"] == "JavaScript" else final
        self.passing = json.dumps({self.contract["codeFieldName"]: self.code})

    def test_rejected_completion_cannot_claim_a_later_reward(self):
        episode = RemoteEpisode(self.remote, EXAMPLE)
        self.addCleanup(episode.abandon)
        episode.reset()
        with self.assertRaises(StepError) as rejected:
            episode.step(Completion("rejected", completion_ids=[111], finish_reason="invalid"))
        self.assertEqual(rejected.exception.code, 400)
        self.assertIsNone(episode.step(Completion(self.passing, completion_ids=[222])))
        self.assertEqual(episode.run.score, 1)
        self.assertEqual(episode.run.trained_turns[0].completion_ids, [222])

    def test_environment_checkpoint_pairs(self):
        backend = os.getenv("AX_STEP_BACKEND")
        if backend not in {"typescript", "go", "python", "java", "cpp", "rust"}:
            self.skipTest("this host runs the shared step contract without an environment fixture")
        from axllm.train import compare_checkpoints, sft_records, lockstep_rollouts
        url = os.getenv("AX_STEP_ENV_URL") or URL + "/env"
        if backend == "python":
            from python_server import make_agent, Support
            from axllm.train import environment, Verdict

            def verify(prediction, expected, **_):
                passed = prediction["answer"] == expected["answer"]
                return Verdict({"answer": passed}, reward=.75 if passed else .3)

            env = environment(
                count=1, counts={"test": 2}, setup=lambda case: {}, program=lambda w: make_agent(),
                generate_task=lambda w, case: ({"question": EXAMPLE["question"]},
                                               {"answer": "5", "private": "oracle-only"}),
                verify=verify, stages=("executor",))
            artifact = {"artifactVersion": "axir-optimized-artifact-v1", "optimizerName": "GEPA",
                        "optimizerVersion": "test", "metadata": {}, "evidence": {}, "provenance": {},
                        "componentMap": {"task.root::instruction": "CANDIDATE_ONLY. Compute the sum carefully."}}
            server = env.step_server(make_agent, split="test", artifacts={"gepa": artifact},
                                     support=Support(), capacity=2, queue_size=2,
                                     metadata={"fixture": "audit-1"},
                                     prepare=lambda case: (case, {"task": "addition"}))
            self.addCleanup(server.stop)
            url = server.start()
            artifact["componentMap"].clear()  # Registration must own its copy.
        remote = RemoteAgent(url, timeout=15)
        self.assertEqual(remote.info()["metadata"]["fixture"], "audit-1")
        self.assertEqual(remote.info()["candidates"], ["gepa"])
        cases = remote.examples()
        self.assertEqual(len(cases), 2)
        self.assertTrue(all(c["split"] == "test" for c in cases))

        def play(obs):
            self.assertEqual(obs.metadata["task"], "addition")
            prompt = json.dumps(obs.messages)
            self.assertNotIn("oracle-only", prompt)
            code = self.code if "CANDIDATE_ONLY" in prompt else self.code.replace('"5"', '"4"')
            return Completion(json.dumps({self.contract["codeFieldName"]: code}),
                              prompt_tokens=20, completion_tokens=3)

        scores = compare_checkpoints(remote, {"base": play, "candidate": play, "repeat": play}, cases,
                                     concurrency=2, artifacts={"candidate": "gepa"},
                                     metrics={"turns": lambda run: len(run.turns)})
        self.assertEqual(scores["base"]["mean_score"], .3)
        for outcome in scores.values():
            for run in outcome["runs"]:
                self.assertEqual(run.info["metadata"]["task"], "addition")
                self.assertNotIn("oracle-only", json.dumps(run.info))
        self.assertEqual(scores["candidate"]["mean_score"], .75)
        self.assertEqual(scores["candidate"]["improvements"], len(cases))
        self.assertEqual(scores["candidate"]["paired_cases"], len(cases))
        self.assertEqual(scores["repeat"]["ties"], len(cases))
        self.assertEqual(len(sft_records(scores["candidate"]["runs"])), len(cases))
        self.assertEqual(sft_records(scores["base"]["runs"]), [])
        a, b = RemoteEpisode(remote, cases[0], run_id="base"), RemoteEpisode(
            remote.with_optimization("gepa"), cases[0], run_id="changed")
        try:
            original, changed = a.reset(), b.reset()
            self.assertEqual((original.run_id, changed.run_id), ("base", "changed"))
            self.assertNotIn("CANDIDATE_ONLY", json.dumps(original.messages))
            self.assertIn("CANDIDATE_ONLY", json.dumps(changed.messages))
            self.assertIsNone(a.step(play(original)))
            self.assertIsNone(b.step(play(changed)))
            self.assertEqual((a.run.score, b.run.score), (.3, .75))
        finally:
            a.abandon()
            b.abandon()
        runs = lockstep_rollouts(remote, cases * 2, wave=8, policy=lambda batch: [play(o) for o in batch])
        self.assertEqual([r.score for r in runs], [.3] * 4)
        for bad in [{"candidate": {"componentMap": {}}}, {"candidate": "unknown"},
                    {"example": {"seed": 0, "split": "train", "difficulty": 1}}]:
            with self.assertRaises(StepError) as caught:
                remote._call("POST", "/step/reset", {"example": cases[0], **bad})
            self.assertEqual(caught.exception.code, 400)

    def test_info_names_the_protocol_stages_capacity_and_contracts(self):
        info = self.remote.info()
        self.assertEqual(info["protocol"], "ax-step/1")
        self.assertGreaterEqual(info["revision"], 3)
        self.assertTrue(info["support"])
        self.assertFalse(info["features"]["functions"])
        self.assertFalse(info["features"]["streaming"])
        self.assertFalse(info["candidates"])
        self.assertEqual(info["stages"], ["executor"])
        self.assertEqual(info["capacity"], 2)
        for stage in ("executor", "distiller"):
            contract = info["reply_contracts"][stage]
            self.assertTrue(contract["language"])
            self.assertEqual([field["name"] for field in contract["outputFields"]], [contract["codeFieldName"]])

    def test_a_run_is_scored_and_each_completion_pairs_with_its_turn(self):
        seen = []

        def policy(observation):
            seen.append(observation)
            return self.passing

        run = rollout(self.remote, EXAMPLE, policy=policy)
        self.assertIsNone(run.error)
        self.assertEqual(run.score, 1.0)
        self.assertEqual(run.prediction, {"answer": "5"})
        self.assertEqual([(t.stage, t.trained, t.accepted) for t in run.turns],
                         [("distiller", False, True), ("executor", True, True), ("responder", False, True)])
        # Only the trained call came from the trainer, so only it has a completion.
        self.assertEqual([t.completion is not None for t in run.turns], [False, True, False])
        executor = run.turns[1]
        self.assertEqual(executor.completion.text, self.passing)
        self.assertEqual(executor.reply, self.passing)
        self.assertEqual(executor.execution["isError"], False)
        # The observation is exactly the prompt the turn record holds.
        self.assertEqual([o.stage for o in seen], ["executor"])
        self.assertEqual(seen[0].messages, executor.messages)
        self.assertEqual(seen[0].messages[0]["role"], "system")

    def test_a_refused_reply_comes_back_with_its_correction(self):
        answers = [REFUSED, self.passing]
        run = rollout(self.remote, EXAMPLE, policy=lambda observation, a=list(answers): a.pop(0))
        self.assertEqual(run.score, 1.0)
        executor = [t for t in run.turns if t.stage == "executor"]
        self.assertEqual([t.accepted for t in executor], [False, True])
        self.assertTrue(executor[0].correction)
        self.assertIsNone(executor[0].execution)
        self.assertEqual([t.completion.text for t in run.trained_turns], answers)
        self.assertEqual([t.reply for t in run.trained_turns], answers)
        # The retry's prompt is the refused prompt, the refused reply and the correction.
        self.assertEqual(executor[1].messages[: len(executor[0].messages)], executor[0].messages)
        self.assertEqual(executor[1].messages[len(executor[0].messages)]["content"], REFUSED)

    def test_a_cut_off_completion_is_asked_for_again(self):
        # finish_reason "length": the agent treats the reply as cut off at the
        # token limit, runs none of it and asks again with the same prompt,
        # rather than correcting it as a malformed reply.
        answers = [Completion(self.passing, finish_reason="length"), Completion(self.passing)]
        run = rollout(self.remote, EXAMPLE, policy=lambda observation, a=list(answers): a.pop(0))
        self.assertIsNone(run.error)
        self.assertEqual(run.score, 1.0)
        executor = [t for t in run.turns if t.stage == "executor"]
        self.assertEqual([t.accepted for t in executor], [False, True])
        self.assertFalse(executor[0].correction)
        self.assertIsNone(executor[0].execution)
        self.assertEqual(executor[1].messages, executor[0].messages)
        self.assertEqual([t.completion.finish_reason for t in run.trained_turns], ["length", "stop"])

    def test_the_result_names_each_finish_reason_and_old_clients_still_work(self):
        body = self.remote._call("POST", "/step/reset", {"example": EXAMPLE})
        episode_id = body["episode_id"]
        status, refused = raw("POST", "/step", json.dumps(
            {"episode_id": episode_id, "completion": self.passing, "finish_reason": "truncated"}).encode())
        self.assertEqual((status, refused.get("error")), (400, "invalid_body"))
        body = self.remote._call("POST", "/step", {
            "episode_id": episode_id, "completion": self.passing, "finish_reason": "length"})
        self.assertFalse(body["done"])
        # A client from before finish_reason sends none: the completion stopped.
        body = self.remote._call("POST", "/step", {"episode_id": episode_id, "completion": self.passing})
        self.assertTrue(body["done"])
        self.assertEqual(body["score"], 1.0)
        self.assertEqual([(t["record"]["identity"]["stage"], t["from_trainer"], t["finish_reason"],
                           t["record"]["accepted"]) for t in body["turns"]],
                         [("distiller", False, None, True), ("executor", True, "length", False),
                          ("executor", True, "stop", True), ("responder", False, None, True)])
        self.assertFalse(body["turns"][1]["record"].get("correction"))
        self.assertIsNone(body["turns"][1]["record"].get("execution"))

    def test_a_run_graded_at_reset_has_a_result_and_no_turns(self):
        decided = {**EXAMPLE, "decide": True}
        body = self.remote._call("POST", "/step/reset", {"example": decided})
        self.assertNotIn("observation", body)
        self.assertEqual((body["done"], body["status"], body["score"], body["error"], body["turns"]),
                         (True, "completed", 1.0, None, []))
        self.assertEqual((body["passed"], body["decided_at_reset"]), (True, True))
        # The episode is over: nothing waits for a completion.
        with self.assertRaises(EpisodeGone):
            self.remote._call("POST", "/step", {"episode_id": body["episode_id"], "completion": self.passing})

        def never(observation):
            raise AssertionError("a run graded at reset asks for no completion")

        run = rollout(self.remote, decided, policy=never)
        self.assertEqual((run.score, run.turns, run.error), (1.0, [], None))
        self.assertEqual(run.info, {"passed": True, "decided_at_reset": True})

    def test_the_server_lists_its_examples(self):
        self.assertEqual(self.remote.examples(), [EXAMPLE])

    def test_the_results_other_fields_are_run_info(self):
        run = rollout(self.remote, EXAMPLE, policy=lambda observation: self.passing)
        self.assertEqual(run.info, {"passed": True, "grade": {"exact": 1}})
        wrong = json.dumps({self.contract["codeFieldName"]: self.code.replace('"5"', '"6"')})
        run = rollout(self.remote, EXAMPLE, policy=lambda observation: wrong)
        self.assertEqual((run.score, run.info), (0.0, {"passed": False, "grade": {"exact": 0}}))

    def test_observations_name_their_episode(self):
        episode = RemoteEpisode(self.remote, EXAMPLE)
        observation = episode.reset()
        self.assertEqual(observation.episode_id, episode.episode_id)
        self.assertIsNone(episode.step(self.passing))

    def test_check_reply_agrees_with_the_server(self):
        name, title = self.contract["codeFieldName"], self.contract["codeFieldTitle"]
        two = "```\nconsole.log(1)\n```\n```\nconsole.log(2)\n```"
        replies = [
            self.passing,
            f"{title}: {self.code}",
            self.code,
            f"```\n{self.code}\n```",
            json.dumps({name: "this is not code"}),
            json.dumps({"answer": "5"}),
            json.dumps([self.code]),
            json.dumps({name: two}),
            f"{title}: {two}",
            two,
        ]
        for text in replies:
            try:
                check_reply(self.contract, text)
                expected = True
            except ValueError:
                expected = False
            episode = RemoteEpisode(self.remote, EXAMPLE)
            episode.reset()
            observation = episode.step(text)
            while observation is not None:
                observation = episode.step(self.passing)
            first = [turn for turn in episode.run.turns if turn.stage == "executor"][0]
            self.assertEqual(first.accepted, expected, text)

    def test_the_run_id_reaches_every_turn(self):
        episode = RemoteEpisode(self.remote, EXAMPLE, run_id="contract-run")
        observation = episode.reset()
        self.assertEqual(observation.identity.get("runId"), "contract-run")
        self.assertIsNone(episode.step(self.passing))
        self.assertEqual({t.identity.get("runId") for t in episode.run.turns}, {"contract-run"})

    def test_finished_abandoned_and_unknown_episodes_are_gone(self):
        with self.assertRaises(EpisodeGone):
            self.remote._call("POST", "/step", {"episode_id": "no-such-episode", "completion": "x"})
        finished = RemoteEpisode(self.remote, EXAMPLE)
        finished.reset()
        self.assertIsNone(finished.step(self.passing))
        with self.assertRaises(EpisodeGone):
            self.remote._call("POST", "/step", {"episode_id": finished.episode_id, "completion": self.passing})
        with self.assertRaises(EpisodeGone):
            self.remote._call("DELETE", f"/step/{finished.episode_id}")
        abandoned = RemoteEpisode(self.remote, EXAMPLE)
        abandoned.reset()
        body = self.remote._call("DELETE", f"/step/{abandoned.episode_id}")
        self.assertEqual((body["episode_id"], body["done"], body["status"]),
                         (abandoned.episode_id, True, "abandoned"))
        with self.assertRaises(EpisodeGone):
            self.remote._call("POST", "/step", {"episode_id": abandoned.episode_id, "completion": self.passing})

    def test_a_full_server_says_so_until_a_slot_frees(self):
        episodes = [RemoteEpisode(self.remote, EXAMPLE) for _ in range(2)]
        try:
            for episode in episodes:
                self.assertIsNotNone(episode.reset())
            with self.assertRaises(NoCapacity):
                RemoteEpisode(self.remote, EXAMPLE).reset()
        finally:
            for episode in episodes:
                episode.abandon()
        later = RemoteEpisode(self.remote, EXAMPLE)
        # Abandonment cancels work. Admission resumes once teardown returns.
        deadline = time.monotonic() + 3
        while True:
            try:
                self.assertIsNotNone(later.reset())
                break
            except NoCapacity:
                if time.monotonic() >= deadline:
                    raise
                time.sleep(.01)
        later.abandon()

    def test_one_of_two_answers_to_one_call_is_taken(self):
        episode = RemoteEpisode(self.remote, EXAMPLE)
        episode.reset()
        statuses = []

        def answer():
            try:
                self.remote._call("POST", "/step", {"episode_id": episode.episode_id, "completion": self.passing})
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
        self.assertEqual(sorted(statuses)[0], 200)
        self.assertIn(sorted(statuses)[1], (409, 410))

    def test_bad_requests(self):
        status, body = raw("POST", "/step/reset", b"not json")
        self.assertEqual((status, body.get("error")), (400, "invalid_body"))
        status, body = raw("POST", "/step/reset", b"[]")
        self.assertEqual((status, body.get("error")), (400, "invalid_body"))
        status, body = raw("GET", "/step/nowhere")
        self.assertEqual((status, body.get("error")), (404, "not_found"))


if __name__ == "__main__":
    unittest.main()
