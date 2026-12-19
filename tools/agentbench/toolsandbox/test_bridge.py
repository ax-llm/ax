"""Offline integration tests use only the public README cellular_off example."""
import copy
import datetime
import importlib.util
import json
import os
from pathlib import Path
import time

import pytest

from tool_sandbox.common.execution_context import RoleType, get_current_context
from tool_sandbox.common.message_conversion import Message
from tool_sandbox.roles.base_role import BaseRole
from tool_sandbox.roles.openai_api_user import OpenAIAPIUser

spec = importlib.util.spec_from_file_location("ax_toolsandbox_bridge", Path(__file__).with_name("bridge.py"))
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


@pytest.fixture(scope="module")
def public_example():
    os.environ["TZ"] = "America/Los_Angeles"
    time.tzset()
    with bridge.world_clock("2026-11-14 20:00:00+00:00", "America/Los_Angeles"):
        return bridge.generator_scenarios("single_tool_call_scenarios")["cellular_off"]


@pytest.fixture
def session(monkeypatch, public_example):
    monkeypatch.setattr(bridge, "load_scenario", lambda *_args: copy.deepcopy(public_example))
    with bridge.world_clock("2026-11-14 20:00:00+00:00", "America/Los_Angeles"):
        value = bridge.Session({})
        value.start("cellular_off", 7)
        yield value


def test_official_execution_trace_and_canonical_scoring(session):
    result = session.tool("set_cellular_service_status", {"on": False})["result"]
    assert result == {"content": "None", "isError": False}
    message = BaseRole.get_messages()[-1]
    assert message.sender == RoleType.EXECUTION_ENVIRONMENT
    assert json.loads(message.tool_trace[0])["tool_name"] == "set_cellular_service_status"
    session.agent_message("Cellular service is off.")
    assert session.user_response(calls=[{"name": "end_conversation", "arguments": {}}]) == {"done": True}
    evaluation = session.evaluate()
    # Upstream includes a soft ROUGE comparison of the assistant utterance;
    # correct state does not imply an exactly-one score for every paraphrase.
    assert 0.95 < evaluation["metrics"]["similarity"] <= 1
    from attrs import asdict
    canonical = session.scenario.evaluation.evaluate(get_current_context(), session.scenario.max_messages)
    assert evaluation["details"] == asdict(canonical)
    assert evaluation["metrics"]["success"] == (canonical.similarity == 1)
    assert evaluation["metrics"]["minefieldSimilarity"] == 0
    assert evaluation["details"]["milestone_mapping"]


def test_private_user_prompt_and_tools_never_enter_actor_state(monkeypatch, public_example):
    example = copy.deepcopy(public_example)
    monkeypatch.setattr(bridge, "load_scenario", lambda *_args: example)
    from tool_sandbox.common.execution_context import set_current_context
    set_current_context(example.starting_context)
    BaseRole.add_messages([Message(sender=RoleType.SYSTEM, recipient=RoleType.USER, content="PRIVATE_SIMULATOR_SENTINEL")])
    value = bridge.Session({})
    initial = value.start("cellular_off", 7)
    assert "PRIVATE_SIMULATOR_SENTINEL" not in json.dumps(initial)
    assert "end_conversation" not in {tool["name"] for tool in initial["functions"]}
    request = value.agent_message("Can you clarify?")["request"]
    assert "PRIVATE_SIMULATOR_SENTINEL" in json.dumps(request)
    assert request["chatPrompt"] == OpenAIAPIUser.to_openai_messages(value.messages(RoleType.USER))
    assert {tool["name"] for tool in request["functions"]} == {"end_conversation"}
    returned = value.user_response(content="Please turn cellular service off.")
    assert returned == {"done": False, "userMessage": "Please turn cellular service off."}


def test_user_only_tool_cannot_be_called_by_actor(session):
    with pytest.raises(ValueError, match="not available"):
        session.tool("end_conversation", {})
    assert not session.done()


def test_tool_errors_are_observable_and_do_not_turn_into_success(session):
    result = session.tool("set_cellular_service_status", {"on": "invalid"})["result"]
    assert result["isError"] is True
    assert result["content"]
    assert session.evaluate()["metrics"]["success"] is False


def test_canonical_guardrails_penalize_collateral_changes(session):
    from tool_sandbox.common.execution_context import DatabaseNamespace
    import polars as pl
    context = get_current_context()
    # Simulate collateral state damage, then complete the public task. The
    # unmodified upstream evaluator, not an adapter-made rule, must reject it.
    context.update_database(DatabaseNamespace.SETTING, context.get_database(DatabaseNamespace.SETTING).with_columns(pl.lit(False).alias("wifi")))
    session.tool("set_cellular_service_status", {"on": False})
    assert session.evaluate()["metrics"]["success"] is False


def test_upstream_message_limit_is_preserved(session):
    session.scenario.max_messages = 2
    result = session.tool("set_cellular_service_status", {"on": False})
    assert result["done"] is True
    assert result["result"] == {"content": "None", "isError": False}
    assert session.done()
    with pytest.raises(ValueError, match="limit"):
        session.tool("set_cellular_service_status", {"on": True})


def test_evaluation_is_idempotent_and_seals_every_action(session):
    session.tool("set_cellular_service_status", {"on": False})
    first = session.evaluate()
    assert session.evaluate() is first
    with pytest.raises(RuntimeError, match="evaluated"):
        session.tool("set_cellular_service_status", {"on": True})
    with pytest.raises(RuntimeError, match="evaluated"):
        session.agent_message("late answer")
    with pytest.raises(RuntimeError, match="evaluated"):
        session.user_response(content="late user")
    assert session.evaluate() is first


def test_fixed_clock_is_local_noon(session):
    from tool_sandbox.tools.utilities import get_current_timestamp
    assert datetime.datetime.fromtimestamp(get_current_timestamp()).isoformat() == "2026-11-14T12:00:00"
    assert get_current_timestamp() == 1794686400


def test_family_and_augmentation_grouping_is_identifier_only():
    assert bridge.base_name("cellular_off_3_distraction_tools_tool_name_scrambled") == "cellular_off"
    assert bridge.family("cellular_off") == bridge.family("wifi_off_10_distraction_tools") == "device_settings"
    assert bridge.family("remove_contact_by_phone_alt") == "contacts"
