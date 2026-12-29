from __future__ import annotations

import copy
import importlib
import json
import re
import warnings
import os
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .ai import AnthropicClient, AxAIRefusalError, AxAIServiceAbortedError, AxAIServiceAuthenticationError, AxAIServiceError, AxAIServiceNetworkError, AxAIServiceResponseError, AxAIServiceStatusError, AxAIServiceStreamTerminatedError, AxAIServiceTimeoutError, AxBaseAI, AxBalancer, AxCancellationToken, AxRuntimeHooks, GoogleGeminiClient, MultiServiceRouter, OpenAICompatibleClient, OpenAIResponsesClient, ProviderRouter, _effective_runtime_hooks, _runtime_hook_scope, ai, get_supported_ai_models, provider_descriptor, provider_model_catalog_summary, provider_normalize_profile, provider_profile_registry, provider_resolve_descriptor, set_meter, set_rate_limiter, set_tracer, set_usage_observer
from .ai import build_chat_request, build_embed_request, normalize_chat_response, normalize_embed_response, normalize_stream_delta, provider_resolve_profile, _gemini_build_speak_request, _gemini_build_transcribe_request, _gemini_normalize_speak_response, _gemini_normalize_transcribe_response, _grok_build_speak_request, _grok_build_transcribe_request, _openai_tool_call_to_provider_impl, ai_context_cache_expiry, ai_context_cache_plan, ai_context_cache_recovery, ai_context_cache_rejection, ai_gemini_cache_ops
from .ai import openai_responses_transport_cursor, openai_responses_session_event, openai_responses_validate_session_request, _wire_json_body
from .ai import AxExecutionDeniedError, set_before_execution
from .ai import _snapshot_global_caching_function, set_caching_function
from .ai import _snapshot_global_function_result_formatter, set_function_result_formatter


def _fixture_function_result_formatter(spec):
    # {text} writes that text for every tool result; {throws} fails with that message.
    spec = spec or {}
    text = str(spec.get("text", ""))
    failure = spec.get("throws")

    def formatter(result):
        if failure is not None:
            raise RuntimeError(str(failure))
        return text

    return formatter
from .ai import ScriptedRealtimeTransport, _ai_error_request, openai_normalize_error, provider_realtime_ws_url
from .ai import _REQUEST_RETRY_HOOKS, _core_ai_capture_warnings, _core_axgen_capture_deprecations, _check_cancelled
from .ai import AxBalancerAdaptiveStrategy, AxBalancerOptions, AxInMemoryBalancerStatsStore, _core_set_math_random_values, create_balancer_route_stats, provider_balancer_adaptive_score, sample_balancer_route_health, update_balancer_route_stats
from .gen import f1_score, novel_f1_score
from .gen import (
    _parse_text_output_fields_impl,
    _stream_field_value_impl,
    ax,
    chat_session_create_state, chat_session_transition, chat_session_unresolved, chat_session_validate_required_arguments,
    chat_session_tool_argument_errors,
    fold_stream,
    stream_extraction_route,
    stream_structured_delta,
    _ace_apply_curator_operations,
    _ace_dedupe_playbook,
    _ace_empty_playbook,
    _ace_recompute_playbook_stats,
    _ace_render_playbook,
    _ace_update_bullet_feedback,
    _adjust_optimization_score_for_actions,
    _build_optimization_eval_result,
    _build_optimization_eval_row,
    _build_optimizer_evidence_batch,
    _deserialize_optimized_artifact,
    _filter_optimization_components,
    _normalize_optimization_dataset,
    _normalize_optimization_metric_scores,
    _optimization_changed_components,
    _scalarize_optimization_scores,
    _serialize_optimized_artifact,
    _set_demos,
    _set_examples,
    _validate_optimized_artifact,
)
from .flow import (
    ax_compare_flow_models,
    ax_flow_policy,
    _FlowCallable,
    _flow_add_step,
    _flow_condition_from_spec,
    _flow_merge_parallel_results,
    _flow_mapper_from_spec,
    _flow_step,
    _program_descriptor,
    flow,
)
from .agent import (
    _agent_native_callables,
    AxACE,
    playbook,
    AxAgent,
    AxAgentClarificationError,
    AxBootstrapFewShot,
    AxCodeRuntime,
    AxCodeSession,
    AxGEPA,
    OptimizerEngine,
    OptimizerEvaluator,
    _agent_collect_covered_failure_signatures,
    _agent_context_fixture_result,
    _build_agent_eval_prediction,
    _build_optimization_judge_payload,
    _map_optimization_judge_quality_to_score,
    _normalize_policy_action_result,
    _optimized_artifact,
    _record_policy_event,
    _render_actor_primitive_guidance,
    _select_protocol_actions,
    _select_runtime_globals,
    _validate_policy_reserved_names,
    _normalize_agent_clarification_payload,
    _normalize_agent_final_payload,
    _normalize_agent_runtime_step_result,
    agent,
    optimize,
)
from .prompt import AxPromptTemplate, collect_template_variable_names, render_template_content, validate_prompt_template_syntax
from .runtime import ProcessCodeRuntime, RuntimeCapabilities, RuntimeEnvelope, RuntimeProtocolError
from .runtime_quickjs import AxQuickJsCodeRuntime
from .schema import strip_internal, to_json_schema, validate_fields, validate_output, validate_value
from .signature import AxSignature, f, s
from .tool import fn
from .mcp import AxExecutionContext, AxEventCancellationToken, AxEventEnvelope, AxEventRoute, AxEventRuntime, AxEventSink, AxEventTarget, AxManualEventClock, AxMCPClient, AxMCPEventSource, AxMCPScriptedTransport, AxPushEventSource, AxSystemEventClock, event_continuation_match, event_map_input, event_normalize_mcp, event_path, event_retry_transition, event_route, event_route_commands, event_target, mcp_jsonrpc_notification, mcp_jsonrpc_request, mcp_normalize_error, mcp_protocol_constants, mcp_resource_subscription_ownership, mcp_resource_subscription_selection, run_mcp_conformance_fixture


class FixtureError(AssertionError):
    pass


class ConformanceScriptedAI(AxBaseAI):
    def __init__(self, responses=None, stream_events=None, transcribe_responses=None, features=None, name="scripted", model="scripted-chat", options=None, speak_responses=None, native_session=None):
        # A fixture's native_session script makes the client open native chat
        # sessions (asyncTools), each playing the next session's script.
        if native_session is not None:
            features = {**(features or {}), "asyncTools": True}
        super().__init__(name=name, model=model, embed_model="scripted-embed", features=features, options=copy.deepcopy(options or {}))
        self.native_sessions = None if native_session is None else copy.deepcopy(native_session)
        # What the run did to its sessions: open, steer, continue (with the
        # IDs of the tool results it submitted) and close.
        self.session_log = []
        # The tool results the run submitted to its sessions, in order.
        self.session_tool_results = []
        self.responses = list(responses or [])
        self.stream_events = list(stream_events or [])
        self.transcribe_responses = list(transcribe_responses or [])
        # A fixture's speak_responses script speak(); its requests are kept
        # apart from the chat requests.
        self.speak_responses = None if speak_responses is None else list(speak_responses)
        self.speak_requests = []
        self.requests = []
        self.chat_options = []
        self.chat_calls = 0
        # Called with each chat request's 1-based number while it is in
        # flight, before the scripted answer (a fixture's control_steer).
        self.on_request = None

    def _note_request(self):
        if self.on_request is not None:
            self.on_request(len(self.requests))

    def _chat(self, request: dict[str, Any], options: dict[str, Any]) -> dict[str, Any]:
        self.chat_calls += 1
        self.requests.append(copy.deepcopy(request))
        self.chat_options.append(_copy_chat_options(options))
        self._note_request()
        if not self.responses:
            raise RuntimeError("scripted client exhausted")
        raw = self.responses.pop(0)
        if isinstance(raw, dict) and "error" in raw:
            raise _fixture_ai_service_error(raw.get("error") or {})
        return _legacy_response_to_chat_response(copy.deepcopy(raw))

    def open_chat_session(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        # Each opened session is one model request.
        if self.native_sessions is None:
            raise RuntimeError("scripted client has no native sessions")
        self.chat_calls += 1
        self.requests.append(copy.deepcopy(request))
        self.chat_options.append(_copy_chat_options(options))
        self.session_log.append({"op": "open"})
        self._note_request()
        if not self.native_sessions:
            raise RuntimeError("scripted sessions exhausted")
        return _ScriptedChatSession(self.session_log, self.native_sessions.pop(0), self.session_tool_results)

    def _embed(self, request: dict[str, Any], options: dict[str, Any]) -> dict[str, Any]:
        self.requests.append(copy.deepcopy(request))
        if not self.responses:
            raise RuntimeError("scripted client exhausted")
        return copy.deepcopy(self.responses.pop(0))

    def stream(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        # A cancelled call stops before its request, as the base client's
        # chat() does. A scripted {"stream": [...]} response streams its
        # chunks; fixture stream_events stream as before; any other response
        # streams as one.
        _check_cancelled(options)
        if self.responses and isinstance(self.responses[0], dict) and "stream" in self.responses[0]:
            self.chat_calls += 1
            self.requests.append(copy.deepcopy(request))
            self.chat_options.append(_copy_chat_options(options))
            self._note_request()
            raw = self.responses.pop(0)
            for event in raw["stream"]:
                # An {"error": ...} entry fails the stream at that point.
                if isinstance(event, dict) and "error" in event and "results" not in event:
                    raise _fixture_ai_service_error(event.get("error") or {})
                yield _legacy_response_to_chat_response(copy.deepcopy(event))
            return
        if self.stream_events or not self.responses:
            self.requests.append(copy.deepcopy(request))
            for event in self.stream_events:
                yield copy.deepcopy(event)
            return
        yield self._chat(request, options or {})

    def transcribe(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        self.requests.append(copy.deepcopy(request))
        if self.transcribe_responses:
            return copy.deepcopy(self.transcribe_responses.pop(0))
        return {"text": "fixture transcript"}

    def speak(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        self.speak_requests.append(copy.deepcopy(request))
        if self.speak_responses is None:
            return {"audio": "fixture-audio", "format": (request or {}).get("format", "pcm")}
        if not self.speak_responses:
            raise RuntimeError("scripted speak exhausted")
        raw = self.speak_responses.pop(0)
        if isinstance(raw, dict) and "error" in raw:
            raise _fixture_ai_service_error(raw.get("error") or {})
        return copy.deepcopy(raw)


class _ScriptedChatSession:
    """A native chat session playing a fixture script: its first response when
    it opens, the next one each time the run continues it."""

    model = "scripted-session"

    def __init__(self, log, script, results=None):
        import queue
        self._log = log
        self._results = results if results is not None else []
        self._script = list(script)
        self._events = queue.Queue()
        self._closed = False
        self._play()

    def _play(self):
        if not self._script:
            raise RuntimeError("scripted session exhausted")
        for event in self._script.pop(0):
            self._events.put({
                "type": event["type"],
                "response_id": event["response_id"],
                "response": {"results": copy.deepcopy(event.get("results") or [])},
            })

    def events(self):
        while True:
            event = self._events.get()
            if event is None:
                return
            yield event

    def submit_tool_results(self, results):
        self._log.append({"op": "continue", "call_ids": [result.get("function_id") for result in results]})
        for result in results:
            self._results.append({
                "call_id": result.get("function_id"),
                "result": result.get("result"),
                "is_error": bool(result.get("is_error")),
            })
        self._play()

    def continue_response(self):
        self._log.append({"op": "continue", "call_ids": []})
        self._play()

    def steer(self, text):
        self._log.append({"op": "steer", "text": text})
        return "next-response"

    def set_thinking_token_budget(self, level):
        self._log.append({"op": "thinking", "level": level})
        return "next-response"

    def close(self):
        if self._closed:
            return
        self._closed = True
        self._log.append({"op": "close"})
        self._events.put(None)


def _assert_session_log(fixture, client):
    if "expected_session_log" in fixture:
        _assert_equal(client.session_log, fixture["expected_session_log"], "native session log")
    if "expected_session_tool_results" in fixture:
        _assert_equal(client.session_tool_results, fixture["expected_session_tool_results"], "native session tool results")


def _assert_speak_requests(fixture, client):
    if "expected_speak_requests" in fixture:
        _assert_equal(client.speak_requests, fixture["expected_speak_requests"], "speak requests")


def _scripted_client_kwargs(spec):
    # A fixture client spec: {"name"?, "model"?, "options"?} for a scripted client.
    spec = spec or {}
    kwargs = {}
    if spec.get("name"):
        kwargs["name"] = spec["name"]
    if spec.get("model"):
        kwargs["model"] = spec["model"]
    if spec.get("options"):
        kwargs["options"] = spec["options"]
    return kwargs


def _assert_notifications(actual, expected):
    if len(actual) != len(expected):
        raise FixtureError(f"expected {len(expected)} notifications, got {len(actual)}: {actual}")
    for index, (notification, spec) in enumerate(zip(actual, expected)):
        for key in ("name", "id"):
            if key in spec and notification.get(key) != spec[key]:
                raise FixtureError(f"notification {index} {key}: expected {spec[key]!r}, got {notification.get(key)!r}")
        value = str(notification.get("value", ""))
        for needle in spec.get("value_contains") or []:
            if str(needle) not in value:
                raise FixtureError(f"notification {index} value missing {needle!r}: {value}")


def _copy_chat_options(options):
    # A deep copy of the options, with a cancellation token kept as is.
    tokens = {key: value for key, value in (options or {}).items() if isinstance(value, AxCancellationToken)}
    copied = copy.deepcopy({key: value for key, value in (options or {}).items() if key not in tokens})
    copied.update(tokens)
    return copied


def _fixture_cancellation(spec):
    # A fixture's constructor_cancellation or call_cancellation: a token,
    # cancelled with the reason when the spec says so.
    if not spec:
        return None
    token = AxCancellationToken()
    if spec.get("cancelled"):
        token.cancel(spec.get("reason") or "fixture-stop")
    return token


def _fixture_ai_service_error(spec):
    error_type = (spec or {}).get("type", "network")
    message = (spec or {}).get("message", "fixture error")
    if error_type == "status":
        return AxAIServiceStatusError(message, status=int((spec or {}).get("status", 500)), retryable=True)
    if error_type == "authentication":
        return AxAIServiceAuthenticationError("Authentication failed", status=int((spec or {}).get("status", 401)))
    if error_type == "response":
        return AxAIServiceResponseError(message)
    if error_type == "timeout":
        return AxAIServiceTimeoutError(message, retryable=True)
    if error_type == "refusal":
        return AxAIRefusalError(message)
    if error_type == "plain":
        return RuntimeError(message)
    return AxAIServiceNetworkError("Network Error: " + str(message), retryable=True)


class RouterFixtureService(AxBaseAI):
    def __init__(self, spec):
        super().__init__(
            name=spec.get("name", "fixture"),
            model=spec.get("model", "fixture-chat"),
            embed_model=spec.get("embed_model", spec.get("embedModel", "fixture-embed")),
            features=copy.deepcopy(spec.get("features") or _router_fixture_features()),
        )
        self.fixture_id = spec.get("id", f"{self.name}-id")
        self.model_list = copy.deepcopy(spec.get("modelList", spec.get("model_list")))
        self.requests = []
        self.last_chat_request = None
        self.responses = list(spec.get("responses") or [])
        self.metrics_value = copy.deepcopy(spec.get("metrics") or {"service": self.name, "calls": 0})
        self.estimated_cost = float(spec.get("estimatedCost", spec.get("estimated_cost", 0)))

    def validate_chat_request(self, request):
        if self.name == "Typesafe":
            from .ai import provider_validate_chat_request
            provider_validate_chat_request("typesafe", request, {})

    def get_id(self):
        return self.fixture_id

    def get_model_list(self):
        return copy.deepcopy(self.model_list)

    def get_metrics(self):
        out = copy.deepcopy(self.metrics_value)
        if isinstance(out, dict) and "calls" in out:
            out["calls"] = len(self.requests)
        return out

    def get_estimated_cost(self, model_usage=None):
        return self.estimated_cost

    def _chat(self, request: dict[str, Any], options: dict[str, Any]):
        self.last_chat_request = copy.deepcopy(request)
        self.requests.append({"method": "chat", "opt": copy.deepcopy(options or {})})
        if self.responses:
            next_response = self.responses.pop(0)
            if isinstance(next_response, dict) and "error" in next_response:
                raise _fixture_ai_service_error(next_response.get("error") or {})
            return copy.deepcopy(next_response.get("response", next_response)) if isinstance(next_response, dict) else copy.deepcopy(next_response)
        return {"results": [{"index": 0, "content": f"{self.name} chat"}]}

    def _embed(self, request: dict[str, Any], options: dict[str, Any]):
        self.requests.append({"method": "embed", "opt": copy.deepcopy(options or {})})
        return {"embeddings": [[1, 2]], "modelUsage": {"ai": self.name}}

    def transcribe(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        self.requests.append({"method": "transcribe", "opt": copy.deepcopy(options or {})})
        return {"text": f"{self.name} transcript"}

    def speak(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        self.requests.append({"method": "speak", "opt": copy.deepcopy(options or {})})
        return {"audio": "pcm"}


def _router_fixture_features(overrides=None):
    base = {
        "functions": False,
        "streaming": False,
        "media": {
            "images": {"supported": False, "formats": []},
            "audio": {"supported": False, "formats": [], "output": {"supported": False, "formats": []}},
            "files": {"supported": False, "formats": [], "uploadMethod": "none"},
            "urls": {"supported": False, "webSearch": False, "contextFetching": False},
        },
        "caching": {"supported": False, "types": []},
        "thinking": False,
        "multiTurn": True,
    }
    if overrides:
        base = _deep_merge(base, overrides)
    return base


def _deep_merge(left, right):
    out = copy.deepcopy(left)
    for key, value in (right or {}).items():
        if isinstance(value, dict) and isinstance(out.get(key), dict):
            out[key] = _deep_merge(out[key], value)
        else:
            out[key] = copy.deepcopy(value)
    return out


class ScriptedTransport:
    def __init__(self, responses):
        self.responses = list(responses or [])
        self.requests = []
        self.cancellations = []

    def __call__(self, request):
        self.requests.append(copy.deepcopy(request))
        if not self.responses:
            raise RuntimeError("scripted transport exhausted")
        response = copy.deepcopy(self.responses.pop(0))
        # {"network_error": message} stands for a request that failed to
        # connect, send or read, as the HTTP client reports it.
        if isinstance(response, dict) and "network_error" in response:
            raise ConnectionError(str(response["network_error"]))
        return response

    def call_with_cancellation(self, request, cancellation):
        self.cancellations.append(cancellation)
        return self(request)

    def stream_with_cancellation(self, request, cancellation):
        self.cancellations.append(cancellation)
        return self(request)


# Every scripted-runtime step whose expected_code differs from the code the
# agent ran, for the fixture now running. The agent may absorb the failed
# step and recover on a later reply, so the fixture fails afterwards unless
# it declares the mismatches (expected_code_mismatches).
_CODE_MISMATCHES: list[str] = []


class ScriptedCodeSession(AxCodeSession):
    def __init__(self, runtime, globals_, options=None):
        self.runtime = runtime
        self.globals = copy.deepcopy(globals_ or {})
        self.create_options = copy.deepcopy(options or {})
        self.closed = False

    def execute(self, code: str, options: dict[str, Any] | None = None) -> Any:
        if self.closed:
            return {"is_error": True, "error_category": "session_closed", "error": "session closed"}
        if not self.runtime.script:
            raise RuntimeError("scripted runtime exhausted")
        step = copy.deepcopy(self.runtime.script.pop(0))
        expected = step.get("expected_code")
        if expected is not None and expected != code:
            _CODE_MISMATCHES.append(f"expected code {expected!r}, got {code!r}")
            raise RuntimeError(f"expected code {expected!r}, got {code!r}")
        if "expected_options_subset" in step:
            _assert_subset(options or {}, step["expected_options_subset"], "runtime execute options")
        if "expected_bindings" in step:
            _assert_subset(self.globals, step["expected_bindings"], "runtime execute bindings")
        self.runtime.executed.append(code)
        self.runtime.execute_options.append(copy.deepcopy(options or {}))
        self.globals.update(step.get("bindings_patch") or {})
        if step.get("close_before_result"):
            self.closed = True
        return copy.deepcopy(step.get("result", {"kind": "result", "result": dict(self.globals)}))

    def inspect_globals(self, options: dict[str, Any] | None = None) -> Any:
        if not self.runtime.capabilities.get("inspect", True):
            return "[runtime state inspection unavailable: runtime session does not implement inspect_globals()]"
        return copy.deepcopy(self.globals)

    def snapshot_globals(self, options: dict[str, Any] | None = None) -> Any:
        if not self.runtime.capabilities.get("snapshot", True):
            raise RuntimeError("AxCodeSession.snapshot_globals() is required to export AxAgent state")
        entries = [
            {"name": key, "type": type(value).__name__, "preview": repr(value)}
            for key, value in self.globals.items()
        ]
        return {
            "version": 1,
            "entries": entries,
            "bindings": copy.deepcopy(self.globals),
            "globals": copy.deepcopy(self.globals),
            "closed": self.closed,
        }

    def patch_globals(self, snapshot: Any, options: dict[str, Any] | None = None) -> Any:
        if not self.runtime.capabilities.get("patch", True):
            raise RuntimeError("AxCodeSession.patch_globals() is required to restore AxAgent state")
        snap = copy.deepcopy(snapshot or {})
        bindings = dict(snap.get("bindings") or snap.get("globals") or {})
        if snap.get("merge"):
            self.globals.update(bindings)
        else:
            self.globals = bindings
            self.closed = bool(snap.get("closed", False))
        return self.snapshot_globals(options or {})

    def export_state(self, options: dict[str, Any] | None = None) -> Any:
        return self.snapshot_globals(options or {})

    def restore_state(self, snapshot: Any, options: dict[str, Any] | None = None) -> Any:
        return self.patch_globals(snapshot or {}, options or {})

    def close(self) -> Any:
        self.closed = True
        return {"closed": True}


class ScriptedCodeRuntime(AxCodeRuntime):
    def __init__(self, script=None, language="JavaScript", usage_instructions="", capabilities=None):
        self.script = list(script or [])
        self.sessions = []
        self.executed = []
        self.create_requests = []
        self.execute_options = []
        self.language = language
        self._usage_instructions = usage_instructions
        self.capabilities = {"inspect": True, "snapshot": True, "patch": True}
        self.capabilities.update(capabilities or {})

    def get_usage_instructions(self) -> str:
        return self._usage_instructions

    def create_session(self, globals: dict[str, Any], options: dict[str, Any] | None = None) -> ScriptedCodeSession:
        self.create_requests.append({"globals": copy.deepcopy(globals or {}), "options": copy.deepcopy(options or {})})
        session = ScriptedCodeSession(self, globals, options)
        self.sessions.append(session)
        return session


def _runtime_protocol_response(message, result=None, *, ok=True, error=None, session_id=None):
    out = {"id": message.get("id"), "ok": ok}
    if ok:
        out["result"] = result if result is not None else {}
    else:
        out["error"] = error or {"category": "runtime", "message": "runtime protocol error"}
    if session_id is not None:
        out["session_id"] = session_id
    return out


def _runtime_protocol_fail(message, category, message_text):
    return _runtime_protocol_response(message, ok=False, error={"category": category, "message": message_text})


def _runtime_protocol_snapshot(session):
    bindings = copy.deepcopy(session.get("globals") or {})
    return {
        "version": 1,
        "entries": [{"name": key, "type": type(value).__name__, "preview": str(value)} for key, value in bindings.items()],
        "bindings": bindings,
        "globals": copy.deepcopy(bindings),
        "closed": bool(session.get("closed")),
    }


def _runtime_protocol_fixture_server_main():
    mode = os.environ.get("AXIR_RUNTIME_PROTOCOL_FIXTURE_MODE", "normal")
    sessions: dict[str, dict[str, Any]] = {}
    next_session = 0
    for line in sys.stdin:
        if mode == "eof":
            return
        if mode == "malformed_json":
            print("{not-json", flush=True)
            return
        if mode == "nonzero":
            print("fixture stderr before nonzero exit", file=sys.stderr, flush=True)
            raise SystemExit(7)
        try:
            message = json.loads(line)
            op = message.get("op")
            response_id = "mismatch" if mode == "id_mismatch" else message.get("id")
            if op == "capabilities":
                response = {"id": response_id, "ok": True, "result": {
                    "language": "JavaScript",
                    "usage_instructions": "fixture protocol runtime",
                    "inspect": mode != "unavailable",
                    "snapshot": mode != "unavailable",
                    "patch": mode != "unavailable",
                    "abort": True,
                }}
            elif op == "create_session":
                next_session += 1
                session_id = f"s{next_session}"
                payload = message.get("payload") if isinstance(message.get("payload"), dict) else {}
                globals_ = copy.deepcopy(payload.get("globals") if isinstance(payload.get("globals"), dict) else {})
                globals_["__create_options"] = copy.deepcopy(payload.get("options") if isinstance(payload.get("options"), dict) else {})
                sessions[session_id] = {"globals": globals_, "closed": False}
                response = {"id": response_id, "ok": True, "session_id": session_id, "result": {"session_id": session_id}}
            elif op == "execute":
                session_id = message.get("session_id")
                session = sessions.get(session_id or "")
                if not session or session.get("closed"):
                    response = _runtime_protocol_fail(message, "session_closed", "session closed or unknown")
                else:
                    payload = message.get("payload") if isinstance(message.get("payload"), dict) else {}
                    code = str(payload.get("code") or "")
                    session["globals"]["__last_execute_options"] = copy.deepcopy(payload.get("options") if isinstance(payload.get("options"), dict) else {})
                    if code == "timeout()":
                        response = _runtime_protocol_fail(message, "timeout", "fixture timeout")
                    elif code == "sessionClosed()":
                        response = _runtime_protocol_fail(message, "session_closed", "fixture session closed")
                    elif code == "abort()":
                        response = _runtime_protocol_fail(message, "abort", "fixture abort")
                    elif code == "userError()":
                        response = _runtime_protocol_fail(message, "user_error", "fixture user error")
                    else:
                        session["globals"]["answer"] = "fixture"
                        response = _runtime_protocol_response(message, {"type": "final", "args": [{"answer": "fixture"}]}, session_id=session_id)
                if mode == "session_mismatch" and response.get("ok"):
                    response["session_id"] = "wrong-session"
            elif op == "inspect_globals":
                if mode == "unavailable":
                    response = _runtime_protocol_fail(message, "unavailable", "inspectGlobals unavailable")
                else:
                    response = _runtime_protocol_response(message, copy.deepcopy((sessions.get(message.get("session_id") or "") or {}).get("globals") or {}), session_id=message.get("session_id"))
            elif op == "snapshot_globals":
                if mode == "unavailable":
                    response = _runtime_protocol_fail(message, "unavailable", "snapshotGlobals unavailable")
                else:
                    response = _runtime_protocol_response(message, _runtime_protocol_snapshot(sessions.get(message.get("session_id") or "") or {}), session_id=message.get("session_id"))
            elif op == "patch_globals":
                if mode == "unavailable":
                    response = _runtime_protocol_fail(message, "unavailable", "patchGlobals unavailable")
                else:
                    session = sessions.get(message.get("session_id") or "")
                    payload = message.get("payload") if isinstance(message.get("payload"), dict) else {}
                    raw = payload.get("globals") if isinstance(payload.get("globals"), dict) else {}
                    bindings = raw.get("bindings") if isinstance(raw.get("bindings"), dict) else raw
                    if session is not None:
                        session["globals"] = copy.deepcopy(bindings)
                    response = _runtime_protocol_response(message, _runtime_protocol_snapshot(session or {}), session_id=message.get("session_id"))
            elif op == "close":
                session = sessions.get(message.get("session_id") or "")
                if session is not None:
                    session["closed"] = True
                response = _runtime_protocol_response(message, {"closed": True}, session_id=message.get("session_id"))
            elif op == "shutdown":
                response = _runtime_protocol_response(message, {"shutdown": True})
            else:
                response = _runtime_protocol_fail(message, "protocol", f"unknown runtime protocol op: {op}")
            print(json.dumps(response, separators=(",", ":")), flush=True)
            if op == "shutdown":
                return
        except Exception as exc:
            print(json.dumps(_runtime_protocol_fail({"id": None}, "protocol", str(exc))), flush=True)


def _runtime_protocol_command(mode="normal"):
    env = {"AXIR_RUNTIME_PROTOCOL_FIXTURE_MODE": mode}
    return ProcessCodeRuntime([sys.executable, "-m", "axllm.conformance", "--runtime-protocol-fixture-server"], env=env)


def run_fixtures(paths):
    results = []
    for path in _expand_paths(paths):
        results.append(run_fixture_path(path))
    return results


def run_fixture_path(path):
    data = json.loads(Path(path).read_text())
    return run_fixture(data, source=str(path))


def _expand_ordered_json_fields(fixture):
    """A top-level `<key>_json` string holds `<key>` as JSON text, so a
    fixture can carry an object in TS's key order (the canonical fixture sort
    reorders the keys of the fixture's own objects)."""
    for key in [key for key, value in fixture.items() if key.endswith("_json") and isinstance(value, str)]:
        fixture.setdefault(key[: -len("_json")], json.loads(fixture[key]))
    return fixture
# Python strings hold code points, so a lone surrogate (half of a pair a
# provider split across stream events) is representable here.
SUPPORTS_LONE_SURROGATES = True


def run_fixture(fixture: dict[str, Any], *, source: str | None = None):
    fixture = _expand_ordered_json_fields(fixture)
    # The request-layer retry records its delays instead of waiting, and a
    # fixture can fix its jitter (retry_random) and clock (retry_now_ms) and
    # pin the delays (expected_retry_delays_ms). An ai_cancellation fixture
    # checks that a cancellation ends the wait, so it waits for real.
    delays: list[float] = []
    _REQUEST_RETRY_HOOKS["sleep"] = None if fixture.get("kind") == "ai_cancellation" else delays.append
    _REQUEST_RETRY_HOOKS["random"] = (lambda: float(fixture["retry_random"])) if "retry_random" in fixture else None
    _REQUEST_RETRY_HOOKS["now_ms"] = (lambda: float(fixture["retry_now_ms"])) if "retry_now_ms" in fixture else None
    _CODE_MISMATCHES.clear()
    try:
        result = _run_fixture_with_deprecations(fixture, source=source)
    finally:
        _REQUEST_RETRY_HOOKS.update({"sleep": None, "random": None, "now_ms": None})
    mismatches = list(_CODE_MISMATCHES)
    _CODE_MISMATCHES.clear()
    if len(mismatches) != int(fixture.get("expected_code_mismatches", 0)):
        raise FixtureError(f"scripted runtime code mismatches: expected {int(fixture.get('expected_code_mismatches', 0))}, got {len(mismatches)}: {mismatches!r}")
    if "expected_retry_delays_ms" in fixture and (not isinstance(result, dict) or result.get("ok", True)):
        expected = fixture["expected_retry_delays_ms"]
        if len(delays) != len(expected) or any(abs(float(got) - float(want)) > 1e-6 for got, want in zip(delays, expected)):
            raise FixtureError(f"retry delays: expected {expected!r}, got {delays!r}")
    return result


def _run_fixture_with_deprecations(fixture: dict[str, Any], *, source: str | None = None):
    # expected_deprecations pins the one-time deprecation warnings the run
    # gives (the ones already shown are forgotten first).
    if "expected_deprecations" in fixture:
        captured = []
        _core_axgen_capture_deprecations(captured.append)
        try:
            result = _run_fixture_kind(fixture, source=source)
        finally:
            _core_axgen_capture_deprecations(None)
        _assert_equal(captured, fixture["expected_deprecations"], "deprecation warnings")
        return result
    return _run_fixture_kind(fixture, source=source)


def _run_fixture_kind(fixture: dict[str, Any], *, source: str | None = None):
    name = fixture.get("name") or source or "<fixture>"
    kind = fixture.get("kind", "forward")
    if fixture.get("requires_lone_surrogates") and not SUPPORTS_LONE_SURROGATES:
        return {"name": name, "ok": True, "skipped": "requires lone surrogates (utf-8 runner)"}
    try:
        if kind == "signature_error":
            _run_signature_error(fixture)
        elif kind == "signature":
            _run_signature(fixture)
        elif kind == "json_schema":
            _run_json_schema(fixture)
        elif kind == "prompt":
            _run_prompt(fixture)
        elif kind == "template":
            _run_template(fixture)
        elif kind == "template_error":
            _run_template_error(fixture)
        elif kind == "template_validate":
            _run_template_validate(fixture)
        elif kind == "eval_novel_f1":
            for item in fixture["cases"]:
                _assert_equal(novel_f1_score(item["history"], item["prediction"], item["ground_truth"], item.get("return_recall", False)), item["expected"], "novel F1: " + item["name"])
        elif kind == "eval_f1":
            for item in fixture["cases"]:
                _assert_equal(f1_score(item["prediction"], item["ground_truth"]), item["expected"], "F1: " + item["name"])
        elif kind == "stream":
            _run_stream(fixture)
        elif kind == "validate_value":
            _run_validate_value(fixture)
        elif kind == "validate_output":
            _run_validate_output(fixture)
        elif kind == "strip_internal":
            _run_strip_internal(fixture)
        elif kind == "number_format":
            _run_number_format(fixture)
        elif kind == "json_stringify":
            _run_json_stringify(fixture)
        elif kind == "string_format":
            _run_string_format(fixture)
        elif kind == "date_field_value":
            _run_date_field_value(fixture)
        elif kind == "date_input":
            _run_date_input(fixture)
        elif kind == "forward":
            _run_forward(fixture)
        elif kind == "streaming_forward":
            _run_streaming_forward(fixture)
        elif kind == "cache_sequence":
            _run_cache_sequence(fixture)
        elif kind == "flow_cache_sequence":
            _run_flow_cache_sequence(fixture)
        elif kind == "ai_session_state":
            _run_ai_session_state(fixture)
        elif kind == "ai_session_events":
            _run_ai_session_events(fixture)
        elif kind == "ai_decisions_native":
            from .ai import openai_decisions
            transport = ScriptedTransport([fixture.get("response")])
            client = openai_decisions(api_key="test-key", transport=transport)
            try:
                result = client.create(fixture["request"])
            except Exception as exc:
                if not fixture.get("expected_error_contains") or fixture["expected_error_contains"] not in str(exc): raise
            else:
                if fixture.get("expected_error_contains"): raise FixtureError("expected native Decisions validation failure")
                _assert_equal(result, fixture["expected_output"], "native Decisions output")
            _assert_transport_request(fixture, transport)
        elif kind == "ai_google_decisions_native":
            from .ai import google_gemini_decisions
            transport = ScriptedTransport([fixture.get("response")])
            client = google_gemini_decisions(api_key="test-key", transport=transport)
            try:
                result = client.create(fixture["request"])
            except Exception as exc:
                if not fixture.get("expected_error_contains") or fixture["expected_error_contains"] not in str(exc): raise
            else:
                if fixture.get("expected_error_contains"): raise FixtureError("expected native Decisions validation failure")
                _assert_equal(result, fixture["expected_output"], "native Decisions output")
            _assert_transport_request(fixture, transport)
        elif kind == "ai_typesafe_native":
            from .ai import typesafe
            transport = ScriptedTransport([fixture.get("response")])
            client = typesafe(api_key="test-key", transport=transport)
            try:
                result = client.list_models() if fixture["operation"] == "models" else client.system_one(fixture["request"])
            except Exception as exc:
                if not fixture.get("expected_error_contains") or fixture["expected_error_contains"] not in str(exc): raise
            else:
                if fixture.get("expected_error_contains"): raise FixtureError("expected native Typesafe validation failure")
                _assert_equal(result, fixture["expected_output"], "native Typesafe output")
            _assert_transport_request(fixture, transport)
        elif kind == "ai_responses_validation":
            for case in fixture["cases"]:
                actual = openai_responses_validate_session_request(copy.deepcopy(case["request"]))
                _assert_equal(actual, case["expected_request"], "Responses request validation")
        elif kind == "ai_chat":
            _run_ai_chat(fixture)
        elif kind == "ai_embed":
            _run_ai_embed(fixture)
        elif kind == "ai_stream":
            _run_ai_stream(fixture)
        elif kind == "ai_cancellation":
            _run_ai_cancellation(fixture)
        elif kind == "ai_before_execution":
            _run_ai_before_execution(fixture)
        elif kind == "ai_usage_observer":
            _run_ai_usage_observer(fixture)
        elif kind == "ai_runtime_hooks":
            _run_ai_runtime_hooks(fixture)
        elif kind == "ai_verbose":
            _run_ai_verbose(fixture)
        elif kind == "ai_custom_labels":
            _run_ai_custom_labels(fixture)
        elif kind == "ai_credential_wrapper":
            _run_ai_credential_wrapper(fixture)
        elif kind == "ai_error":
            _run_ai_error(fixture)
        elif kind == "ai_unsupported":
            _run_ai_unsupported(fixture)
        elif kind == "ai_provider_descriptor":
            _run_ai_provider_descriptor(fixture)
        elif kind == "ai_provider_features":
            _run_ai_provider_features(fixture)
        elif kind == "ai_provider_registry":
            _run_ai_provider_registry(fixture)
        elif kind == "ai_model_catalog_audit":
            _run_ai_model_catalog_audit(fixture)
        elif kind == "ai_model_catalog_runtime":
            _run_ai_model_catalog_runtime(fixture)
        elif kind == "ai_multiservice_router":
            _run_ai_multiservice_router(fixture)
        elif kind == "ai_provider_router":
            _run_ai_provider_router(fixture)
        elif kind == "ai_balancer":
            _run_ai_balancer(fixture)
        elif kind == "ai_transcribe":
            _run_ai_transcribe(fixture)
        elif kind == "ai_speak":
            _run_ai_speak(fixture)
        elif kind == "ai_realtime":
            _run_ai_realtime(fixture)
        elif kind == "ai_context_cache":
            _run_ai_context_cache(fixture)
        elif kind == "ai_error_request":
            _run_ai_error_request(fixture)
        elif kind == "agent_forward":
            _run_agent_forward(fixture)
        elif kind == "agent_streaming_forward":
            _run_agent_forward(fixture)
        elif kind == "agent_playbook_coverage":
            _run_agent_playbook_coverage(fixture)
        elif kind == "agent_playbook_evolve":
            _run_agent_playbook_evolve(fixture)
        elif kind == "agent_runtime_policy":
            _run_agent_runtime_policy(fixture)
        elif kind == "agent_runtime_session":
            _run_agent_runtime_session(fixture)
        elif kind == "agent_runtime_adapter":
            _run_agent_runtime_adapter(fixture)
        elif kind == "agent_runtime_protocol":
            _run_agent_runtime_protocol(fixture)
        elif kind == "agent_prompt":
            _run_agent_prompt(fixture)
        elif kind == "agent_runtime_real":
            _run_agent_forward(fixture)
        elif kind == "program_contract":
            _run_program_contract(fixture)
        elif kind == "flow":
            _run_flow(fixture)
        elif kind == "flow_mermaid":
            _run_flow_mermaid(fixture)
        elif kind == "optimize":
            _run_optimize(fixture)
        elif kind == "mcp":
            run_mcp_conformance_fixture(fixture)
        elif kind == "event":
            _run_event(fixture)
        else:
            raise FixtureError(f"unknown fixture kind {kind!r}")
    except Exception as exc:
        if isinstance(exc, FixtureError):
            raise
        raise FixtureError(f"{name}: {type(exc).__name__}: {exc}") from exc
    return {"name": name, "ok": True}


def _run_ai_context_cache(fixture):
    operations = {
        "rejection": ai_context_cache_rejection,
        "expiry": ai_context_cache_expiry,
        "plan": ai_context_cache_plan,
        "recovery": ai_context_cache_recovery,
        "gemini_ops": ai_gemini_cache_ops,
    }
    operation = fixture.get("operation")
    fn_impl = operations.get(operation)
    if fn_impl is None:
        raise FixtureError(f"unsupported AI context-cache operation {operation!r}")
    cases = fixture.get("cases") or [{"args": fixture.get("args", []), "expected": fixture.get("expected")}]
    for index, case in enumerate(cases):
        args = list(case.get("args", []))
        if operation == "gemini_ops" and len(args) == 5:
            args.append({})
        _assert_equal(fn_impl(*args), case.get("expected"), f"AI context-cache {operation} case {index}")


def _run_event(fixture):
    operation = fixture.get("operation")
    if operation == "identity_validation":
        for case in fixture["cases"]:
            event = case["event"]
            runtime = AxEventRuntime([])
            runtime.start()
            native = AxEventEnvelope(id=event.get("id"), source=event.get("source"), type=event.get("type"))
            for invoke in [
                lambda: event_route_commands(event, [], "anonymous", "untrusted"),
                lambda: runtime.plan(event),
                lambda: runtime.publish(event),
                lambda: runtime.publish(native),
            ]:
                error = None
                try:
                    invoke()
                except Exception as exc:
                    error = str(exc)
                _assert_equal(error, case["expected_error"], "event identity validation")
            _assert_equal(len(runtime.store.deliveries), 0, "invalid events do not enqueue")
            runtime.close()
        return
    if operation == "routing":
        actual = event_route_commands(fixture["event"], fixture["routes"], fixture["identity_scope"], fixture["trust"])
        _assert_equal(actual, fixture["expected"], "event routing")
        return
    if operation == "retry":
        for case in fixture["cases"]:
            actual = event_retry_transition(case["invocation_started"], case["retry_safety"], case["attempt"], case["max_attempts"])
            _assert_equal(actual, case["expected"], "event retry")
        return
    if operation == "continuation":
        key = fixture["correlation"]
        actual = event_continuation_match(fixture["continuations"], fixture["identity_scope"], key["kind"], key["value"], fixture["now"])
        _assert_equal(actual.get("id") if actual else None, fixture["expected_id"], "event continuation")
        return
    if operation == "mcp_normalization":
        actual = event_normalize_mcp(fixture["namespace"], fixture["method"], fixture["params"])
        _assert_equal(actual, fixture["expected"], "event MCP normalization")
        return
    if operation == "mapping":
        actual = event_map_input(fixture["ingress"], fixture["plan"], fixture["signature_fields"], None)
        _assert_equal(actual, fixture["expected"], "event input mapping")
        return
    if operation == "lifecycle":
        route = fixture["route"]
        source = AxPushEventSource("fixture")
        target = AxEventTarget(route["targetId"], lambda value, _context: {"handled": value["message"]})
        runtime = AxEventRuntime([AxEventRoute(route["id"], route["action"], route["match"], route["targetId"])], {"targets": [target], "sources": [source]})
        runtime.start()
        receipt = source.publish(AxEventEnvelope(**fixture["event"]), identity_scope=fixture["identity_scope"], trust=fixture["trust"])
        run = runtime.get_run(f"run:{route['id']}:{fixture['event']['id']}:1")
        _assert_equal(receipt.accepted, True, "event publish receipt")
        _assert_equal(run.output, fixture["expected_output"], "event automatic dispatch")
        runtime.close()

        cancellation_spec = fixture["cancellation"]
        reason = cancellation_spec["reason"]
        sleep_seconds = cancellation_spec["sleep_ms"] / 1000
        token = AxEventCancellationToken()
        removed_calls = []
        remove = token.subscribe(lambda: removed_calls.append(True))
        remove()
        if not token.cancel(reason) or token.cancel("ignored") or token.reason != reason or removed_calls:
            raise FixtureError("event cancellation one-shot or removable subscription mismatch")

        def check_cancelled_clock(clock, label):
            sleep_token = AxEventCancellationToken(); result = []
            started = time.monotonic()
            worker = threading.Thread(target=lambda: result.append(clock.sleep(sleep_seconds, sleep_token)))
            worker.start()
            if isinstance(clock, AxManualEventClock): clock.wait_for_sleepers()
            else: time.sleep(0.01)
            sleep_token.cancel(reason); worker.join(1)
            elapsed_ms = (time.monotonic() - started) * 1000
            _assert_equal([worker.is_alive(), result, sleep_token.subscription_count], [False, [False], 0], f"{label} cancellation cleanup")
            if elapsed_ms > cancellation_spec["max_elapsed_ms"]: raise FixtureError(f"{label} cancellation was not prompt")

        check_cancelled_clock(AxSystemEventClock(), "system event clock")
        check_cancelled_clock(AxManualEventClock(), "manual event clock")
        success_clock = AxManualEventClock(); success_token = AxEventCancellationToken(); success = []
        worker = threading.Thread(target=lambda: success.append(success_clock.sleep(0.001, success_token)))
        worker.start(); success_clock.wait_for_sleepers(); success_clock.advance(1); worker.join(1)
        _assert_equal([success, success_token.subscription_count], [[True], 0], "manual event clock successful sleep cleanup")

        def envelope(event_id, event_type, data, correlation=None):
            return AxEventEnvelope(event_id, "test://axevent", event_type, data,
                                   correlation=correlation or [])

        retry_calls = [0]
        def retry_invoke(value, _context):
            retry_calls[0] += 1
            if retry_calls[0] == 1: raise RuntimeError("retry once")
            return {"attempt": retry_calls[0]}
        retry_target = AxEventTarget("retry-target", retry_invoke, retrySafety="idempotent")
        retry_clock = AxManualEventClock(1_000)
        retry_runtime = AxEventRuntime(
            [AxEventRoute("retry-route", "wake", {"types": ["event.retry"]}, "retry-target")],
            {"targets": [retry_target], "clock": retry_clock, "retryBackoffMs": 500})
        retry_runtime.start(); retry_runtime.publish(envelope("retry-1", "event.retry", {}))
        retry_run = retry_runtime.get_run("run:retry-route:retry-1:1")
        _assert_equal([retry_run.attempt, retry_run.status, retry_runtime.next_due_at()], [1, "queued", 1_500], "event delayed retry")
        retry_clock.advance(500); retry_runtime.run_due()
        _assert_equal([retry_run.attempt, retry_run.status], [2, "succeeded"], "event retry dispatch")

        strict_calls = []
        def strict_invoke(value, _context):
            strict_calls.append(value["name"])
            if value["name"] == "first" and strict_calls.count("first") == 1:
                raise RuntimeError("retry first")
            return value
        strict_clock = AxManualEventClock(1_000)
        strict_target = AxEventTarget("strict-target", strict_invoke, retrySafety="idempotent")
        strict_runtime = AxEventRuntime(
            [AxEventRoute("strict-route", "wake", {"types": ["event.strict"]}, "strict-target")],
            {"targets": [strict_target], "clock": strict_clock, "retryBackoffMs": 500})
        strict_runtime.start(); strict_runtime.publish(envelope("strict-1", "event.strict", {"name": "first"})); strict_runtime.publish(envelope("strict-2", "event.strict", {"name": "second"}))
        _assert_equal(strict_calls, ["first"], "event strict ordering while retry waits")
        strict_clock.advance(500); strict_runtime.run_due()
        _assert_equal(strict_calls, ["first", "first", "second"], "event strict retry release ordering")

        debounce_clock = AxManualEventClock(2_000); debounce_values = []
        debounce_target = AxEventTarget("debounce-target", lambda value, _context: debounce_values.append(value) or value)
        debounce_runtime = AxEventRuntime(
            [AxEventRoute("debounce-route", "wake", {"types": ["event.debounce"]}, "debounce-target", debounceMs=250)],
            {"targets": [debounce_target], "clock": debounce_clock})
        debounce_runtime.start(); debounce_runtime.publish(envelope("debounce-1", "event.debounce", {"revision": 1})); debounce_runtime.publish(envelope("debounce-2", "event.debounce", {"revision": 2}))
        _assert_equal([debounce_values, debounce_runtime.next_due_at()], [[], 2_250], "event debounce scheduling")
        debounce_clock.advance(250); debounce_runtime.run_due()
        _assert_equal(debounce_values, [{"revision": 2}], "event latest-value coalescing")

        capacity_clock = AxManualEventClock(3_000)
        capacity_runtime = AxEventRuntime(
            [AxEventRoute("capacity-route", "wake", {"types": ["event.capacity"]}, "debounce-target", debounceMs=1_000, instanceKey=event_path.data("key"))],
            {"targets": [debounce_target], "clock": capacity_clock, "maxPending": 1, "publishTimeoutMs": 100})
        capacity_runtime.start(); capacity_runtime.publish(envelope("capacity-1", "event.capacity", {"key": "one"}))
        capacity_errors = []
        worker = threading.Thread(target=lambda: _capture_error(capacity_errors, lambda: capacity_runtime.publish(envelope("capacity-2", "event.capacity", {"key": "two"}))))
        worker.start(); capacity_clock.wait_for_sleepers(); capacity_clock.advance(100); worker.join(1)
        _assert_equal([len(capacity_errors), "Backpressure" in str(capacity_errors[0])], [1, True], "event queue backpressure")

        state = [0]
        state_target = AxEventTarget(
            "state-target", lambda _value, _context: state.__setitem__(0, state[0] + 1) or {"state": state[0]},
            retrySafety="idempotent", captureState=lambda: state[0], restoreState=lambda value: state.__setitem__(0, value))
        state_runtime = AxEventRuntime(
            [AxEventRoute("state-route", "wake", {"types": ["event.state"]}, "state-target")],
            {"targets": [state_target]})
        state_runtime.start(); state_runtime.publish(envelope("state-1", "event.state", {})); state[0] = 0
        state_runtime.publish(envelope("state-2", "event.state", {}))
        _assert_equal(state_runtime.get_run("run:state-route:state-2:2").output, {"state": 2}, "event state restore")

        cancel_target = AxEventTarget(
            "cancel-target",
            lambda _value, context: context["cancellation"].cancel("fixture") or {"should": "not persist"})
        cancel_runtime = AxEventRuntime(
            [AxEventRoute("cancel-route", "wake", {"types": ["event.cancel"]}, "cancel-target")],
            {"targets": [cancel_target]})
        cancel_runtime.start(); cancel_runtime.publish(envelope("cancel-1", "event.cancel", {}))
        cancel_run = cancel_runtime.get_run("run:cancel-route:cancel-1:1")
        _assert_equal([cancel_run.status, cancel_run.output], ["cancelled", None], "event cooperative cancellation")

        class FixtureSink(AxEventSink):
            id = "fixture-sink"
            def __init__(self): self.calls = 0
            def write(self, output, context):
                self.calls += 1
                if self.calls == 1: raise RuntimeError("sink once")
                if context["run"].output != output: raise RuntimeError("output was not persisted before sink")
        sink = FixtureSink(); model_calls = [0]
        sink_target = AxEventTarget(
            "sink-target", lambda value, _context: model_calls.__setitem__(0, model_calls[0] + 1) or value,
            sinks=[sink], retrySafety="idempotent")
        sink_runtime = AxEventRuntime(
            [AxEventRoute("sink-route", "wake", {"types": ["event.sink"]}, "sink-target")],
            {"targets": [sink_target]})
        sink_runtime.start(); sink_runtime.publish(envelope("sink-1", "event.sink", {"ok": True}))
        sink_dead = sink_runtime.list_dead_letters()[0]; sink_runtime.redrive(sink_dead.id)
        _assert_equal([model_calls[0], sink.calls, len(sink_runtime.list_dead_letters())], [1, 2, 0], "event sink-only redrive")

        continuation_calls = [0]
        continuation_target = AxEventTarget(
            "continuation-target",
            lambda value, _context: continuation_calls.__setitem__(0, continuation_calls[0] + 1) or value,
            waitFor=[{"kind": "job", "value": "job"}])
        continuation_runtime = AxEventRuntime([
            AxEventRoute("continuation-wake", "wake", {"types": ["event.continuation.start"]}, "continuation-target"),
            AxEventRoute("continuation-resume", "resume", {"types": ["event.continuation.done"]}, None),
        ], {"targets": [continuation_target]})
        continuation_runtime.start()
        continuation_runtime.publish(envelope("continuation-1", "event.continuation.start", {"job": "job-1"}), identity_scope="tenant:test", trust="authenticated")
        continuation_runtime.publish(envelope("continuation-2", "event.continuation.done", {"job": "job-1"}, [{"kind": "job", "value": "job-1"}]), identity_scope="tenant:test", trust="authenticated")
        _assert_equal(continuation_calls[0], 2, "event continuation resume")

        mcp_transport = AxMCPScriptedTransport([{"method": "initialize", "result": {"protocolVersion": "2025-11-25", "capabilities": {"resources": {"subscribe": True}}}}]); mcp_client = AxMCPClient(mcp_transport, {"namespace": "inventory"})
        lifecycle_calls = [0]; mcp_client.add_lifecycle_listener(lambda _state: lifecycle_calls.__setitem__(0, lifecycle_calls[0] + 1))
        mcp_calls = [0]
        mcp_target = AxEventTarget("mcp-target", lambda value, _context: mcp_calls.__setitem__(0, mcp_calls[0] + 1) or value)
        mcp_source = AxMCPEventSource(mcp_client, "inventory", identity_scope="tenant:test", trust="authenticated", subscriptions=["demo://inventory"])
        mcp_runtime = AxEventRuntime([AxEventRoute("mcp-wake", "wake", {"types": ["mcp.resource.updated"]}, "mcp-target", True)], {"targets": [mcp_target], "sources": [mcp_source]})
        mcp_runtime.start(); mcp_transport.emit({"jsonrpc": "2.0", "method": "notifications/resources/updated", "params": {"uri": "demo://inventory"}})
        mcp_client.emit_lifecycle("reconnected"); mcp_runtime.close(); mcp_transport.emit({"jsonrpc": "2.0", "method": "notifications/resources/updated", "params": {"uri": "demo://inventory"}})
        subscribe_calls = sum(1 for request in mcp_transport.requests if request.get("method") == "resources/subscribe")
        _assert_equal([mcp_calls[0], lifecycle_calls[0], subscribe_calls], [1, 1, 2], "MCP listener composition and resubscription")
        ownership = mcp_resource_subscription_ownership([], "source-a", "acquire")
        ownership = mcp_resource_subscription_ownership(ownership["owners"], "source-b", "acquire")
        ownership = mcp_resource_subscription_ownership(ownership["owners"], "source-a", "release")
        _assert_equal(ownership, {"owners": ["source-b"], "wireAction": "none", "changed": True}, "MCP subscription ownership transition")
        selection_resources = [{"uri": "demo://b"}, {"uri": "demo://a"}, {"uri": "demo://b"}, {"uri": ""}]
        _assert_equal([mcp_resource_subscription_selection(selection_resources, "all", []), mcp_resource_subscription_selection([], "explicit", ["demo://x", "demo://y", "demo://x"]), mcp_resource_subscription_selection([selection_resources[1]], "selector", [])], [["demo://b", "demo://a"], ["demo://x", "demo://y"], ["demo://a"]], "MCP subscription selection modes")

        mapped_inputs = []
        mapped_target = (event_target("mapped-target").signature(s("url:string, revision:number -> ok:boolean"))
            .invoke(lambda value, _context: mapped_inputs.append(value) or value)
            .wake_input(lambda input: input.field("url", event_path.data("uri")).field("revision", event_path.data("revision"))).build())
        mapped_route = (event_route("mapped-route").types("event.mapped").instance_key(event_path.data("uri")).wake(mapped_target).build())
        mapped_runtime = AxEventRuntime([mapped_route], {"targets": [mapped_target]}); mapped_runtime.start()
        mapped_runtime.publish(envelope("mapped-1", "event.mapped", {"uri": "demo://one", "revision": 2}))
        mapped_runtime.publish(envelope("mapped-2", "event.mapped", {"uri": "demo://two", "revision": "bad"}))
        _assert_equal([mapped_inputs, len(mapped_runtime.list_dead_letters())], [[{"url": "demo://one", "revision": 2}], 1], "signature-aware event mapping")

        callback_inputs = []
        callback_target = AxEventTarget(
            "callback-target", lambda value, _context: callback_inputs.append(value) or value,
            mapInput=lambda event, _continuation: {"url": event.data["uri"], "secret": "drop-me"},
            signature=s("url:string -> ok:boolean"))
        callback_runtime = AxEventRuntime(
            [AxEventRoute("callback-route", "wake", {"types": ["event.callback"]}, "callback-target")],
            {"targets": [callback_target]})
        callback_runtime.start(); callback_runtime.publish(envelope("callback-1", "event.callback", {"uri": "demo://callback"}))
        _assert_equal(callback_inputs, [{"url": "demo://callback"}], "event callback signature normalization")
        return
    raise FixtureError(f"unsupported event operation {operation!r}")


def _run_signature_error(fixture):
    try:
        _build_signature(fixture)
    except Exception as exc:
        expected_category = fixture.get("expected_error_category")
        if expected_category and _error_category(exc) != expected_category:
            raise FixtureError(f"expected error category {expected_category!r}, got {_error_category(exc)!r}")
        expected = fixture.get("expected_error_contains")
        if expected and expected not in str(exc):
            raise FixtureError(f"expected error containing {expected!r}, got {exc!r}")
        return
    raise FixtureError("expected signature construction to fail")


def _run_signature(fixture):
    sig = _build_signature(fixture)
    _assert_equal(_signature_payload(sig), fixture["expected_signature"], "signature")
    if "expected_to_string" in fixture:
        rendered = str(sig)
        _assert_equal(rendered, fixture["expected_to_string"], "signature toString")
        _assert_equal(_signature_payload(s(rendered)), fixture["expected_signature"], "signature round-trip")


def _run_json_schema(fixture):
    sig = _build_signature(fixture)
    target = fixture.get("target", "outputs")
    fields = sig.get_input_fields() if target == "inputs" else sig.get_output_fields()
    schema = to_json_schema(fields, fixture.get("schema_title", "Schema"), fixture.get("schema_options") or {})
    _assert_equal(schema, fixture["expected_schema"], "json schema")


def _run_prompt(fixture):
    sig = _build_signature(fixture)
    tools, _ = _build_tools(fixture.get("tools") or [])
    options = fixture.get("options") or {}
    prompt = AxPromptTemplate(
        sig,
        functions=tools,
        custom_template=fixture.get("custom_template") or options.get("custom_template") or options.get("customTemplate"),
        structured_output_function_name=fixture.get("structured_output_function_name") or options.get("structured_output_function_name") or options.get("structuredOutputFunctionName"),
        include_optional_input_fields_in_system_prompt=bool(options.get("includeOptionalInputFieldsInSystemPrompt", options.get("include_optional_input_fields_in_system_prompt", False))),
    )
    if fixture.get("instruction"):
        prompt.set_instruction(fixture["instruction"])
    messages = prompt.render(fixture.get("input") or fixture.get("values") or {})
    for item in fixture.get("expected_prompt_contains") or []:
        if item not in json.dumps(messages, sort_keys=True):
            raise FixtureError(f"prompt missing {item!r}: {messages!r}")
    if "expected_messages" in fixture:
        _assert_equal(messages, fixture["expected_messages"], "messages")


def _run_template(fixture):
    rendered = render_template_content(
        fixture["template"],
        fixture.get("vars") or {},
        fixture.get("context", "fixture-template"),
    )
    _assert_equal(rendered, fixture.get("expected_output", ""), "template output")


def _run_template_error(fixture):
    try:
        if fixture.get("operation") == "validate":
            result = validate_prompt_template_syntax(
                fixture["template"],
                fixture.get("context", "fixture-template"),
                fixture.get("required_variables") or [],
            )
            if result is not True:
                raise ValueError(result)
        else:
            render_template_content(
                fixture["template"],
                fixture.get("vars") or {},
                fixture.get("context", "fixture-template"),
            )
    except Exception as exc:
        expected = fixture.get("expected_error_contains")
        if expected and expected not in str(exc):
            raise FixtureError(f"expected error containing {expected!r}, got {exc!r}")
        return
    raise FixtureError("expected template operation to fail")


def _run_template_validate(fixture):
    result = validate_prompt_template_syntax(
        fixture["template"],
        fixture.get("context", "fixture-template"),
        fixture.get("required_variables") or [],
    )
    _assert_equal(result, fixture.get("expected_result", True), "template validation")


def _run_stream(fixture):
    if "text_signature" in fixture:
        fields = AxSignature.create(fixture["text_signature"]).get_output_fields()
        content = ""
        for chunk in fixture["stream_events"]:
            content += chunk
            _parse_text_output_fields_impl(content, fields, False)
        output = _parse_text_output_fields_impl(content, fields, True)
        validate_output(fields, output)
        _assert_equal(output, fixture["expected_text_output"], "text streaming extraction")
    if fixture.get("structured_states"):
        for route_case in fixture.get("route_cases") or []:
            _assert_equal(
                stream_extraction_route(bool(route_case.get("has_complex_fields"))),
                route_case["expected"],
                "stream extraction route",
            )
        previous = {}
        emitted_items = []
        tracked_field = fixture.get("tracked_array_field")
        for state in fixture["structured_states"]:
            result = stream_structured_delta(
                fixture.get("field_specs") or [],
                state.get("parsed_values") or {},
                previous,
                bool(state.get("partial_array_incomplete")),
            )
            _assert_equal(result.get("delta") or {}, state["expected_delta"], "structured delta")
            _assert_equal(
                result.get("full_values") or {},
                state["expected_full_values"],
                "structured full values",
            )
            if tracked_field:
                emitted_items.extend((result.get("delta") or {}).get(tracked_field) or [])
            previous = {**previous, **(result.get("full_values") or {})}
        _assert_equal(previous, fixture["expected_final_values"], "structured final values")
        _assert_equal(
            emitted_items,
            fixture.get("expected_emitted_items") or [],
            "structured emitted items",
        )
    chunks = []
    try:
        for event in fixture.get("stream_events") or []:
            chunks.append(event)
            content = fold_stream(chunks)
            for assertion in fixture.get("streaming_assertions") or []:
                needle = assertion.get("not_contains", assertion.get("notContains"))
                if needle is not None and str(needle) in str(content):
                    raise RuntimeError(assertion.get("message") or "streaming assertion failed")
    except Exception as exc:
        if "expected_error_contains" not in fixture:
            raise
        _assert_expected_error(exc, fixture)
        return
    if "expected_error_contains" in fixture:
        raise FixtureError("expected stream assertion to fail")
    _assert_equal(fold_stream(chunks), fixture.get("expected_folded", ""), "stream fold")


def _run_validate_value(fixture):
    field = _field_for_validation(fixture)
    try:
        validate_value(field, fixture.get("value"))
    except Exception as exc:
        if "expected_error_contains" not in fixture:
            raise
        _assert_expected_error(exc, fixture)
        return
    if "expected_error_contains" in fixture:
        raise FixtureError("expected validate_value to fail")


def _run_validate_output(fixture):
    sig = _build_signature(fixture)
    values = copy.deepcopy(fixture.get("values") or {})
    try:
        result = validate_output(sig.get_output_fields(), values)
    except Exception as exc:
        if "expected_error_contains" not in fixture:
            raise
        _assert_expected_error(exc, fixture)
        return
    if "expected_error_contains" in fixture:
        raise FixtureError("expected validate_output to fail")
    _assert_equal(result, fixture.get("expected_values", values), "validated output")


def _run_date_field_value(fixture):
    """TS validateAndParseFieldValue on date-typed fields with parse_dates
    on: each case's {has, value}, or its exact error message."""
    for index, case in enumerate(fixture.get("cases") or []):
        field = dict(case["field"])
        field["parse_dates"] = bool(fixture.get("parse_dates"))
        label = f"case {index} {case['text'][:80]!r}"
        try:
            parsed = _stream_field_value_impl(field, case["text"])
        except Exception as exc:
            if "expected_error" not in case:
                raise FixtureError(f"{label}: unexpected error {exc}") from exc
            _assert_equal(str(exc), case["expected_error"], f"{label} error")
            continue
        if "expected_error" in case:
            raise FixtureError(f"{label}: expected error {case['expected_error']!r}, got {parsed!r}")
        actual = {"has": bool(parsed.get("has"))}
        if actual["has"]:
            actual["value"] = parsed.get("value")
        _assert_equal(actual, case["expected"], label)


def _native_date_values(value):
    """Fixture date markers as Python values: {"$date": iso} is an aware
    datetime, {"$date_only": "YYYY-MM-DD"} a date."""
    import datetime as _datetime

    if isinstance(value, list):
        return [_native_date_values(item) for item in value]
    if isinstance(value, dict):
        if isinstance(value.get("$date"), str):
            return _datetime.datetime.fromisoformat(value["$date"].replace("Z", "+00:00"))
        if isinstance(value.get("$date_only"), str):
            return _datetime.date.fromisoformat(value["$date_only"])
        return {key: _native_date_values(item) for key, item in value.items()}
    return value


def _run_date_input(fixture):
    """Native date inputs and range objects pass input validation and render
    in the user prompt as TS renders Dates."""
    sig = _build_signature(fixture)
    for index, case in enumerate(fixture.get("cases") or []):
        values = _native_date_values(case["values"])
        label = f"case {index}"
        validate_fields(sig.input_fields, values, "input")
        messages = AxPromptTemplate(sig).render(values)
        _assert_equal(messages[-1]["content"], case["expected_user_content"], label)


def _run_json_stringify(fixture):
    """Each case's input text, parsed in key order, comes out of every
    module's json.stringify as TS's JSON.stringify writes it: array-index keys
    first in numeric order, then the rest in insertion order; null as null."""
    modules = {name: importlib.import_module(f".{name}", __package__) for name in ("agent", "ai", "gen", "mcp")}
    for index, case in enumerate(fixture.get("cases") or []):
        for name, module in modules.items():
            actual = module._core_json_stringify(json.loads(case["input"]))
            if actual != case["json"]:
                raise FixtureError(f"{name} json.stringify case {index}: expected {case['json']!r}, got {actual!r}")


def _run_number_format(fixture):
    """String(x) and JSON.stringify(x) for numbers parsed from text with float(),
    which also reaches NaN, the infinities and -0. String(x) is string.str and
    string.format's "{}" (the streaming extractor's number text) in each module;
    the JSON form must come out of every encoder: the wire body, each module's
    json.stringify, json.stable_stringify and json.pretty, and AxGen's value
    text."""
    # The package re-exports functions named ai, agent and flow, so load the
    # modules themselves.
    modules = {name: importlib.import_module(f".{name}", __package__) for name in ("agent", "ai", "flow", "gen", "mcp", "prompt", "schema", "signature")}
    for case in fixture.get("cases") or []:
        number = float(case["input"])
        listed = f"[{case['json']}]"
        checks = [("wire JSON", _wire_json_body([number]).decode("utf-8"), listed)]
        for name in ("ai", "flow", "gen"):
            checks.append((f"{name} string.str", modules[name]._core_string_str(number), case["string"]))
        for name in ("agent", "ai", "gen", "mcp", "prompt", "schema", "signature"):
            checks.append((f"{name} string.format", modules[name]._core_string_format("{}", number), case["string"]))
        for name in ("ai", "gen", "agent", "mcp"):
            checks.append((f"{name} json.stringify", modules[name]._core_json_stringify([number]), listed))
        for name in ("flow", "agent"):
            checks.append((f"{name} json.stable_stringify", modules[name]._core_json_stable_stringify([number]), listed))
        for name in ("prompt", "agent"):
            checks.append((f"{name} json.pretty", modules[name]._core_json_pretty([number]), f"[\n  {case['json']}\n]"))
        checks.append(("axgen value text", modules["gen"]._core_axgen_value_text([number]), listed))
        for label, actual, expected in checks:
            if actual != expected:
                raise FixtureError(f"{label} of {case['input']}: expected {expected!r}, got {actual!r}")


def _run_string_format(fixture):
    """string.format and string.str as JavaScript writes the text, in every
    module that has them."""
    modules = {name: importlib.import_module(f".{name}", __package__) for name in ("agent", "ai", "flow", "gen", "mcp", "prompt", "schema", "signature")}
    for case in fixture.get("format_cases") or []:
        for name in ("agent", "ai", "gen", "mcp", "prompt", "schema", "signature"):
            actual = modules[name]._core_string_format(case["template"], *case["input"])
            if actual != case["expected"]:
                raise FixtureError(f"{name} string.format of {case['template']!r}: expected {case['expected']!r}, got {actual!r}")
    for case in fixture.get("str_cases") or []:
        for name in ("ai", "flow", "gen"):
            actual = modules[name]._core_string_str(case["input"])
            if actual != case["expected"]:
                raise FixtureError(f"{name} string.str of {case['input']!r}: expected {case['expected']!r}, got {actual!r}")


def _run_strip_internal(fixture):
    sig = _build_signature(fixture)
    result = strip_internal(sig.get_output_fields(), fixture.get("values") or {})
    _assert_equal(result, fixture["expected_output"], "strip internal")


def _fixture_turn_recorder(fixture, options):
    """Ask for turn records when the fixture pins them or the callback's error."""
    records = []
    if "expected_turn_records" not in fixture and "turn_record_error" not in fixture:
        return options, records
    def _record_turn(record):
        if "turn_record_error" in fixture:
            raise RuntimeError(fixture["turn_record_error"])
        records.append(record)
    options = dict(options or {})
    options["on_turn_record"] = _record_turn
    return options, records


def _assert_turn_fixture(fixture, client, records, program=None):
    """The stage identity on each chat call, the turn records, the reply contract."""
    if "expected_chat_stage_identities" in fixture:
        identities = []
        for options in client.chat_options:
            options = options or {}
            identities.append(options.get("stageIdentity", options.get("stage_identity")))
        _assert_equal(identities, fixture["expected_chat_stage_identities"], "chat stage identities")
    if "expected_turn_records" in fixture:
        _assert_equal(records, fixture["expected_turn_records"], "turn records")
    if "expected_reply_contract" in fixture:
        _assert_equal(program.get_reply_contract(), fixture["expected_reply_contract"], "reply contract")


def _run_forward(fixture):
    sig = _build_signature(fixture)
    tools, tool_calls = _build_tools(fixture.get("tools") or [])
    options = {"functions": tools, **(fixture.get("options") or {})}
    client = ConformanceScriptedAI(fixture.get("responses") or [], fixture.get("stream_events") or [], fixture.get("transcribe_responses") or [], fixture.get("features"), speak_responses=fixture.get("speak_responses"), native_session=fixture.get("native_session"), **_scripted_client_kwargs(fixture.get("client")))
    control_events = []
    if fixture.get("constructor_control"):
        # The run control is a constructor default, not a call option.
        control_events = _attach_fixture_control(fixture, client, options)
    constructor_token = _fixture_cancellation(fixture.get("constructor_cancellation"))
    if constructor_token is not None:
        # The program's cancellation, the default for every forward.
        options["cancellation"] = constructor_token
    gen = ax(sig, options)
    if "examples" in fixture:
        gen.set_examples(fixture.get("examples") or [])
    if "demos" in fixture:
        gen.set_demos(fixture.get("demos") or [])
    for assertion in fixture.get("assertions") or []:
        gen.add_assert(assertion)
    for assertion in fixture.get("streaming_assertions") or []:
        gen.add_streaming_assert(assertion)
    _add_fixture_transforms(gen, fixture)
    processor_calls = []
    for spec in fixture.get("feedback_processors") or []:
        gen.add_field_processor(spec["field"], _fixture_processor(spec, processor_calls))
    if "stop_functions" in fixture or "stopFunctions" in fixture:
        gen.set_stop_functions(fixture.get("stop_functions") or fixture.get("stopFunctions") or [])
    if "result_picker_index" in fixture:
        def pick_result(samples):
            if "expected_picker_samples" in fixture:
                _assert_equal(samples, fixture["expected_picker_samples"], "result picker samples")
            return fixture["result_picker_index"]
        gen.set_result_picker(pick_result)
    if "function_result_formatter" in fixture:
        # The program's formatter.
        gen.set_function_result_formatter(_fixture_function_result_formatter(fixture["function_result_formatter"]))
    forward_options = fixture.get("forward_options")
    if "call_function_result_formatter" in fixture:
        # The forward call's formatter.
        forward_options = dict(forward_options or {})
        forward_options["function_result_formatter"] = _fixture_function_result_formatter(fixture["call_function_result_formatter"])
    if fixture.get("control"):
        forward_options = dict(forward_options or {})
        control_events = _attach_fixture_control(fixture, client, forward_options)
    call_token = _fixture_cancellation(fixture.get("call_cancellation"))
    if call_token is not None:
        forward_options = {**(forward_options or {}), "cancellation": call_token}
    forward_options, turn_records = _fixture_turn_recorder(fixture, forward_options)
    # The process-wide formatter, restored after the forward.
    previous_global_formatter = _snapshot_global_function_result_formatter()
    if "global_function_result_formatter" in fixture:
        set_function_result_formatter(_fixture_function_result_formatter(fixture["global_function_result_formatter"]))
    try:
        output = gen.forward(client, fixture.get("input") or {}, forward_options)
    except Exception as exc:
        expected = fixture.get("expected_error_contains")
        if expected and expected in str(exc):
            _assert_error_cause(fixture, exc)
            _assert_request_roles(fixture, client)
            if "expected_request_count" in fixture and len(client.requests) != fixture["expected_request_count"]:
                raise FixtureError(f"expected {fixture['expected_request_count']} requests, got {len(client.requests)}")
            if "expected_tool_calls" in fixture:
                _assert_equal(tool_calls, fixture["expected_tool_calls"], "tool calls")
            _assert_speak_requests(fixture, client)
            _assert_session_log(fixture, client)
            return
        raise
    finally:
        set_function_result_formatter(previous_global_formatter)
    if "expected_error_contains" in fixture:
        raise FixtureError("expected forward to fail")
    _assert_session_log(fixture, client)
    _assert_last_request_tail(fixture, client)
    _assert_speak_requests(fixture, client)
    if "expected_processor_calls" in fixture:
        _assert_equal(processor_calls, fixture["expected_processor_calls"], "field processor calls")
    if "expected_output" in fixture:
        _assert_equal(output, fixture["expected_output"], "forward output")
    _assert_turn_fixture(fixture, client, turn_records, gen)
    if "expected_control_events" in fixture:
        _assert_equal(control_events, fixture["expected_control_events"], "run control events")
    _assert_request_roles(fixture, client)
    if "expected_request_count" in fixture and len(client.requests) != fixture["expected_request_count"]:
        raise FixtureError(f"expected {fixture['expected_request_count']} requests, got {len(client.requests)}")
    if fixture.get("expect_chat_path", True) and client.chat_calls == 0:
        raise FixtureError("expected AxGen to use AxAIService.chat()")
    if "expected_request" in fixture:
        if not client.requests:
            raise FixtureError("fixture expected a request but none were sent")
        _assert_subset(client.requests[0], fixture["expected_request"], "request")
    if "expected_chat_options_subset" in fixture:
        if not client.chat_options:
            raise FixtureError("fixture expected chat options but none were recorded")
        _assert_subset(client.chat_options[0], fixture["expected_chat_options_subset"], "chat options")
    if "expected_request_contains" in fixture:
        request_text = json.dumps(client.requests, sort_keys=True)
        for item in fixture.get("expected_request_contains") or []:
            if str(item) not in request_text:
                raise FixtureError(f"request missing {item!r}: {request_text}")
    if "expected_request_not_contains" in fixture:
        request_text = json.dumps(client.requests, sort_keys=True)
        for item in fixture.get("expected_request_not_contains") or []:
            if str(item) in request_text:
                raise FixtureError(f"request unexpectedly contains {item!r}: {request_text}")
    for check in fixture.get("expected_step_requests") or []:
        index = int(check.get("index", 0))
        if index >= len(client.requests):
            raise FixtureError(f"missing request index {index}")
        request = client.requests[index]
        if "request" in check:
            _assert_subset(request, check["request"], f"request {index}")
        if "function_names" in check:
            names = [spec.get("name") for spec in request.get("functions") or []]
            _assert_equal(names, check["function_names"], f"request {index} function names")
    if "expected_tool_calls" in fixture:
        _assert_equal(tool_calls, fixture["expected_tool_calls"], "tool calls")
    if "expected_tool_extras" in fixture:
        _assert_equal(tool_calls.extras, fixture["expected_tool_extras"], "tool extras")
    if "expected_trace" in fixture:
        traces = gen.get_traces()
        if not traces:
            raise FixtureError("expected trace but none was recorded")
        _assert_subset(traces[-1], fixture["expected_trace"], "trace")
    if "expected_memory_history" in fixture:
        _assert_subset(gen.get_memory().history(), fixture["expected_memory_history"], "memory history")
    if "expected_memory_history_count" in fixture and len(gen.get_memory().history()) != fixture["expected_memory_history_count"]:
        raise FixtureError(f"expected memory history count {fixture['expected_memory_history_count']}, got {len(gen.get_memory().history())}")
    if "expected_memory_history_subset" in fixture:
        _assert_list_subset(gen.get_memory().history(), fixture["expected_memory_history_subset"], "memory history")
    # The memory's tool results, in order: result_text is the text the model
    # got, and result holds the same text.
    for memory_key, entry_key in (("expected_memory_function_results", "result_text"), ("expected_memory_function_stored_results", "result")):
        if memory_key in fixture:
            memory_values = [
                entry.get(entry_key)
                for item in gen.get_memory().history()
                if isinstance(item, dict) and item.get("role") == "function"
                for entry in (item.get("results") or [])
                if isinstance(entry, dict)
            ]
            _assert_equal(memory_values, fixture[memory_key], memory_key)
    if "expected_chat_log" in fixture:
        _assert_subset(gen.get_chat_log(), fixture["expected_chat_log"], "chat log")
    if "expected_chat_log_subset" in fixture:
        _assert_list_subset(gen.get_chat_log(), fixture["expected_chat_log_subset"], "chat log")
    if "expected_function_traces" in fixture:
        _assert_subset(gen.get_function_call_traces(), fixture["expected_function_traces"], "function call traces")
    if "expected_function_traces_subset" in fixture:
        _assert_list_subset(gen.get_function_call_traces(), fixture["expected_function_traces_subset"], "function call traces")
    if "expected_chat_prompt" in fixture:
        if not client.requests:
            raise FixtureError("fixture expected a request but none were sent")
        _assert_equal(client.requests[0].get("chat_prompt"), fixture["expected_chat_prompt"], "chat prompt")
    if "expected_chat_prompt_contains" in fixture:
        if not client.requests:
            raise FixtureError("fixture expected a request but none were sent")
        prompt_text = json.dumps(client.requests[0].get("chat_prompt"), sort_keys=True)
        for item in fixture.get("expected_chat_prompt_contains") or []:
            if str(item) not in prompt_text:
                raise FixtureError(f"chat prompt missing {item!r}: {prompt_text}")


def _add_fixture_transforms(gen, fixture):
    # Both fixture spellings describe local transforms. Feedback fixtures
    # use feedback_processors and exercise add_field_processor's default.
    for spec in fixture.get("field_transforms") or []:
        gen.add_field_transform(spec.get("field"), spec.get("processor", spec.get("op")))
    for spec in fixture.get("field_processors") or fixture.get("fieldProcessors") or []:
        gen.add_field_transform(spec.get("field"), spec.get("processor", spec.get("op")))


def _fixture_processor(spec, calls):
    # A fixture field processor records each call and returns `returns`, or
    # the value itself with `echo`; `when_done` waits for the final value,
    # `times` limits how many results it returns, and `throws` raises.
    returned = [0]

    def processor(value, context=None):
        done = bool((context or {}).get("done"))
        calls.append({"field": spec["field"], "value": copy.deepcopy(value), "done": done})
        if spec.get("throws") is not None:
            raise RuntimeError(spec["throws"])
        if spec.get("when_done") and not done:
            return None
        if spec.get("times") is not None and returned[0] >= spec["times"]:
            return None
        result = copy.deepcopy(value) if spec.get("echo") else copy.deepcopy(spec.get("returns"))
        if result is not None:
            returned[0] += 1
        return result

    return processor


def _assert_last_request_tail(fixture, client):
    # Compare the requested fields of the last messages, including tool IDs,
    # result text and error flags when the fixture pins a tool batch.
    expected = fixture.get("expected_last_request_tail")
    if expected is None:
        return
    prompt = (client.requests[-1] if client.requests else {}).get("chat_prompt") or []
    tail = [{key: message.get(key, False if key == "is_error" else None)
             for key in fields} for message, fields in zip(prompt[-len(expected):], expected)]
    _assert_equal(tail, expected, "last request tail")


def _attach_fixture_control(fixture, client, run_options):
    # A fixture's run control goes into run_options. Its lifecycle events are
    # recorded, and with control_steer every event is, and the scripted
    # client queues the steer while that request is in flight.
    from .session import run_control
    events = []
    control = run_control()
    steer = fixture.get("control_steer")
    lifecycle = ("started", "completed", "failed", "aborted")
    control.on_event(lambda event: events.append({"path": event.get("path"), "type": event.get("type")})
        if steer or event.get("type") in lifecycle else None)
    if steer:
        def on_request(number):
            if number == steer.get("during_request"):
                control.steer(steer.get("text") or "")
        client.on_request = on_request
    run_options["control"] = control
    return events


def _assert_request_roles(fixture, client):
    # The message roles of every request, in order.
    expected = fixture.get("expected_request_roles")
    if expected is None:
        return
    roles = [[message.get("role") for message in request.get("chat_prompt") or []] for request in client.requests]
    _assert_equal(roles, expected, "request roles")


def _assert_error_cause(fixture, exc):
    from .gen import AxGenerateError
    if fixture.get("expected_generate_error") and not isinstance(exc, AxGenerateError):
        raise FixtureError(f"expected AxGenerateError, got {type(exc).__name__}")

    # "Generate failed: ..." keeps the failure it wraps as its cause.
    expected = fixture.get("expected_error_cause_contains")
    if expected is None:
        return
    cause = exc.__cause__
    if cause is None or expected not in str(cause):
        raise FixtureError(f"expected an error cause containing {expected!r}, got {cause!r}")


def _run_cache_sequence(fixture):
    # Several forward / streaming_forward calls on one AxGen with one
    # in-memory cache: each call's output, deltas and requests, and every
    # cache read and write.
    from .session import run_control
    store = {}
    reads = []
    writes = []

    def caching_function(key, value=None):
        if value is not None:
            if fixture.get("cache_write_error"):
                raise RuntimeError(fixture["cache_write_error"])
            writes.append(copy.deepcopy(value))
            store[key] = copy.deepcopy(value)
            return None
        reads.append(key)
        if fixture.get("cache_read_error"):
            raise RuntimeError(fixture["cache_read_error"])
        hit = store.get(key)
        return copy.deepcopy(hit) if hit is not None else None

    cache_in = fixture.get("cache_in", "call")
    options = dict(fixture.get("options") or {})
    if cache_in == "constructor":
        options["caching_function"] = caching_function
    if fixture.get("constructor_control"):
        options["control"] = run_control()
    gen = ax(_build_signature(fixture), options)
    if "result_picker_index" in fixture:
        gen.set_result_picker(lambda samples: fixture["result_picker_index"])
    client = ConformanceScriptedAI(fixture.get("responses") or [], [], [], fixture.get("features"), speak_responses=fixture.get("speak_responses"))
    previous_global = _snapshot_global_caching_function()
    if cache_in == "global":
        set_caching_function(caching_function)
    outputs, deltas_per_call, requests, errors = [], [], [], []
    try:
        for call in fixture.get("calls") or []:
            before = len(client.requests)
            call_options = dict(call.get("forward_options") or {})
            if cache_in == "call":
                call_options["caching_function"] = caching_function
            if call.get("control"):
                call_options["control"] = run_control()
            call_input = call.get("input") or {}
            if call.get("reverse_input_keys"):
                call_input = dict(reversed(list(call_input.items())))
            errors.append(None)
            if call.get("kind") == "streaming_forward":
                deltas = []
                outputs.append(gen._streaming_forward_with(client, call_input, call_options, deltas.append))
                deltas_per_call.append(deltas)
            else:
                try:
                    outputs.append(gen.forward(client, call_input, call_options))
                except Exception as exc:  # noqa: BLE001 - compared with expected_errors
                    errors[-1] = str(exc).split("\n")[0]
                    outputs.append(None)
                deltas_per_call.append(None)
            requests.append(len(client.requests) - before)
    finally:
        set_caching_function(previous_global)
    if any(error is not None for error in errors) or "expected_errors" in fixture:
        _assert_equal(errors, fixture.get("expected_errors"), "cache sequence errors")
    _assert_equal(outputs, fixture.get("expected_outputs"), "cache sequence outputs")
    _assert_equal(deltas_per_call, fixture.get("expected_deltas"), "cache sequence deltas")
    _assert_equal(requests, fixture.get("expected_requests"), "cache sequence requests per call")
    if len(client.requests) != fixture.get("expected_request_count"):
        raise FixtureError(f"expected {fixture.get('expected_request_count')} requests, got {len(client.requests)}")
    if len(reads) != fixture.get("expected_cache_gets"):
        raise FixtureError(f"expected {fixture.get('expected_cache_gets')} cache reads, got {len(reads)}")
    _assert_equal(writes, fixture.get("expected_cache_sets"), "cache writes")
    _assert_speak_requests(fixture, client)


def _run_flow_cache_sequence(fixture):
    # Several forward / streaming_forward calls on one AxFlow with one
    # in-memory cache: each call's output, delta and requests, and every read
    # and write of the cache, the flow's own entry and its AxGen nodes'.
    from .session import run_control
    store = {}
    reads = []
    writes = []

    def caching_function(key, value=None):
        if value is not None:
            if fixture.get("cache_write_error"):
                raise RuntimeError(fixture["cache_write_error"])
            writes.append(copy.deepcopy(value))
            store[key] = copy.deepcopy(value)
            return None
        reads.append(key)
        if fixture.get("cache_read_error"):
            raise RuntimeError(fixture["cache_read_error"])
        hit = store.get(key)
        return copy.deepcopy(hit) if hit is not None else None

    cache_in = fixture.get("cache_in", "call")
    fl = _build_flow(fixture)
    node = fl.state["steps"][0].get("program")
    client = ConformanceScriptedAI(fixture.get("responses") or [], [], [])
    previous_global = _snapshot_global_caching_function()
    if cache_in == "global":
        set_caching_function(caching_function)
    outputs, deltas_per_call, requests, errors = [], [], [], []
    try:
        for call in fixture.get("calls") or []:
            if "instruction" in call:
                node.set_instruction(call["instruction"])
            if "examples" in call:
                node.set_examples(call["examples"])
            if "demos" in call:
                node.set_demos(call["demos"])
            before = len(client.requests)
            call_options = {}
            if cache_in == "call":
                call_options["caching_function"] = caching_function
            if call.get("control"):
                call_options["control"] = run_control()
            call_input = call.get("input") or {}
            if call.get("reverse_input_keys"):
                call_input = dict(reversed(list(call_input.items())))
            errors.append(None)
            try:
                if call.get("kind") == "evaluate":
                    result = fl.evaluate_optimization(client, [{"input": call_input}], options={
                        "forward_options": call_options, "phase": call["phase"],
                    })
                    outputs.append(result["rows"][0]["prediction"]["output"])
                    deltas_per_call.append(None)
                elif call.get("kind") == "streaming_forward":
                    deltas = list(fl.streaming_forward(client, call_input, call_options))
                    outputs.append(deltas[-1]["delta"] if deltas else None)
                    deltas_per_call.append(deltas)
                else:
                    outputs.append(fl.forward(client, call_input, call_options))
                    deltas_per_call.append(None)
            except Exception as exc:  # noqa: BLE001 - compared with expected_errors
                errors[-1] = str(exc).split("\n")[0]
                outputs.append(None)
                deltas_per_call.append(None)
            requests.append(len(client.requests) - before)
    finally:
        set_caching_function(previous_global)
    if any(error is not None for error in errors) or "expected_errors" in fixture:
        _assert_equal(errors, fixture.get("expected_errors"), "flow cache sequence errors")
    _assert_equal(outputs, fixture.get("expected_outputs"), "flow cache sequence outputs")
    _assert_equal(deltas_per_call, fixture.get("expected_deltas"), "flow cache sequence deltas")
    _assert_equal(requests, fixture.get("expected_requests"), "flow cache sequence requests per call")
    if len(client.requests) != fixture.get("expected_request_count"):
        raise FixtureError(f"expected {fixture.get('expected_request_count')} requests, got {len(client.requests)}")
    if len(reads) != fixture.get("expected_cache_gets"):
        raise FixtureError(f"expected {fixture.get('expected_cache_gets')} cache reads, got {len(reads)}")
    _assert_equal(writes, fixture.get("expected_cache_sets"), "flow cache writes")
    if "expected_node_chat_log" in fixture:
        _assert_equal(node.get_chat_log(), fixture["expected_node_chat_log"], "retained node chat log")


def _run_streaming_forward(fixture):
    sig = _build_signature(fixture)
    tools, tool_calls = _build_tools(fixture.get("tools") or [])
    options = {"functions": tools, **(fixture.get("options") or {})}
    client = ConformanceScriptedAI(fixture.get("responses") or [], [], [], fixture.get("features"), speak_responses=fixture.get("speak_responses"), native_session=fixture.get("native_session"))
    control_events = []
    if fixture.get("constructor_control"):
        # The run control is a constructor default, not a call option.
        control_events = _attach_fixture_control(fixture, client, options)
    constructor_token = _fixture_cancellation(fixture.get("constructor_cancellation"))
    if constructor_token is not None:
        options["cancellation"] = constructor_token
    gen = ax(sig, options)
    for assertion in fixture.get("assertions") or []:
        gen.add_assert(assertion)
    for assertion in fixture.get("streaming_assertions") or []:
        gen.add_streaming_assert(assertion)
    _add_fixture_transforms(gen, fixture)
    processor_calls = []
    for spec in fixture.get("feedback_processors") or []:
        gen.add_field_processor(spec["field"], _fixture_processor(spec, processor_calls))
    for spec in fixture.get("streaming_processors") or []:
        gen.add_streaming_field_processor(spec["field"], _fixture_processor(spec, processor_calls))
    if "result_picker_index" in fixture:
        gen.set_result_picker(lambda samples: fixture["result_picker_index"])
    if "stop_functions" in fixture:
        gen.set_stop_functions(fixture.get("stop_functions") or [])
    run_options = dict(fixture.get("forward_options") or {})
    if fixture.get("control"):
        control_events = _attach_fixture_control(fixture, client, run_options)
    call_token = _fixture_cancellation(fixture.get("call_cancellation"))
    if call_token is not None:
        run_options["cancellation"] = call_token
    run_options, turn_records = _fixture_turn_recorder(fixture, run_options)
    deltas = []
    stop_after = fixture.get("stop_after_deltas")
    try:
        if stop_after is not None:
            # The consumer stops the public generator after stop_after deltas.
            stream = gen.streaming_forward(client, fixture.get("input") or {}, run_options)
            try:
                for delta in stream:
                    deltas.append(delta)
                    if len(deltas) == stop_after:
                        break
            finally:
                stream.close()
            output = None
        else:
            output = gen._streaming_forward_with(client, fixture.get("input") or {}, run_options, deltas.append)
    except Exception as exc:
        expected = fixture.get("expected_error_contains")
        if not expected or expected not in str(exc):
            raise
        _assert_error_cause(fixture, exc)
        _assert_equal(deltas, fixture.get("expected_deltas") or [], "streaming deltas before the error")
        output = None
    else:
        if "expected_error_contains" in fixture:
            raise FixtureError("expected streaming forward to fail")
        _assert_equal(deltas, fixture.get("expected_deltas") or [], "streaming deltas")
        if stop_after is None:
            _assert_equal(output, fixture.get("expected_output"), "streaming output")
        _assert_turn_fixture(fixture, client, turn_records, gen)
    if "expected_control_events" in fixture:
        _assert_equal(control_events, fixture["expected_control_events"], "run control events")
    _assert_session_log(fixture, client)
    _assert_request_roles(fixture, client)
    if "expected_request_count" in fixture and len(client.requests) != fixture["expected_request_count"]:
        raise FixtureError(f"expected {fixture['expected_request_count']} requests, got {len(client.requests)}")
    _assert_speak_requests(fixture, client)
    if "expected_tool_calls" in fixture:
        _assert_equal(tool_calls, fixture["expected_tool_calls"], "tool calls")
    if "expected_tool_extras" in fixture:
        _assert_equal(tool_calls.extras, fixture["expected_tool_extras"], "tool extras")
    if "expected_processor_calls" in fixture:
        _assert_equal(processor_calls, fixture["expected_processor_calls"], "field processor calls")
    _assert_last_request_tail(fixture, client)
    if "expected_request_contains" in fixture:
        request_text = json.dumps(client.requests, sort_keys=True)
        for item in fixture.get("expected_request_contains") or []:
            if str(item) not in request_text:
                raise FixtureError(f"request missing {item!r}: {request_text}")
    if "expected_chat_prompt" in fixture:
        if not client.requests:
            raise FixtureError("fixture expected a request but none were sent")
        _assert_equal(client.requests[0].get("chat_prompt"), fixture["expected_chat_prompt"], "chat prompt")


def _flow_build_step_from_fixture(step, fixture):
    kind = step.get("kind", "execute")
    name = step.get("name")
    options = copy.deepcopy(step.get("options") or {})
    if kind in ("map", "derive"):
        mapper = _flow_mapper_from_spec(step["mapper"]) if "mapper" in step else _FlowCallable(lambda _state, output=copy.deepcopy(step.get("output") or {}): copy.deepcopy(output))
        return _flow_step(kind, name, mapper, options)
    if kind == "branch":
        predicate_spec = step.get("predicate", options.get("predicate"))
        options["predicate"] = _flow_condition_from_spec(predicate_spec)
        branches = []
        for branch in step.get("branches", options.get("branches") or []):
            branches.append({
                "when": branch.get("when"),
                "steps": [_flow_build_step_from_fixture(child, fixture) for child in branch.get("steps") or []],
            })
        options["branches"] = branches
        return _flow_step("branch", name, None, options)
    if kind == "while" or kind == "feedback":
        condition_spec = step.get("condition", options.get("condition"))
        options["condition"] = _flow_condition_from_spec(condition_spec)
        options["steps"] = [_flow_build_step_from_fixture(child, fixture) for child in step.get("steps", options.get("steps") or [])]
        return _flow_step(kind, name, None, options)
    if kind == "parallel":
        options["steps"] = [_flow_build_step_from_fixture(child, fixture) for child in step.get("steps", [])]
    if kind == "parallel" or kind == "parallelMerge":
        return _flow_step(kind, name, None, options)
    step_options = {**(step.get("forward_options") or {}), **options}
    if step.get("program") == "flow":
        program = _build_flow({
            "flow_options": step.get("flow_options") or {"id": step.get("program_id", f"root.{name}")},
            "steps": step.get("steps") or [],
            "returns": step.get("returns") or {},
            "signature": step.get("signature", fixture.get("signature", "question:string -> answer:string")),
            "_node_control": fixture.get("_node_control"),
        })
    elif step.get("program") == "agent":
        program = agent(step.get("signature", fixture.get("signature", "question:string -> answer:string")), step.get("options") or {})
    else:
        signature = step.get("extended_signature") or step.get("extendedSignature") or step.get("signature", fixture.get("signature", "question:string -> answer:string"))
        if "extensions" in step:
            from .signature import flow_extended_signature
            signature = flow_extended_signature(signature, step["extensions"])
        program_options = {**(step.get("options") or {}), **(step.get("program_options") or {})}
        if step.get("constructor_control"):
            # The node's own run control, a constructor default.
            program_options["control"] = fixture.get("_node_control")
        program = ax(signature, program_options)
    return _flow_step(kind, name, program, step_options)


def _build_flow(fixture):
    fl = flow(fixture.get("flow_options") or {"id": fixture.get("program_id", "root.flow")})
    for step in fixture.get("steps") or []:
        _flow_add_step(fl.state, _flow_build_step_from_fixture(step, fixture))
    if "returns" in fixture:
        fl.returns(fixture.get("returns") or {})
    if "returns_node" in fixture:
        fl.returns_node(fixture["returns_node"])
    if "demos" in fixture:
        fl.set_demos(fixture.get("demos") or {})
    return fl


def _run_program_contract(fixture):
    program = ax(fixture.get("signature", "question:string -> answer:string"), fixture.get("options") or {})
    if fixture.get("program") == "flow":
        program = _build_flow(fixture)
    components = program.get_optimizable_components()
    if "expected_component_ids" in fixture:
        _assert_equal([item.get("id") for item in components], fixture["expected_component_ids"], "program component ids")
    if "expected_components_subset" in fixture:
        _assert_list_subset(components, fixture["expected_components_subset"], "program components")


def _assert_flow_control_events(fixture, control_events, node_events):
    if "expected_control_events" in fixture:
        _assert_equal(control_events, fixture["expected_control_events"], "flow run control events")
    if "expected_node_control_events" in fixture:
        _assert_equal(node_events, fixture["expected_node_control_events"], "node run control events")


def _run_flow(fixture):
    operation = fixture.get("operation")
    if operation in ("decision_checks", "rerank"):
        from .flow import ax_decision_checks, ax_rerank
        client = ConformanceScriptedAI(fixture["responses"], features=fixture.get("client_features"))
        options = fixture.get("decision_options")
        if operation == "decision_checks":
            result = ax_decision_checks(client, fixture["evidence"], fixture["checks"], options)
        else:
            result = ax_rerank(client, fixture["query"], fixture["candidates"], options)
        if operation == "decision_checks":
            _assert_subset(result, fixture["expected_output"], "decision result")
        else:
            _assert_equal(result, fixture["expected_output"], "rerank result")
        _assert_equal(len(client.requests), fixture["expected_request_count"], "decision requests")
        requests = json.dumps(client.requests)
        for forbidden in fixture["private_text"]:
            if forbidden in requests:
                raise FixtureError("private decision data leaked into a model request")
        return
    if fixture.get("operation") == "execution_search":
        agent_spec = fixture.get("agent_execution")
        def create_program(_input):
            return agent(agent_spec["signature"], {
                **agent_spec["options"],
                "runtime": ScriptedCodeRuntime(agent_spec["runtime_script"]),
            }).execution_flow()
        program = create_program(None) if agent_spec else _build_flow(fixture)
        client = ConformanceScriptedAI(fixture["responses"], features=fixture.get("client_features"))
        bindings = dict(fixture["execution_search"])
        if fixture.get("search_features"):
            def features(value):
                question = value["question"]
                return {"length": 1 if question.startswith("short") else 9 if question.startswith("long") else 100}
            bindings["features"] = features
        if "escalation" in bindings:
            bindings["escalation"] = {
                **bindings["escalation"],
                "accept": lambda row: row["output"]["answer"] == "correct",
            }
        if "routing" in bindings:
            bindings["routing"] = {**bindings["routing"], "query": lambda row: row["question"]}
        if "verification" in bindings:
            bindings["verification"] = {
                **bindings["verification"], "evidence": lambda row: json.dumps(row["output"]),
            }
        def price(report):
            fast_path = {"root/fused", "root/first", "root/routing/check"}
            if any(event.get("route") == "candidate" or event.get("path") in fast_path for event in report["events"]):
                return 1
            return 3 if "routing" in bindings else 2
        options = {
            **bindings,
            "metric": lambda row: int(row["output"]["answer"] == "correct"),
            "price": price,
        }
        if agent_spec:
            options["createProgram"] = create_program
        result = optimize(program, {**options, "ai": client})
        _assert_subset(result, fixture["expected_search"], "execution search")
        if "expected_pinned_paths" in fixture:
            logical = program.get_logical_execution_plan(bindings["revision"])
            paths = [op["path"] for op in logical["operations"] if op["pinned"]]
            _assert_equal(paths, fixture["expected_pinned_paths"], "pinned paths")
        if "apply_input" in fixture:
            saved = json.loads(json.dumps(result["plan"]))
            _assert_equal(program.get_logical_execution_plan(options["revision"]), saved["logical"], "logical plan")
            call = {"model": "scripted-chat", "executionPlan": saved, "executionBindings": bindings}
            if agent_spec:
                incoming = fixture["apply_input"]
                if "private teacher" in json.dumps(saved):
                    raise FixtureError("private demonstration leaked into the saved plan")
                for demos in (None, [{"question": "altered", "answer": "different"}]):
                    altered = {**call, "executionBindings": {**bindings, "demos": demos}}
                    try:
                        program.forward(client, incoming, altered)
                    except Exception as error:
                        if "matching private demos" not in str(error):
                            raise
                    else:
                        raise FixtureError("expected private demonstration validation to fail")
                bindings["demos"] = result["demos"]
            if "expected_deltas" in fixture:
                deltas = []
                expected_error = fixture.get("expected_stream_error")
                try:
                    for delta in program.streaming_forward(client, fixture["apply_input"], call):
                        deltas.append(delta)
                except Exception as error:
                    if not expected_error or expected_error not in str(error):
                        raise
                else:
                    if expected_error:
                        raise FixtureError("expected output verification to fail")
                _assert_equal(deltas, fixture["expected_deltas"], "guarded execution stream")
            else:
                output = program.forward(client, fixture["apply_input"], call)
                _assert_equal(output, fixture["expected_output"], "saved execution plan")
            call["executionBindings"] = {**call["executionBindings"], "revision": "changed"}
            try:
                program.forward(client, fixture["apply_input"], call)
            except Exception as error:
                if "version, revision or graph mismatch" not in str(error):
                    raise
            else:
                raise FixtureError("execution plan accepted a stale revision")
        elif "plan" in result:
            raise FixtureError("execution search returned a rejected plan")
        models = [request.get("model") for request in client.requests]
        _assert_equal(models, fixture["expected_request_models"], "execution models")
        if "expected_request_excludes" in fixture:
            excluded = fixture["expected_request_excludes"]
            for index in excluded["indices"]:
                if excluded["text"] in json.dumps(client.requests[index]):
                    raise FixtureError("local data leaked into a model request")
        if "expected_request_includes" in fixture:
            required = fixture["expected_request_includes"]
            for index in required["indices"]:
                if required["text"] not in json.dumps(client.requests[index]):
                    raise FixtureError("private demonstrations missing from the specialist request")
        return
    if fixture.get("operation") == "compare_models":
        client = ConformanceScriptedAI(fixture["responses"])
        comparisons = ax_compare_flow_models(
            _build_flow(fixture), client, **fixture["comparisons"],
            score=lambda output, label, _report: {"correct": output["answer"] == label, "resolved": output["answer"] == label},
            price=lambda report: 2 if report["runId"].startswith("quality/") else 1,
            accept=lambda summary: summary["correct"] == summary["cases"],
        )
        for summary in comparisons:
            if summary.pop("p95Ms") < 0:
                raise FixtureError("expected nonnegative comparison latency")
        _assert_equal(comparisons, fixture["expected_comparisons"], "model comparisons")
        return
    if fixture.get("operation") == "policy_replay":
        previous = ax_flow_policy("before", lambda value: "review" if value["risk"] >= 4 else "accept")
        candidate = ax_flow_policy("after", lambda value: "review" if value["risk"] >= 2 else "accept")
        records = [previous.record(row["id"], row["input"]) for row in fixture["policy_cases"]]
        _assert_equal(records, fixture["expected_policy_records"], "policy records")
        _assert_equal(candidate.replay(records), fixture["expected_policy_replay"], "policy replay")
        return
    # A step with constructor_control gets a node run control of its own;
    # expected_node_control_events pins its lifecycle events.
    node_options = {}
    node_events = _attach_fixture_control({}, None, node_options)
    fixture = {**fixture, "_node_control": node_options["control"]}
    control_events = []
    try:
        fl = _build_flow(fixture)
        for row in fixture.get("execution_checks", []):
            selected = fl.select_execution(row["baseline"], row["candidates"], row["objective"], row["constraints"])
            _assert_equal(selected, row["expected"], "execution selection")
        if "expected_plan" in fixture:
            _assert_equal(fl.get_plan(), fixture["expected_plan"], "flow plan")
        if "expected_plan_subset" in fixture:
            _assert_list_subset(fl.get_plan(), fixture["expected_plan_subset"], "flow plan")
        if fixture.get("operation") == "plan":
            return
        client = ConformanceScriptedAI(fixture.get("responses") or [], fixture.get("stream_events") or [], fixture.get("transcribe_responses") or [], speak_responses=fixture.get("speak_responses"))
        forward_options = copy.deepcopy(fixture.get("forward_options") or {})
        if fixture.get("control"):
            control_events = _attach_fixture_control(fixture, client, forward_options)
        forward_options, turn_records = _fixture_turn_recorder(fixture, forward_options)
        progress = []
        reports = []
        if "expected_progress" in fixture:
            forward_options["onProgress"] = lambda event: progress.append({key: event[key] for key in ("path", "status")})
        if "expected_report_subset" in fixture:
            forward_options["onRun"] = reports.append
        if fixture.get("operation") == "streaming":
            output = list(fl.streaming_forward(client, fixture.get("input") or {}, forward_options))
        else:
            output = fl.forward(client, fixture.get("input") or {}, forward_options)
    except Exception as exc:
        expected = fixture.get("expected_error_contains")
        if expected and expected in str(exc):
            # A failed flow's lifecycle events are pinned too.
            _assert_flow_control_events(fixture, control_events, node_events)
            return
        raise
    if "expected_error_contains" in fixture:
        raise FixtureError("expected flow to fail")
    if "expected_output" in fixture:
        _assert_equal(output, fixture["expected_output"], "flow output")
    _assert_flow_control_events(fixture, control_events, node_events)
    if "expected_progress" in fixture:
        _assert_equal(progress, fixture["expected_progress"], "live flow progress")
        _assert_equal([{key: event[key] for key in ("path", "status")} for event in fl.get_last_run_report()["events"]],
                      progress, "recorded flow progress")
    if "expected_report_subset" in fixture:
        _assert_equal(len(reports), 1, "report notifications")
        _assert_subset(reports[0], fixture["expected_report_subset"], "flow report")
    _assert_turn_fixture(fixture, client, turn_records)
    if "expected_streaming_output" in fixture:
        _assert_equal(output, fixture["expected_streaming_output"], "flow streaming output")
    if "expected_request_count" in fixture and len(client.requests) != fixture["expected_request_count"]:
        raise FixtureError(f"expected {fixture['expected_request_count']} requests, got {len(client.requests)}")
    _assert_speak_requests(fixture, client)
    if "expected_request_contains" in fixture:
        request_text = json.dumps(client.requests, sort_keys=True)
        for item in fixture.get("expected_request_contains") or []:
            if str(item) not in request_text:
                raise FixtureError(f"flow request missing {item!r}: {request_text}")
    if "expected_chat_log_subset" in fixture:
        _assert_list_subset(fl.get_chat_log(), fixture["expected_chat_log_subset"], "flow chat log")
    if "expected_trace_kinds" in fixture:
        _assert_equal([event.get("kind") for event in fl.get_traces()], fixture["expected_trace_kinds"], "flow trace kinds")
    if "expected_trace_subset" in fixture:
        _assert_list_subset(fl.get_traces(), fixture["expected_trace_subset"], "flow traces")
    if "expected_usage_subset" in fixture:
        _assert_subset(fl.get_usage(), fixture["expected_usage_subset"], "flow usage")
    if "expected_components_subset" in fixture:
        _assert_list_subset(fl.get_optimizable_components(), fixture["expected_components_subset"], "flow components")


def _run_flow_mermaid(fixture):
    operation = fixture.get("operation")
    conditions = {name: (lambda _state: False) for name in fixture.get("condition_names") or []}
    bindings = {"conditions": conditions, "carry": fixture.get("carry") or {}}
    if operation == "error":
        try:
            flow(fixture.get("document", ""), bindings)
        except Exception as exc:
            expected = fixture.get("expected_error_contains", "")
            if expected not in str(exc):
                raise FixtureError(f"expected mermaid error containing {expected!r}, got {exc!r}") from exc
            return
        raise FixtureError("expected mermaid compilation to fail")
    if operation == "builder_render":
        fl = flow()
        for step in fixture.get("builder_steps") or []:
            # A builder step without "reads" declares none.
            options = {"reads": step["reads"]} if "reads" in step else {}
            fl.execute(step["name"], ax(step["signature"]), options)
        _assert_equal(str(fl), fixture["expected_rendered"], "flow mermaid builder render")
        return
    first = flow(fixture["document"], bindings)
    expected = fixture.get("expected_rerendered") or fixture["expected_rendered"]
    _assert_equal(str(first), expected, "flow mermaid render")
    second = flow(str(first), bindings)
    _assert_equal(str(second), expected, "flow mermaid canonical roundtrip")
    if operation == "forward":
        client = ConformanceScriptedAI(fixture.get("responses") or [], [], [])
        output = first.forward(client, fixture.get("input") or {}, {})
        _assert_equal(output, fixture["expected_output"], "flow mermaid forward output")
        expected = fixture.get("expected_carry_request")
        if expected is not None and expected["text"] not in json.dumps(client.requests[expected["index"]]):
            raise FixtureError("flow request is missing the loop carry value")
        if "expected_request_count" in fixture and len(client.requests) != fixture["expected_request_count"]:
            raise FixtureError(f"expected {fixture['expected_request_count']} requests, got {len(client.requests)}")


def _run_optimize(fixture):
    class ScriptedOptimizer(OptimizerEngine):
        name = "scripted"
        version = "1"

        def __init__(self, response):
            self.response = response
            self.requests = []
            self.evaluations = []
            self.transcripts = []

        def optimize(self, request, evaluator=None):
            self.requests.append(copy.deepcopy(request))
            if evaluator is not None and isinstance(self.response, dict):
                if "referenceCandidates" in self.response:
                    best_map = {}
                    best_score = None
                    for step in self.response.get("referenceCandidates") or []:
                        candidate_map = step.get("component_map") or step.get("componentMap") or {}
                        eval_options = step.get("options") or {}
                        result = evaluator.evaluate(candidate_map, eval_options)
                        evidence = _build_optimizer_evidence_batch(result, request.get("components") or [])
                        self.evaluations.append(copy.deepcopy(result))
                        self.transcripts.append({
                            "candidateMap": copy.deepcopy(candidate_map),
                            "options": copy.deepcopy(eval_options),
                            "result": copy.deepcopy(result),
                            "evidence": copy.deepcopy(evidence),
                        })
                        score = result.get("avg", 0) if isinstance(result, dict) else 0
                        if best_score is None or score > best_score:
                            best_score = score
                            best_map = copy.deepcopy(candidate_map)
                    return {
                        "componentMap": best_map,
                        "metadata": {
                            "referenceEngine": True,
                            "evaluations": copy.deepcopy(self.transcripts),
                        },
                    }
                for step in self.response.get("evaluate") or []:
                    candidate_map = step.get("component_map") or step.get("componentMap") or {}
                    eval_options = step.get("options") or {}
                    result = evaluator.evaluate(candidate_map, eval_options)
                    evidence = _build_optimizer_evidence_batch(result, request.get("components") or [])
                    self.evaluations.append(copy.deepcopy(result))
                    self.transcripts.append({
                        "candidateMap": copy.deepcopy(candidate_map),
                        "options": copy.deepcopy(eval_options),
                        "result": copy.deepcopy(result),
                        "evidence": copy.deepcopy(evidence),
                    })
            return copy.deepcopy(self.response)

    class ScriptedGEPAEvaluator(OptimizerEvaluator):
        def __init__(self, fixture):
            self.fixture = fixture
            self.evaluations = []
            self.evaluate_options = []

        def evaluate(self, candidate_map, options=None):
            opts = options or {}
            self.evaluate_options.append(copy.deepcopy({key: value for key, value in opts.items() if key != "dataset"}))
            normalized = _normalize_optimization_dataset(opts.get("dataset") or self.fixture.get("dataset") or [])
            rows = []
            score_component = self.fixture.get("score_component_id")
            components = self.fixture.get("components") or []
            if not score_component and components:
                score_component = components[0].get("id")
            component_value = (candidate_map or {}).get(score_component, self.fixture.get("base_component_value", ""))
            score_map = self.fixture.get("gepa_scores")
            scripted = (
                score_map.get(str(component_value), score_map.get("*", 0))
                if isinstance(score_map, dict)
                else None
            )
            for index, task in enumerate(normalized.get("train") or []):
                if isinstance(score_map, dict):
                    raw_score = scripted[index] if isinstance(scripted, list) and scripted else scripted
                    if isinstance(scripted, list) and index >= len(scripted):
                        raw_score = scripted[-1]
                else:
                    raw_score = task.get("metric_score", task.get("scores", task.get("score", 0)))
                scores = _normalize_optimization_metric_scores(raw_score)
                scalar = _scalarize_optimization_scores(scores, self.fixture.get("score_options") or {})
                prediction = {
                    "completionType": "final",
                    "output": {"componentValue": component_value},
                    "finalOutput": {"componentValue": component_value},
                    "functionCalls": [],
                    "actionLog": [],
                    "usage": {},
                    "trace": {"componentValue": component_value},
                }
                rows.append(_build_optimization_eval_row(task, prediction, scores, scalar, prediction.get("trace"), None))
            result = _build_optimization_eval_result(rows, candidate_map or {}, opts.get("phase", "train"))
            self.evaluations.append(copy.deepcopy(result))
            return result

    def build_gepa_request():
        components = copy.deepcopy(fixture.get("components") or program.get_optimizable_components())
        dataset = _normalize_optimization_dataset(fixture.get("dataset") or [])
        return {
            "contractVersion": "axir-optimize-contract-v1",
            "programKind": fixture.get("program", "axgen"),
            "components": components,
            "dataset": dataset,
            "options": copy.deepcopy(fixture.get("optimize_options") or {}),
            "trace": {},
            "evaluator": {"available": True, "contractVersion": "axir-optimizer-evaluator-v1"},
        }

    def build_program(playbook_student=None):
        sig = fixture.get("signature", "question:string -> answer:string")
        options = copy.deepcopy(fixture.get("options") or {})
        # As the agent fixtures do, a playbook without studentAI learns
        # through the fixture's scripted client.
        if playbook_student is not None and isinstance(options.get("playbook"), dict):
            options["playbook"] = {**options["playbook"]}
            options["playbook"].setdefault("studentAI", playbook_student)
        tools, _ = _build_tools(fixture.get("tools") or [])
        if tools:
            options["functions"] = tools
        if fixture.get("program", "agent") == "axgen":
            return ax(sig, options)
        if fixture.get("program") == "flow":
            return _build_flow(fixture)
        # An agent's runtime_script runs its actor code, as in the agent fixtures.
        if fixture.get("runtime_script") is not None:
            options["runtime"] = ScriptedCodeRuntime(
                copy.deepcopy(fixture.get("runtime_script") or []),
                language=fixture.get("runtime_language", "JavaScript"),
            )
        return agent(sig, options)

    operation = fixture.get("operation", "components")
    # The eval operation's scripted client; as the agent fixtures do, a
    # playbook without studentAI learns through it.
    eval_client = None
    if operation == "eval":
        eval_client = ConformanceScriptedAI(fixture.get("responses") or [], fixture.get("stream_events") or [], fixture.get("transcribe_responses") or [])
    program = build_program(playbook_student=eval_client)
    try:
        if operation == "verification":
            actual = _verification_instruments_summary()
            _assert_equal(actual, fixture.get("expected_output"), "verification instruments")
            return
        if operation == "components":
            components = program.get_optimizable_components()
            if "expected_components_subset" in fixture:
                _assert_list_subset(components, fixture["expected_components_subset"], "optimizable components")
            if "expected_component_ids" in fixture:
                _assert_equal([item.get("id") for item in components], fixture["expected_component_ids"], "component ids")
            return
        if operation == "filter":
            components = program.get_optimizable_components()
            filtered = _filter_optimization_components(components, fixture.get("target", "all"))
            _assert_equal([item.get("id") for item in filtered], fixture.get("expected_component_ids", []), "filtered component ids")
            return
        if operation == "apply":
            before = program.get_optimizable_components()
            artifact = _optimized_artifact("fixture", "1", fixture.get("component_map") or {}, fixture.get("metadata") or {"source": "fixture"})
            artifact = _validate_optimized_artifact(artifact, before)
            payload = _serialize_optimized_artifact(artifact) if fixture.get("serialized_artifact") else artifact
            program.apply_optimization(payload)
            after = program.get_optimizable_components()
            if "expected_components_subset" in fixture:
                _assert_list_subset(after, fixture["expected_components_subset"], "optimized components")
            if "expected_changed_components" in fixture:
                _assert_equal(_optimization_changed_components(before, fixture.get("component_map") or {}), fixture["expected_changed_components"], "changed components")
            return
        if operation == "artifact":
            components = program.get_optimizable_components()
            artifact = _optimized_artifact("fixture", "1", fixture.get("component_map") or {}, fixture.get("metadata") or {})
            validated = _validate_optimized_artifact(artifact, components)
            text = _serialize_optimized_artifact(validated)
            decoded = _deserialize_optimized_artifact(text, components)
            if "expected_artifact_subset" in fixture:
                _assert_subset(decoded, fixture["expected_artifact_subset"], "optimized artifact")
            return
        if operation == "dataset":
            normalized = _normalize_optimization_dataset(fixture.get("dataset") or [])
            _assert_equal(normalized, fixture.get("expected_dataset"), "normalized dataset")
            return
        if operation == "playbook-empty":
            playbook = _ace_empty_playbook(fixture.get("description"), fixture.get("now") or "")
            _assert_equal(playbook, fixture.get("expected_playbook"), "ace empty playbook")
            return
        if operation == "playbook-render":
            rendered = _ace_render_playbook(copy.deepcopy(fixture.get("playbook") or {}))
            _assert_equal(rendered, fixture.get("expected_render"), "ace rendered playbook")
            return
        if operation == "playbook-stats":
            playbook = _ace_recompute_playbook_stats(copy.deepcopy(fixture.get("playbook") or {}))
            _assert_equal(playbook, fixture.get("expected_playbook"), "ace recomputed stats")
            return
        if operation == "playbook-dedupe":
            playbook = _ace_dedupe_playbook(copy.deepcopy(fixture.get("playbook") or {}))
            _assert_equal(playbook, fixture.get("expected_playbook"), "ace deduped playbook")
            return
        if operation == "playbook-feedback":
            playbook = _ace_update_bullet_feedback(copy.deepcopy(fixture.get("playbook") or {}), fixture.get("bullet_id") or "", fixture.get("tag") or "", fixture.get("now") or "")
            _assert_equal(playbook, fixture.get("expected_playbook"), "ace bullet feedback")
            return
        if operation == "playbook-apply-ops":
            result = _ace_apply_curator_operations(copy.deepcopy(fixture.get("playbook") or {}), fixture.get("operations") or [], fixture.get("apply_options") or {}, fixture.get("now") or "")
            _assert_equal(result, fixture.get("expected_result"), "ace applied operations")
            return
        if operation in ("ace-compile", "ace-online-update"):
            _run_ace(fixture, operation)
            return
        if operation == "playbook-evolve":
            _run_playbook_evolve(fixture)
            return
        if operation == "score":
            scores = _normalize_optimization_metric_scores(fixture.get("metric_score"))
            scalar = _scalarize_optimization_scores(scores, fixture.get("score_options") or {})
            prediction = fixture.get("prediction") or {"functionCalls": []}
            adjusted = _adjust_optimization_score_for_actions(scalar, fixture.get("task") or {}, prediction)
            if "expected_scores" in fixture:
                _assert_equal(scores, fixture["expected_scores"], "metric scores")
            if "expected_scalar" in fixture:
                _assert_equal(adjusted, fixture["expected_scalar"], "metric scalar")
            if "quality" in fixture:
                _assert_equal(_map_optimization_judge_quality_to_score(fixture["quality"]), fixture.get("expected_quality_score"), "judge quality score")
            return
        if operation == "judge_payload":
            payload = _build_optimization_judge_payload(fixture.get("task") or {}, fixture.get("prediction") or {}, fixture.get("criteria") or "")
            if "expected_judge_payload_subset" in fixture:
                _assert_subset(payload, fixture["expected_judge_payload_subset"], "judge payload")
            return
        if operation == "evidence":
            components = fixture.get("components") or program.get_optimizable_components()
            eval_result = fixture.get("eval_result") or {}
            evidence = _build_optimizer_evidence_batch(eval_result, components)
            if "expected_evidence_subset" in fixture:
                _assert_subset(evidence, fixture["expected_evidence_subset"], "optimizer evidence")
            return
        if operation == "evaluate":
            if not hasattr(program, "evaluate_optimization"):
                raise FixtureError("evaluate operation requires an optimizable program")
            client = ConformanceScriptedAI(fixture.get("responses") or [], fixture.get("stream_events") or [], fixture.get("transcribe_responses") or [])
            result = program.evaluate_optimization(client, fixture.get("dataset") or [], fixture.get("candidate_map") or {}, fixture.get("eval_options") or {})
            if "expected_evaluation_subset" in fixture:
                _assert_subset(result, fixture["expected_evaluation_subset"], "optimization evaluation")
            if "expected_evaluation_rows_subset" in fixture:
                _assert_list_subset(result.get("rows") or [], fixture["expected_evaluation_rows_subset"], "optimization evaluation rows")
            if "expected_components_subset_after" in fixture:
                _assert_list_subset(program.get_optimizable_components(), fixture["expected_components_subset_after"], "post-eval components")
            return
        if operation == "engine":
            engine = ScriptedOptimizer(fixture.get("engine_response") or {})
            opts = copy.deepcopy(fixture.get("optimize_options") or {})
            if fixture.get("engine_uses_evaluator"):
                opts["client"] = ConformanceScriptedAI(fixture.get("responses") or [], fixture.get("stream_events") or [])
            artifact = program.optimize_with(engine, fixture.get("dataset") or [], opts)
            if "expected_engine_request_subset" in fixture:
                if not engine.requests:
                    raise FixtureError("optimizer engine was not called")
                _assert_subset(engine.requests[0], fixture["expected_engine_request_subset"], "optimizer engine request")
            if "expected_engine_evaluations_subset" in fixture:
                _assert_list_subset(engine.evaluations, fixture["expected_engine_evaluations_subset"], "optimizer engine evaluations")
            if "expected_engine_transcripts_subset" in fixture:
                _assert_list_subset(engine.transcripts, fixture["expected_engine_transcripts_subset"], "optimizer engine transcripts")
            if "expected_artifact_subset" in fixture:
                _assert_subset(artifact, fixture["expected_artifact_subset"], "optimizer artifact")
            if "expected_components_subset" in fixture:
                _assert_list_subset(program.get_optimizable_components(), fixture["expected_components_subset"], "optimized components")
            return
        if operation == "bootstrap":
            engine = AxBootstrapFewShot(**copy.deepcopy(fixture.get("optimize_options") or {}))
            evaluator = ScriptedGEPAEvaluator(fixture)
            artifact = engine.optimize(build_gepa_request(), evaluator)
            if "expected_artifact_subset" in fixture:
                _assert_subset(artifact, fixture["expected_artifact_subset"], "BootstrapFewShot artifact")
            if "expected_demo_count" in fixture and len(artifact.get("demos") or []) != fixture["expected_demo_count"]:
                raise FixtureError(f"expected {fixture['expected_demo_count']} demos, got {len(artifact.get('demos') or [])}")
            if "expected_gepa_evaluations_subset" in fixture:
                _assert_list_subset(evaluator.evaluations, fixture["expected_gepa_evaluations_subset"], "BootstrapFewShot evaluations")
            if "expected_evaluate_options_subset" in fixture:
                _assert_list_subset(evaluator.evaluate_options, fixture["expected_evaluate_options_subset"], "BootstrapFewShot evaluate options")
            return
        if operation == "helper":
            opts = copy.deepcopy(fixture.get("optimize_options") or {})
            client = ConformanceScriptedAI(fixture.get("responses") or [], fixture.get("stream_events") or [], fixture.get("transcribe_responses") or [])
            opts.setdefault("studentAI", client)
            opts.setdefault("teacherAI", client)
            artifact = optimize(program, fixture.get("dataset") or [], opts)
            if "expected_artifact_subset" in fixture:
                _assert_subset(artifact, fixture["expected_artifact_subset"], "optimize helper artifact")
            if "expected_demo_count" in fixture and len(artifact.get("demos") or []) != fixture["expected_demo_count"]:
                raise FixtureError(f"expected {fixture['expected_demo_count']} demos, got {len(artifact.get('demos') or [])}")
            if "expected_components_subset" in fixture:
                _assert_list_subset(program.get_optimizable_components(), fixture["expected_components_subset"], "post-helper components")
            return
        if operation == "gepa":
            reflection = ConformanceScriptedAI(fixture.get("reflection_responses") or [], fixture.get("stream_events") or [], **_scripted_client_kwargs(fixture.get("reflection_client")))
            gepa_options = copy.deepcopy(fixture.get("gepa_options") or {})
            notifications = []
            if "expected_notifications" in fixture:
                gepa_options["logger"] = notifications.append
            engine = AxGEPA(reflection, **gepa_options)
            evaluator = ScriptedGEPAEvaluator(fixture)
            artifact = engine.optimize(build_gepa_request(), evaluator)
            if "expected_artifact_subset" in fixture:
                _assert_subset(artifact, fixture["expected_artifact_subset"], "GEPA artifact")
            if "expected_gepa_phases" in fixture:
                _assert_equal([item.get("phase") for item in evaluator.evaluations], fixture["expected_gepa_phases"], "GEPA evaluation phases")
            if "expected_gepa_evaluations_subset" in fixture:
                _assert_list_subset(evaluator.evaluations, fixture["expected_gepa_evaluations_subset"], "GEPA evaluations")
            if "expected_reflection_request_count" in fixture and len(reflection.requests) != fixture["expected_reflection_request_count"]:
                raise FixtureError(f"expected {fixture['expected_reflection_request_count']} reflection requests, got {len(reflection.requests)}")
            if "expected_notifications" in fixture:
                _assert_notifications(notifications, fixture["expected_notifications"])
            return
        if operation == "eval":
            if not isinstance(program, AxAgent):
                raise FixtureError("eval operation requires agent program")
            client = eval_client
            prediction = program.evaluate_optimization_task(client, fixture.get("task") or {"input": fixture.get("input") or {}}, fixture.get("eval_options") or {})
            if "expected_prediction_subset" in fixture:
                _assert_subset(prediction, fixture["expected_prediction_subset"], "eval prediction")
            # Fields that must match exactly: a list compares in full.
            for key, value in (fixture.get("expected_prediction_fields") or {}).items():
                _assert_equal(prediction.get(key), value, f"eval prediction {key}")
            if "expected_request_count" in fixture and len(client.requests) != fixture["expected_request_count"]:
                raise FixtureError(f"expected {fixture['expected_request_count']} eval requests, got {len(client.requests)}")
            return
    except Exception as exc:
        expected = fixture.get("expected_error_contains")
        if expected and expected in str(exc):
            return
        raise
    raise FixtureError(f"unknown optimize operation {operation!r}")


# playbook().evolve through the real reflector and curator programs: scripted
# student and teacher clients answer in call order.
def _run_playbook_evolve(fixture):
    def scripted(items):
        return ConformanceScriptedAI([item if isinstance(item, dict) else {"content": item} for item in items or []])

    student = scripted(fixture.get("responses"))
    teacher = scripted(fixture.get("teacher_responses"))
    scores = list(fixture.get("metric_scores") or [])

    def metric(_args):
        return scores.pop(0) if scores else 0

    options = dict(fixture.get("playbook_options") or {})
    options.update({
        "studentAI": student,
        "teacherAI": teacher,
        "now": fixture.get("now") or "1970-01-01T00:00:00.000Z",
    })
    book = playbook(ax(fixture.get("signature") or "question:string -> answer:string"), options)
    result = book.evolve(fixture.get("examples") or [], metric)
    if "expected_playbook" in fixture:
        _assert_equal(result.get("playbook"), fixture["expected_playbook"], "playbook evolve playbook")
    if "expected_teacher_request_contains" in fixture:
        text = "\n".join(
            message.get("content")
            for request in teacher.requests
            for message in (request.get("chat_prompt") or [])
            if isinstance(message.get("content"), str)
        )
        for item in fixture.get("expected_teacher_request_contains") or []:
            if str(item) not in text:
                raise FixtureError(f"teacher requests missing {item!r}")
    if "expected_teacher_system_prompts" in fixture:
        # Each teacher request's system prompt, in call order, byte for byte.
        prompts = [
            message.get("content")
            for request in teacher.requests
            for message in (request.get("chat_prompt") or [])
            if message.get("role") == "system"
        ]
        _assert_equal(prompts, fixture["expected_teacher_system_prompts"], "teacher system prompts")


def _run_ace(fixture, operation):
    reflections = list(fixture.get("reflection_responses") or [])
    curators = list(fixture.get("curator_responses") or [])
    predictions = list(fixture.get("generator_predictions") or [])
    scores = list(fixture.get("metric_scores") or [])

    def reflector(_payload):
        if not reflections:
            return None
        return copy.deepcopy(reflections.pop(0))

    def curator(_payload):
        if not curators:
            return None
        return copy.deepcopy(curators.pop(0))

    def generator(_example):
        if not predictions:
            return {}
        return copy.deepcopy(predictions.pop(0))

    def metric(_args):
        if not scores:
            return 0
        return scores.pop(0)

    options = dict(fixture.get("ace_options") or {})
    options["now"] = fixture.get("now") or "1970-01-01T00:00:00.000Z"
    if fixture.get("initial_playbook") is not None:
        options["initialPlaybook"] = copy.deepcopy(fixture.get("initial_playbook"))
    ace = AxACE(reflector=reflector, curator=curator, generator=generator, metricFn=metric, **options)

    if operation == "ace-compile":
        result = ace.compile(None, fixture.get("examples") or [], metric, {})
        if "expected_playbook" in fixture:
            _assert_equal(ace.get_playbook(), fixture["expected_playbook"], "ace compile playbook")
        if "expected_artifact" in fixture:
            _assert_equal(ace.get_artifact(), fixture["expected_artifact"], "ace compile artifact")
        if "expected_artifact_subset" in fixture:
            _assert_subset(ace.get_artifact(), fixture["expected_artifact_subset"], "ace compile artifact")
        if "expected_result_subset" in fixture:
            _assert_subset(result, fixture["expected_result_subset"], "ace compile result")
        return

    # ace-online-update (initial playbook + program seeded via __init__ options/generator)
    update_args = dict(fixture.get("update") or {})
    if "prediction" not in update_args:
        update_args["prediction"] = generator(update_args.get("example"))
    curator_result = ace.apply_online_update(update_args)
    if "expected_playbook" in fixture:
        _assert_equal(ace.get_playbook(), fixture["expected_playbook"], "ace online playbook")
    if "expected_artifact" in fixture:
        _assert_equal(ace.get_artifact(), fixture["expected_artifact"], "ace online artifact")
    if "expected_artifact_subset" in fixture:
        _assert_subset(ace.get_artifact(), fixture["expected_artifact_subset"], "ace online artifact")
    if "expected_curator" in fixture:
        _assert_equal(curator_result, fixture["expected_curator"], "ace online curator")


def _verification_instruments_summary():
    prompt_vars = sorted(collect_template_variable_names("Hello {{name}} and {{count}}", "verification"))
    chat_request = {
        "model": "gpt-fixture",
        "chat_prompt": [{"role": "user", "content": "hello"}],
        "model_config": {},
    }
    chat_payload = build_chat_request(None, chat_request, {})
    chat_response = normalize_chat_response({
        "id": "chat-1",
        "model": "gpt-fixture",
        "choices": [{"index": 0, "message": {"content": "hello"}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 1, "completion_tokens": 2, "total_tokens": 3},
    })
    embed_payload = build_embed_request(None, {"embedModel": "embed-fixture", "texts": ["hello"]}, {})
    embed_response = normalize_embed_response({
        "id": "embed-1",
        "model": "embed-fixture",
        "data": [{"embedding": [0.1, 0.2]}],
        "usage": {"prompt_tokens": 1, "total_tokens": 1},
    })
    stream_response = normalize_stream_delta({
        "id": "stream-1",
        "model": "gpt-fixture",
        "choices": [{"index": 0, "delta": {"content": "delta"}}],
    }, {})
    tool_call = _openai_tool_call_to_provider_impl({"id": "call-1", "function": {"name": "lookup", "params": {"term": "ax"}}})
    profile = provider_resolve_profile("openai")
    _gemini_build_transcribe_request({"audio": {"data": "audio-bytes", "mimeType": "audio/wav"}})
    _gemini_build_speak_request({"text": "speak", "voice": "Kore", "format": "wav"})
    gemini_transcript = _gemini_normalize_transcribe_response({"candidates": [{"content": {"parts": [{"text": "transcript"}]}}]})
    gemini_speech = _gemini_normalize_speak_response({"candidates": [{"content": {"parts": [{"inlineData": {"data": "audio-bytes"}}]}}]}, {"format": "wav"})
    grok_transcribe = _grok_build_transcribe_request({"audio": "audio-bytes", "language": "en", "prompt": "names"})
    grok_speak = _grok_build_speak_request({"text": "speak", "voice": {"id": "eve"}, "format": "pcm16", "sampleRate": 16000})

    registry = {
        "flags": {"skillsMode": True},
        "protocol_actions": [{"id": "respond"}],
        "runtime_globals": [{"id": "runtime"}],
        "actor_primitives": [{"id": "speak", "effect": "fixture guidance", "stages": ["actor"], "availability_condition": "always"}],
    }
    _validate_policy_reserved_names(registry, "fixtureCallable")
    guidance = _render_actor_primitive_guidance(registry, "actor")
    policy_state = {}
    _record_policy_event(policy_state, "respond", {"ok": True})
    policy_result = _normalize_policy_action_result("respond", {"ok": True})

    descriptor = _program_descriptor("fixture", "core", {"source": "verification"})
    merged = _flow_merge_parallel_results({"base": "keep"}, {"answer": "ok"})
    gen_marker = {}
    _set_examples(gen_marker, [{"input": {"question": "q"}, "output": {"answer": "a"}}])
    _set_demos(gen_marker, [{"traces": []}])
    constants = mcp_protocol_constants()
    request = mcp_jsonrpc_request("1", "ping", {"ok": True})
    notification = mcp_jsonrpc_notification("progress", {"pct": 1})
    mcp_error = mcp_normalize_error({"jsonrpc": "2.0", "id": "1", "error": {"code": -32000, "message": "nope"}})

    return {
        "promptVars": prompt_vars,
        "chatModel": chat_payload.get("model"),
        "chatContent": chat_response.get("results", [{}])[0].get("content"),
        "embedModel": embed_payload.get("model"),
        "embedCount": len(embed_response.get("embeddings") or []),
        "streamContent": stream_response.get("results", [{}])[0].get("content"),
        "toolName": (tool_call.get("function") or {}).get("name"),
        "profileId": profile.get("id"),
        "geminiText": gemini_transcript.get("text"),
        "geminiAudio": gemini_speech.get("data"),
        "grokCodec": (grok_speak.get("output_format") or {}).get("codec"),
        "grokFormat": grok_transcribe.get("format"),
        "policyActions": len(_select_protocol_actions(registry)),
        "runtimeGlobals": len(_select_runtime_globals(registry)),
        "qualityScore": _map_optimization_judge_quality_to_score("good"),
        "policyTrace": len(policy_state.get("policy_trace") or []),
        "policyEffectOnly": policy_result.get("effect_only"),
        "guidance": guidance,
        "programKind": descriptor.get("kind"),
        "flowAnswer": merged.get("answer"),
        "mcpVersion": constants.get("protocolVersion"),
        "mcpRequest": request.get("method"),
        "mcpNotification": notification.get("method"),
        "mcpError": mcp_error.get("code"),
        "genExamples": len(gen_marker.get("examples") or []),
        "genDemos": len(gen_marker.get("demos") or []),
    }


def _run_agent_prompt(fixture):
    # Prompt-parity gate (G3): build a real agent and assert the RLM stage instructions
    # were actually rendered into agent state. A hollow agent (RLM prompt never rendered
    # from IR) has empty/absent description keys, so this fails -- catching the exact
    # defect that slipped a non-functional agent() past every other gate.
    ag = agent(
        fixture.get("signature", "question:string -> answer:string"),
        copy.deepcopy(fixture.get("options") or {}),
    )
    expects = fixture.get("expected_description_contains") or {}
    for field, needles in expects.items():
        if field == "__order":
            continue
        desc = ag.state.get(field, "")
        if not isinstance(desc, str) or desc.strip() == "":
            raise FixtureError(
                f"agent stage description {field} is empty; RLM prompt was not rendered into agent state"
            )
        for needle in needles or []:
            if needle not in desc:
                raise FixtureError(
                    f"agent stage description {field} missing {needle!r}: {desc}"
                )


# The QuickJS engine lives in the shippable axllm.runtime_quickjs module; conformance
# imports it so the gate exercises the same code users get via `pip install axllm[runtime-quickjs]`.
_AxQuickJsRuntime = AxQuickJsCodeRuntime


_SEMANTIC_PROMPT_FIELD_LABELS = (
    "Query",
    "Executor Request",
    "Distilled Context Summary",
    "Context Metadata",
    "Context Map",
    "Discovered Tool Docs",
    "Loaded Skills",
    "Memories",
    "Relevance Hints",
    "Summarized Actor Log",
    "Guidance Log",
    "Action Log",
    "Live Runtime State",
    "Context Pressure",
)


def _normalize_semantic_prompt_text(text):
    return "\n".join(
        line.rstrip()
        for line in str(text).replace("\r\n", "\n").replace("\r", "\n").split("\n")
    ).strip()


def _semantic_prompt_field(user, label):
    normalized = _normalize_semantic_prompt_text(user)
    marker = f"{label}: "
    start = normalized.find(marker)
    if start < 0:
        return ""
    body_start = start + len(marker)
    end = len(normalized)
    for candidate in _SEMANTIC_PROMPT_FIELD_LABELS:
        if candidate == label:
            continue
        next_index = normalized.find(f"\n\n{candidate}: ", body_start)
        if 0 <= next_index < end:
            end = next_index
    return _normalize_semantic_prompt_text(
        f"{label}: {normalized[body_start:end]}"
    )


def _semantic_available_skills_index(system):
    normalized = _normalize_semantic_prompt_text(system)
    heading = "### Available Skills"
    start = normalized.find(heading)
    if start < 0:
        return ""
    entries = []
    for line in normalized[start + len(heading) :].split("\n"):
        if not line.strip() and not entries:
            continue
        if not line.startswith("- `"):
            break
        entries.append(line)
    if not entries:
        return ""
    return f"{heading}\n\n" + "\n".join(entries)


def _run_agent_forward(fixture):
    # The turn records the run hands on_turn_record, in call order.
    turn_records = []
    client = ConformanceScriptedAI(fixture.get("responses") or [], fixture.get("stream_events") or [], fixture.get("transcribe_responses") or [], fixture.get("features"), speak_responses=fixture.get("speak_responses"))
    runtime = None
    agent_options = copy.deepcopy(fixture.get("options") or {})
    decision_client = None
    if "decision_responses" in fixture:
        mode = fixture.get("decision_mode", "preload")
        decision_features = dict(fixture.get("features") or {})
        if mode == "rank":
            decision_features["structured_outputs"] = True
        decision_client = ConformanceScriptedAI(fixture["decision_responses"], features=decision_features)
        agent_options["decisionOptions"] = {"ai": decision_client, "mode": mode}
    mcp_transports, context_clients = {}, {}
    for spec in fixture.get("mcp_clients") or []:
        owner = spec.get("owner", "parent")
        transport = AxMCPScriptedTransport(spec["responses"])
        mcp_transports[owner+"/"+spec["namespace"]] = transport
        context_clients.setdefault(owner, []).append(AxMCPClient(transport, {"namespace":spec["namespace"], "era":"modern"}))
    contexts = {owner:AxExecutionContext(clients) for owner,clients in context_clients.items()}
    if "parent" in contexts: agent_options["executionContext"] = contexts["parent"]
    semantic_observer_transcript = []
    semantic_observers_enabled = "expected_observer_transcript" in fixture
    # Observer calls, each marked with the number of model requests before it,
    # so the transcript can interleave them with the requests.
    observer_calls, observer_marks = [], []
    def _recording_observer(label):
        def observe(payload):
            observer_marks.append((len(client.requests), label))
            observer_calls.append({"callback": label, "payload": copy.deepcopy(payload)})
        return observe
    for label in fixture.get("observers") or []:
        if label == "used_memories":
            agent_options["onUsedMemories"] = _recording_observer(label)
        elif label == "used_skills":
            agent_options["onUsedSkills"] = _recording_observer(label)
        elif label == "citations":
            citations = agent_options.get("citations")
            citations = dict(citations) if isinstance(citations, dict) else {}
            citations["onCitations"] = _recording_observer(label)
            agent_options["citations"] = citations
        elif label == "playbook_update":
            # The playbook's onUpdate after run-end learning, by its status.
            playbook_options = agent_options.get("playbook")
            playbook_options = dict(playbook_options) if isinstance(playbook_options, dict) else {}
            record_update = _recording_observer(label)
            playbook_options["onUpdate"] = lambda result, record_update=record_update: record_update({"status": result.get("status")})
            agent_options["playbook"] = playbook_options
    control_events = []
    control_options = {}
    if fixture.get("control"):
        # The run lifecycle events, in order, with their paths; with
        # control_steer every event, and the steer lands during that request.
        control_events = _attach_fixture_control(fixture, client, control_options)
    streaming = fixture.get("kind") == "agent_streaming_forward"
    stream_deltas = []
    def _semantic_observer(label, throws=False):
        def observe(payload):
            semantic_observer_transcript.append({"callback": label, "payload": copy.deepcopy(payload or [])})
            if throws:
                raise RuntimeError("semantic parity observer failure")
        return observe
    if semantic_observers_enabled:
        for key, label, throws in (
            ("onLoadedSkills", "loaded_skills", True),
            ("onLoadedMemories", "loaded_memories", True),
            ("onUsedSkills", "constructor.used_skills", False),
            ("onUsedMemories", "constructor.used_memories", False),
        ):
            if key in agent_options:
                agent_options[key] = _semantic_observer(label, throws)
    observer_called = [False]
    if fixture.get("observer_throws"):
        def _throwing_citations_observer(_citations):
            observer_called[0] = True
            raise RuntimeError("citation observer failed")
        citations = dict(agent_options.get("citations") or {})
        citations["onCitations"] = _throwing_citations_observer
        agent_options["citations"] = citations
    if isinstance(agent_options.get("playbook"), dict):
        agent_options["playbook"].setdefault("studentAI", client)
    if "runtime_script" in fixture:
        runtime_config = agent_options.get("runtime") if isinstance(agent_options.get("runtime"), dict) else {}
        runtime = ScriptedCodeRuntime(
            fixture.get("runtime_script") or [],
            language=runtime_config.get("language", fixture.get("runtime_language", "JavaScript")),
            usage_instructions=runtime_config.get("usageInstructions", runtime_config.get("usage_instructions", "")),
        )
        agent_options["runtime"] = runtime
    if "runtime_engine" in fixture:
        runtime = _AxQuickJsRuntime()
        agent_options["runtime"] = runtime
    # runtime_on_forward: the runtime goes on each forward call (unless a run
    # says without_runtime) instead of the constructor.
    forward_runtime = None
    if fixture.get("runtime_on_forward") and "runtime" in agent_options:
        forward_runtime = agent_options.pop("runtime")
    ag = None
    run_state_projections = []
    saved_runtime_state = None
    state_roundtrip_projection = {}
    wall_clock_start = time.time()
    playbook_state_before_forward = None
    try:
        ag = agent(fixture.get("signature"), agent_options)
        if fixture.get("stop_before_run"):
            ag.stop()
            try:
                ag.forward(client, fixture.get("input") or {})
            except AxAIServiceAbortedError:
                pass
            else:
                raise FixtureError("idle stop did not cancel the next run")
        if "expected_playbook_state_before_forward" in fixture:
            handle = ag.get_playbook()
            playbook_state_before_forward = copy.deepcopy(handle.get_state()) if handle is not None else None
        for child_spec in fixture.get("child_agents") or []:
            child_options = dict(child_spec.get("options") or {})
            owner = child_spec["namespace"]+"."+child_spec["name"]
            if owner in contexts: child_options["executionContext"] = contexts[owner]
            if "runtime_script" in child_spec: child_options["runtime"] = ScriptedCodeRuntime(child_spec["runtime_script"])
            if "runtime_engine" in child_spec:
                child_options["runtime"] = _AxQuickJsRuntime()
            child = agent(child_spec["signature"], child_options)
            ag.add_child_agent(child_spec["namespace"], child_spec["name"], child)
        if "set_instruction" in fixture:
            ag.set_instruction(fixture.get("set_instruction") or "")
        if "add_actor_instruction" in fixture:
            ag.add_actor_instruction(fixture.get("add_actor_instruction") or "")
        if "set_state" in fixture:
            ag.set_state(fixture.get("set_state") or {})
        if "restore_runtime_state" in fixture:
            ag.restore_runtime_state(fixture.get("restore_runtime_state") or {})
        if "apply_components" in fixture:
            ag.apply_optimized_components(copy.deepcopy(fixture["apply_components"]))
        forward_runs = fixture.get("forward_runs")
        if forward_runs:
            output = []
            for run in forward_runs:
                state_action = run.get("state_action")
                if state_action == "reset":
                    ag.restore_runtime_state({})
                elif state_action == "restore_saved":
                    if saved_runtime_state is None:
                        raise FixtureError("restore_saved requires an earlier save_runtime_state run")
                    restored = ag.restore_runtime_state(copy.deepcopy(saved_runtime_state))
                    state_roundtrip_projection["restored"] = {
                        "loaded_skill_docs": restored.get("loaded_skill_docs") or [],
                    }
                if run.get("set_signature"):
                    ag.set_signature(run["set_signature"])
                forward_options = copy.deepcopy(run.get("forward_options") or {})
                if semantic_observers_enabled:
                    if "onUsedSkills" in forward_options:
                        forward_options["onUsedSkills"] = _semantic_observer("forward.used_skills")
                    if "onUsedMemories" in forward_options:
                        forward_options["onUsedMemories"] = _semantic_observer("forward.used_memories")
                if forward_runtime is not None and not run.get("without_runtime"):
                    forward_options["runtime"] = forward_runtime
                output.append(ag.forward(client, run.get("input") or {}, forward_options))
                run_exported = ag.export_runtime_state()
                if run.get("save_runtime_state"):
                    saved_runtime_state = copy.deepcopy(run_exported)
                    state_roundtrip_projection["saved"] = {
                        "loaded_skill_docs": run_exported.get("loaded_skill_docs") or [],
                    }
                run_state_projections.append({
                    "loaded_skill_docs": run_exported.get("loaded_skill_docs") or [],
                    "loaded_memories": run_exported.get("loaded_memories") or [],
                    "used_skills": run_exported.get("used_skills") or [],
                    "used_memories": run_exported.get("used_memories") or [],
                })
        else:
            forward_options = copy.deepcopy(fixture.get("forward_options") or {})
            if semantic_observers_enabled:
                if "onUsedSkills" in forward_options:
                    forward_options["onUsedSkills"] = _semantic_observer("forward.used_skills")
                if "onUsedMemories" in forward_options:
                    forward_options["onUsedMemories"] = _semantic_observer("forward.used_memories")
            forward_options.update(control_options)
            if forward_runtime is not None:
                forward_options["runtime"] = forward_runtime
            if "expected_turn_records" in fixture or "turn_record_error" in fixture or "expected_turn_record_identities" in fixture:
                def _record_turn(record):
                    if "turn_record_error" in fixture:
                        raise RuntimeError(fixture["turn_record_error"])
                    turn_records.append(record)
                forward_options["on_turn_record"] = _record_turn
            if streaming:
                stop_after = fixture.get("stop_after_deltas")
                stream = ag.streaming_forward(client, fixture.get("input") or {}, forward_options)
                try:
                    for delta in stream:
                        stream_deltas.append(delta)
                        if len(stream_deltas) == stop_after:
                            break
                finally:
                    stream.close()
                output = ag.state.get("last_output") if stop_after is None else None
            else:
                output = ag.forward(client, fixture.get("input") or {}, forward_options)
    except AxAgentClarificationError as exc:
        expected = fixture.get("expected_error_contains")
        if expected and expected in str(exc):
            if "expected_clarification" in fixture:
                _assert_subset(exc.clarification, fixture["expected_clarification"], "clarification")
            if "expected_clarification_state" in fixture:
                _assert_subset(exc.state, fixture["expected_clarification_state"], "clarification state")
            if ag is not None:
                _assert_agent_trace(ag, fixture)
            _assert_agent_turn_records(fixture, ag, turn_records)
            _assert_agent_run_projections(fixture, ag, client, stream_deltas, control_events, observer_calls, observer_marks)
            return
        raise
    except Exception as exc:
        expected = fixture.get("expected_error_contains")
        if expected and expected in str(exc):
            if ag is not None:
                _assert_agent_trace(ag, fixture)
            # A run that fails still hands over a record for every call.
            _assert_agent_turn_records(fixture, ag, turn_records)
            _assert_agent_run_projections(fixture, ag, client, stream_deltas, control_events, observer_calls, observer_marks)
            return
        raise
    if "expected_error_contains" in fixture:
        raise FixtureError("expected agent forward to fail")
    if "expected_output" in fixture:
        _assert_equal(output, fixture["expected_output"], "agent output")
    _assert_speak_requests(fixture, client)
    _assert_agent_run_projections(fixture, ag, client, stream_deltas, control_events, observer_calls, observer_marks)
    if "expected_run_state_projections" in fixture:
        _assert_equal(run_state_projections, fixture["expected_run_state_projections"], "agent run state projections")
    if "expected_state_roundtrip_projection" in fixture:
        _assert_equal(state_roundtrip_projection, fixture["expected_state_roundtrip_projection"], "agent state roundtrip projection")
    if "expected_observer_transcript" in fixture:
        _assert_equal(semantic_observer_transcript, fixture["expected_observer_transcript"], "agent observer transcript")
    if fixture.get("observer_throws") and not observer_called[0]:
        raise FixtureError("citation observer was not called")
    for key, expected in (fixture.get("expected_mcp_calls") or {}).items():
        actual = [{"name":r["params"]["name"],"arguments":r["params"]["arguments"]} for r in mcp_transports[key].requests if r["method"]=="tools/call"]
        _assert_equal(actual, expected, "delegated MCP calls "+key)
    for check in fixture.get("expected_request_checks") or []:
        requests = decision_client.requests if check.get("decision") else client.requests
        request=requests[check["index"]]; text=json.dumps(request)
        for value in check.get("contains",[]):
            if value not in text: raise FixtureError("Child request missing "+value)
        for value in check.get("not_contains",[]):
            if value in text: raise FixtureError("Child request exposed "+value)
        if check.get("functions_absent") and request.get("functions"): raise FixtureError("Agent runtime tools leaked into model-native functions")
    # Each stage's first request in full: every message's role and content.
    for expected_first in fixture.get("expected_stage_first_requests") or []:
        position = expected_first["index"]
        if position >= len(client.requests):
            raise FixtureError(f"no request {position} for the {expected_first['stage']} stage")
        prompt = client.requests[position].get("chat_prompt") or []
        actual_messages = [{"role": message.get("role"), "content": message.get("content")} for message in prompt]
        _assert_equal(actual_messages, expected_first["messages"], f"{expected_first['stage']} first request")
    if "expected_request_count" in fixture and len(client.requests) != fixture["expected_request_count"]:
        raise FixtureError(f"expected {fixture['expected_request_count']} requests, got {len(client.requests)}")
    # Every chat call's options carry these (a forward option each stage gets).
    if "expected_chat_options_all_subset" in fixture:
        if not client.chat_options:
            raise FixtureError("fixture expected chat options but none were recorded")
        for index, options in enumerate(client.chat_options):
            _assert_subset(options, fixture["expected_chat_options_all_subset"], f"chat options {index}")
    # The stage identity each chat call carried, in call order.
    if "expected_chat_stage_identities" in fixture:
        identities = []
        for options in client.chat_options:
            options = options or {}
            identities.append(options.get("stageIdentity", options.get("stage_identity")))
        _assert_equal(identities, fixture["expected_chat_stage_identities"], "chat stage identities")
    _assert_agent_turn_records(fixture, ag, turn_records)
    for stage, expected_contract in (fixture.get("expected_reply_contracts") or {}).items():
        _assert_equal(ag.get_reply_contract(stage), expected_contract, f"{stage} reply contract")
    projection = fixture.get("exact_observable_projection") or {}
    if "stateRoundtrip" in projection:
        _assert_equal(state_roundtrip_projection, projection["stateRoundtrip"], "exact agent state roundtrip projection")
    if "ranking" in projection:
        executor_system = ""
        executor_user = ""
        for request in client.requests:
            prompt = request.get("chat_prompt") or request.get("chatPrompt") or []
            system = "\n".join(
                str(message.get("content", ""))
                for message in prompt
                if isinstance(message, dict) and message.get("role") == "system"
            )
            if "You (`executor`)" not in system:
                continue
            executor_system = system
            executor_user = "\n".join(
                str(message.get("content", ""))
                for message in prompt
                if isinstance(message, dict) and message.get("role") == "user"
            )
            break
        actual_ranking = {
            "hasLikelyRelevant": "Likely Relevant" in executor_system,
            "matches": {
                str(probe.get("label")): str(probe.get("needle")) in executor_user
                for probe in fixture.get("ranking_probe") or []
            },
        }
        _assert_equal(actual_ranking, projection["ranking"], "exact agent ranking projection")
    if "stageRequests" in projection:
        actual_stage_requests = []
        for request in client.requests:
            prompt = request.get("chat_prompt") or request.get("chatPrompt") or []
            system = "\n".join(
                json.dumps(message.get("content", ""), sort_keys=True)
                if not isinstance(message.get("content", ""), str)
                else message.get("content", "")
                for message in prompt
                if isinstance(message, dict) and message.get("role") == "system"
            )
            user = "\n".join(
                json.dumps(message.get("content", ""), sort_keys=True)
                if not isinstance(message.get("content", ""), str)
                else message.get("content", "")
                for message in prompt
                if isinstance(message, dict) and message.get("role") == "user"
            )
            stage = "distiller" if "You (`distiller`)" in system else "executor" if "You (`executor`)" in system else "responder"
            actual_stage_requests.append({
                "stage": stage,
                "availableSkills": _semantic_available_skills_index(system),
                "loadedSkills": _semantic_prompt_field(user, "Loaded Skills"),
                "memories": _semantic_prompt_field(user, "Memories"),
                "relevanceHints": _semantic_prompt_field(user, "Relevance Hints"),
            })
        _assert_equal(actual_stage_requests, projection["stageRequests"], "exact agent stage request projection")
    if "expected_request_contains" in fixture:
        request_text = json.dumps(client.requests, sort_keys=True)
        for item in fixture.get("expected_request_contains") or []:
            if str(item) not in request_text:
                raise FixtureError(f"agent request missing {item!r}: {request_text}")
    if "expected_stage_report" in fixture:
        report = ag.get_last_run_report()
        expected = fixture["expected_stage_report"]
        _assert_equal(report["status"], expected["status"], "agent stage report status")
        _assert_equal(
            [{key: event[key] for key in ("path", "status")} for event in report["events"]],
            expected["events"],
            "agent stage report events",
        )
    if "expected_decision_requests" in fixture:
        _assert_equal(len(decision_client.requests), fixture["expected_decision_requests"], "advisory requests")
    if "expected_stage_request_not_contains" in fixture:
        for raw in fixture["expected_stage_request_not_contains"]:
            index = int(raw.get("index", 0))
            text = json.dumps(client.requests[index], sort_keys=True) if index < len(client.requests) else ""
            for item in raw.get("absent") or []:
                if str(item) in text:
                    raise FixtureError(f"agent request {index} unexpectedly contained {item!r}: {text}")
    if "expected_stage_request_subset" in fixture:
        for raw in fixture["expected_stage_request_subset"]:
            index = int(raw.get("index", 0))
            if index >= len(client.requests):
                raise FixtureError(f"missing agent request index {index}")
            _assert_subset(client.requests[index], raw.get("request") or {}, f"agent request {index}")
    if "expected_cached_request_indices" in fixture:
        for index in fixture.get("expected_cached_request_indices") or []:
            idx = int(index)
            if idx >= len(client.requests):
                raise FixtureError(f"missing cached request index {idx}")
            prompt = client.requests[idx].get("chat_prompt") or []
            if not any(isinstance(message, dict) and message.get("cache") is True for message in prompt):
                raise FixtureError(f"agent request {idx} did not contain a cached prompt message: {prompt!r}")
    if "expected_chat_log_subset" in fixture:
        _assert_list_subset(ag.get_chat_log(), fixture["expected_chat_log_subset"], "agent chat log")
    if "expected_state" in fixture:
        _assert_subset(ag.get_state(), fixture["expected_state"], "agent state")
    if "expected_playbook_state" in fixture:
        handle = ag.get_playbook()
        _assert_equal(handle.get_state() if handle is not None else None, fixture["expected_playbook_state"], "agent playbook state")
    if "expected_playbook_state_before_forward" in fixture:
        _assert_equal(playbook_state_before_forward, fixture["expected_playbook_state_before_forward"], "agent playbook state before the first forward")
    if fixture.get("expected_playbook_wall_clock"):
        handle = ag.get_playbook()
        state = handle.get_state() if handle is not None else {}
        _assert_wall_clock_timestamps(
            [(state.get("playbook") or {}).get("updatedAt"), ((state.get("artifact") or {}).get("playbook") or {}).get("updatedAt")],
            wall_clock_start,
            time.time(),
            "agent playbook updatedAt",
        )
    if fixture.get("expected_playbook_config_unchanged"):
        # The caller's playbook config, less the student client the runner
        # added, is what the fixture passed.
        config = agent_options.get("playbook")
        config = {key: value for key, value in config.items() if key != "studentAI"} if isinstance(config, dict) else config
        _assert_equal(config, (fixture.get("options") or {}).get("playbook"), "caller's playbook config")
    exported = ag.export_runtime_state()
    if "expected_runtime_contract_subset" in fixture:
        _assert_subset(ag.get_runtime_contract(), fixture["expected_runtime_contract_subset"], "runtime contract")
    if "expected_exported_state_subset" in fixture:
        _assert_subset(exported, fixture["expected_exported_state_subset"], "runtime state")
    for expected_key, state_key, label in (
        ("expected_loaded_skill_docs", "loaded_skill_docs", "loaded skills exact"),
        ("expected_loaded_memories", "loaded_memories", "loaded memories exact"),
        ("expected_used_skills", "used_skills", "used skills exact"),
        ("expected_used_memories", "used_memories", "used memories exact"),
    ):
        if expected_key in fixture:
            _assert_equal(exported.get(state_key) or [], fixture[expected_key], label)
    if "expected_context_events_subset" in fixture:
        _assert_list_subset(exported.get("context_events") or [], fixture["expected_context_events_subset"], "agent context events")
    if "expected_action_log_subset" in fixture:
        _assert_list_subset(exported.get("action_log") or [], fixture["expected_action_log_subset"], "action log")
    if runtime is not None and "expected_executed" in fixture:
        _assert_equal(runtime.executed, fixture["expected_executed"], "executed code")
    _assert_agent_trace(ag, fixture)


def _agent_request_stage(request):
    # Which part of the agent run sent a model request, by its system prompt.
    prompt = request.get("chat_prompt") or request.get("chatPrompt") or []
    system = ""
    if prompt and isinstance(prompt[0], dict) and prompt[0].get("role") == "system":
        system = str(prompt[0].get("content", ""))
    if "You (`distiller`)" in system:
        return "distiller"
    if "You (`executor`)" in system:
        return "executor"
    if "`Generator answer`" in system or "`Question context`" in system:
        return "playbook"
    if "Your task is to generate new fields: `Completion`" in system:
        # The ports' runtime-less distiller or executor (port-only).
        return "runtime_less"
    if "context-map Distiller" in system or "context-map Cartographer" in system:
        return "context_map"
    return "responder"


def _assert_agent_run_projections(fixture, ag, client, deltas, control_events, observer_calls, observer_marks):
    if fixture.get("kind") == "agent_streaming_forward" or "expected_deltas" in fixture:
        _assert_equal(deltas, fixture.get("expected_deltas") or [], "agent streaming deltas")
    if "expected_control_events" in fixture:
        _assert_equal(control_events, fixture["expected_control_events"], "agent run control events")
    _assert_request_roles(fixture, client)
    if "expected_observer_calls" in fixture:
        _assert_equal(observer_calls, fixture["expected_observer_calls"], "agent observer calls")
    if "expected_transcript" in fixture:
        marks = list(observer_marks)
        transcript = []
        for index, request in enumerate(client.requests):
            while marks and marks[0][0] <= index:
                transcript.append(marks.pop(0)[1])
            transcript.append("request:" + _agent_request_stage(request))
        transcript.extend(label for _, label in marks)
        _assert_equal(transcript, fixture["expected_transcript"], "agent run transcript")
    if "expected_chat_log_shape" in fixture and ag is not None:
        shape = [{"name": entry.get("name"), "stage": entry.get("stage")} for entry in ag.get_chat_log()]
        _assert_equal(shape, fixture["expected_chat_log_shape"], "agent chat log shape")


def _assert_agent_turn_records(fixture, ag, turn_records):
    if "expected_turn_records" in fixture:
        _assert_equal(turn_records, fixture["expected_turn_records"], "turn records")
    # The stage identity of each turn record, in order.
    if "expected_turn_record_identities" in fixture:
        identities = [record.get("identity") for record in turn_records]
        _assert_equal(identities, fixture["expected_turn_record_identities"], "turn record identities")
    expected = fixture.get("expected_logged_session_options")
    if expected is None:
        return
    # With on_turn_record set, the action log and the trace still encode as
    # JSON, and each logged create_session entry keeps the run's JSON options
    # without the callback.
    action_log = ag.get_action_log()
    trace = ag.export_trace()
    try:
        json.dumps(action_log)
        json.dumps(trace)
    except (TypeError, ValueError) as exc:
        raise FixtureError(f"agent action log or trace does not encode as JSON: {exc}") from exc
    sources = (
        ("action log", [entry for entry in action_log if isinstance(entry, dict)]),
        ("trace", [event.get("payload") for event in (trace.get("events") or []) if isinstance(event, dict) and isinstance(event.get("payload"), dict)]),
    )
    for label, entries in sources:
        logged = [entry.get("options") for entry in entries if entry.get("action") == "create_session"]
        if not logged:
            raise FixtureError(f"{label} has no create_session entry")
        for options in logged:
            _assert_subset(options, expected, f"{label} create_session options")
            for key in ("onTurnRecord", "on_turn_record"):
                if key in (options or {}):
                    raise FixtureError(f"{label} create_session options log {key}")


def _assert_agent_trace(ag, fixture):
    if "expected_usage_subset" in fixture:
        _assert_subset(ag.get_usage(), fixture["expected_usage_subset"], "agent usage")
    if "expected_chat_log_length" in fixture:
        _assert_equal(len(ag.get_chat_log()), fixture["expected_chat_log_length"], "agent chat log length")
    trace = ag.export_trace()
    if "expected_trace_subset" in fixture:
        _assert_subset(trace, fixture["expected_trace_subset"], "agent trace")
    if "expected_trace_event_kinds" in fixture:
        kinds = [event.get("kind") for event in trace.get("events") or []]
        _assert_equal(kinds, fixture["expected_trace_event_kinds"], "agent trace event kinds")
    if fixture.get("replay_trace"):
        replay_fixtures = dict(fixture.get("replay_fixtures") or {})
        if "expected_trace_event_kinds" in fixture and "expected_event_kinds" not in replay_fixtures:
            replay_fixtures["expected_event_kinds"] = fixture["expected_trace_event_kinds"]
        if "expected_output" in fixture and "expected_output" not in replay_fixtures:
            replay_fixtures["expected_output"] = fixture["expected_output"]
        replayed = ag.replay_trace(trace, replay_fixtures)
        if "expected_replay_result_subset" in fixture:
            _assert_subset(replayed, fixture["expected_replay_result_subset"], "agent replay")
        else:
            _assert_subset(replayed, {"ok": True, "status": "replayed"}, "agent replay")


def _run_agent_playbook_coverage(fixture):
    for case in fixture.get("cases") or []:
        actual = _agent_collect_covered_failure_signatures(case.get("snapshot") or {})
        _assert_equal(actual, case.get("expected_covered") or [], f"playbook coverage {case.get('name')}")


def _evolve_script(responses):
    # Several responses play in order for each case; a single one repeats.
    if len(responses) > 1:
        return [copy.deepcopy(item) for item in responses]
    return [copy.deepcopy(responses[0]) for _ in range(32)]


def _run_agent_playbook_evolve(fixture):
    responses = fixture.get("responses") or [{}]
    teacher_spec = fixture.get("teacher_client")
    for case in fixture.get("cases") or []:
        client = ConformanceScriptedAI(_evolve_script(responses))
        # A configured teacher runs the playbook's reflector/curator and the
        # evolve weakness miner; otherwise the student client does.
        teacher = client
        if teacher_spec is not None:
            teacher = ConformanceScriptedAI(_evolve_script(fixture.get("teacher_responses") or responses), **_scripted_client_kwargs(teacher_spec))
        runtime = ScriptedCodeRuntime(
            copy.deepcopy(fixture.get("runtime_script") or []),
            language=fixture.get("runtime_language", "Python"),
        )
        agent_options = copy.deepcopy(fixture.get("options") or {})
        # runtime_on_evolve: the agent gets only a runtime descriptor and the
        # runtime goes on the evolve call, as the examples pass it.
        runtime_on_evolve = bool(fixture.get("runtime_on_evolve"))
        agent_options["runtime"] = {"language": fixture.get("runtime_language", "Python")} if runtime_on_evolve else runtime
        ag = agent(fixture.get("signature", "question:string -> answer:string"), agent_options)
        playbook = ag.playbook({
            "target": "responder",
            "studentAI": client,
            "teacherAI": teacher,
            "maxEpochs": 1,
            **copy.deepcopy(case.get("playbook_options") or {}),
        })
        seed = fixture.get("seed")
        if isinstance(seed, dict):
            playbook.load(copy.deepcopy(seed))
        before = json.dumps(playbook.to_json(), sort_keys=True, separators=(",", ":"))
        evolve_options = copy.deepcopy(case.get("options") or {})
        if teacher_spec is not None:
            evolve_options["teacherAI"] = teacher
        if runtime_on_evolve:
            evolve_options["runtime"] = runtime
        actual = playbook.evolve(copy.deepcopy(fixture.get("dataset") or {}), evolve_options)
        outcomes = actual.get("outcomes") or []
        expected = case.get("expected") or {}
        if "outcome_count" in expected:
            _assert_equal(len(outcomes), expected["outcome_count"], f"playbook evolve {case.get('name')} outcome count")
        if "expected_teacher_request_count" in case and len(teacher.requests) != case["expected_teacher_request_count"]:
            raise FixtureError(f"playbook evolve {case.get('name')} expected {case['expected_teacher_request_count']} teacher requests, got {len(teacher.requests)}")
        if "expected_teacher_system_prompts" in case:
            # Each teacher request's system prompt, in call order, byte for byte.
            prompts = [
                message.get("content")
                for request in teacher.requests
                for message in (request.get("chat_prompt") or [])
                if message.get("role") == "system"
            ]
            _assert_equal(prompts, case["expected_teacher_system_prompts"], f"playbook evolve {case.get('name')} teacher system prompts")
        if "expected_teacher_user_messages" in case:
            # Each teacher request's user message, in call order, byte for byte.
            messages = [
                message.get("content")
                for request in teacher.requests
                for message in (request.get("chat_prompt") or [])
                if message.get("role") == "user"
            ]
            _assert_equal(messages, case["expected_teacher_user_messages"], f"playbook evolve {case.get('name')} teacher user messages")
        if not outcomes:
            if expected.get("outcome_count") == 0:
                continue
            raise FixtureError(f"playbook evolve {case.get('name')} produced no outcome: {actual}")
        outcome = outcomes[0]
        if "accepted" in expected:
            _assert_equal(outcome.get("accepted"), expected["accepted"], f"playbook evolve {case.get('name')} accepted")
        if "metricCallsUsed" in expected:
            _assert_equal(actual.get("metricCallsUsed"), expected["metricCallsUsed"], f"playbook evolve {case.get('name')} metric calls")
        if "heldIn" in expected:
            _assert_subset(outcome.get("heldIn") or {}, expected["heldIn"], f"playbook evolve {case.get('name')} held-in")
        if "reason_contains" in expected and expected["reason_contains"] not in str(outcome.get("reason", "")):
            raise FixtureError(f"playbook evolve {case.get('name')} reason missing {expected['reason_contains']!r}: {outcome}")
        after_state = playbook.to_json()
        if case.get("expected_rollback"):
            after = json.dumps(after_state, sort_keys=True, separators=(",", ":"))
            _assert_equal(after, before, f"playbook evolve {case.get('name')} byte-exact rollback")
        if "expected_exported_state_subset" in case:
            _assert_subset(after_state, case["expected_exported_state_subset"], f"playbook evolve {case.get('name')} exported state")


def _run_agent_runtime_policy(fixture):
    ag = None
    try:
        ag = agent(fixture.get("signature", "question:string -> answer:string"), fixture.get("options") or {})
        if "set_signature" in fixture:
            ag.set_signature(fixture.get("set_signature"))
        if "discover" in fixture:
            result = ag.discover(fixture.get("discover") or {})
            if "expected_discover_result" in fixture:
                _assert_equal(result, fixture.get("expected_discover_result"), "discover result")
        if "recall" in fixture:
            result = ag.recall(fixture.get("recall") or [])
            if "expected_recall_result" in fixture:
                _assert_equal(result, fixture.get("expected_recall_result"), "recall result")
        if "used" in fixture:
            used = fixture.get("used") or {}
            result = ag.used(used.get("id"), used.get("reason"), used.get("stage", "executor"))
            if "expected_used_result" in fixture:
                _assert_equal(result, fixture.get("expected_used_result"), "used result")
        if "invoke_callable" in fixture:
            call = fixture.get("invoke_callable") or {}
            result = ag.invoke_callable(call.get("qualified_name") or call.get("name"), call.get("args") or {})
            if "expected_callable_result_subset" in fixture:
                _assert_subset(result, fixture.get("expected_callable_result_subset"), "callable result")
        if "replay_trace_input" in fixture:
            result = ag.replay_trace(fixture.get("replay_trace_input") or {}, fixture.get("replay_fixtures") or {})
            if "expected_replay_result_subset" in fixture:
                _assert_subset(result, fixture.get("expected_replay_result_subset"), "agent replay")
        if "restore_runtime_state" in fixture:
            ag.restore_runtime_state(fixture.get("restore_runtime_state") or {})
        if "context_operation" in fixture:
            result = _agent_context_fixture_result(ag.state, fixture)
            if "expected_context_result" in fixture:
                _assert_equal(result, fixture.get("expected_context_result"), "agent context result")
            if "expected_context_result_subset" in fixture:
                _assert_subset(result, fixture.get("expected_context_result_subset"), "agent context result")
            if "expected_context_events_subset" in fixture:
                exported = (result or {}).get("exported") or {}
                _assert_list_subset(exported.get("context_events") or [], fixture.get("expected_context_events_subset"), "agent context events")
        if "final_payload" in fixture:
            payload = _normalize_agent_final_payload(fixture.get("final_payload"))
            _assert_equal(payload, fixture.get("expected_final_payload"), "final payload")
        if "clarification_payload" in fixture:
            payload = _normalize_agent_clarification_payload(fixture.get("clarification_payload"))
            _assert_equal(payload, fixture.get("expected_clarification_payload"), "clarification payload")
    except Exception as exc:
        expected = fixture.get("expected_error_contains")
        if expected and expected in str(exc):
            return
        raise
    if "expected_error_contains" in fixture:
        raise FixtureError("expected agent runtime policy fixture to fail")
    if "native_cases" in fixture:
        for case in fixture["native_cases"]:
            selected=_agent_native_callables(ag.state,case.get("features",{}),case.get("options",{}))
            _assert_equal([item["qualified_name"] for item in selected],case["expected"],"native agent selection")
    if "expected_runtime_contract_subset" in fixture:
        _assert_subset(ag.get_runtime_contract(), fixture["expected_runtime_contract_subset"], "runtime contract")
    # Each stage's reply contract, from the agent and from its signature and
    # options alone (AxAgent.reply_contract_for); both are TS's.
    for stage, expected_contract in (fixture.get("expected_reply_contracts") or {}).items():
        _assert_equal(ag.get_reply_contract(stage), expected_contract, f"{stage} reply contract")
        static_contract = AxAgent.reply_contract_for(
            fixture.get("signature", "question:string -> answer:string"), fixture.get("options") or {}, stage)
        _assert_equal(static_contract, expected_contract, f"{stage} reply contract without an agent")
    if "expected_policy_subset" in fixture:
        _assert_subset(ag.get_policy(), fixture["expected_policy_subset"], "agent policy")
    if "expected_policy_registry_subset" in fixture:
        _assert_subset(ag.get_policy_registry(), fixture["expected_policy_registry_subset"], "policy registry")
    if "expected_state_subset" in fixture:
        _assert_subset(ag.get_state(), fixture["expected_state_subset"], "agent state")
    registry = ag.get_policy_registry()
    if "expected_actor_primitives_subset" in fixture:
        _assert_list_subset(registry.get("actor_primitives") or [], fixture["expected_actor_primitives_subset"], "actor primitives")
    if "expected_protocol_actions_subset" in fixture:
        _assert_list_subset(registry.get("protocol_actions") or [], fixture["expected_protocol_actions_subset"], "protocol actions")
    if "expected_runtime_globals_subset" in fixture:
        _assert_list_subset(registry.get("runtime_globals") or [], fixture["expected_runtime_globals_subset"], "runtime globals")
    if "expected_host_boundaries_subset" in fixture:
        _assert_list_subset(registry.get("host_boundaries") or [], fixture["expected_host_boundaries_subset"], "host boundaries")
    if "expected_callable_inventory_subset" in fixture:
        _assert_list_subset(ag.get_callable_inventory(), fixture["expected_callable_inventory_subset"], "callable inventory")
    if "expected_discovery_catalog_subset" in fixture:
        _assert_list_subset(ag.get_discovery_catalog(), fixture["expected_discovery_catalog_subset"], "discovery catalog")
    state = ag.export_runtime_state()
    if "expected_discovered_tool_docs_subset" in fixture:
        _assert_list_subset(state.get("discovered_tool_docs") or [], fixture["expected_discovered_tool_docs_subset"], "discovered tools")
    if "expected_loaded_skill_docs_subset" in fixture:
        _assert_list_subset(state.get("loaded_skill_docs") or [], fixture["expected_loaded_skill_docs_subset"], "loaded skills")
    if "expected_loaded_memories_subset" in fixture:
        _assert_list_subset(state.get("loaded_memories") or [], fixture["expected_loaded_memories_subset"], "loaded memories")
    if "expected_used_memories_subset" in fixture:
        _assert_list_subset(state.get("used_memories") or [], fixture["expected_used_memories_subset"], "used memories")
    if "expected_used_skills_subset" in fixture:
        _assert_list_subset(state.get("used_skills") or [], fixture["expected_used_skills_subset"], "used skills")
    if "expected_guidance_log_subset" in fixture:
        _assert_list_subset(state.get("guidance_log") or [], fixture["expected_guidance_log_subset"], "guidance log")
    if "expected_function_call_traces_subset" in fixture:
        _assert_list_subset(state.get("function_call_traces") or [], fixture["expected_function_call_traces_subset"], "function call traces")
    if "expected_policy_trace_subset" in fixture:
        _assert_list_subset(state.get("policy_trace") or [], fixture["expected_policy_trace_subset"], "policy trace")
    if "expected_action_log_subset" in fixture:
        _assert_list_subset(state.get("action_log") or [], fixture["expected_action_log_subset"], "action log")
    if "expected_exported_state_subset" in fixture:
        _assert_subset(state, fixture["expected_exported_state_subset"], "exported runtime state")
    if "expected_optimizer_metadata_subset" in fixture:
        _assert_subset(ag.get_optimizer_metadata(), fixture["expected_optimizer_metadata_subset"], "optimizer metadata")
    _assert_agent_trace(ag, fixture)


def _run_agent_runtime_session(fixture):
    ag = agent(fixture.get("signature", "question:string -> answer:string"), fixture.get("options") or {})
    runtime = ScriptedCodeRuntime(
        fixture.get("runtime_script") or [],
        capabilities=fixture.get("runtime_capabilities") or {},
    )
    caught_expected_error = False
    result = None
    try:
        operation = fixture.get("operation", "test")
        if operation == "test":
            result = ag.test(
                runtime,
                fixture.get("code", ""),
                fixture.get("context_values") or fixture.get("input") or {},
                fixture.get("runtime_options") or {},
            )
        elif operation == "steps":
            result = None
            for step in fixture.get("steps") or []:
                if "restore_session_state" in step:
                    ag.restore_session_state(step.get("restore_session_state") or {})
                result = ag.execute_actor_step(
                    runtime,
                    step.get("code", ""),
                    step.get("values") or fixture.get("context_values") or fixture.get("input") or {},
                    step.get("options") or {},
                )
                if step.get("inspect"):
                    ag.inspect_runtime()
                if step.get("export_session_state"):
                    ag.export_session_state()
            if fixture.get("close_runtime_session"):
                ag.close_runtime_session()
        elif operation == "reserved":
            result = ag.test(runtime, fixture.get("code", ""), fixture.get("context_values") or {}, {})
        else:
            raise FixtureError(f"unknown agent runtime session operation {operation!r}")
    except Exception as exc:
        expected = fixture.get("expected_error_contains")
        if expected and expected in str(exc):
            caught_expected_error = True
            result = None
        else:
            raise
    if "expected_error_contains" in fixture and not caught_expected_error:
        raise FixtureError("expected agent runtime session fixture to fail")
    if "expected_result_subset" in fixture:
        _assert_subset(result, fixture["expected_result_subset"], "runtime result")
    if "expected_result" in fixture:
        _assert_equal(result, fixture["expected_result"], "runtime result")
    exported = ag.export_runtime_state()
    if "expected_exported_state_subset" in fixture:
        _assert_subset(exported, fixture["expected_exported_state_subset"], "runtime state")
    if "expected_action_log_subset" in fixture:
        _assert_list_subset(exported.get("action_log") or [], fixture["expected_action_log_subset"], "action log")
    if "expected_status_log_subset" in fixture:
        _assert_list_subset(exported.get("status_log") or [], fixture["expected_status_log_subset"], "status log")
    if "expected_session_count" in fixture and len(runtime.sessions) != fixture["expected_session_count"]:
        raise FixtureError(f"expected {fixture['expected_session_count']} sessions, got {len(runtime.sessions)}")
    if "expected_closed_session_count" in fixture:
        closed_count = sum(1 for session in runtime.sessions if getattr(session, "closed", False))
        if closed_count != fixture["expected_closed_session_count"]:
            raise FixtureError(f"expected {fixture['expected_closed_session_count']} closed sessions, got {closed_count}")
    if "expected_executed" in fixture:
        _assert_equal(runtime.executed, fixture["expected_executed"], "executed code")
    if "expected_create_globals_subset" in fixture:
        if not runtime.create_requests:
            raise FixtureError("expected at least one runtime create_session request")
        _assert_subset(runtime.create_requests[-1].get("globals") or {}, fixture["expected_create_globals_subset"], "runtime create globals")
    if "expected_create_options_subset" in fixture:
        if not runtime.create_requests:
            raise FixtureError("expected at least one runtime create_session request")
        _assert_subset(runtime.create_requests[-1].get("options") or {}, fixture["expected_create_options_subset"], "runtime create options")
    if "expected_execute_options_subset" in fixture:
        if not runtime.execute_options:
            raise FixtureError("expected at least one runtime execute request")
        _assert_subset(runtime.execute_options[-1], fixture["expected_execute_options_subset"], "runtime execute options")
    if "expected_absent_execute_options" in fixture:
        if not runtime.execute_options:
            raise FixtureError("expected at least one runtime execute request")
        for options in runtime.execute_options:
            for key in fixture["expected_absent_execute_options"]:
                if isinstance(options, dict) and key in options:
                    raise FixtureError(f"runtime execute options unexpectedly contained {key!r}")
    if "expected_runtime_inspection" in fixture:
        _assert_equal(exported.get("runtime_inspection"), fixture["expected_runtime_inspection"], "runtime inspection")
    if "expected_runtime_inspection_contains" in fixture:
        actual_inspection = str(exported.get("runtime_inspection"))
        if fixture["expected_runtime_inspection_contains"] not in actual_inspection:
            raise FixtureError(f"runtime inspection expected to contain {fixture['expected_runtime_inspection_contains']!r}, got {actual_inspection!r}")
    if "expected_absent_runtime_session_globals" in fixture:
        globals_ = (exported.get("runtime_session_state") or {}).get("globals") or {}
        for key in fixture["expected_absent_runtime_session_globals"]:
            if isinstance(globals_, dict) and key in globals_:
                raise FixtureError(f"runtime session globals unexpectedly contained {key!r}")
    _assert_agent_trace(ag, fixture)


def _runtime_adapter_call(spec):
    name = spec.get("name")
    args = spec.get("args") or []
    kwargs = spec.get("kwargs") or {}
    if name == "result":
        return RuntimeEnvelope.result(args[0] if args else None)
    if name == "error":
        return RuntimeEnvelope.error(args[0] if args else "", args[1] if len(args) > 1 else kwargs.get("category", "runtime"))
    if name == "session_closed":
        return RuntimeEnvelope.session_closed(args[0] if args else "session closed")
    if name == "timeout":
        return RuntimeEnvelope.timeout(args[0] if args else "execution timed out")
    if name == "final":
        return RuntimeEnvelope.final(*args)
    if name == "ask_clarification":
        return RuntimeEnvelope.ask_clarification(*args)
    if name == "discover":
        return RuntimeEnvelope.discover(args[0] if args else {})
    if name == "recall":
        return RuntimeEnvelope.recall(args[0] if args else [])
    if name == "used":
        return RuntimeEnvelope.used(args[0] if args else {}, kwargs.get("reason"), kwargs.get("stage"))
    if name == "status":
        return RuntimeEnvelope.status(args[0] if args else "success", args[1] if len(args) > 1 else "")
    if name == "guide_agent":
        return RuntimeEnvelope.guide_agent(args[0] if args else "", args[1] if len(args) > 1 else None)
    raise FixtureError(f"unknown runtime adapter helper {name!r}")


def _run_agent_runtime_adapter(fixture):
    if "capabilities" in fixture:
        raw = fixture.get("capabilities") or {}
        caps = RuntimeCapabilities(
            inspect=raw.get("inspect", True),
            snapshot=raw.get("snapshot", True),
            patch=raw.get("patch", True),
            abort=raw.get("abort", False),
            language=raw.get("language", "JavaScript"),
            usage_instructions=raw.get("usage_instructions", ""),
        )
        if "expected_capabilities" in fixture:
            _assert_subset(caps.to_dict(), fixture["expected_capabilities"], "runtime capabilities")
    for spec in fixture.get("helper_calls") or []:
        actual = _runtime_adapter_call(spec)
        if "expected" in spec:
            _assert_equal(actual, spec["expected"], f"runtime helper {spec.get('name')}")
        if "expected_subset" in spec:
            _assert_subset(actual, spec["expected_subset"], f"runtime helper {spec.get('name')}")
        if spec.get("normalize"):
            normalized = _normalize_agent_runtime_step_result(actual, spec.get("code", "<adapter>"))
            if "expected_normalized_subset" in spec:
                _assert_subset(normalized, spec["expected_normalized_subset"], f"runtime helper normalized {spec.get('name')}")
    if fixture.get("run_session"):
        script = [{"expected_code": "adapter()", "result": _runtime_adapter_call(fixture["run_session"])}]
        session_fixture = {
            "signature": fixture.get("signature", "question:string -> answer:string"),
            "operation": "test",
            "code": "adapter()",
            "context_values": fixture.get("context_values") or {"question": "adapter"},
            "runtime_script": script,
            "expected_result_subset": fixture.get("expected_result_subset"),
            "expected_action_log_subset": fixture.get("expected_action_log_subset"),
            "expected_trace_event_kinds": fixture.get("expected_trace_event_kinds"),
            "expected_closed_session_count": fixture.get("expected_closed_session_count"),
        }
        _run_agent_runtime_session({k: v for k, v in session_fixture.items() if v is not None})


def _run_agent_runtime_protocol(fixture):
    runtime = _runtime_protocol_command(fixture.get("mode", "normal"))
    session = None
    try:
        operation = fixture.get("operation", "roundtrip")
        if operation == "roundtrip":
            capabilities = runtime._request("capabilities", None, {}).get("result")
            if "expected_capabilities_subset" in fixture:
                _assert_subset(capabilities, fixture["expected_capabilities_subset"], "protocol capabilities")
            session = runtime.create_session(fixture.get("create_globals") or {}, fixture.get("create_options") or {})
            result = session.execute(fixture.get("execute_code", "final()"), fixture.get("execute_options") or {})
            if "expected_execute_subset" in fixture:
                _assert_subset(result, fixture["expected_execute_subset"], "protocol execute")
            inspected = session.inspect_globals({})
            if "expected_inspect_subset" in fixture:
                _assert_subset(inspected, fixture["expected_inspect_subset"], "protocol inspect")
            snapshot = session.snapshot_globals({})
            if "expected_snapshot_subset" in fixture:
                _assert_subset(snapshot, fixture["expected_snapshot_subset"], "protocol snapshot")
            patched = session.patch_globals(fixture.get("patch_globals") or {}, {})
            if "expected_patch_subset" in fixture:
                _assert_subset(patched, fixture["expected_patch_subset"], "protocol patch")
            closed = session.close()
            if "expected_close_subset" in fixture:
                _assert_subset(closed, fixture["expected_close_subset"], "protocol close")
            return
        if operation == "execute_error":
            session = runtime.create_session(fixture.get("create_globals") or {}, fixture.get("create_options") or {})
            result = session.execute(fixture.get("execute_code", "timeout()"), fixture.get("execute_options") or {})
            if "expected_execute_subset" in fixture:
                _assert_subset(result, fixture["expected_execute_subset"], "protocol execute error")
            return
        if operation == "unknown_op":
            runtime._request("unknown_op", None, {})
            raise FixtureError("expected unknown protocol op to fail")
        if operation == "capabilities_error":
            runtime._request("capabilities", None, {})
            raise FixtureError("expected protocol capabilities request to fail")
        if operation == "unavailable":
            session = runtime.create_session(fixture.get("create_globals") or {}, fixture.get("create_options") or {})
            method = getattr(session, fixture.get("method", "inspect_globals"))
            method({})
            raise FixtureError("expected unavailable protocol method to fail")
        if operation == "session_mismatch":
            session = runtime.create_session(fixture.get("create_globals") or {}, fixture.get("create_options") or {})
            runtime._request("execute", "s1", {"code": fixture.get("execute_code", "final()"), "options": {}})
            raise FixtureError("expected protocol session mismatch to fail")
        raise FixtureError(f"unknown runtime protocol operation {operation!r}")
    except Exception as exc:
        expected = fixture.get("expected_error_contains")
        if expected and expected in str(exc):
            return
        raise
    finally:
        try:
            if session is not None:
                session.close()
        except Exception:
            pass
        try:
            runtime.shutdown()
        except Exception:
            pass


def _run_ai_chat(fixture):
    # A fixture can set (or, with null, unset) environment variables, and pins
    # the one-time warnings the request logs with expected_warnings.
    captured = []
    saved_env = {key: os.environ.get(key) for key in (fixture.get("env") or {})}
    try:
        for key, value in (fixture.get("env") or {}).items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = str(value)
        _core_ai_capture_warnings(captured.append)
        _run_ai_chat_request(fixture)
    finally:
        _core_ai_capture_warnings(None)
        for key, value in saved_env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
    if "expected_warnings" in fixture:
        _assert_equal(captured, fixture["expected_warnings"], "ai chat warnings")
    # Each fragment appears in a warning the call logged (a port's wording may differ).
    for fragment in fixture.get("expected_warnings_containing") or []:
        if not any(str(fragment) in message for message in captured):
            raise FixtureError(f"no ai chat warning contains {fragment!r}: {captured!r}")


def _run_ai_chat_request(fixture):
    transport = None
    try:
        client, transport = _openai_fixture_client(fixture)
        result = client.chat(fixture["request"], fixture.get("options"))
    except Exception as exc:
        expected = fixture.get("expected_error_contains")
        if expected and expected in str(exc):
            # A client that fails to build has sent nothing.
            if transport is not None:
                _assert_transport_request(fixture, transport)
            return
        raise
    if fixture.get("expected_error_contains"):
        raise FixtureError("expected AI chat request to fail")
    if "expected_output" in fixture:
        _assert_equal(result, fixture["expected_output"], "ai chat output")
    if "expected_request_after" in fixture:
        _assert_equal(fixture["request"], fixture["expected_request_after"], "ai chat input mutation")
    if "expected_estimated_cost" in fixture:
        actual_cost = client.get_estimated_cost(result.get("model_usage"))
        if abs(actual_cost - fixture["expected_estimated_cost"]) > 1e-12:
            raise FixtureError(f"estimated cost mismatch: {actual_cost} != {fixture['expected_estimated_cost']}")
    _assert_transport_request(fixture, transport)


def _run_ai_credential_wrapper(fixture):
    client, transport = _openai_fixture_client(fixture)
    router = MultiServiceRouter([{"key": "wrapped", "service": client}])
    router.chat(fixture.get("request") or {})
    _assert_transport_request(fixture, transport)


def _run_ai_embed(fixture):
    client, transport = _openai_fixture_client(fixture)
    result = client.embed(fixture["request"], fixture.get("options"))
    if "expected_output" in fixture:
        _assert_equal(result, fixture["expected_output"], "ai embed output")
    _assert_transport_request(fixture, transport)


def _run_ai_stream(fixture):
    client, transport = _openai_fixture_client(fixture)
    try:
        result = []
        for _ in range(int(fixture.get("stream_calls", 1))):
            result.extend(client.stream(fixture["request"], fixture.get("options")))
    except Exception as exc:
        expected = fixture.get("expected_error_contains")
        if expected and expected in str(exc):
            _assert_transport_request(fixture, transport)
            return
        raise
    if fixture.get("expected_error_contains"):
        raise FixtureError("expected AI stream request to fail")
    if "expected_output" in fixture:
        _assert_equal(result, fixture["expected_output"], "ai stream output")
    _assert_transport_request(fixture, transport)


def _run_ai_cancellation(fixture):
    reason = fixture["reason"]
    request = fixture["request"]
    program_max_elapsed_ms = fixture.get("program_max_elapsed_ms", 100)

    preflight_fixture = dict(fixture, transport_responses=[fixture["success_response"]])
    client, transport = _openai_fixture_client(preflight_fixture)
    token = AxCancellationToken(); token.cancel(reason)
    try:
        client.chat(request, {"cancellation": token})
        raise FixtureError("pre-cancelled provider request unexpectedly reached transport")
    except AxAIServiceAbortedError as error:
        if error.reason != reason or error.retryable: raise FixtureError("pre-cancelled provider error mismatch")
    if transport.requests: raise FixtureError("pre-cancelled provider request reached transport")

    cancellation_flow = flow({"id": "cancellation-flow"})
    cancellation_flow.execute("answer", ax("question:string -> answer:string"))
    programs = [
        ("AxGen", ax("question:string -> answer:string")),
        ("AxAgent", agent("question:string -> answer:string", {"actorMode":"completion"})),
        ("AxFlow", cancellation_flow),
    ]
    for program_name, program in programs:
        started = time.monotonic()
        try:
            program.forward(client, {"question": "cancel"}, {"cancellation": token, "infraRetries": 2})
            raise FixtureError(f"{program_name} ignored pre-cancelled forwarding")
        except AxAIServiceAbortedError as error:
            if error.reason != reason or error.retryable:
                raise FixtureError(f"{program_name} cancellation error mismatch")
        if (time.monotonic() - started) * 1000 > program_max_elapsed_ms:
            raise FixtureError(f"{program_name} cancellation was retried instead of returning promptly")
        if transport.requests:
            raise FixtureError(f"{program_name} cancellation reached transport")

    class BackoffTransport(ScriptedTransport):
        def stream_with_cancellation(self, next_request, cancellation):
            self.cancellations.append(cancellation)
            timer = threading.Timer(0.01, lambda: cancellation.cancel(reason))
            timer.daemon = True; timer.start()
            return self(next_request)

    backoff_fixture = dict(fixture, service_options=fixture["retry_options"], transport_responses=[fixture["retry_response"]])
    client, _ = _openai_fixture_client(backoff_fixture)
    backoff_transport = BackoffTransport([fixture["retry_response"]]); client.transport = backoff_transport
    backoff_token = AxCancellationToken(); started = time.monotonic()
    try:
        list(client.stream(request, {"cancellation": backoff_token}))
        raise FixtureError("provider retry backoff ignored cancellation")
    except AxAIServiceAbortedError as error:
        if error.reason != reason or error.retryable: raise FixtureError("provider retry cancellation error mismatch")
    if len(backoff_transport.requests) != 1 or backoff_transport.cancellations != [backoff_token]:
        raise FixtureError("provider retry cancellation attempted another request or skipped custom transport token")
    if (time.monotonic() - started) * 1000 > fixture["max_elapsed_ms"]:
        raise FixtureError("provider retry backoff cancellation was not prompt")

    stream_fixture = dict(fixture, transport_responses=[fixture["stream_response"]])
    client, stream_transport = _openai_fixture_client(stream_fixture)
    stream_token = AxCancellationToken(); stream = iter(client.stream(request, {"cancellation": stream_token}))
    next(stream); stream_token.cancel(reason)
    try:
        next(stream)
        raise FixtureError("provider stream yielded after cancellation")
    except AxAIServiceAbortedError as error:
        if error.reason != reason or error.retryable: raise FixtureError("provider stream cancellation error mismatch")
    if len(stream_transport.requests) != 1 or stream_transport.cancellations != [stream_token]:
        raise FixtureError("provider stream cancellation custom transport mismatch")


def _run_ai_before_execution(fixture):
    from . import agent, ax, flow

    client, transport = _openai_fixture_client(fixture)
    request = fixture["request"]
    options = fixture["call_options"]
    values = {"question": "Say hello."}
    spec = "question -> answer"
    expected = fixture["expected_event"]
    seen = []
    usage = []
    phase = "deny"
    cause = ValueError(fixture["callback_error"])

    def guard(event):
        seen.append(copy.deepcopy(event))
        event["context"]["attributes"]["tier"] = -1
        if event["operation"] == "embed":
            raise cause
        if phase == "nested":
            return event["operation"] != "chat"
        return phase == "allow"

    def deny(operation, call):
        start = len(seen)
        try:
            call()
        except AxExecutionDeniedError as error:
            _assert_equal(type(error).__name__, fixture["expected_denial"], "denial type")
            if operation == "embed" and error.__cause__ is not cause:
                raise FixtureError("guard exception was not retained")
        else:
            raise FixtureError(f"{operation} ignored execution guard")
        _assert_equal(seen[start]["operation"], operation, "guard operation")
        _assert_equal(seen[start]["context"], expected["context"], "guard context")
        _assert_equal(len(transport.requests), 0, "denied transport calls")

    set_before_execution(guard)
    set_usage_observer(usage.append)
    try:
        deny("chat", lambda: client.chat(request, options))
        _assert_equal({**seen[0], "provider": seen[0]["provider"].lower()},
                      {**expected, "provider": expected["provider"].lower()}, "direct guard metadata")
        deny("embed", lambda: client.embed({"texts": ["hello"]}, options))
        deny("chat", lambda: list(client.stream(request, options)))
        _assert_equal(seen[-1]["streaming"], True, "streaming guard flag")
        deny("speak", lambda: client.speak({"text": "hello"}, options))
        deny("transcribe", lambda: client.transcribe({"audio": {}}, options))
        deny("gen", lambda: ax(spec).forward(client, values, options))
        deny("agent", lambda: agent(spec).forward(client, values, options))
        deny("flow", lambda: flow().forward(client, values, options))
        phase = "nested"
        deny("flow", lambda: flow().execute("qa", ax(spec)).forward(client, values, options))
        _assert_equal([event["operation"] for event in seen[-3:]], ["flow", "gen", "chat"], "nested checks")
        _assert_equal(seen[-1]["executionPath"], "root/qa", "nested path")
        _assert_equal(seen[-1]["context"], expected["context"], "nested attribution")
        phase = "allow"
        client.chat(request, options)
        _assert_equal(len(transport.requests), 1, "allowed transport calls")
        _assert_equal([event["context"] for event in usage], [expected["context"]], "allowed usage attribution")
    finally:
        set_before_execution(None)
        set_usage_observer(None)


def _run_ai_usage_observer(fixture):
    client, _ = _openai_fixture_client(fixture)
    request = fixture["request"]
    options = fixture.get("call_options") or {}
    failed_calls = 0

    def failing_observer(_event):
        nonlocal failed_calls
        failed_calls += 1
        raise RuntimeError("observer failure")

    set_usage_observer(failing_observer)
    client.chat(request, options)
    if failed_calls != 1:
        raise FixtureError(f"usage observer failure callback count mismatch: {failed_calls}")

    events = []
    set_usage_observer(events.append)
    client.chat(request, options)
    if len(events) != 1:
        raise FixtureError(f"usage observer callback count mismatch: {len(events)}")
    _assert_subset(events[0], fixture["expected_event_subset"], "usage event")

    set_usage_observer(None)
    client.chat(request, options)
    if len(events) != 1:
        raise FixtureError("cleared usage observer received an event")


def _run_ai_custom_labels(fixture):
    # A recording meter sees a chat (the service's and the call's custom
    # labels) and an AxGen forward on the same client (its constructor's
    # labels with the call's over them). Each expected metric's first record
    # must carry the expected labels besides the runtime's own "ax.*"
    # attributes.
    records = []

    class Instrument:
        def __init__(self, name):
            self.name = name

        def add(self, _value, attributes=None):
            records.append((self.name, dict(attributes or {})))

        record = add

    class RecordingMeter:
        def create_counter(self, name, _options=None):
            return Instrument(name)

        create_histogram = create_counter
        create_gauge = create_counter

    def custom_part(name):
        for recorded_name, attributes in records:
            if recorded_name == name:
                return {key: value for key, value in attributes.items() if not str(key).startswith("ax.")}
        raise FixtureError(f"no {name} metric was recorded: {[recorded for recorded, _ in records]}")

    client, _transport = _openai_fixture_client(fixture)
    set_meter(RecordingMeter())
    try:
        chat = fixture.get("chat") or {}
        client.chat(chat.get("request") or {}, {"customLabels": chat.get("custom_labels") or {}})
        for name, expected in (fixture.get("expected_chat_custom_labels") or {}).items():
            _assert_equal(custom_part(name), expected, f"chat {name} custom labels")
        records.clear()
        spec = fixture.get("forward") or {}
        gen = ax(spec.get("signature") or "question:string -> answer:string", {"customLabels": spec.get("constructor_custom_labels") or {}})
        gen.forward(client, spec.get("input") or {}, {"stream": False, "customLabels": spec.get("call_custom_labels") or {}})
        for name, expected in (fixture.get("expected_forward_custom_labels") or {}).items():
            _assert_equal(custom_part(name), expected, f"forward {name} custom labels")
    finally:
        set_meter(None)


_VERBOSE_HEADERS = re.compile(r" Headers: \{[\s\S]*?\n\} \nBody:")


def _run_ai_verbose(fixture):
    # Each call's verbose blocks, with the headers' JSON as {{HEADERS}}; the
    # headers must mask the API key.
    import importlib
    ai_module = importlib.import_module(__package__ + ".ai")
    client, _transport = _openai_fixture_client(fixture)
    api_key = fixture.get("api_key", "test-key")
    logs = []
    previous = ai_module._verbose_sink
    try:
        for call in fixture.get("calls") or []:
            entries = []
            ai_module._verbose_sink = entries.append
            request = copy.deepcopy(call.get("request") or {})
            if (request.get("model_config") or {}).get("stream"):
                list(client.stream(request, call.get("options") or {}))
            else:
                client.chat(request, call.get("options") or {})
            for entry in entries:
                if api_key and api_key in entry:
                    raise FixtureError(f"a verbose block shows the API key: {entry}")
            logs.append([_VERBOSE_HEADERS.sub(" Headers: {{HEADERS}} \nBody:", entry) for entry in entries])
    finally:
        ai_module._verbose_sink = previous
    _assert_equal(logs, fixture["expected_verbose_logs"], "verbose logs")


def _run_ai_runtime_hooks(fixture):
    from concurrent.futures import ThreadPoolExecutor

    client, transport = _openai_fixture_client(fixture)
    request = fixture["request"]
    calls = []

    def limiter(label):
        def run(next_request, info):
            if info.operation != "chat" or not info.provider or not info.model or info.streaming:
                raise FixtureError(f"invalid rate limit info: {info!r}")
            calls.append(label)
            return next_request()
        return run

    class FailingTracer:
        def start_span(self, _start):
            raise RuntimeError("tracer failure")

    class FailingMeter:
        def create_counter(self, _name, _options=None):
            raise RuntimeError("meter failure")
        create_histogram = create_counter
        create_gauge = create_counter

    set_rate_limiter(limiter("global"))
    try:
        client.chat(request)
        client.set_rate_limiter(limiter("service"))
        client.chat(request)
        client.chat_with_hooks(request, {}, AxRuntimeHooks(limiter("call"), None, None))
        client.set_rate_limiter(None)
        set_tracer(FailingTracer())
        set_meter(FailingMeter())
        client.chat(request)
        try:
            client.chat_with_hooks(request, {}, AxRuntimeHooks(lambda _next, _info: (_ for _ in ()).throw(RuntimeError("limited")), None, None))
            raise FixtureError("limiter rejection did not propagate")
        except RuntimeError as exc:
            if str(exc) != "limited":
                raise
        set_rate_limiter(None)
        set_tracer(None)
        set_meter(None)
        client.chat(request)
    finally:
        client.set_rate_limiter(None)
        set_rate_limiter(None)
        set_tracer(None)
        set_meter(None)

    barrier = threading.Barrier(2)

    def isolated(label):
        hook = limiter(label)
        with _runtime_hook_scope(
            AxRuntimeHooks(hook, None, None),
            None,
            span_name="ax_gen_conformance",
            metric_prefix="ax_gen_conformance",
        ):
            barrier.wait(timeout=5)
            return _effective_runtime_hooks().rate_limiter is hook

    with ThreadPoolExecutor(max_workers=2) as executor:
        isolated_results = list(executor.map(isolated, ("thread-a", "thread-b")))
    if isolated_results != [True, True] or _effective_runtime_hooks().rate_limiter is not None:
        raise FixtureError("runtime hook thread isolation failed")

    _assert_equal(calls, fixture["expected_limiter_order"], "runtime hook limiter order")
    _assert_equal(len(transport.requests), fixture["expected_transport_request_count"], "runtime hook request count")


def _run_ai_error(fixture):
    client, transport = _openai_fixture_client(fixture)
    try:
        method = fixture.get("method", "chat")
        if method == "stream":
            list(client.stream(fixture["request"], fixture.get("options")))
        elif method == "embed":
            client.embed(fixture["request"], fixture.get("options"))
        elif method in ("transcribe", "speak"):
            getattr(client, method)(fixture.get("request") or {}, fixture.get("options"))
        else:
            client.chat(fixture["request"], fixture.get("options"))
    except Exception as exc:
        expected = fixture.get("expected_error_contains")
        if expected and expected not in str(exc):
            raise FixtureError(f"expected error containing {expected!r}, got {exc!r}")
        expected_type = fixture.get("expected_error_type")
        if expected_type and type(exc).__name__ != expected_type:
            raise FixtureError(f"expected error type {expected_type}, got {type(exc).__name__}")
        if "expected_status" in fixture and getattr(exc, "status", None) != fixture["expected_status"]:
            raise FixtureError(f"expected status {fixture['expected_status']}, got {getattr(exc, 'status', None)}")
        _assert_error_attributes(exc, fixture)
        _assert_transport_request(fixture, transport)
        return
    raise FixtureError("expected AxAI call to fail")


def _error_text(exc):
    """Everything a logger, tracer or JSON dump could read off an error and its causes."""
    parts, seen, current = [], set(), exc
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        parts += [type(current).__name__, str(current), repr(current), repr(current.args)]
        parts.append(json.dumps(vars(current), default=repr, sort_keys=True))
        current = current.__cause__ or current.__context__
    return "\n".join(parts)


def _assert_error_attributes(exc, fixture):
    if "expected_error_response_body" in fixture:
        _assert_equal(getattr(exc, "response_body", None), fixture["expected_error_response_body"], "error response body")
    text = _error_text(exc)
    for needle in fixture.get("expected_error_excludes") or []:
        if needle in text:
            raise FixtureError(f"error unexpectedly carries {needle!r}: {text}")
    if "expected_error_request" in fixture:
        # Exactly the expected keys, as TypeScript keeps the URL and, when
        # includeRequestBodyInErrors allows it, the body; values subset-matched.
        request = getattr(exc, "request", None)
        expected = fixture["expected_error_request"]
        if not isinstance(request, dict) or sorted(request) != sorted(expected):
            raise FixtureError(f"expected error request keys {sorted(expected)}, got {request!r}")
        _assert_subset(request, expected, "error request")


def _run_ai_error_request(fixture):
    # Core's error-request view called directly ("view"), and the provider
    # error normalizer given a raw call ("normalize").
    operation = fixture.get("operation", "view")
    for index, case in enumerate(fixture.get("cases") or []):
        if operation == "view":
            _assert_equal(_ai_error_request(case.get("call"), case.get("options")), case.get("expected"), f"error request view case {index}")
        elif operation == "normalize":
            error = openai_normalize_error(case["status"], case.get("body"), case.get("call"), case.get("options"))
            expected_type = case.get("expected_error_type")
            if expected_type and type(error).__name__ != expected_type:
                raise FixtureError(f"case {index}: expected error type {expected_type}, got {type(error).__name__}")
            if "expected_status" in case and getattr(error, "status", None) != case["expected_status"]:
                raise FixtureError(f"case {index}: expected status {case['expected_status']}, got {getattr(error, 'status', None)}")
            _assert_error_attributes(error, case)
        else:
            raise FixtureError(f"unsupported error-request operation {operation!r}")


def _run_ai_unsupported(fixture):
    client, _ = _openai_fixture_client(fixture)
    method = getattr(client, fixture.get("method", "transcribe"))
    try:
        method(fixture.get("request") or {})
    except Exception as exc:
        expected = fixture.get("expected_error_contains")
        if expected and expected not in str(exc):
            raise FixtureError(f"expected error containing {expected!r}, got {exc!r}")
        return
    raise FixtureError("expected unsupported capability error")


def _run_ai_provider_descriptor(fixture):
    provider = fixture.get("provider", "openai")
    descriptor = provider_resolve_descriptor(provider, fixture.get("options")) if "options" in fixture else provider_descriptor(provider)
    if "expected_output" in fixture:
        _assert_subset(descriptor, fixture["expected_output"], "provider descriptor")


def _run_ai_provider_features(fixture):
    client, _transport = _openai_fixture_client(fixture)
    _assert_subset(
        client.get_features(fixture.get("model")),
        fixture.get("expected_output") or {},
        "provider features",
    )


def _run_ai_provider_registry(fixture):
    registry = provider_profile_registry()
    if "expected_output" in fixture:
        _assert_subset(registry, fixture["expected_output"], "provider profile registry")
    for alias, expected in (fixture.get("alias_expectations") or {}).items():
        _assert_equal(provider_normalize_profile(alias), expected, f"provider alias {alias}")


def _run_ai_model_catalog_audit(fixture):
    summary = provider_model_catalog_summary()
    if "expected_output" in fixture:
        _assert_subset(summary, fixture["expected_output"], "provider model catalog audit")


def _run_ai_model_catalog_runtime(fixture):
    model_type = fixture.get("model_type")
    result = get_supported_ai_models(model_type)
    expected = fixture.get("expected_output")
    if expected is not None:
        actual = {
            "providerCount": len(result),
            "providerNames": [item.get("name") for item in result],
            "modelCount": sum(len(item.get("models") or []) for item in result),
            "openaiFirstModel": next((p.get("models", [{}])[0].get("name") for p in result if p.get("name") == "openai" and p.get("models")), None),
            "openaiModelTypes": sorted(set(model.get("type") for p in result if p.get("name") == "openai" for model in p.get("models", []))),
            "catalog": result,
        }
        _assert_subset(actual, expected, "provider model catalog runtime")
    if fixture.get("check_clone"):
        result[0]["models"].append({"name": "mutated"})
        fresh = get_supported_ai_models(model_type)
        _assert_equal(any(model.get("name") == "mutated" for model in fresh[0].get("models", [])), False, "catalog clone")


def _build_router_services(fixture):
    return [RouterFixtureService(spec) for spec in fixture.get("services", [])]


def _run_ai_multiservice_router(fixture):
    services = _build_router_services(fixture)
    entries = []
    for raw in fixture.get("router_entries", []):
        if raw.get("kind") == "key":
            entries.append({"key": raw["key"], "description": raw.get("description", ""), "service": services[raw.get("service_index", 0)], "isInternal": raw.get("isInternal", raw.get("is_internal"))})
        else:
            entries.append(services[raw.get("service_index", 0)])
    try:
        router = MultiServiceRouter(entries)
        outputs = {}
        for op in fixture.get("operations", []):
            name = op.get("name")
            if name == "chat":
                outputs[name] = router.chat(op.get("request") or {}, op.get("options"))
            elif name == "embed":
                outputs[name] = router.embed(op.get("request") or {}, op.get("options"))
            elif name == "transcribe":
                outputs[name] = router.transcribe(op.get("request") or {}, op.get("options"))
            elif name == "speak":
                outputs[name] = router.speak(op.get("request") or {}, op.get("options"))
            elif name == "set_options":
                router.set_options(op.get("options") or {})
        actual = {
            "outputs": outputs,
            "lastChat": router.get_last_used_chat_model(),
            "lastEmbed": router.get_last_used_embed_model(),
            "lastConfig": router.get_last_used_model_config(),
            "metrics": router.get_metrics(),
            "options": router.get_options(),
            "serviceCalls": [service.requests for service in services if service.requests],
        }
        expected_output = fixture.get("expected_output") or {}
        if "modelList" in expected_output:
            actual["modelList"] = router.get_model_list()
        if fixture.get("expected_error_contains"):
            raise FixtureError("expected multi-service router to fail")
        if "expected_output" in fixture:
            _assert_subset(actual, expected_output, "multi-service router")
    except Exception as exc:
        if not fixture.get("expected_error_contains"):
            raise
        if fixture["expected_error_contains"] not in str(exc):
            raise FixtureError(f"expected error containing {fixture['expected_error_contains']}, got {exc}")


def _run_ai_provider_router(fixture):
    services = _build_router_services(fixture)
    primary = services[fixture.get("primary_index", 0)] if services else None
    alternatives = [services[index] for index in fixture.get("alternative_indices", [])]
    router = ProviderRouter({
        "providers": {"primary": primary, "alternatives": alternatives},
        "routing": fixture.get("routing") or {"capability": {"requireExactMatch": False, "allowDegradation": True}},
        "processing": fixture.get("processing") or {},
    })
    request = fixture.get("request") or {}
    rec = router.get_routing_recommendation(request)
    if "expected_compatibility_report" in fixture:
        _assert_equal(router.get_compatibility_report(request), fixture["expected_compatibility_report"], "compatibility report")
    provider = rec.get("provider")
    recommendation = {
        "provider": provider.get_name() if provider else rec.get("providerName"),
        "processingApplied": rec.get("processingApplied"),
        "degradations": rec.get("degradations"),
        "warnings": rec.get("warnings"),
    }
    actual = {
        "recommendation": recommendation,
        "validation": router.validate_request(request),
        "stats": router.get_routing_stats(),
    }
    expected_output = fixture.get("expected_output") or {}
    if "forwardedContent" in expected_output:
        router.chat(request, {})
        forwarded_request = provider.last_chat_request if provider else {}
        prompt = forwarded_request.get("chatPrompt") or forwarded_request.get("chat_prompt") or []
        actual["forwardedContent"] = copy.deepcopy((prompt[0] if prompt else {}).get("content"))
    if "expected_output" in fixture:
        _assert_subset(actual, expected_output, "provider router")


def _run_ai_balancer(fixture):
    services = _build_router_services(fixture)
    best_effort = {"storeGets": 0, "storeObserves": 0, "eventCalls": 0}
    try:
        if fixture.get("adaptive_best_effort"):
            class ThrowingStore:
                def get(self, _key):
                    best_effort["storeGets"] += 1
                    raise RuntimeError("fixture store read failed")

                def observe(self, _key, _observation):
                    best_effort["storeObserves"] += 1
                    raise RuntimeError("fixture store write failed")

            def throwing_event(_event):
                best_effort["eventCalls"] += 1
                raise RuntimeError("fixture event hook failed")

            raw = (fixture.get("options") or {}).get("strategy") or {}
            strategy = AxBalancerAdaptiveStrategy(
                deadline_ms=raw.get("deadlineMs", 1),
                bad_outcome_cost=raw.get("badOutcomeCost", 0),
                namespace=raw.get("namespace", "default"),
                route_key=lambda _service, _index: "best-effort-route",
                stats_store=ThrowingStore(),
                on_routing_event=throwing_event,
            )
            balancer = AxBalancer(services, AxBalancerOptions(strategy=strategy))
        else:
            balancer = AxBalancer(services, fixture.get("options") or {})
        outputs = {}
        for op in fixture.get("operations", []):
            name = op.get("name")
            if name == "chat":
                outputs[name] = balancer.chat(op.get("request") or {}, op.get("options"))
            elif name == "stream":
                outputs[name] = list(balancer.stream(op.get("request") or {}, op.get("options")))
            elif name == "embed":
                outputs[name] = balancer.embed(op.get("request") or {}, op.get("options"))
            elif name == "transcribe":
                outputs[name] = balancer.transcribe(op.get("request") or {}, op.get("options"))
            elif name == "speak":
                outputs[name] = balancer.speak(op.get("request") or {}, op.get("options"))
            elif name == "set_options":
                balancer.set_options(op.get("options") or {})
            elif name == "adaptive_stats":
                stats = create_balancer_route_stats()
                for observation in op.get("observations", []):
                    stats = update_balancer_route_stats(stats, observation)
                _core_set_math_random_values(op.get("random_values", []))
                health = sample_balancer_route_health(stats, op.get("deadline_ms", 1))
                score = provider_balancer_adaptive_score(
                    op.get("estimated_cost", 0),
                    op.get("bad_outcome_cost", 0),
                    health["failureProbability"],
                    health["deadlineMissProbability"],
                )
                rounded_stats = dict(stats)
                for key in ("failureEwma", "logLatencyMean", "logLatencyM2"):
                    rounded_stats[key] = round(rounded_stats[key], 9)
                outputs[name] = {
                    "stats": rounded_stats,
                    "health": {key: round(value, 9) for key, value in health.items()},
                    "score": round(score, 9),
                }
            elif name == "adaptive_store":
                store = AxInMemoryBalancerStatsStore()
                for write in op.get("writes", []):
                    store.observe(write["key"], write["observation"])
                outputs[name] = {
                    "states": [store.get(key) for key in op.get("reads", [])]
                }
        actual = {
            "id": balancer.get_id(),
            "name": balancer.get_name(),
            "outputs": outputs,
            "lastChat": balancer.get_last_used_chat_model(),
            "lastEmbed": balancer.get_last_used_embed_model(),
            "lastConfig": balancer.get_last_used_model_config(),
            "metrics": balancer.get_metrics(),
            "options": balancer.get_options(),
            "serviceCalls": [service.requests for service in services if service.requests],
        }
        expected_output = fixture.get("expected_output") or {}
        if "modelList" in expected_output:
            actual["modelList"] = balancer.get_model_list()
        if "features" in expected_output:
            actual["features"] = balancer.get_features()
        if fixture.get("adaptive_best_effort"):
            actual["bestEffort"] = best_effort
        if fixture.get("expected_error_contains"):
            raise FixtureError("expected balancer to fail")
        if "expected_output" in fixture:
            _assert_subset(actual, fixture["expected_output"], "balancer")
    except Exception as exc:
        if not fixture.get("expected_error_contains"):
            raise
        if fixture["expected_error_contains"] not in str(exc):
            raise FixtureError(f"expected error containing {fixture['expected_error_contains']}, got {exc}")


def _run_ai_transcribe(fixture):
    client, transport = _openai_fixture_client(fixture)
    result = client.transcribe(fixture.get("request") or {}, fixture.get("options"))
    if "expected_output" in fixture:
        _assert_equal(result, fixture["expected_output"], "ai transcribe output")
    _assert_transport_request(fixture, transport)


def _run_ai_speak(fixture):
    client, transport = _openai_fixture_client(fixture)
    options = dict(fixture.get("options") or {})
    socket = None
    if "realtime_events" in fixture:
        socket = ScriptedRealtimeTransport(fixture["realtime_events"])
        options["_realtime_transport"] = socket
    try:
        result = client.speak(fixture.get("request") or {}, options)
    except Exception as exc:
        if not fixture.get("expected_error_contains"):
            raise
        _assert_expected_error(exc, fixture)
        return
    if fixture.get("expected_error_contains"):
        raise FixtureError("expected speech request to fail")
    if socket is not None:
        _assert_subset(socket.sent[0], fixture["expected_realtime_setup"], "Realtime speech setup")
        _assert_subset(socket.sent[1], fixture["expected_realtime_input"], "Realtime speech input")
    if "expected_output" in fixture:
        _assert_equal(result, fixture["expected_output"], "ai speak output")
    _assert_transport_request(fixture, transport)


def _run_ai_realtime(fixture):
    client, http = _openai_fixture_client(fixture)
    live = fixture.get("live_interaction")
    if live:
        transport = ScriptedRealtimeTransport(live["inbound"])
        with client.open_realtime_session(live["config"], transport=transport) as session:
            session.send_audio("AAAA")
            session.send_video("AQI=")
            if live["expected_text_error"]:
                try:
                    session.send_text("Ping")
                except AxAIServiceError as error:
                    _assert_expected_error(error, {"expected_error_contains": live["expected_text_error"]})
                else:
                    raise FixtureError("expected Duplex text validation failure")
            else:
                session.send_text("Ping")
            result = [session.next_event()]
            session.submit_tool_result("c1", {"ok": True})
            result.extend(session.complete())
        _assert_equal(result, live["expected_events"], "Gemini Live events")
        _assert_equal(transport.sent, live["expected_sent"], "Gemini Live wire messages")
        _assert_transport_request(fixture, http)
        return
    try:
        request = fixture.get("request") or {}
        if "expected_ws_url" in fixture:
            # Core's realtime WebSocket URL for the fixture's key (Gemini Live puts it in ?key=).
            target = provider_realtime_ws_url(provider_normalize_profile(str(fixture.get("provider", "openai"))), str(fixture.get("model") or request.get("model") or ""), fixture.get("api_key", "test-key"), fixture.get("service_options") or fixture.get("options") or {})
            _assert_equal(target.get("url"), fixture["expected_ws_url"], "realtime WebSocket URL")
        if "expected_setup" in fixture:
            _assert_equal(client.realtime_audio_setup(request), fixture["expected_setup"], "ai realtime setup")
        if "expected_input" in fixture:
            _assert_equal(client.realtime_audio_input(request), fixture["expected_input"], "ai realtime input")
        result = list(client.realtime(fixture.get("events") or []))
        if fixture.get("expected_error_contains"):
            raise FixtureError("expected ai realtime fixture to fail")
        if "expected_output" in fixture:
            _assert_equal(result, fixture["expected_output"], "ai realtime output")
    except Exception as exc:
        if not fixture.get("expected_error_contains"):
            raise
        if fixture["expected_error_contains"] not in str(exc):
            raise FixtureError(f"expected error containing {fixture['expected_error_contains']}, got {exc}")


def _build_signature(fixture):
    if "signature_spec" in fixture:
        return _signature_from_spec(fixture["signature_spec"])
    return s(fixture["signature"])


def _field_for_validation(fixture):
    name = fixture.get("field_name", "value")
    return _field_from_spec(fixture.get("field") or {}).to_field(name)


def _signature_payload(sig):
    return {
        "description": sig.get_description(),
        "inputs": [_field_payload(field) for field in sig.get_input_fields()],
        "outputs": [_field_payload(field) for field in sig.get_output_fields()],
    }


def _field_payload(field):
    out = {
        "name": field.name,
        "title": field.title,
        "type": _type_payload(field.type),
        "isOptional": bool(field.is_optional),
        "isInternal": bool(field.is_internal),
        "isCached": bool(field.is_cached),
    }
    if field.description is not None:
        out["description"] = field.description
    return out


def _type_payload(typ):
    out = {"name": typ.name, "isArray": bool(typ.is_array)}
    if typ.evidence is not None:
        out["evidence"] = dict(typ.evidence)
    if typ.options is not None:
        out["options"] = list(typ.options)
    if typ.description is not None:
        out["description"] = typ.description
    if typ.fields:
        out["fields"] = {name: _field_payload(_nested_payload_field(name, item)) for name, item in typ.fields.items()}
    if typ.min_length is not None:
        out["minLength"] = typ.min_length
    if typ.max_length is not None:
        out["maxLength"] = typ.max_length
    if typ.minimum is not None:
        out["minimum"] = typ.minimum
    if typ.maximum is not None:
        out["maximum"] = typ.maximum
    if typ.pattern is not None:
        out["pattern"] = typ.pattern
    if typ.value_descriptions is not None:
        out["valueDescriptions"] = dict(typ.value_descriptions)
    if typ.pattern_description is not None:
        out["patternDescription"] = typ.pattern_description
    if typ.format is not None:
        out["format"] = typ.format
    if typ.language is not None:
        out["language"] = typ.language
    return out


def _nested_payload_field(name, item):
    from .signature import Field
    if isinstance(item, Field):
        return item
    return Field(name=name, type=item)


def _assert_expected_error(exc, fixture):
    expected_category = fixture.get("expected_error_category")
    if expected_category and _error_category(exc) != expected_category:
        raise FixtureError(f"expected error category {expected_category!r}, got {_error_category(exc)!r}")
    expected = fixture.get("expected_error_contains")
    if expected and expected not in str(exc):
        raise FixtureError(f"expected error containing {expected!r}, got {exc!r}")
    # A validation message reaches the model as the retry's correction, so a
    # fixture can pin TypeScript's whole message.
    expected_message = fixture.get("expected_error_message")
    if expected_message is not None and str(exc) != expected_message:
        raise FixtureError(f"expected error message {expected_message!r}, got {str(exc)!r}")


def _error_category(exc):
    name = type(exc).__name__
    if name == "AxSignatureError":
        return "signature"
    if name == "AxValidationError":
        return "validation"
    if name.startswith("AxAI"):
        return "ai"
    return "runtime"


def _openai_fixture_client(fixture):
    transport = ScriptedTransport(fixture.get("transport_responses") or fixture.get("responses") or [])
    provider = provider_normalize_profile(str(fixture.get("provider", "openai")))
    descriptor = provider_descriptor(provider)
    default_model = descriptor.get("defaultModel") or ""
    default_embed_model = descriptor.get("defaultEmbedModel") or ""
    extra_options = {}
    for key in ("base_url", "baseUrl", "resource_name", "resourceName", "deployment_name", "deploymentName", "api_version", "apiVersion", "version"):
        if key in fixture:
            extra_options[key] = fixture[key]
    credential_provider = None
    credential_fixture = fixture.get("credential_provider_fixture")
    if credential_fixture is not None:
        fixture["__credential_requests"] = []
        credential_headers = list(credential_fixture.get("headers") or [])
        credential_calls = 0

        def credential_provider(request):
            nonlocal credential_calls
            fixture["__credential_requests"].append(copy.deepcopy(request))
            if credential_fixture.get("error"):
                raise RuntimeError(str(credential_fixture["error"]))
            if not credential_headers:
                return {}
            index = min(credential_calls, len(credential_headers) - 1)
            credential_calls += 1
            return copy.deepcopy(credential_headers[index])
    # The generic client built by its own constructor instead of ai().
    factory = OpenAICompatibleClient if fixture.get("client_class") == "OpenAICompatibleClient" else (lambda **kwargs: ai(provider, **kwargs))
    # no_api_key: the client gets no key argument (the env fixtures).
    if not fixture.get("no_api_key"):
        extra_options["api_key"] = fixture.get("api_key", "test-key")
    client = factory(
        model=fixture.get("model", default_model),
        embed_model=fixture.get("embed_model", default_embed_model),
        transport=transport,
        model_config=fixture.get("model_config"),
        options=fixture.get("service_options") or fixture.get("options") or {},
        credential_provider=credential_provider,
        **extra_options,
    )
    return client, transport


def _json_path_exists(value, path):
    current = value
    for segment in path.split("."):
        if not isinstance(current, dict) or segment not in current:
            return False
        current = current[segment]
    return True


def _assert_transport_request(fixture, transport):
    if "expected_transport_request_count" in fixture:
        _assert_equal(len(transport.requests), fixture["expected_transport_request_count"], "provider request count")
    if "expected_credential_requests" in fixture:
        _assert_equal(fixture.get("__credential_requests") or [], fixture["expected_credential_requests"], "credential requests")
    for index, expected in enumerate(fixture.get("expected_transport_requests") or []):
        if index >= len(transport.requests):
            raise FixtureError("missing provider transport request")
        _assert_subset(transport.requests[index], expected, f"provider request {index}")
    wire_fragments = fixture.get("expected_transport_wire_json_contains") or []
    if "expected_transport_request" not in fixture and "expected_transport_json_absent" not in fixture and not wire_fragments:
        return
    if not transport.requests:
        raise FixtureError("expected provider transport request but none were sent")
    if "expected_transport_request" in fixture:
        _assert_subset(transport.requests[0], fixture["expected_transport_request"], "provider request")
    request_json = transport.requests[0].get("json") or {}
    for key in fixture.get("expected_transport_json_absent") or []:
        if _json_path_exists(request_json, key):
            raise FixtureError(f"provider request json unexpectedly contained {key!r}")
    if wire_fragments:
        _assert_wire_json(request_json, wire_fragments)


def _assert_wire_json(payload, fragments):
    """Encode a recorded request payload as the transport sends it and check the
    bytes: strict JSON (json.loads rejects raw control characters), a lossless
    round trip, and each expected fragment."""
    text = _wire_json_body(payload).decode("utf-8")
    try:
        decoded = json.loads(text)
    except ValueError as exc:
        raise FixtureError(f"wire JSON is not valid JSON ({exc}): {text!r}") from exc
    if not _wire_json_equal(decoded, payload):
        raise FixtureError(f"wire JSON does not round-trip: {text!r}")
    for fragment in fragments:
        if str(fragment) not in text:
            raise FixtureError(f"wire JSON missing {fragment!r}: {text!r}")


def _wire_json_equal(left, right):
    """JSON equality where a float equals the number JavaScript writes for it:
    json.loads reads 2 (a float 2.0) and 1152921504606847000 (the float 2**60)
    back as ints."""
    if isinstance(left, bool) or isinstance(right, bool):
        return left is right
    if isinstance(left, (int, float)) and isinstance(right, (int, float)):
        if isinstance(left, float) or isinstance(right, float):
            return float(left) == float(right)
        return left == right
    if isinstance(left, list) and isinstance(right, list):
        return len(left) == len(right) and all(_wire_json_equal(a, b) for a, b in zip(left, right))
    if isinstance(left, dict) and isinstance(right, dict):
        return left.keys() == right.keys() and all(_wire_json_equal(left[key], right[key]) for key in left)
    return left == right


def _legacy_response_to_chat_response(raw):
    if "results" in raw:
        return raw
    calls = []
    for call in raw.get("function_calls") or []:
        calls.append({
            "id": call.get("id"),
            "type": "function",
            "function": {
                "name": call.get("name"),
                "params": call.get("params"),
            },
        })
    return {
        "results": [{
            "index": 0,
            "content": raw.get("content", ""),
            "function_calls": calls,
            "finish_reason": raw.get("finish_reason", "stop"),
        }],
        "model_usage": {"tokens": raw.get("usage")} if raw.get("usage") else None,
    }


def _signature_from_spec(spec):
    builder = f()
    if spec.get("description"):
        builder.description(spec["description"])
    for name, field_spec in (spec.get("inputs") or {}).items():
        builder.input(name, _field_from_spec(field_spec))
    for name, field_spec in (spec.get("outputs") or {}).items():
        builder.output(name, _field_from_spec(field_spec))
    return builder.build()


def _field_from_spec(spec):
    typ = spec.get("type", "string")
    if typ == "class":
        field = f.classification(spec.get("options") or [], spec.get("description"))
    elif typ == "object":
        fields = {name: _field_from_spec(item) for name, item in (spec.get("fields") or {}).items()} if "fields" in spec else None
        field = f.object(fields, spec.get("description"))
    else:
        factory_name = {
            "dateRange": "date_range",
            "datetimeRange": "datetime_range",
        }.get(typ, typ)
        factory = getattr(f, factory_name)
        field = factory(spec.get("description"))
    if spec.get("array"):
        field = field.array(spec.get("arrayDescription"))
    if spec.get("optional"):
        field = field.optional()
    if spec.get("internal"):
        field = field.internal()
    if spec.get("cache"):
        field = field.cache()
    if "min" in spec:
        field = field.min(spec["min"])
    if "max" in spec:
        field = field.max(spec["max"])
    if spec.get("email"):
        field = field.email()
    if spec.get("url"):
        field = field.url()
    if "valueDescriptions" in spec:
        field = field.describe_values(spec["valueDescriptions"])
    if spec.get("pattern"):
        field = field.regex(spec["pattern"], spec.get("patternDescription") or spec["pattern"])
    return field


class _ToolCalls(list):
    # The tool calls, and in .extras the extras each record_extras tool saw.
    def __init__(self):
        super().__init__()
        self.extras = []


def _tool_extras_seen(context):
    # A tool context's extras, under TS's names.
    seen = {}
    for key, name in (("session_id", "sessionId"), ("execution_path", "executionPath"), ("event_context", "eventContext")):
        if (context or {}).get(key) is not None:
            seen[name] = copy.deepcopy(context[key])
    return seen


def _build_tools(specs):
    calls = _ToolCalls()
    tools = []
    for spec in specs:
        builder = fn(spec["name"]).description(spec.get("description") or spec["name"])
        for name, field_spec in (spec.get("args") or {}).items():
            builder.arg(name, _field_from_spec(field_spec))
        for name, field_spec in (spec.get("returns") or {}).items():
            builder.returns_field(name, _field_from_spec(field_spec))
        result = copy.deepcopy(spec.get("result"))
        error = spec.get("error")

        def handler(args, *, _name=spec["name"], _result=result, _error=error):
            calls.append({"name": _name, "args": copy.deepcopy(args)})
            if _error:
                raise RuntimeError(_error)
            return copy.deepcopy(_result)

        if spec.get("record_extras"):
            # A context handler, recording the extras it gets.
            def context_handler(args, context, *, _name=spec["name"], handler_fn=handler):
                calls.extras.append({"name": _name, "extras": _tool_extras_seen(context)})
                return handler_fn(args)

            tools.append(builder.context_handler(context_handler).build())
            continue
        tools.append(builder.handler(handler).build())
    return tools, calls


def _assert_equal(actual, expected, label):
    if actual != expected:
        raise FixtureError(
            f"{label} mismatch\nactual: {json.dumps(actual, sort_keys=True)}\nexpected: {json.dumps(expected, sort_keys=True)}"
        )


_ISO_MILLIS_UTC = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$")


def _assert_wall_clock_timestamps(values, start, end, label):
    """Each value is a UTC timestamp as JavaScript's toISOString writes it,
    taken during the run: between start and end (seconds since the epoch),
    with a second of slack for millisecond rounding."""
    for value in values:
        if not isinstance(value, str) or not _ISO_MILLIS_UTC.match(value):
            raise FixtureError(f"{label} is not an ISO-8601 UTC millisecond timestamp: {value!r}")
        stamp = datetime.strptime(value, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=timezone.utc).timestamp()
        if not start - 1 <= stamp <= end + 1:
            raise FixtureError(f"{label} {value} is not the wall clock during the run")


def _capture_error(errors, callback):
    try:
        callback()
    except Exception as error:
        errors.append(error)


def _assert_subset(actual, expected, label):
    if isinstance(expected, dict):
        if not isinstance(actual, dict):
            raise FixtureError(f"{label} expected dict subset, got {type(actual).__name__}")
        for key, value in expected.items():
            if key not in actual:
                raise FixtureError(f"{label} missing key {key!r}")
            _assert_subset(actual[key], value, f"{label}.{key}")
        return
    if isinstance(expected, list):
        _assert_equal(actual, expected, label)
        return
    if actual != expected:
        raise FixtureError(f"{label} expected {expected!r}, got {actual!r}")


def _assert_list_subset(actual, expected, label):
    if not isinstance(actual, list):
        raise FixtureError(f"{label} expected list, got {type(actual).__name__}")
    start = 0
    for expected_item in expected:
        matched = False
        for index in range(start, len(actual)):
            try:
                _assert_subset(actual[index], expected_item, f"{label}[{index}]")
                start = index + 1
                matched = True
                break
            except FixtureError:
                continue
        if not matched:
            raise FixtureError(f"{label} missing expected item {expected_item!r}")


def _expand_paths(paths):
    out = []
    for path in paths:
        p = Path(path)
        if p.is_dir():
            out.extend(sorted(p.glob("*.json")))
        else:
            out.append(p)
    return out


def main(argv=None):
    argv = list(argv or sys.argv[1:])
    if argv and argv[0] == "--runtime-protocol-fixture-server":
        _runtime_protocol_fixture_server_main()
        return
    if not argv:
        raise SystemExit("usage: python -m axllm.conformance <fixture-or-dir>...")
    for result in run_fixtures(argv):
        if result.get("skipped"):
            print(f"skip {result['name']}: {result['skipped']}")
        else:
            print("ok", result["name"])





def _run_ai_session_events(fixture):
    state = {}
    cursor = {}
    for case in fixture["cases"]:
        openai_responses_transport_cursor(cursor, case["event"])
        if "expected_active_id" in case:
            _assert_equal(cursor.get("active_id"), case["expected_active_id"], "transport active response")
        if "expected_exception" in case:
            try:
                openai_responses_session_event(case["event"], state, fixture["model"])
            except RuntimeError as error:
                assert case["expected_exception"] in str(error), error
            else:
                raise AssertionError("Expected provider session failure")
            continue
        events = openai_responses_session_event(case["event"], state, fixture["model"])
        _assert_equal([event["type"] for event in events], case["expected_types"], "session event types")
        for key in ("call", "response_id", "status", "required_call_ids", "error"):
            if "expected_" + key in case:
                _assert_equal(events[0].get(key), case["expected_" + key], "session " + key)

def _run_ai_session_state(fixture):
    for case in fixture.get("validation_cases", []):
        valid = True
        try:
            chat_session_validate_required_arguments(case["schema"], case["arguments"], "arguments")
        except Exception:
            valid = False
        _assert_equal(valid, case["valid"], "raw argument validation: " + json.dumps(case))
        if "errors" in case:
            _assert_equal(chat_session_tool_argument_errors(case["schema"], case["arguments"]), case["errors"], "raw argument errors: " + json.dumps(case))
    state = chat_session_create_state(fixture["model"], fixture["path"], fixture["max_steps"])
    for case in fixture["cases"]:
        _assert_equal(chat_session_transition(state, case["event"]), case["expected_action"], "session transition")
    _assert_equal(chat_session_unresolved(state), fixture["expected_pending"], "unresolved work")
    _assert_equal(state["steps"], fixture["expected_steps"], "response accounting")


if __name__ == "__main__":
    main()
