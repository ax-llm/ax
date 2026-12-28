"""axllm.train against a real agent: every reply goes through Ax's own parser.

The policy and the support model are scripted, but nothing else is stood in for: the
agent renders its real prompts, parses each reply with the rules it applies to
any model, refuses what it would refuse, and runs accepted code in a runtime.
The runtime only runs a literal ``final(...)`` call, read with ``ast``; it
never executes model text.
"""

import ast
import json
import re
import threading
import time
import unittest
import warnings

from axllm import AxAgent, AxBaseAI, AxCodeRuntime, AxCodeSession, RuntimeEnvelope, agent, ax, flow
from axllm.train import (
    Completion,
    Episode,
    Observation,
    Turn,
    check_reply,
    code_reply,
    pass_rate_interval,
    default_stages,
    group_advantages,
    lockstep_rollouts,
    rollout,
    rollout_groups,
    sft_records,
    training_sequence,
)


class LiteralSession(AxCodeSession):
    """Runs ``final(<literals>)`` and nothing else."""

    def execute(self, code, options=None):
        try:
            tree = ast.parse(code.strip(), mode="eval")
        except SyntaxError as error:
            return RuntimeEnvelope.error(f"SyntaxError: {error.msg}")
        call = tree.body
        if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Name) and call.func.id == "final"):
            return RuntimeEnvelope.error("only a final(...) call runs here")
        try:
            args = [ast.literal_eval(arg) for arg in call.args]
        except ValueError:
            return RuntimeEnvelope.error("final(...) takes literal arguments here")
        return RuntimeEnvelope.final(*args)

    def snapshot_globals(self, options=None):
        return {"version": 1, "bindings": {}, "globals": {}, "closed": False}

    def patch_globals(self, snapshot, options=None):
        return snapshot


class LiteralRuntime(AxCodeRuntime):
    language = "Python"

    def create_session(self, globals, options=None):
        return LiteralSession()


class HelperSession(LiteralSession):
    """Also runs ``ask()``: one ``llmQuery`` helper call, then the answer 5.

    ``slow(seconds)`` sleeps and returns, for tests that need a run that is
    busy between model calls.
    """

    def __init__(self, runtime):
        self.runtime = runtime

    def execute(self, code, options=None):
        code = code.strip()
        if code == "ask()":
            self.runtime.callables["llmQuery"]({"query": "What is 2 + 3?", "context": {}})
            return RuntimeEnvelope.final("answer", {"answer": "5"})
        if code.startswith("slow(") and code.endswith(")"):
            time.sleep(float(code[5:-1]))
            return RuntimeEnvelope.error("slept")
        return super().execute(code, options)


class HelperRuntime(AxCodeRuntime):
    language = "Python"

    def __init__(self):
        self.callables = {}

    def register_callable(self, name, fn):
        self.callables[name] = fn

    def create_session(self, globals, options=None):
        return HelperSession(self)


def make_helper_agent():
    return agent("question:string -> answer:string", {"runtime": HelperRuntime(), "directResponse": "off"})


class Support(AxBaseAI):
    """Answers the distiller, the responder and helper calls (no stage); refuses the rest."""

    def __init__(self):
        super().__init__(name="support", model="support", embed_model="none",
                         features={"functions": False, "streaming": False}, options={})
        self.stages = []

    def _embed(self, request, options):
        raise NotImplementedError

    def transcribe(self, request, options=None):
        raise NotImplementedError

    def speak(self, request, options=None):
        raise NotImplementedError

    def _chat(self, request, options):
        stage = ((options or {}).get("stageIdentity") or {}).get("stage")
        self.stages.append(stage)
        if stage == "distiller":
            content = json.dumps({"pythonCode": "final('Answer the question', {})"})
        elif stage == "responder":
            prompt = json.dumps(request.get("chat_prompt"))
            found = re.findall(r'answer\\\\?": \\\\?"([^"\\\\]*)', prompt)
            content = f"Answer: {found[-1] if found else 'unknown'}"
        elif stage is None:
            content = "Five."
        else:
            raise AssertionError(f"support asked for the {stage} stage")
        return {"results": [{"index": 0, "content": content, "finish_reason": "stop"}]}


def make_agent():
    return agent("question:string -> answer:string", {"runtime": LiteralRuntime(), "directResponse": "off"})


def exact(payload):
    return 1.0 if str(payload["prediction"].get("answer")) == str(payload["example"]["answer"]) else 0.0


EXAMPLE = {"question": "What is 2 + 3?", "answer": "5"}

# A JSON reply without the code field: the agent refuses it and asks again
# with a correction. (Plain text with no code field label is not refused: it
# is the code, and it runs.)
REFUSED = json.dumps({"answer": "5"})


def reply(program, code):
    contract = program.get_reply_contract("executor")
    return json.dumps({contract["codeFieldName"]: code})


class RolloutTest(unittest.TestCase):
    def test_a_reply_contract_without_an_agent(self):
        # From the signature and options alone, as the agent built from them says.
        options = {"runtime": LiteralRuntime(), "directResponse": "off"}
        for stage in ("executor", "distiller"):
            contract = AxAgent.reply_contract_for("question:string -> answer:string", options, stage)
            self.assertEqual(contract, make_agent().get_reply_contract(stage))
            self.assertEqual(contract["codeFieldName"], "pythonCode")

    def test_turns_scores_and_tokens(self):
        program = make_agent()
        seen = []

        def policy(observation):
            seen.append(observation)
            return Completion(reply(program, "final('answer', {'answer': '5'})"),
                              prompt_ids=[1, 2], completion_ids=[3], logprobs=[-0.5])

        support = Support()
        run = rollout(program, EXAMPLE, policy=policy, metric=exact, support=support)
        self.assertIsNone(run.error)
        self.assertEqual(run.score, 1.0)
        self.assertEqual(run.prediction, {"answer": "5"})
        self.assertEqual([turn.stage for turn in run.turns], ["distiller", "executor", "responder"])
        self.assertEqual([turn.trained for turn in run.turns], [False, True, False])
        self.assertEqual(support.stages, ["distiller", "responder"])
        executor = run.turns[1]
        self.assertTrue(executor.accepted)
        self.assertEqual(executor.reply, reply(program, "final('answer', {'answer': '5'})"))
        self.assertEqual(executor.execution["code"], "final('answer', {'answer': '5'})")
        self.assertFalse(executor.execution["isError"])
        self.assertEqual(executor.completion_ids, [3])
        # The policy saw exactly the prompt the turn record holds.
        self.assertEqual(len(seen), 1)
        self.assertEqual(seen[0].stage, "executor")
        self.assertEqual(seen[0].messages, executor.messages)

    def test_refused_reply_has_a_correction_and_is_left_out_of_sft(self):
        program = make_agent()
        replies = iter([REFUSED, reply(program, "final('answer', {'answer': '5'})")])
        run = rollout(program, EXAMPLE, policy=lambda observation: next(replies), metric=exact, support=Support())
        executor = [turn for turn in run.turns if turn.stage == "executor"]
        self.assertEqual([turn.accepted for turn in executor], [False, True])
        self.assertTrue(executor[0].correction)
        self.assertIsNone(executor[0].execution)
        # The retry's prompt is the refused prompt, the refused reply and the correction.
        self.assertEqual(executor[1].messages[: len(executor[0].messages)], executor[0].messages)
        rows = sft_records([run], min_score=1.0)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["messages"][-1], {"role": "assistant", "content": executor[1].reply})

    def test_runtime_error_turn_is_kept_but_not_trained_on_by_default(self):
        program = make_agent()
        replies = iter([reply(program, "lookup()"), reply(program, "final('answer', {'answer': '5'})")])
        run = rollout(program, EXAMPLE, policy=lambda observation: next(replies), metric=exact, support=Support())
        executor = [turn for turn in run.turns if turn.stage == "executor"]
        self.assertTrue(executor[0].accepted)
        self.assertTrue(executor[0].execution["isError"])
        self.assertEqual(len(sft_records([run])), 1)
        self.assertEqual(len(sft_records([run], allow_runtime_errors=True)), 2)
        rows = sft_records([run], prompt_completion=True)
        self.assertEqual(set(rows[0]), {"prompt", "completion"})
        self.assertEqual(rows[0]["completion"][0]["role"], "assistant")

    def test_wrong_answer_scores_zero_and_min_score_filters_it(self):
        program = make_agent()
        run = rollout(program, EXAMPLE, policy=lambda observation: reply(program, "final('a', {'answer': '6'})"),
                      metric=exact, support=Support())
        self.assertEqual(run.score, 0.0)
        self.assertEqual(sft_records([run], min_score=1.0), [])
        self.assertEqual(sft_records([run]), [])
        self.assertEqual(len(sft_records([run], min_score=None)), 1)

    def test_agent_failure_is_kept_on_the_run(self):
        # Code that never calls final() runs the executor out of turns.
        program = make_agent()
        run = rollout(program, EXAMPLE, policy=lambda observation: reply(program, "lookup()"),
                      metric=exact, support=Support(), error_score=-1.0)
        self.assertIsNotNone(run.error)
        self.assertEqual(run.score, -1.0)
        self.assertEqual(sft_records([run]), [])
        self.assertTrue(run.turns)

    def test_policy_failure_ends_the_rollout(self):
        def policy(observation):
            raise RuntimeError("trainer is gone")

        with self.assertRaisesRegex(RuntimeError, "trainer is gone"):
            rollout(make_agent(), EXAMPLE, policy=policy, metric=exact, support=Support())

    def test_without_support_the_policy_answers_every_stage_untrained(self):
        program = make_agent()

        def policy(observation):
            if observation.stage == "distiller":
                return json.dumps({"pythonCode": "final('Answer the question', {})"})
            if observation.stage == "responder":
                return "Answer: 5"
            return reply(program, "final('answer', {'answer': '5'})")

        run = rollout(program, EXAMPLE, policy=policy, metric=exact)
        self.assertEqual(run.score, 1.0)
        self.assertEqual([turn.trained for turn in run.turns], [False, True, False])
        self.assertTrue(all(turn.completion is not None for turn in run.turns))


    def test_helper_calls_are_not_turns(self):
        program = make_helper_agent()
        support = Support()
        run = rollout(program, EXAMPLE, policy=lambda observation: reply(program, "ask()"), metric=exact,
                      support=support)
        self.assertIsNone(run.error)
        self.assertEqual(run.score, 1.0)
        self.assertIn(None, support.stages)
        self.assertEqual([turn.stage for turn in run.turns], ["distiller", "executor", "responder"])

    def test_without_support_the_policy_answers_helper_calls_but_they_are_not_turns(self):
        program = make_helper_agent()
        asked = []

        def policy(observation):
            asked.append(observation.stage)
            if observation.stage == "distiller":
                return json.dumps({"pythonCode": "final('Answer the question', {})"})
            if observation.stage == "responder":
                return "Answer: 5"
            if observation.stage == "executor":
                return reply(program, "ask()")
            return "Five."

        run = rollout(program, EXAMPLE, policy=policy, metric=exact)
        self.assertEqual(run.score, 1.0)
        self.assertEqual(asked, ["distiller", "executor", "", "responder"])
        self.assertEqual([(turn.stage, turn.completion.text) for turn in run.turns],
                         [("distiller", json.dumps({"pythonCode": "final('Answer the question', {})"})),
                          ("executor", reply(program, "ask()")), ("responder", "Answer: 5")])


class ByStage(AxBaseAI):
    """Answers each stage with a fixed reply."""

    def __init__(self, replies):
        super().__init__(name="by-stage", model="by-stage", embed_model="none",
                         features={"functions": False, "streaming": False}, options={})
        self.replies = replies
        self.stages = []

    def _embed(self, request, options):
        raise NotImplementedError

    def transcribe(self, request, options=None):
        raise NotImplementedError

    def speak(self, request, options=None):
        raise NotImplementedError

    def _chat(self, request, options):
        stage = ((options or {}).get("stageIdentity") or {}).get("stage")
        self.stages.append(stage)
        return {"results": [{"index": 0, "content": self.replies[stage], "finish_reason": "stop"}]}


def make_flow():
    fl = flow({"id": "support.flow"})
    fl.execute("classify", ax("question:string -> label:string"))
    fl.execute("draft", ax("question:string -> draftText:string"))
    return fl


class GenAndFlowTest(unittest.TestCase):
    def test_the_chat_log_names_the_output_contract(self):
        # A model without native structured outputs or functions is asked for
        # text: the chat log says so, as the turn record does.
        program = ax("question:string -> answer:string")
        program.forward(ByStage({"gen": "Answer: 2", None: "Answer: 2"}), {"question": "1 + 1?"})
        self.assertEqual([entry["outputContract"] for entry in program.get_chat_log()], ["text"])

    def test_default_stages_follow_the_program(self):
        self.assertEqual(default_stages(make_agent()), ("executor",))
        self.assertEqual(default_stages(ax("question:string -> answer:string")), ("gen",))
        self.assertEqual(default_stages(ax("question:string -> answer:string", {"stage": "classify"})), ("classify",))
        self.assertEqual(default_stages(make_flow()), ("classify", "draft"))
        # A function returning a fresh program counts as that program.
        self.assertEqual(default_stages(make_agent), ("executor",))
        self.assertEqual(default_stages(make_flow), ("classify", "draft"))
        self.assertEqual(default_stages(lambda: ax("question:string -> label:string", {"stage": "pick"})), ("pick",))

    def test_every_entry_point_trains_the_default_stages_without_stages(self):
        # A flow's default is every node: with no stages and no support, the
        # policy answers both nodes and both are trained.
        question = {"question": "Why was I charged twice?"}
        answers = {"classify": "Label: billing", "draft": "Draft Text: We will refund it."}

        def policy(observation):
            return answers[observation.stage]

        def batch(observations):
            return [policy(observation) for observation in observations]

        trained = [("classify", True), ("draft", True)]
        metric = lambda payload: 1.0  # noqa: E731
        run = rollout(make_flow, question, policy=policy, metric=metric)
        self.assertEqual([(turn.stage, turn.trained) for turn in run.turns], trained)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")  # every run scores 1: a flat group
            groups = rollout_groups(make_flow, [question], policy=policy, metric=metric, n=2)
        self.assertEqual([[(t.stage, t.trained) for t in r.turns] for r in groups[0].runs], [trained] * 2)
        episode = Episode(make_flow, question, metric=metric)
        stages = []
        observation = episode.reset()
        while observation is not None:
            stages.append(observation.stage)
            observation = episode.step(policy(observation))
        self.assertEqual(stages, ["classify", "draft"])
        runs = lockstep_rollouts(make_flow, [question] * 2, policy=batch, metric=metric)
        self.assertEqual([[(t.stage, t.trained) for t in r.turns] for r in runs], [trained] * 2)
        rows = sft_records([run], prompt_completion=True)
        self.assertEqual([row["completion"][0]["content"] for row in rows], list(answers.values()))
        # An AxGen's default is its own stage.
        named = rollout(lambda: ax("question:string -> answer:string", {"stage": "pick"}), EXAMPLE,
                        policy=lambda observation: "Answer: 5", metric=exact)
        self.assertEqual([(turn.stage, turn.trained) for turn in named.turns], [("pick", True)])

    def test_an_axgen_trains_its_own_stage(self):
        program = ax("question:string -> answer:number")
        replies = iter(["Answer: five", "Answer: 5"])
        seen = []

        def policy(observation):
            seen.append(observation.stage)
            return next(replies)

        run = rollout(program, EXAMPLE, policy=policy, metric=exact)
        self.assertIsNone(run.error)
        self.assertEqual(run.score, 1.0)
        self.assertEqual(seen, ["gen", "gen"])
        self.assertEqual([turn.stage for turn in run.turns], ["gen", "gen"])
        self.assertEqual([turn.trained for turn in run.turns], [True, True])
        # Ax refused the word and asked again: the first turn carries the correction.
        self.assertFalse(run.turns[0].accepted)
        self.assertTrue(run.turns[0].correction)
        self.assertTrue(run.turns[1].accepted)
        rows = sft_records([run], prompt_completion=True)
        self.assertEqual([row["completion"][0]["content"] for row in rows], ["Answer: 5"])
        self.assertEqual(program.get_reply_contract(),
                         {"outputFields": [{"name": "answer", "title": "Answer", "isOptional": False}]})

    def test_a_flow_trains_chosen_nodes_and_support_answers_the_rest(self):
        support = ByStage({"draft": "Draft Text: We will refund the second charge."})
        run = rollout(make_flow(), {"question": "Why was I charged twice?"},
                      policy=lambda observation: "Label: billing", metric=lambda payload: 1.0,
                      support=support, stages=("classify",))
        self.assertIsNone(run.error)
        self.assertEqual([(turn.stage, turn.trained) for turn in run.turns], [("classify", True), ("draft", False)])
        self.assertEqual(support.stages, ["draft"])
        self.assertEqual(run.turns[0].identity["componentId"], "flow.node.classify")
        self.assertEqual(make_flow().get_reply_contract("draft"),
                         {"outputFields": [{"name": "draftText", "title": "Draft Text", "isOptional": False}]})
        with self.assertRaisesRegex(ValueError, "no node 'send'"):
            make_flow().get_reply_contract("send")

    def test_a_program_that_records_no_turn_is_refused(self):
        class Plain:
            signature = None

            def forward(self, client, values, options=None):
                return {"answer": "5"}

        with self.assertRaisesRegex(RuntimeError, "without a turn record"):
            rollout(Plain(), EXAMPLE, policy=lambda observation: "", metric=exact)

    def test_without_support_an_untrained_stage_can_be_required_to_fail(self):
        with self.assertRaisesRegex(ValueError, "no support model"):
            rollout(make_flow(), {"question": "Why?"}, policy=lambda observation: "Label: billing",
                    metric=lambda payload: 1.0, stages=("classify",), require_support=True)


class GroupTest(unittest.TestCase):
    def test_groups_advantages_and_flat_warning(self):
        program = make_agent()
        answers = iter(["5", "6", "5", "5"])

        def policy(observation):
            return reply(program, f"final('a', {{'answer': '{next(answers)}'}})")

        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            groups = rollout_groups(program, [EXAMPLE, EXAMPLE], policy=policy, metric=exact, n=2, support=Support())
        self.assertEqual([group.scores for group in groups], [[1.0, 0.0], [1.0, 1.0]])
        self.assertEqual(groups[0].advantages, [0.5, -0.5])
        self.assertEqual(group_advantages(groups[1].runs), [0.0, 0.0])
        self.assertTrue(any("1 of 2 groups" in str(w.message) for w in caught))

    def test_greedy_policy_warns(self):
        program = make_agent()

        class Greedy:
            temperature = 0.0

            def __call__(self, observation):
                return reply(program, "final('a', {'answer': '5'})")

        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            rollout_groups(program, [EXAMPLE], policy=Greedy(), metric=exact, n=2, support=Support())
        self.assertTrue(any("temperature 0" in str(w.message) for w in caught))


class EpisodeTest(unittest.TestCase):
    def test_step_by_step_matches_rollout(self):
        program = make_agent()
        episode = Episode(make_agent, EXAMPLE, metric=exact, support=Support())
        observation = episode.reset()
        self.assertIsInstance(observation, Observation)
        self.assertEqual(observation.stage, "executor")
        observation = episode.step(REFUSED)
        self.assertEqual(observation.stage, "executor")
        self.assertIsNone(episode.step(reply(program, "final('a', {'answer': '5'})")))
        self.assertEqual(episode.run.score, 1.0)
        self.assertEqual([turn.accepted for turn in episode.run.trained_turns], [False, True])

    def test_abandon_frees_the_worker(self):
        episode = Episode(make_agent, EXAMPLE, metric=exact, support=Support())
        self.assertIsNotNone(episode.reset())
        episode.abandon()
        self.assertIsNone(episode.run)
        self.assertFalse(any(thread.name == "axllm-episode" for thread in threading.enumerate()))
        with self.assertRaises(RuntimeError):
            episode.step("too late")

    def test_lockstep_batches_observations(self):
        program = make_agent()
        batches = []

        def policy(observations):
            batches.append(len(observations))
            return [reply(program, "final('a', {'answer': '5'})") for _ in observations]

        runs = lockstep_rollouts(make_agent, [EXAMPLE, {"question": "What is 1 + 1?", "answer": "2"}, EXAMPLE],
                                 policy=policy, metric=exact, support=Support(), wave=2)
        self.assertEqual([run.score for run in runs], [1.0, 0.0, 1.0])
        self.assertEqual(batches, [2, 1])
        with self.assertRaises(TypeError):
            lockstep_rollouts(program, [EXAMPLE], policy=policy, metric=exact)

    def test_lockstep_observations_name_their_episode(self):
        program = make_agent()
        seen = []

        def policy(observations):
            seen.append([observation.episode_id for observation in observations])
            return [reply(program, "final('a', {'answer': '5'})") for _ in observations]

        lockstep_rollouts(make_agent, [EXAMPLE, EXAMPLE], policy=policy, metric=exact, support=Support())
        self.assertEqual(len(seen), 1)
        self.assertEqual(len(set(seen[0])), 2)
        self.assertTrue(all(episode_id.startswith("local-") for episode_id in seen[0]))

    def test_routes_send_an_untrained_stage_to_the_policy(self):
        program = make_agent()
        asked = []

        def policy(observation):
            asked.append(observation.stage)
            if observation.stage == "responder":
                return "Answer: 5"
            return reply(program, "final('answer', {'answer': '5'})")

        run = rollout(program, EXAMPLE, policy=policy, metric=exact, support=Support(),
                      routes={"responder": "policy"})
        self.assertEqual(run.score, 1.0)
        self.assertEqual(asked, ["executor", "responder"])
        self.assertEqual([(t.stage, t.trained, t.completion is not None) for t in run.turns],
                         [("distiller", False, False), ("executor", True, True), ("responder", False, True)])
        with self.assertRaisesRegex(ValueError, "is trained"):
            rollout(program, EXAMPLE, policy=policy, metric=exact, support=Support(), routes={"executor": "support"})
        with self.assertRaisesRegex(ValueError, "no support model"):
            rollout(program, EXAMPLE, policy=policy, metric=exact, routes={"responder": "support"})
        with self.assertRaisesRegex(ValueError, "'policy' or 'support'"):
            rollout(program, EXAMPLE, policy=policy, metric=exact, routes={"responder": "model"})

    def test_routes_send_helper_calls_to_the_policy(self):
        program = make_helper_agent()
        asked = []

        def policy(observation):
            asked.append(observation.stage)
            return "Five." if not observation.stage else reply(program, "ask()")

        run = rollout(program, EXAMPLE, policy=policy, metric=exact, support=Support(), routes={"helper": "policy"})
        self.assertIsNone(run.error)
        self.assertIn("", asked)
        self.assertEqual([turn.stage for turn in run.turns], ["distiller", "executor", "responder"])

    def test_a_run_function_replaces_forward_and_metric(self):
        def run(client, example, options):
            agent_ = make_agent()
            prediction = agent_.forward(client, {"question": example["question"]}, options)
            passed = str(prediction.get("answer")) == example["answer"]
            return {"prediction": prediction, "score": 1.0 if passed else 0.0, "info": {"passed": passed}}

        program = make_agent()
        result = rollout(None, EXAMPLE, policy=lambda o: reply(program, "final('a', {'answer': '5'})"),
                         support=Support(), run=run)
        self.assertEqual((result.score, result.info), (1.0, {"passed": True}))
        self.assertEqual([turn.stage for turn in result.turns], ["distiller", "executor", "responder"])

    def test_a_cut_off_completion_is_asked_for_again(self):
        program = make_agent()
        answers = [Completion(reply(program, "final('a', {'answer': '5'})"), finish_reason="length"),
                   reply(program, "final('a', {'answer': '5'})")]
        run = rollout(program, EXAMPLE, policy=lambda o, a=answers: a.pop(0), metric=exact, support=Support())
        executor = [turn for turn in run.turns if turn.stage == "executor"]
        self.assertEqual([turn.accepted for turn in executor], [False, True])
        self.assertIsNone(executor[0].correction)
        self.assertEqual(executor[1].messages, executor[0].messages)


class CheckReplyTest(unittest.TestCase):
    def test_the_agent_rules(self):
        contract = make_agent().get_reply_contract("executor")
        name, title = contract["codeFieldName"], contract["codeFieldTitle"]
        two = "```py\nx = 1\n```\n```py\ny = 2\n```"
        self.assertEqual(check_reply(contract, json.dumps({name: " final(1) "})), "final(1)")
        self.assertEqual(check_reply(contract, f"{title}: final(1)"), "final(1)")
        self.assertEqual(check_reply(contract, "final(1)"), "final(1)")
        self.assertEqual(check_reply(contract, "<think>hm</think>final(1)"), "final(1)")
        for refused in (json.dumps({"answer": "5"}), json.dumps([1]), "", two, f"{title}: {two}",
                        json.dumps({name: two})):
            with self.assertRaises(ValueError, msg=refused):
                check_reply(contract, refused)
        with self.assertRaisesRegex(ValueError, "not JSON"):
            check_reply(contract, "final(1)", strict_json=True)


def turn(index, prompt, completion, logprobs=None, trained=True):
    return Turn(index=index, record={"identity": {"stage": "executor", "turn": index}}, trained=trained,
                completion=Completion("x", prompt_ids=prompt, completion_ids=completion, logprobs=logprobs))


    def test_code_reply_is_a_reply_check_reply_takes(self) -> None:
        for contract in ({"codeFieldName": "javascriptCode", "codeFieldTitle": "Javascript Code"},
                         {"codeFieldName": "pythonCode", "codeFieldTitle": "Python Code"}):
            reply = code_reply(contract, "final(1)")
            self.assertEqual(json.loads(reply), {contract["codeFieldName"]: "final(1)"})
            self.assertEqual(check_reply(contract, reply, strict_json=True), "final(1)")


class VerlRowsTest(unittest.TestCase):
    """verl dataset rows are written and read back without verl installed."""

    def test_writing_rows_does_not_import_verl(self):
        import subprocess
        import sys

        code = ("import sys; from axllm.train.verl_data import example_rows, example_of; "
                "rows = example_rows([{'question': 'q', 'answer': 'a'}]); "
                "assert example_of(rows[0]) == {'question': 'q', 'answer': 'a'}; "
                "assert not any(name == 'verl' or name.startswith('verl.') for name in sys.modules), "
                "sorted(name for name in sys.modules if name.startswith('verl'))")
        result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_rows_carry_an_ability(self):
        from axllm.train.verl_data import example_rows

        rows = example_rows([EXAMPLE, {**EXAMPLE, "ability": "math"}])
        self.assertEqual([row["ability"] for row in rows], ["agent", "math"])
        rows = example_rows([{**EXAMPLE, "category": "sums"}], ability=lambda example: example["category"])
        self.assertEqual(rows[0]["ability"], "sums")
        self.assertEqual(example_rows([EXAMPLE], ability="qa")[0]["ability"], "qa")

    def test_a_sample_names_its_example(self):
        from axllm.train.verl_data import example_of, example_rows

        row = example_rows([EXAMPLE])[0]
        self.assertEqual(example_of(row), EXAMPLE)
        self.assertEqual(example_of({"raw_prompt": row["prompt"]}), EXAMPLE)
        with self.assertRaises(ValueError):
            example_of({"extra_info": {}})


class PassRateIntervalTest(unittest.TestCase):
    def test_wilson_interval(self) -> None:
        low, high = pass_rate_interval(5, 10)
        self.assertAlmostEqual(low, 0.2366, places=4)
        self.assertAlmostEqual(high, 0.7634, places=4)
        low, high = pass_rate_interval(0, 10)
        self.assertEqual(low, 0.0)
        self.assertAlmostEqual(high, 0.2775, places=4)
        self.assertEqual(pass_rate_interval(10, 10)[1], 1.0)
        self.assertEqual(pass_rate_interval(0, 0), (0.0, 0.0))


class NoteSession(LiteralSession):
    """Also runs ``note('<text>')``, which prints the text and goes on."""

    def execute(self, code, options=None):
        code = code.strip()
        match = re.fullmatch(r"note\('([^']*)'\)", code)
        if match:
            return {"output": match.group(1)}
        return super().execute(code, options)


class NoteRuntime(LiteralRuntime):
    def create_session(self, globals, options=None):
        return NoteSession()


def chat_ids(messages):
    """A toy chat template, one id per character."""
    text = "".join(f"<|{m['role']}|>{m.get('content') or ''}<|end|>" for m in messages)
    return [ord(c) for c in text + "<|assistant|>"]


def layout_run(layout):
    """Four executor turns: three notes, then final()."""
    options = {"runtime": NoteRuntime(), "directResponse": "off"}
    if layout is not None:
        options["prompt_layout"] = layout
    program = agent("question:string -> answer:string", options)
    seen = []

    def policy(observation):
        step = len(seen)
        seen.append(observation)
        code = f"note('step {step}')" if step < 3 else "final('answer', {'answer': '5'})"
        text = reply(program, code)
        return Completion(text, prompt_ids=chat_ids(observation.messages),
                          completion_ids=[ord(c) for c in text + "<|end|>"])

    return rollout(program, EXAMPLE, policy=policy, metric=exact, support=Support()), seen


class PromptLayoutTest(unittest.TestCase):
    def test_default_layout_trains_the_first_turn_only(self):
        for layout in (None, "fresh"):
            run, seen = layout_run(layout)
            self.assertEqual(run.score, 1.0)
            self.assertEqual([len(o.messages) for o in seen], [2, 2, 2, 2])
            sequence = training_sequence(run.turns)
            self.assertEqual((sequence.turns_used, sequence.turns_trained), (1, 4))

    def test_append_layout_trains_every_turn(self):
        run, seen = layout_run("append")
        self.assertEqual(run.score, 1.0)
        self.assertEqual([len(o.messages) for o in seen], [2, 4, 6, 8])
        executor = [turn for turn in run.turns if turn.stage == "executor"]
        for before, after in zip(executor, executor[1:]):
            prefix = before.messages + [{"role": "assistant", "content": before.reply}]
            self.assertEqual(after.messages[: len(prefix)], prefix)
        self.assertTrue(seen[1].messages[-1]["content"].startswith("Result:\nstep 0"))
        sequence = training_sequence(run.turns)
        self.assertEqual((sequence.turns_used, sequence.turns_trained), (4, 4))
        self.assertEqual(sequence.coverage, 1.0)

    def test_unknown_layout_is_refused(self):
        with self.assertRaisesRegex(Exception, "promptLayout must be 'fresh' or 'append'"):
            agent("question:string -> answer:string", {"runtime": NoteRuntime(), "prompt_layout": "rewrite"})


class SequenceTest(unittest.TestCase):
    def test_extending_turns_join_and_the_first_that_does_not_stops_it(self):
        turns = [
            turn(0, [1, 2], [3], [-0.1]),
            turn(1, [1, 2, 3, 9], [4], [-0.2]),  # a retry: extends the sequence
            turn(2, [1, 7], [5], [-0.3]),        # rendered afresh: stops it
        ]
        sequence = training_sequence(turns)
        self.assertEqual(sequence.prompt_ids, [1, 2])
        self.assertEqual(sequence.completion_ids, [3, 9, 4])
        self.assertEqual(sequence.completion_mask, [1, 0, 1])
        self.assertEqual(sequence.logprobs, [-0.1, 0.0, -0.2])
        self.assertEqual((sequence.turns_used, sequence.turns_trained), (2, 3))

    def test_untrained_turns_are_skipped_and_missing_ids_refused(self):
        self.assertIsNone(training_sequence([turn(0, [1], [2], trained=False)]))
        with self.assertRaisesRegex(ValueError, "no token ids"):
            training_sequence([Turn(index=0, record={"identity": {"stage": "executor"}}, trained=True)])

    def test_limit_truncates(self):
        sequence = training_sequence([turn(0, [1], [2, 3, 4])], max_completion_tokens=2)
        self.assertEqual(sequence.completion_ids, [2, 3])




class EnvironmentTest(unittest.TestCase):
    def make(self, **options):
        from axllm.train import environment, minimize
        kwargs = dict(count=3, stages=("gen",), setup=lambda case: {"seed": case["seed"], "writes": 1},
                      reset=lambda world, case: world.update(writes=0),
                      program=lambda world: ax("question:string -> answer:number"),
                      generate_task=lambda world, case: ({"question": "Two plus three?"}, 5),
                      verify=lambda prediction, expected, world, **_: {
                          "answer": prediction["answer"] == expected, "clean": world["writes"] == 0},
                      objectives=lambda turns, **_: {"turns": minimize(len(turns))})
        return environment(**{**kwargs, **options})

    def test_reward_is_independent_of_sft_and_gepa(self):
        from axllm.train import Verdict, grade
        for value in [False, float("nan"), float("inf"), -float("inf")]:
            with self.assertRaises(ValueError):
                grade({"ok": True}, reward=value)
        for value in [0, -2, .3, .75, 2]:
            env = self.make(verify=lambda prediction, **_: Verdict({"ok": prediction["answer"] == 5},
                            reward=value, info={"kind": "test"}), counts={"validation": 1})
            self.assertEqual(len(env.examples("validation")), 1)
            def wrong(obs):
                return "Answer: 4"
            run = rollout(env, env.examples()[0], policy=wrong)
            self.assertEqual((run.score, run.info["passed"], run.info["kind"]), (value, False, "test"))
            self.assertFalse(sft_records([run], min_score=None))
            self.assertEqual(len(env.collect(lambda obs: "Answer: 5")), 3)
            self.assertAlmostEqual(env.optimize(None, policy=wrong, numTrials=0)["baselineScore"], value)

    def test_unscored_lifecycle_failures_stop_all_evaluation_paths(self):
        def broken(*args, **kwargs):
            raise RuntimeError("unavailable")

        for stage in ["setup", "reset", "generate_task", "program", "verify", "objectives", "teardown"]:
            env = self.make(**{stage: broken})
            answer = lambda obs: "Answer: 5"
            for operation in [lambda: env.compare({"base": answer}), lambda: env.collect(answer),
                              lambda: env.optimize(None, policy=answer, numTrials=0),
                              lambda: rollout_groups(env, env.examples(), policy=answer, n=2)]:
                with self.subTest(stage=stage), self.assertRaisesRegex(RuntimeError, "unavailable"):
                    operation()

    def test_helper_usage_and_missing_counts_are_independent(self):
        from axllm.train import Completion, compare_checkpoints
        def helper(client, example, options):
            client.chat({"chat_prompt": [{"role": "user", "content": "helper"}]}, {})
            return {"score": .4}

        reports = compare_checkpoints(None, {
            "both": lambda _: Completion("ok", prompt_tokens=7, completion_tokens=3),
            "partial": lambda _: Completion("ok", prompt_tokens=0),
        }, self.make().examples("test")[:1], run=helper)
        both, partial = reports.values()
        self.assertEqual((both["prompt_tokens"], both["completion_tokens"]), (0, 0))
        self.assertEqual((both["policy_prompt_tokens"], both["policy_completion_tokens"]), (7, 3))
        self.assertEqual((partial["policy_calls"], partial["policy_prompt_observations"],
                          partial["policy_completion_observations"]), (1, 1, 0))
        self.assertEqual(partial["policy_prompt_tokens"], 0)
        self.assertIsNone(partial["policy_completion_tokens"])

    def test_inconsistent_custom_grade_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "contradicts"):
            rollout(None, {}, policy=lambda _: "", run=lambda *_: {
                "score": 1, "info": {"passed": True, "checks": {"required": False}}})

    def test_turnless_remote_program_keeps_local_grading_and_public_metadata(self):
        from axllm.train.remote import RemoteAgent, StepServer
        def decide(client, example, options):
            return {"prediction": {"answer": 5}, "score": 0, "info": {"passed": False}}

        host = StepServer(make_agent, run=decide, candidates={"named": decide},
                          prepare=lambda example: (example, {"fixture": 7}))
        self.addCleanup(host.stop)
        target = RemoteAgent(host.start())
        env = self.make(stages=("executor",), program=lambda world: target, count=1)
        rows = env.compare({"base": None, "candidate": None}, artifacts={"candidate": "named"})
        for row in rows.values():
            run, = row["runs"]
            self.assertTrue(run.info["passed"])
            self.assertEqual(run.info["remote_metadata"], {"fixture": 7})
            self.assertEqual(run.turns, [])
            self.assertEqual(row["policy_calls"], 0)
        self.assertIsNone(target._candidate)

    def test_custom_reward_in_groups_and_checkpoint_pairs(self):
        from axllm.train import Verdict
        def verify(prediction, expected, world, **_):
            exact = prediction["answer"] == expected
            return Verdict({"amount": exact, "clean": world["writes"] == 0}, .75 if exact else .3)

        env = self.make(verify=verify)
        answers = iter(["Answer: 5", "Answer: 4"])
        group, = rollout_groups(env, env.examples()[:1], policy=lambda obs: next(answers), n=2)
        self.assertAlmostEqual(group.advantages[0], .225)
        self.assertAlmostEqual(group.advantages[1], -.225)
        self.assertEqual(len(sft_records(group.runs)), 1)
        report = env.compare({"base": lambda o: "Answer: 4", "fixed": lambda o: "Answer: 5"},
                             metrics={"turns": lambda run: len(run.turns)}, concurrency=2)["fixed"]
        self.assertEqual(report["metrics"]["turns"], 1)
        self.assertEqual((report["paired_cases"], report["improvements"], report["wins"]), (3, 3, 3))
        self.assertIsNone(report["prompt_tokens"])

    def test_pair_verification_keeps_references_private(self):
        answers = iter([4, 5])
        closed = []
        env = self.make(count=1, teardown=closed.append,
                        generate_task=lambda *_: ({"question": "Two plus three?"}, next(answers)))
        answer = lambda _: "Answer: 5"
        with self.assertRaisesRegex(ValueError, "^Scenario did not reproduce its input and reference for test seed 2$"):
            env.compare({"base": answer, "same": answer}, verify_pairs=True)
        self.assertEqual(len(closed), 2)

    def test_verified_environment_comparison_reports_check_changes(self):
        def verify(prediction, expected, **_):
            amount = prediction["answer"]
            return {"amount": amount == expected, **({"stable": True} if amount != 0 else {})}

        env = self.make(verify=verify, generate_task=lambda _, case: (
            {"question": "How many?"}, 5 if case["seed"] == 1 else 4))
        # The model policy chooses from each run's turn, without seeing the private total.
        baseline = iter(["Answer: 4", "Answer: 4", "Answer: 4"])
        candidate = iter(["Answer: 5", "Answer: 5", "Answer: 4"])
        report = env.compare({"base": lambda _: next(baseline), "candidate": lambda _: next(candidate)},
                             split="validation", verify_pairs=True)["candidate"]
        self.assertEqual([run.example["seed"] for run in report["runs"]], [1, 4, 7])
        self.assertEqual(report["check_changes"], {"amount": {"improvements": [1], "regressions": [4]}})
        with self.assertRaisesRegex(ValueError, "^Required checks changed for test seed 2$"):
            env.compare({"base": lambda _: "Answer: 4", "candidate": lambda _: "Answer: 0"}, verify_pairs=True)
        env.generate_task = lambda *_: ({"question": "How many?"}, {"private": -0.0})
        with self.assertRaisesRegex(ValueError, "^verifyPairs requires plain JSON data for input and reference$"):
            env.compare({"base": lambda _: self.fail("policy ran on invalid data")}, verify_pairs=True)

    def test_repeated_comparison_meters_usage_and_redacts_report(self):
        closed, execution = [], []
        env = self.make(teardown=closed.append)

        def policy(name, answer, *, prompt_tokens, completion_tokens):
            def reply(_):
                execution.append(name)
                return Completion(f"Answer: {answer}", prompt_tokens=prompt_tokens,
                                  completion_tokens=completion_tokens)
            return reply

        policies = {
            "base": policy("base", 4, prompt_tokens=7, completion_tokens=None),
            "candidate": policy("candidate", 5, prompt_tokens=7, completion_tokens=3),
        }
        report = env.compare_report(policies, trials=2, diagnostics=True, verify_pairs=True)
        self.assertEqual(execution, ["base"] * 3 + ["candidate"] * 6 + ["base"] * 3)
        self.assertEqual(len({id(world) for world in closed}), 12)
        self.assertEqual([(r["trial"], r["name"]) for r in report["rows"]],
                         [(1, "base"), (1, "candidate"), (2, "base"), (2, "candidate")])
        summary = report["summary"]
        self.assertEqual(summary["distinctCases"], 3)
        baseline, candidate = summary["policies"]
        self.assertEqual(candidate["attempts"], 6)
        self.assertEqual(candidate["improvements"], 6)
        self.assertEqual(candidate["diagnostics"]["tokens"], 60)
        self.assertEqual(candidate["diagnostics"]["modelCalls"], 6)
        self.assertEqual(candidate["diagnostics"]["meteredAttempts"], 6)
        self.assertIsNone(baseline["diagnostics"]["tokens"])
        self.assertEqual([x["seed"] for x in baseline["byTrial"][1]["failures"]], [2, 5, 8])
        for secret in ("prediction", "turns", "question", "runId", "Answer:"):
            self.assertNotIn(secret, str(summary))
        for invalid in (0, -1, 1.5, True, 2**32):
            with self.assertRaises(ValueError):
                env.compare_report(policies, trials=invalid)

    def test_repeated_comparison_counts_provider_retries_and_tool_outcomes(self):
        from axllm import ai
        from axllm.ai import AxAIServiceAbortedError
        from axllm.tool import Tool

        executed = []

        def lookup(args):
            executed.append(args["ref"])
            if args["ref"] == "fail":
                raise RuntimeError("private tool failure")
            if args["ref"] == "stop":
                raise AxAIServiceAbortedError("private tool interruption")
            return "private tool result"

        tool = Tool("lookup", "Read a row", {
            "type": "object", "properties": {"ref": {"type": "string"}}, "required": ["ref"],
        }, lookup)
        calls = [
            {"id": f"call_{i}", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}
            for i, (name, args) in enumerate([
                ("other", {}), ("lookup", {"ref": 4}), ("lookup", {"ref": "fail"}),
                ("lookup", {"ref": "stop"}), ("lookup", {"ref": "ok"}),
            ])
        ]

        def response(message, finish):
            return {"status": 200, "json": {
                "model": "gpt-5.6-luna",
                "choices": [{"index": 0, "message": message, "finish_reason": finish}],
                "usage": {"prompt_tokens": 7, "completion_tokens": 3, "total_tokens": 10},
            }}

        responses = iter([
            {"status": 429, "json": {"error": {"message": "wait"}}},
            response({"role": "assistant", "tool_calls": calls}, "tool_calls"),
            response({"role": "assistant", "content": "Answer: 5"}, "stop"),
        ])
        support = ai("openai-compatible", api_key="test", apiURL="https://example.invalid/v1",
                     model="gpt-5.6-luna", transport=lambda _: next(responses))
        env = self.make(count=1, stages=("executor",),
                        program=lambda _: ax("question:string -> answer:number", {"functions": [tool]}))
        report = env.compare_report(
            {"policy": lambda _: self.fail("the support client owns the gen stage")},
            diagnostics=True, verify_pairs=True, support=support,
            features={"functions": True, "streaming": False},
            forward_options={"stream": False, "retry": {"maxRetries": 1, "initialDelayMs": 0}},
        )
        self.assertEqual(executed, ["fail", "stop", "ok"])
        policy = report["summary"]["policies"][0]
        self.assertEqual(policy["passed"], 1)
        diagnostics = policy["diagnostics"]
        self.assertEqual(diagnostics["models"], ["gpt-5.6-luna"])
        expected = dict(modelCalls=2, tokens=20, httpRetries=1, toolCalls=3,
                        toolFailures=1, toolRejections=2, toolInterrupted=1)
        for key, value in expected.items():
            self.assertEqual(diagnostics[key], value, key)
        self.assertNotIn("private", str(report["summary"]))

    def test_repeated_comparison_rejects_check_changes_between_trials(self):
        verified = []

        def verify(**_):
            verified.append(True)
            return {"answer" if len(verified) <= 2 else "renamed": True}

        env = self.make(count=1, verify=verify)
        policies = {"base": lambda _: "Answer: 5", "candidate": lambda _: "Answer: 5"}
        with self.assertRaisesRegex(ValueError, "^Required checks changed for test seed 2$"):
            env.compare_report(policies, trials=2, verify_pairs=True)
        self.assertEqual(len(verified), 4)

    def test_named_comparison_requires_unique_held_out_cases_and_stable_ids(self):
        from axllm.train import compare_checkpoints
        from axllm.train.remote import StepServer, RemoteAgent
        tasks = [{"task": "invoice-12"}, {"task": "invoice-13"}]
        ids = iter(["a", "b", "a", "b", "a", "changed", None])
        host = StepServer(make_agent, run=lambda *_: {"score": 1},
                          prepare=lambda case: (case, {"task_id": next(ids)}))
        self.addCleanup(host.stop)
        remote = RemoteAgent(host.start())
        def compare(cases, **options):
            return compare_checkpoints(remote, {"base": None, "repeat": None}, cases,
                                       case_key=lambda case: case["task"], verify_pairs=True, **options)
        with self.assertRaisesRegex(ValueError, "held_out"):
            compare(tasks)
        with self.assertRaisesRegex(ValueError, "distinct"):
            compare(tasks * 2, held_out=True)
        with self.assertRaisesRegex(ValueError, "non-seeded"):
            compare(self.make().examples("train"), held_out=True)
        self.assertEqual(compare(tasks, held_out=True)["repeat"]["ties"], 2)
        with self.assertRaisesRegex(ValueError, "task changed"):
            compare(tasks[:1], held_out=True)
        with self.assertRaisesRegex(ValueError, "metadata.task_id"):
            compare(tasks[:1], held_out=True)

    def test_parallel_worlds_and_seeded_paired_comparisons(self):
        closed = []
        env = self.make(teardown=closed.append)
        self.assertEqual([e["seed"] for e in env.examples()], [0, 3, 6])
        self.assertEqual([e["seed"] for e in env.examples("validation")], [1, 4, 7])
        self.assertEqual([e["seed"] for e in env.examples("test")], [2, 5, 8])
        result = env.compare({"base": lambda obs: "Answer: 4", "candidate": lambda obs: "Answer: 5"},
                             concurrency=2, verify_pairs=True)
        self.assertEqual(result["base"]["passed"], 0)
        self.assertEqual(result["candidate"]["wins"], 3)
        self.assertEqual(result["candidate"]["mean_score"], 0.75)
        self.assertEqual(len(set(map(id, closed))), 6)
        self.assertEqual(len(env.collect(lambda obs: "Answer: 5")), 3)
        self.assertEqual(env.collect(lambda obs: "Answer: 6"), [])
        with self.assertRaises(ValueError):
            rollout(env, {"split": "test", "seed": 1, "difficulty": 1}, policy=lambda obs: "")

    def test_gepa_does_not_bootstrap_high_reward_failures(self):
        from axllm.train import Verdict
        env = self.make(verify=lambda prediction, **_: Verdict({"answer": prediction["answer"] == 5}, .95))
        for answer in (4, 5):
            result = env.optimize(None, policy=lambda obs: f"Answer: {answer}", numTrials=0, bootstrap=True)
            self.assertAlmostEqual(result["baselineScore"], .95)
            self.assertEqual(bool(result["demos"]), answer == 5)

    def test_gepa_uses_the_same_grader_and_preserves_the_baseline(self):
        env = self.make()
        policy = lambda obs: "Answer: 5"
        artifact = env.optimize(None, policy=policy, numTrials=0, maxMetricCalls=3)
        self.assertEqual(artifact["baselineScore"], 0.75)
        scores = env.compare({"base": policy, "gepa": policy}, artifacts={"gepa": artifact})
        self.assertEqual(scores["gepa"]["ties"], 3)
        self.assertEqual(scores["gepa"]["passed"], 3)

    def test_audit_uses_new_world_for_every_probe(self):
        closed = []
        env = self.make(teardown=closed.append)

        def write(world, inputs, expected):
            world["writes"] += 1
            return {"answer": expected}

        report = env.audit({"side effect": (False, write),
                            "correct": (True, lambda w, i, e: {"answer": e}),
                            "bad grader expectation": (False, lambda w, i, e: {"answer": e})})
        self.assertEqual(report["tested"], 9)
        self.assertEqual([f["name"] for f in report["failures"]], ["bad grader expectation"] * 3)
        self.assertEqual(len(closed), 12)

    def test_errors_never_create_rewards(self):
        from axllm.train import grade, minimize, maximize
        self.assertEqual(grade({"x": False}, {"y": minimize(0)})["score"], 0)
        self.assertEqual(grade({"x": True}, {"y": maximize(2, 2)})["score"], 0.75)
        for invalid in [{}, {"x": 1}, {"x": "false"}, None]:
            with self.assertRaises(ValueError):
                grade(invalid)
        for bad in [None, float("inf"), float("nan"), "1", False]:
            with self.assertRaises(ValueError):
                rollout(ax("question:string -> answer:number"), EXAMPLE, policy=lambda obs: "Answer: 5",
                        metric=lambda payload: bad)
            with self.assertRaises(ValueError):
                rollout(None, {}, policy=lambda obs: "", run=lambda *args: {"score": bad})
        closed = []

        def broken(**kwargs):
            raise RuntimeError("oracle unavailable")

        with self.assertRaisesRegex(RuntimeError, "oracle unavailable"):
            self.make(teardown=closed.append, verify=broken).evaluate(lambda obs: "Answer: 5")
        self.assertEqual(len(closed), 1)

    def test_curriculum_keeps_test_seeds_out_and_handles_flat_groups(self):
        from axllm.train import Curriculum, Group, Run, group_report
        env = self.make(difficulty=2)
        groups = [Group(case, [Run(case, {}, x, []) for x in scores])
                  for case, scores in zip(env.examples(), [[1, 1], [0, 0], [1, 0]])]
        self.assertEqual([group_report(g)["status"] for g in groups], ["solved", "unsolved", "mixed"])
        self.assertEqual([(e["seed"], e["difficulty"]) for e in Curriculum().next_batch(groups)],
                         [(6, 2), (0, 3), (3, 1)])
        with self.assertRaises(ValueError):
            Curriculum().next_batch([Group(env.examples("test")[0], groups[0].runs)])

    def test_remote_agent_receives_only_inputs_and_local_oracle_grades(self):
        from axllm.train.remote import RemoteAgent, StepServer
        server = StepServer(make_agent, support=Support(), metric=lambda _: 0.0)
        examples = []

        class InProcess(RemoteAgent):
            def _call(self, method, path, body=None):
                if path == "/step/info":
                    status, data = server.info()
                elif path == "/step/reset":
                    examples.append(body["example"])
                    status, data = server.reset(body)
                elif path == "/step":
                    status, data = server.step(body)
                else:
                    raise AssertionError(path)
                if status != 200:
                    raise AssertionError(data)
                return json.loads(json.dumps(data))

        env = self.make(stages=("executor",), program=lambda world: InProcess("http://local"),
                        generate_task=lambda world, case: ({"question": "2 + 3?"}, "5"))
        policy = lambda obs: reply(make_agent(), "final('answer', {'answer':'5'})")
        run = rollout(env, env.examples()[0], policy=policy)
        self.assertTrue(run.info["passed"])
        self.assertEqual(run.score, 0.625)
        self.assertEqual(len(run.trained_turns), 1)
        self.assertEqual(examples, [{"question": "2 + 3?"}])

    def test_group_and_step_apis_keep_trajectory(self):
        env = self.make()
        answers = iter(["Answer: 5", "Answer: 6"])
        groups = rollout_groups(env, env.examples()[:1], policy=lambda obs: next(answers), n=2)
        self.assertEqual(groups[0].advantages, [0.375, -0.375])
        episode = Episode(env, env.examples()[0])
        self.assertEqual(episode.reset().stage, "gen")
        self.assertIsNone(episode.step("Answer: 5"))
        self.assertEqual(episode.run.info["checks"], {"answer": True, "clean": True})


if __name__ == "__main__":
    unittest.main()
