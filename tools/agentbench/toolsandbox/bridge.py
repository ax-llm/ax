#!/usr/bin/env python3
"""Private JSONL bridge to pinned upstream ToolSandbox; no model calls here."""
from __future__ import annotations

import argparse
import copy
import datetime
import importlib
import json
import os
import random
import subprocess
import sys
import time
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

UPSTREAM_COMMIT = "c8571d7854316d2e1c5f288e59fe1e34e53f6dd1"
GENERATORS = (
    "single_tool_call_scenarios",
    "multiple_tool_call_scenarios",
    "multiple_user_turn_scenarios",
    "insufficient_information_scenarios",
)
AUGMENTATIONS = (
    "_3_distraction_tools_tool_description_scrambled",
    "_3_distraction_tools_arg_type_scrambled",
    "_3_distraction_tools_arg_description_scrambled",
    "_3_distraction_tools_tool_name_scrambled",
    "_10_distraction_tools",
    "_3_distraction_tools",
    "_all_tools",
)


def world_clock(world_time: str, timezone: str):
    from freezegun import freeze_time
    instant = datetime.datetime.fromisoformat(world_time)
    if instant.tzinfo is None:
        raise ValueError("World time must include an explicit UTC offset")
    offset = instant.astimezone(ZoneInfo(timezone)).utcoffset()
    return freeze_time(world_time, tz_offset=offset)


def verify_upstream() -> None:
    import tool_sandbox
    checkout = Path(tool_sandbox.__file__).resolve().parent.parent
    revision = subprocess.check_output(["git", "-C", str(checkout), "rev-parse", "HEAD"], text=True).strip()
    dirty = subprocess.check_output(["git", "-C", str(checkout), "status", "--porcelain", "--untracked-files=no"], text=True).strip()
    if revision != UPSTREAM_COMMIT or dirty:
        raise ValueError("ToolSandbox source must be the clean pinned upstream checkout")


def base_name(task_id: str) -> str:
    for suffix in AUGMENTATIONS:
        if task_id.endswith(suffix):
            return task_id[: -len(suffix)]
    return task_id


def family(task_id: str) -> str:
    """Conservative domain families from identifiers only, never evaluator data."""
    name = base_name(task_id)
    if any(word in name for word in ("contact", "relationship")):
        return "contacts"
    if any(word in name for word in ("message", "sender")):
        return "messaging"
    if "reminder" in name:
        return "reminders"
    if any(word in name for word in ("wifi", "cellular", "battery", "location_service")):
        return "device_settings"
    if any(word in name for word in ("temperature", "weather", "rain", "snow")):
        return "weather"
    if any(word in name for word in ("currency", "stock")):
        return "finance"
    if any(word in name for word in ("timestamp", "holiday", "thanksgiving", "time", "date")):
        return "time_calendar"
    if any(word in name for word in ("address", "location", "distance", "lat_lon")):
        return "location"
    if any(word in name for word in ("phone_number", "name")):
        return "contacts"
    return "other"


def generator_scenarios(module_name: str) -> dict[str, Any]:
    from tool_sandbox.common.tool_discovery import ToolBackend

    module = importlib.import_module(f"tool_sandbox.scenarios.{module_name}")
    return getattr(module, f"named_{module_name}")(ToolBackend.DEFAULT)


def network_tools(context: Any) -> list[str]:
    return sorted(
        name
        for name, function in context.get_available_tools(scrambling_allowed=False).items()
        if function.__module__ == "tool_sandbox.tools.rapid_api_search_tools"
    )


def make_catalog(seed: int) -> dict[str, Any]:
    from tool_sandbox.common.tool_discovery import ToolBackend
    from tool_sandbox.scenarios import named_scenarios

    random.seed(seed)
    base_generators = {
        name: module for module in GENERATORS for name in generator_scenarios(module)
    }
    random.seed(seed)
    scenarios = named_scenarios(ToolBackend.DEFAULT)
    entries = []
    for task_id, scenario in sorted(scenarios.items()):
        external = network_tools(scenario.starting_context)
        entries.append({
            "taskId": task_id,
            "generator": base_generators[base_name(task_id)],
            "baseScenario": base_name(task_id),
            "family": family(task_id),
            "categories": [str(category) for category in scenario.categories],
            "toolNames": sorted(scenario.starting_context.tool_allow_list or []),
            "networkTools": external,
            "localOnly": not external,
            "maxMessages": scenario.max_messages,
        })
    return {"upstreamCommit": UPSTREAM_COMMIT, "catalogSeed": seed, "scenarios": entries}


def load_scenario(task_id: str, seed: int, catalog: dict[str, Any]) -> Any:
    """Construct the selected upstream family and its documented augmentation.

    Upstream shuffles all 1032 scenarios in one pass. Here the selected scenario's
    tool-order shuffle uses the episode seed directly; the exposed tool set and
    augmentation code are unchanged and both arms receive the same ordering.
    """
    import tool_sandbox.tools
    from tool_sandbox.common.execution_context import ScenarioCategories as C
    from tool_sandbox.common.tool_discovery import ToolBackend, rank_tools_by_similarity

    row = next((item for item in catalog["scenarios"] if item["taskId"] == task_id), None)
    if row is None:
        raise ValueError("Unknown task ID in frozen catalog")
    if not row["localOnly"]:
        raise ValueError("This adapter is scoped to local-only scenarios; network tools are excluded")
    random.seed(seed)
    scenario = generator_scenarios(row["generator"])[base_name(task_id)]
    context = scenario.starting_context
    suffix = task_id[len(base_name(task_id)):]
    similar = rank_tools_by_similarity(context.tool_allow_list, tool_sandbox.tools, ToolBackend.DEFAULT)
    random.shuffle(context.tool_allow_list)
    if suffix:
        count = 3 if suffix.startswith("_3_") else 10 if suffix.startswith("_10_") else len(similar)
        context.tool_allow_list.extend(similar[:count])
        random.shuffle(context.tool_allow_list)
        scenario.categories.append(C.THREE_DISTRACTION_TOOLS if count == 3 else C.TEN_DISTRACTION_TOOLS if count == 10 else C.ALL_TOOLS_AVAILABLE)
        augmentations = {
            "_tool_description_scrambled": C.TOOL_DESCRIPTION_SCRAMBLED,
            "_arg_type_scrambled": C.ARG_TYPE_SCRAMBLED,
            "_arg_description_scrambled": C.ARG_DESCRIPTION_SCRAMBLED,
            "_tool_name_scrambled": C.TOOL_NAME_SCRAMBLED,
        }
        for ending, augmentation in augmentations.items():
            if suffix.endswith(ending):
                context.tool_augmentation_list = [augmentation]
                scenario.categories.append(augmentation)
    else:
        scenario.categories.append(C.NO_DISTRACTION_TOOLS)
    if network_tools(context):
        raise ValueError("Scenario reconstruction exposed network tools")
    if sorted(context.tool_allow_list) != row["toolNames"]:
        raise ValueError("Scenario reconstruction differs from frozen catalog tool set")
    return scenario


class Session:
    def __init__(self, catalog: dict[str, Any]):
        self.catalog = catalog
        self.scenario = None
        self.initial_index = None
        self.next_call = 0
        self.finalized = False
        self.evaluation = None

    def active(self) -> None:
        if self.finalized:
            raise RuntimeError("The episode has been evaluated; no further actions are allowed")

    @staticmethod
    def messages(role: Any) -> list[Any]:
        from tool_sandbox.roles.base_role import BaseRole
        return [m for m in BaseRole.get_messages() if role in m.visible_to]

    @staticmethod
    def available(role: Any) -> dict[str, Any]:
        from tool_sandbox.common.execution_context import RoleType, get_current_context
        return {
            name: function
            for name, function in get_current_context().get_available_tools(role == RoleType.AGENT).items()
            if role in getattr(function, "visible_to", (RoleType.AGENT,))
        }

    def done(self) -> bool:
        from tool_sandbox.common.execution_context import DatabaseNamespace, get_current_context
        if self.scenario is None:
            raise ValueError("No active scenario")
        context = get_current_context()
        row = context.get_database(DatabaseNamespace.SANDBOX).to_dicts()[-1]
        return not row["conversation_active"] or context.max_sandbox_message_index >= self.initial_index + self.scenario.max_messages

    def start(self, taskId: str, seed: int) -> dict[str, Any]:
        from tool_sandbox.common.execution_context import RoleType, get_current_context, set_current_context
        from tool_sandbox.common.tool_conversion import convert_to_openai_tools
        from tool_sandbox.roles.base_role import BaseRole
        from tool_sandbox.roles.execution_environment import ExecutionEnvironment
        if self.scenario is not None:
            raise ValueError("A bridge process supports one episode")
        self.scenario = load_scenario(taskId, seed, self.catalog)
        set_current_context(copy.deepcopy(self.scenario.starting_context))
        self.initial_index = get_current_context().max_sandbox_message_index
        for index, message in enumerate(BaseRole.get_messages()):
            if message.sender == RoleType.SYSTEM and message.recipient == RoleType.EXECUTION_ENVIRONMENT:
                ExecutionEnvironment().respond(ending_index=index)
        assert get_current_context().max_sandbox_message_index == self.initial_index
        visible = self.messages(RoleType.AGENT)
        if any(m.sender not in (RoleType.SYSTEM, RoleType.USER) for m in visible):
            raise ValueError("Unsupported actor-visible initial history; do not silently change roles")
        return {
            "messages": [{"role": "system" if m.sender == RoleType.SYSTEM else "user", "content": m.content} for m in visible],
            "functions": [tool["function"] for tool in convert_to_openai_tools(self.available(RoleType.AGENT))],
            "provenance": {"upstreamCommit": UPSTREAM_COMMIT, "taskId": taskId, "seed": seed, "maxMessages": self.scenario.max_messages, "worldTimeLocal": datetime.datetime.now().isoformat(), "worldTimestamp": datetime.datetime.now().timestamp()},
        }

    def execute(self, calls: list[dict[str, Any]], role: Any) -> list[dict[str, Any]]:
        from openai.types.chat.chat_completion_message_tool_call import ChatCompletionMessageToolCall, Function
        from tool_sandbox.common.execution_context import RoleType, get_current_context
        from tool_sandbox.common.message_conversion import Message, openai_tool_call_to_python_code
        from tool_sandbox.roles.base_role import BaseRole
        from tool_sandbox.roles.execution_environment import ExecutionEnvironment
        self.active()
        if self.done():
            raise ValueError("The official scenario message limit or conversation end has been reached")
        available = self.available(role)
        outgoing = []
        for call in calls:
            self.next_call += 1
            call_id = f"bridge_call_{self.next_call}"
            name = call["name"]
            if name not in available:
                raise ValueError("Tool is not available to this role")
            tool_call = ChatCompletionMessageToolCall(id=call_id, type="function", function=Function(name=name, arguments=json.dumps(call.get("arguments", {}))))
            code = openai_tool_call_to_python_code(tool_call, set(available), available[name].__name__)
            outgoing.append(Message(sender=role, recipient=RoleType.EXECUTION_ENVIRONMENT, content=code, openai_tool_call_id=call_id, openai_function_name=name))
        BaseRole.add_messages(outgoing)
        ExecutionEnvironment().respond()
        responses = BaseRole.get_messages()[-len(calls):]
        # The upstream Python repr is retained verbatim for both interfaces. The
        # official evaluator consumes upstream messages and traces, not this JSON.
        return [{"content": m.content, "isError": m.tool_call_exception is not None} for m in responses]

    def tool(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        from tool_sandbox.common.execution_context import RoleType
        result = self.execute([{"name": name, "arguments": arguments}], RoleType.AGENT)[0]
        # Private transport status is stripped by the TS adapter. It tells the
        # host to stop before another model request at the official message cap.
        return {"result": result, "done": self.done()}

    def user_request(self) -> dict[str, Any]:
        from tool_sandbox.common.execution_context import RoleType
        from tool_sandbox.common.tool_conversion import convert_to_openai_tools
        from tool_sandbox.roles.openai_api_user import OpenAIAPIUser
        if self.done():
            return {"done": True}
        messages = self.messages(RoleType.USER)
        tools = self.available(RoleType.USER) if messages[-1].sender == RoleType.AGENT else {}
        return {"done": False, "request": {"chatPrompt": OpenAIAPIUser.to_openai_messages(messages), "functions": [tool["function"] for tool in convert_to_openai_tools(tools)]}}

    def agent_message(self, answer: str) -> dict[str, Any]:
        from tool_sandbox.common.execution_context import RoleType
        from tool_sandbox.common.message_conversion import Message
        from tool_sandbox.roles.base_role import BaseRole
        self.active()
        if self.done():
            return {"done": True}
        BaseRole.add_messages([Message(sender=RoleType.AGENT, recipient=RoleType.USER, content=answer)])
        return self.user_request()

    def user_response(self, content: str | None = None, calls: list[dict[str, Any]] | None = None) -> dict[str, Any]:
        from tool_sandbox.common.execution_context import RoleType
        from tool_sandbox.common.message_conversion import Message
        from tool_sandbox.roles.base_role import BaseRole
        self.active()
        if self.done():
            return {"done": True}
        if calls:
            self.execute(calls, RoleType.USER)
            return self.user_request()
        if content is None:
            raise ValueError("Simulator returned neither content nor tool calls")
        BaseRole.add_messages([Message(sender=RoleType.USER, recipient=RoleType.AGENT, content=content)])
        return {"done": self.done(), "userMessage": content}

    def evaluate(self) -> dict[str, Any]:
        from attrs import asdict
        from tool_sandbox.common.execution_context import get_current_context
        if self.scenario is None:
            raise ValueError("No active scenario")
        if self.evaluation is not None:
            return self.evaluation
        self.finalized = True
        result = self.scenario.evaluation.evaluate(get_current_context(), self.scenario.max_messages)
        self.evaluation = {
            "metrics": {"success": result.similarity == 1, "similarity": result.similarity, "milestoneSimilarity": result.milestone_similarity, "minefieldSimilarity": result.minefield_similarity, "turnCount": result.turn_count, "conversationEnded": self.done()},
            "details": asdict(result),
        }
        return self.evaluation


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--catalog", type=Path, required=True)
    parser.add_argument("--write-catalog", action="store_true")
    parser.add_argument("--catalog-seed", type=int, default=61244)
    parser.add_argument("--world-time", default="2026-11-14 20:00:00+00:00")
    parser.add_argument("--timezone", default="America/Los_Angeles")
    args = parser.parse_args()
    os.environ["TZ"] = args.timezone
    time.tzset()
    # Pydantic v1 defines date subclasses during import and must see real date
    # classes; fixture construction and execution still happen under the clock.
    import tool_sandbox.scenarios  # noqa: F401
    import tool_sandbox.roles.openai_api_user  # noqa: F401
    verify_upstream()
    # Deadlines and provider requests live in the separate JS host process.
    with world_clock(args.world_time, args.timezone):
        if args.write_catalog:
            args.catalog.write_text(json.dumps(make_catalog(args.catalog_seed), indent=2) + "\n")
            return
        catalog = json.loads(args.catalog.read_text())
        if catalog["upstreamCommit"] != UPSTREAM_COMMIT:
            raise ValueError("Catalog upstream revision mismatch")
        session = Session(catalog)
        methods = {name: getattr(session, name) for name in ("start", "tool", "agent_message", "user_response", "evaluate")}
        for line in sys.stdin:
            request = json.loads(line)
            try:
                method = request["method"]
                if method == "close":
                    result = None
                else:
                    result = methods[method](**request.get("params", {}))
                response = {"id": request["id"], "result": result}
            except Exception as error:
                response = {"id": request["id"], "error": {"kind": type(error).__name__, "message": str(error)}}
            print(json.dumps(response, default=str), flush=True)
            if request["method"] == "close":
                break


if __name__ == "__main__":
    main()
