from __future__ import annotations
import os
import uuid
import time
from .session import _core_run_control_aborted

from abc import ABC, abstractmethod
import copy
import json
from typing import Any, Callable

from .ai import (
    _core_math_floor, _core_math_random, _core_mul,
    AIClient,
    _check_program_execution,
    AxMeter,
    AxRateLimiter,
    AxRuntimeHooks,
    AxTracer,
    _coerce_runtime_hooks,
    _merge_runtime_hooks,
    _runtime_hook_scope,
    _runtime_hooks_from_options,
    _snapshot_global_caching_function,
    _strip_runtime_hooks,
)
from .gen import (
    _core_map_values, _core_validation_error,
    _gen_cache_revision,
    AxGen,
    ax,
    _core_axgen_cache_read,
    _core_axgen_cache_write,
    _core_crypto_sha256_hex,
    _core_exception_message,
    _core_eq,
    _core_gte,
    _core_json_parse,
    _core_lt,
    _core_lte,
    _core_ne,
    _core_regex_match,
    _core_get,
    _core_is_none,
    _core_json_stringify,
    _core_map_merge,
    _core_object_call_method,
    _core_or,
    _core_runtime_error,
    _core_string_format,
    _core_string_ends_with,
    _core_string_join,
    _core_string_lower,
    _core_truthy,
    _filter_optimization_components,
    _adjust_optimization_score_for_actions,
    _build_optimization_eval_result,
    _build_optimization_eval_row,
    _build_optimizer_request,
    _deserialize_optimized_artifact,
    _normalize_optimization_dataset,
    _normalize_optimization_metric_scores,
    _normalize_optimizer_engine_response,
    _optimization_changed_components,
    _optimization_component_current_map,
    _prepare_optimizer_run,
    _scalarize_optimization_scores,
    _validate_optimization_component_map,
    _validate_optimized_artifact,
)
from .signature import (
    _js_text,
    _core_string_extract_leading_group,
    _core_string_find_outside_quotes,
    _core_string_split_once,
    _core_string_split_top_level,
    _js_json_dumps,
    _js_number_text,
)
from .agent import (
    AxAgent,
    OptimizerEngine,
    OptimizerEvaluator,
    _build_agent_eval_prediction,
    _call_optimizer_engine,
    _core_agent_stage_chat_log,
    _core_agent_stage_forward,
    _core_agent_stage_streaming_forward,
    _core_agent_stage_traces,
    _core_agent_stage_usage,
    _optimization_component,
)
from .mcp import resolve_execution_context
from .ai import (
    merge_attributed_options,
    model_options_for_service,
    provider_validate_chat_request,
)
from .gen import (
    _optimization_forward_options,
)
from .prompt import (
    render_prompt,
)
from .schema import (
    _evidence_probability_impl,
    _schema_to_json_schema_impl,
    _validate_keyed_fields_impl,
    _validate_value_impl,
)
from .signature import (
    _evidence_request_fields_impl,
    _signature_input_fields,
    _signature_output_fields,
    decision_signature_compatible,
    parse_signature,
    signature_to_string,
)


_CORE_COVERAGE_SEEN: set[str] = set()


def _core_string_words(value):
    return str(value).split()


def _core_string_title_from_camel(value):
    import re
    text = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", str(value).replace("_", " ")).lower()
    return text[:1].upper() + text[1:]


def _core_coverage_mark(name):
    path = os.environ.get("AXIR_COVERAGE_FILE")
    if not path or name in _CORE_COVERAGE_SEEN:
        return
    _CORE_COVERAGE_SEEN.add(name)
    with open(path, "a", encoding="utf-8") as handle:
        handle.write(name + "\n")


class _FlowCallable:
    def __init__(self, fn: Callable[[dict[str, Any]], Any]):
        self.fn = fn

    def call(self, state):
        return self.fn(copy.deepcopy(state or {}))


def _flow_get_state_value(state, field, default=None):
    if not field:
        return default
    cur = state or {}
    for part in str(field).split("."):
        if isinstance(cur, dict):
            cur = cur.get(part, default)
        else:
            return default
    return cur


def _flow_eval_spec(spec, state):
    if not isinstance(spec, dict):
        return spec
    op = spec.get("op", "value")
    if op == "field":
        return _flow_get_state_value(state, spec.get("field"), spec.get("default"))
    if op == "len":
        return len(_flow_get_state_value(state, spec.get("field"), []) or [])
    if "value" in spec:
        return spec.get("value")
    return spec


def _flow_condition_from_spec(spec):
    def _condition(state):
        if not isinstance(spec, dict):
            return bool(spec)
        op = spec.get("op", "truthy")
        if op == "truthy":
            return bool(_flow_get_state_value(state, spec.get("field")))
        if op == "field":
            return _flow_get_state_value(state, spec.get("field"))
        if op == "lt":
            return (_flow_get_state_value(state, spec.get("field"), 0) or 0) < spec.get("value", 0)
        if op == "eq":
            return _flow_get_state_value(state, spec.get("field")) == spec.get("value")
        if op == "always":
            return bool(spec.get("value", True))
        return False
    return _FlowCallable(_condition)


def _flow_mapper_from_spec(spec):
    def _mapper(state):
        out = dict(state or {})
        if not isinstance(spec, dict):
            return out
        op = spec.get("op", "set")
        if op == "set":
            out.update(copy.deepcopy(spec.get("values") or {}))
        elif op == "increment":
            field = spec.get("field")
            out[field] = (_flow_get_state_value(out, field, 0) or 0) + spec.get("by", 1)
        elif op == "append":
            field = spec.get("field")
            value = _flow_get_state_value(out, spec.get("valueField")) if spec.get("valueField") else spec.get("value")
            out[field] = list(_flow_get_state_value(out, field, []) or []) + [value]
        elif op == "copy":
            out[spec.get("to")] = _flow_get_state_value(out, spec.get("from"))
        elif op == "upper":
            out[spec.get("to", "__derived")] = str(_flow_get_state_value(out, spec.get("from", "__item"), "") or "").upper()
        return out
    return _FlowCallable(_mapper)


class AxProgram(ABC):
    def owned_worker_factory(self):
        return None

    @abstractmethod
    def forward(self, client, values, options=None):
        ...

    def get_optimizable_components(self):
        return []

    def apply_optimized_components(self, component_map):
        return self


_decision_model = False

def set_decision_model(model: str | dict | None) -> None:
    """Set the default model key for decision nodes in flows."""
    global _decision_model
    _decision_model = copy.deepcopy(model or False)


def _core_flow_now_ms():
    return time.monotonic_ns() // 1_000_000


class AxFlowPolicy:
    """Record selected JSON inputs and compare the routes of a pure rule."""

    def __init__(self, version: str, decide: Callable[[dict[str, Any]], str]):
        self.version = version
        self.decide = decide

    def record(self, id: str, inputs: dict[str, Any]):
        return _flow_policy_record(self.version, _FlowCallable(self.decide), id, inputs)

    def replay(self, records):
        return _flow_policy_replay(self.version, _FlowCallable(self.decide), records)


class AxFlow(AxProgram):
    def owned_worker_factory(self):
        if self.execution_context is not None: return None
        factories = {}
        memo = {id(self.runtime_hooks):self.runtime_hooks}
        for index, step in enumerate(self.state.get("steps", [])):
            program = step.get("program")
            if program is None: continue
            factory = _owned_program_factory(program)
            if factory is None: return None
            factories[index] = factory
            memo[id(program)] = program
        try: snapshot = copy.deepcopy(self, dict(memo))
        except (TypeError, ValueError): return None
        def factory():
            owned = copy.deepcopy(snapshot, dict(memo))
            for index, create in factories.items(): owned.state["steps"][index]["program"] = create()
            return owned
        return factory

    def __init__(self, options: dict[str, Any] | str | None = None, bindings: dict[str, Any] | None = None, hooks: AxRuntimeHooks | None = None):
        if isinstance(options, str):
            normalized = _normalize_mermaid_bindings(bindings)
            self.runtime_hooks = _merge_runtime_hooks(_coerce_runtime_hooks(hooks), _runtime_hooks_from_options(normalized.get("options")))
            self.options = _strip_runtime_hooks(normalized.get("options"))
            self.execution_context = resolve_execution_context(self.options)
            self.state = _flow_from_mermaid(options, normalized)
            self.state["cache_namespace"] = uuid.uuid4().hex
            self.state["mermaidPercent"] = "%"
            self.state["mermaidOpenBrace"] = "{"
            self.state["mermaidCloseBrace"] = "}"
            _hydrate_mermaid_steps(self.state.get("steps") or [], normalized)
            return
        self.runtime_hooks = _merge_runtime_hooks(_coerce_runtime_hooks(hooks), _runtime_hooks_from_options(options))
        self.options = _strip_runtime_hooks(options)
        self.execution_context = resolve_execution_context(self.options)
        self.state = _flow_factory(self.options)
        self.state["cache_namespace"] = uuid.uuid4().hex
        self.state["mermaidPercent"] = "%"
        self.state["mermaidOpenBrace"] = "{"
        self.state["mermaidCloseBrace"] = "}"

    def set_rate_limiter(self, limiter: AxRateLimiter | None):
        self.runtime_hooks = AxRuntimeHooks(limiter, self.runtime_hooks.tracer, self.runtime_hooks.meter)
        return self

    def set_tracer(self, tracer: AxTracer | None):
        self.runtime_hooks = AxRuntimeHooks(self.runtime_hooks.rate_limiter, tracer, self.runtime_hooks.meter)
        return self

    def set_meter(self, meter: AxMeter | None):
        self.runtime_hooks = AxRuntimeHooks(self.runtime_hooks.rate_limiter, self.runtime_hooks.tracer, meter)
        return self

    def _program_steps(self):
        """Every step that runs a program, in order, nested loop and branch steps too."""
        found = []

        def walk(steps):
            for step in steps or []:
                if not isinstance(step, dict):
                    continue
                if step.get("kind") == "execute" and step.get("program") is not None:
                    found.append(step)
                options = step.get("options") or {}
                walk(options.get("steps"))
                for branch in options.get("branches") or []:
                    walk((branch or {}).get("steps"))

        walk(self.state.get("steps"))
        return found

    def get_node_names(self) -> list[str]:
        """The flow's node names, each once, in the order the flow first runs them.

        Each node's model calls carry its name as their stage, so a trainer
        can pass some of these as ``stages`` and leave the rest to support.
        """
        names: list[str] = []
        for step in self._program_steps():
            name = step.get("nodeName") or step.get("name")
            if name not in names:
                names.append(name)
        return names

    def get_reply_contract(self, node: str) -> dict[str, Any]:
        """What a reply from ``node`` has to carry: that node program's reply contract."""
        for step in self._program_steps():
            if (step.get("nodeName") or step.get("name")) == node:
                program = step["program"]
                if not hasattr(program, "get_reply_contract"):
                    raise ValueError(f"flow node {node!r} has no reply contract")
                return program.get_reply_contract()
        raise ValueError(f"flow has no node {node!r}; its nodes are {self.get_node_names()}")

    def execute(self, name: str, program, options: dict[str, Any] | None = None):
        opts = dict(options or {})
        if isinstance(program, AxGen):
            opts.setdefault("signatureText", str(program.signature))
        return self._add_step("execute", name, program, opts)

    def execute_fields(self, name: str, program, fields: dict[str, str], options=None):
        return self.execute(name, program, {**(options or {}), "fields": fields})

    def execute_each(self, name: str, program, items: str, *, id: str, input: dict[str, str], concurrency: int = 4, options=None):
        each = {"items": items, "id": id, "input": input, "concurrency": concurrency}
        return self.execute(name, program, {**(options or {}), "each": each})

    def returns_node(self, name: str):
        _flow_set_returns_node(self.state, name)
        return self

    def get_last_run(self):
        return copy.deepcopy(self.state.get("lastRun"))

    def derive(self, name: str, program, options: dict[str, Any] | None = None):
        if callable(program):
            mapper = program
            program = _FlowCallable(lambda state: {"__derived": mapper(state["__item"])})
        return self._add_step("derive", name, program, options)

    def map(self, name: str, mapper: Callable[[dict[str, Any]], Any], options: dict[str, Any] | None = None):
        return self._add_step("map", name, _FlowCallable(mapper), options or {})

    def branch(self, name: str, predicate: Callable[[dict[str, Any]], Any], branches: list[dict[str, Any]], options: dict[str, Any] | None = None):
        opts = dict(options or {})
        opts["predicate"] = _FlowCallable(predicate)
        opts["branches"] = list(branches or [])
        return self._add_step("branch", name, None, opts)

    def while_loop(self, name: str, condition: Callable[[dict[str, Any]], bool], steps: list[dict[str, Any]], max_iterations: int = 100, options: dict[str, Any] | None = None):
        opts = dict(options or {})
        opts["condition"] = _FlowCallable(condition)
        opts["steps"] = list(steps or [])
        opts["maxIterations"] = max_iterations
        return self._add_step("while", name, None, opts)

    def feedback(self, name: str, condition: Callable[[dict[str, Any]], bool], steps: list[dict[str, Any]], max_iterations: int = 10, options: dict[str, Any] | None = None):
        opts = dict(options or {})
        opts["condition"] = _FlowCallable(condition)
        opts["steps"] = list(steps or [])
        opts["maxIterations"] = max_iterations
        opts.setdefault("label", name)
        return self._add_step("feedback", name, None, opts)

    def node_extended(self, name: str, base_signature: str, extensions: dict[str, Any] | None = None, options: dict[str, Any] | None = None):
        from .signature import flow_extended_signature
        signature = flow_extended_signature(base_signature, extensions or {})
        return self.execute(name, ax(signature, options or {}), options or {})

    def nx(self, name: str, base_signature: str, extensions: dict[str, Any] | None = None, options: dict[str, Any] | None = None):
        return self.node_extended(name, base_signature, extensions, options)

    def parallel(self, steps):
        children = [_flow_step(s.get("kind", "execute"), s["name"], s.get("program"), s.get("options") or {}) for s in steps]
        return self._add_step("parallel", "_parallel" + str(len(self.state["steps"])), None, {"steps": children})

    def merge(self, name, mapper=None):
        callback = _FlowCallable(lambda state: mapper(*state["_parallelResults"])) if mapper else None
        return self._add_step("parallelMerge", name, callback, {})

    def returns(self, spec):
        _flow_set_returns(self.state, spec or {})
        return self

    def set_demos(self, demos):
        if isinstance(demos, list):
            owner = self.state.get("program_id", "root.flow")
            known_ids = {owner, "root"}
            for step in self.state.get("steps", []):
                name = step.get("name")
                if name:
                    known_ids.add(f"{owner}.{name}")
                    known_ids.add(f"root.{name}")
            unknown = sorted({
                item.get("programId")
                for item in demos
                if isinstance(item, dict) and item.get("programId") not in known_ids
            })
            if unknown:
                raise RuntimeError(f"Unknown program ID(s) in demos: {', '.join(unknown)}")
            self.state["demos"] = list(demos)
            return self
        known = {step.get("name") for step in self.state.get("steps", [])}
        for name, value in (demos or {}).items():
            if name not in known:
                raise RuntimeError(f"unknown flow node in demos: {name}")
            step = next(step for step in self.state.get("steps", []) if step.get("name") == name)
            program = step.get("program")
            if hasattr(program, "set_demos"):
                program.set_demos(value)
        self.state["demos"] = dict(demos or {})
        return self

    @staticmethod
    def select_execution(baseline, candidates, objective, constraints):
        return _flow_select_execution(baseline, candidates, objective, constraints)

    def get_plan(self):
        return _flow_plan(self.state)

    def get_traces(self):
        return list(self.state.get("traces") or [])

    def get_chat_log(self):
        return list(self.state.get("chat_log") or [])

    def get_usage(self):
        return dict(self.state.get("usage") or {})

    def get_optimizable_components(self):
        return _flow_get_optimizable_components(self.state)

    def apply_optimized_components(self, component_map: dict[str, Any]):
        _flow_apply_optimized_components(self.state, component_map or {})
        return self

    def apply_optimization(self, artifact):
        components = self.get_optimizable_components()
        if isinstance(artifact, str):
            artifact = _deserialize_optimized_artifact(artifact, components)
        else:
            artifact = _validate_optimized_artifact(artifact or {}, components)
        if "demos" in artifact and hasattr(self, "set_demos"):
            self.set_demos(artifact.get("demos") or [])
        return self.apply_optimized_components(artifact.get("componentMap") or {})

    def evaluate_optimization(self, client, dataset, candidate_map: dict[str, Any] | None = None, options: dict[str, Any] | None = None):
        if (options or {}).get("demos"):
            self.set_demos(options["demos"])
        return _flow_evaluate_optimization(self.state, client, dataset or [], candidate_map or {}, options or {})

    def optimize_with(self, engine: OptimizerEngine, dataset, options: dict[str, Any] | None = None):
        opts = options or {}
        client = opts.get("client") or opts.get("ai")
        request = _flow_optimize_with(self.state, dataset or [], opts, client is not None)
        evaluator = None
        if client is not None:
            outer = self

            class _Evaluator:
                def evaluate(self, candidate_map, options=None):
                    merged = {**opts, **(options or {})}
                    eval_dataset = merged.pop("dataset", None) or merged.pop("_dataset", None) or dataset or []
                    return outer.evaluate_optimization(client, eval_dataset, candidate_map or {}, merged)

            evaluator = _Evaluator()
        response = _call_optimizer_engine(engine, request, evaluator)
        artifact = _normalize_optimizer_engine_response(
            response,
            getattr(engine, "name", engine.__class__.__name__),
            getattr(engine, "version", "host"),
            self.get_optimizable_components(),
        )
        if opts.get("apply", True) is not False:
            self.apply_optimization(artifact)
        return artifact

    def optimize(self, dataset=None, options: dict[str, Any] | None = None):
        opts = options or {}
        engine = opts.get("engine") or opts.get("optimizer")
        if engine is None:
            raise ValueError("options.engine must implement OptimizerEngine for optimize()")
        return self.optimize_with(engine, dataset or [], opts)

    def forward(
        self,
        client: AIClient,
        values: dict[str, Any],
        options: dict[str, Any] | None = None,
        hooks: AxRuntimeHooks | None = None,
    ):
        # As in TS, the flow reads its cache before its span and metrics, so a
        # stored output records neither.
        run_options = _strip_runtime_hooks(options) or {}
        _check_program_execution("flow", client, self.options, run_options, self.state.get("program_id", "root.flow"), False)
        for alias, key in (("on_progress", "onProgress"), ("on_run", "onRun")):
            if alias in run_options:
                run_options[key] = run_options.pop(alias)
        run_options["_ax_global_decision"] = _decision_model
        lookup = _flow_cache_lookup_impl(self.state, values or {}, run_options)
        if lookup.get("hit"):
            return lookup.get("value")
        call_hooks = _merge_runtime_hooks(_coerce_runtime_hooks(hooks), _runtime_hooks_from_options(options))
        # As TypeScript's AxFlow.forward does, a run control hears the flow's
        # own lifecycle at its path; each node reports at <path>/<node>.
        control = run_options.get("control")
        run_path = run_options.get("execution_path", run_options.get("executionPath", "root"))
        if control is not None:
            control._emit({"type": "started", "path": run_path})
        try:
            with _runtime_hook_scope(
                call_hooks,
                self.runtime_hooks,
                span_name="ax_gen_flow_forward",
                attributes={"ax.program.id": self.state.get("program_id", "root.flow"), "ax.program.type": "AxFlow"},
                metric_prefix="ax_gen_flow",
            ):
                output = self._forward_unscoped(client, values, {**run_options, "_ax_flow_cache_lookup": lookup})
        except Exception as error:
            if control is not None:
                control._emit({"type": "failed", "path": run_path, "error": str(error)})
            raise
        if control is not None:
            control._emit({"type": "completed", "path": run_path})
        return output

    def _forward_unscoped(self, client: AIClient, values: dict[str, Any], options: dict[str, Any] | None = None):
        call_options = dict(options or {})
        call_context = resolve_execution_context(call_options, self.execution_context)
        if call_context:
            call_options["executionContext"] = call_context
            call_options["mcp"] = call_context.mcp
            call_options["ucp"] = call_context.ucp
        return _flow_forward(self.state, client, values or {}, call_options)

    def streaming_forward(self, client: AIClient, values: dict[str, Any], options: dict[str, Any] | None = None):
        if not self.state.get("terminal"):
            yield {"version": 1, "index": 0, "delta": self.forward(client, values or {}, options or {})}
            return
        yield from AxGen._streaming_deltas(self, client, values, options, None)

    def _streaming_forward_with(self, client, values, options, sink, hooks=None):
        delivered = False

        def emit(envelope):
            nonlocal delivered
            delivered = True
            sink(envelope)

        output = self.forward(client, values, {**(options or {}), "_ax_flow_sink": emit}, hooks)
        if not delivered:
            sink({"version": 1, "index": 0, "delta": output})
        return output

    def to_string(self, options: dict[str, Any] | None = None) -> str:
        return _flow_to_mermaid(self.state, options or {})

    def __str__(self) -> str:
        return self.to_string()

    def _add_step(self, kind, name, program, options):
        _flow_add_step(self.state, _flow_step(kind, name, program, options or {}))
        return self


def _normalize_mermaid_bindings(bindings):
    resolved = dict(bindings or {})
    nodes = {}
    for name, value in dict(resolved.get("nodes") or {}).items():
        nodes[name] = _FlowCallable(value) if callable(value) and not hasattr(value, "forward") else value
    conditions = {}
    for name, value in dict(resolved.get("conditions") or {}).items():
        conditions[name] = _FlowCallable(value) if callable(value) and not hasattr(value, "call") else value
    resolved["nodes"] = nodes
    resolved["conditions"] = conditions
    return resolved


def _hydrate_mermaid_steps(steps, bindings):
    nodes = dict((bindings or {}).get("nodes") or {})
    for step in steps or []:
        name = step.get("name")
        binding = nodes.get(name)
        if isinstance(binding, _FlowCallable):
            step["kind"] = "map"
            step["program"] = binding
        elif binding is not None:
            step["program"] = ax(binding) if isinstance(binding, str) else binding
        elif step.get("kind") == "execute" and isinstance(step.get("program"), str):
            step["program"] = ax(step["program"], step.get("options") or {})
        nested = (step.get("options") or {}).get("steps")
        if isinstance(nested, list):
            _hydrate_mermaid_steps(nested, bindings)


def flow(options: dict[str, Any] | str | None = None, bindings: dict[str, Any] | None = None, *, hooks: AxRuntimeHooks | None = None) -> AxFlow:
    return AxFlow(options, bindings, hooks)


def _core_map_get(values, key):
    return _core_get(values, key)


def _core_add(left, right):
    return left + right


def _core_and(left, right):
    return bool(left and right)


def _core_not(value):
    return not value


def _core_len(value):
    return len(value or [])


def _core_gt(left, right):
    return left > right


def _core_contains(container, item):
    return False if container is None else item in container


def _core_none():
    return None


def _core_is_not_none(value):
    return value is not None


def _core_type_is(value, type_name):
    if type_name == "object":
        return isinstance(value, dict)
    if type_name == "list":
        return isinstance(value, list)
    if type_name == "string":
        return isinstance(value, str)
    if type_name == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if type_name == "boolean":
        return isinstance(value, bool)
    if type_name == "null":
        return value is None
    if type_name == "json":
        return value is None or isinstance(value, (dict, list, str, int, float, bool))
    return False


def _core_list_get(values, index, default=None):
    return values[index] if values is not None and 0 <= int(index) < len(values) else default


def _core_map_contains(values, key):
    return isinstance(values, dict) and key in values


def _core_map_update(target, values):
    target.update(values or {})
    return target


def _core_map_keys(values):
    if values is None:
        return []
    if isinstance(values, dict):
        return list(values.keys())
    return []


def _core_map_delete(target, key):
    if isinstance(target, dict):
        target.pop(key, None)
    return target


def _core_string_slice(value, start, end=None):
    return str(value)[int(start):] if end is None else str(value)[int(start):int(end)]


def _core_string_split(value, sep):
    return str(value).split(str(sep))


def _core_string_split_trim_nonempty(value, sep):
    return [part.strip() for part in str(value).split(str(sep)) if part.strip()]


def _core_string_str(value):
    return _js_text(value)


def _core_string_starts_with(value, prefix):
    return str(value).startswith(str(prefix))


def _core_flow_caching_function(options):
    # TS AxFlow's cachingFunction: the call's, else the process-wide one; the
    # flow's constructor takes none.
    options = options or {}
    for key in ("cachingFunction", "caching_function"):
        fn = options.get(key)
        if fn is not None:
            return fn
    return _snapshot_global_caching_function()


def _core_json_stable_stringify(value):
    return _js_json_dumps(value or {}, sort_keys=True)


def _core_program_components(program):
    if hasattr(program, "get_optimizable_components"):
        return program.get_optimizable_components()
    return []


def _core_program_apply_components(program, component_map):
    if hasattr(program, "apply_optimized_components"):
        program.apply_optimized_components(component_map or {})
    return {}


def _core_flow_generator_options(program):
    if not isinstance(program, AxGen) or program.functions or program.execution_context is not None:
        return None
    return program.options or {}


def _core_flow_program_revision(program):
    if isinstance(program, AxGen):
        return _gen_cache_revision(program)
    if isinstance(program, AxFlow):
        return _flow_cache_revision(program.state)
    return _core_program_signature(program)


def _core_flow_run_prepared_node(flow, prepared, client, state):
    program = prepared["program"]
    if isinstance(program, AxGen):
        prepared = {**prepared, "program": program._fork_for_flow()}
    return _flow_forward_prepared_node(flow, prepared, client, state)


def _core_program_signature(program):
    # An AxGen's or AxAgent's signature text. Any other program (a nested
    # flow, a custom program) has none, and its undeclared step is a barrier.
    if isinstance(program, (AxGen, AxAgent)):
        return str(program.signature)
    return None


# BEGIN AXIR CORE EMITTED FUNCTIONS
def _flow_score_status(row: Any, base: Any, field: Any, limits: Any) -> Any:
    _core_coverage_mark("_flow_score_status")
    cases = _core_get(row, "cases", 0)
    population = _core_get(base, "cases", 0)
    other = _core_ne(cases, population)
    if other:
        return "invalid"
    else:
        pass
    none = _core_lte(cases, 0)
    if none:
        return "invalid"
    else:
        pass
    quality = _core_get(row, "quality", -1)
    tokens = _core_get(row, "tokens", -1)
    time = _core_get(row, "p95Ms", -1)
    amount = _core_get(row, "cost", -1)
    original = _core_get(base, "quality", -1)
    minimum = _core_get(limits, "minQuality", -1)
    drop = _core_get(limits, "maxQualityRegression", 1)
    ms = _core_get(limits, "maxLatencyMs", time)
    cost = _core_get(limits, "maxCost", None)
    priced = _core_is_not_none(cost)
    dollars = _core_eq(field, "cost")
    need_price = _core_or(priced, dollars)
    negative = _core_lt(amount, 0)
    missing = _core_and(need_price, negative)
    if missing:
        return "invalid"
    else:
        pass
    bad0 = _core_lt(quality, 0)
    if bad0:
        return "invalid"
    else:
        pass
    bad1 = _core_gt(quality, 1)
    if bad1:
        return "invalid"
    else:
        pass
    bad2 = _core_lt(minimum, 0)
    if bad2:
        return "invalid"
    else:
        pass
    bad3 = _core_gt(minimum, 1)
    if bad3:
        return "invalid"
    else:
        pass
    bad4 = _core_lt(tokens, 0)
    if bad4:
        return "invalid"
    else:
        pass
    bad5 = _core_lt(time, 0)
    if bad5:
        return "invalid"
    else:
        pass
    low = _core_lt(quality, minimum)
    if low:
        return "blocked"
    else:
        pass
    allowed = _core_add(quality, drop)
    regression = _core_lt(allowed, original)
    if regression:
        return "blocked"
    else:
        pass
    slow = _core_gt(time, ms)
    if slow:
        return "blocked"
    else:
        pass
    if priced:
        expensive = _core_gt(amount, cost)
        if expensive:
            return "blocked"
        else:
            pass
    else:
        pass
    return "eligible"


def _program_descriptor(kind: str, id: str, metadata: Any) -> Any:
    _core_coverage_mark("_program_descriptor")
    empty_map = {}
    meta_missing = _core_is_none(metadata)
    meta = metadata
    if meta_missing:
        meta = empty_map
    else:
        pass
    out = {}
    out["kind"] = kind
    out["id"] = id
    out["metadata"] = meta
    return out


def _program_trace_event(program_id: str, kind: str, payload: Any) -> Any:
    _core_coverage_mark("_program_trace_event")
    empty_map = {}
    payload_missing = _core_is_none(payload)
    data = payload
    if payload_missing:
        data = empty_map
    else:
        pass
    event = {}
    event["programId"] = program_id
    event["kind"] = kind
    event["payload"] = data
    return event


def _program_child_component_prefix(owner: str, node: str) -> str:
    _core_coverage_mark("_program_child_component_prefix")
    path = _core_string_format("{}.{}::", owner, node)
    return path


def _flow_select_execution(baseline: Any, candidates: Any, objective: Any, constraints: Any) -> Any:
    _core_coverage_mark("_flow_select_execution")
    result = {}
    result["index"] = -1
    result["reason"] = "infeasible"
    field = objective
    latency = _core_eq(objective, "latency")
    if latency:
        field = "p95Ms"
    else:
        pass
    by_cost = _core_eq(objective, "cost")
    by_tokens = _core_eq(objective, "tokens")
    other = _core_or(by_cost, by_tokens)
    known = _core_or(latency, other)
    unknown = _core_not(known)
    if unknown:
        return result
    else:
        pass
    status = _flow_score_status(baseline, baseline, field, constraints)
    invalid = _core_eq(status, "invalid")
    if invalid:
        return result
    else:
        pass
    found = _core_eq(status, "eligible")
    if found:
        result["reason"] = "unchanged"
    else:
        pass
    best = _core_get(baseline, field, 0)
    quality = _core_get(baseline, "quality", 0)
    i = 0
    for row in candidates:
        verdict = _flow_score_status(row, baseline, field, constraints)
        ok = _core_eq(verdict, "eligible")
        if ok:
            value = _core_get(row, field, 0)
            score = _core_get(row, "quality", 0)
            cheaper = _core_lt(value, best)
            tie = _core_eq(value, best)
            higher = _core_gt(score, quality)
            wins_tie = _core_and(tie, higher)
            better = _core_or(cheaper, wins_tie)
            first = _core_not(found)
            select = _core_or(first, better)
            if select:
                result["index"] = i
                result["reason"] = "improved"
                best = value
                quality = score
                found = True
            else:
                pass
        else:
            pass
        next = _core_add(i, 1)
        i = next
    return result


def _program_prefix_component(component: Any, owner: str, node: str) -> Any:
    _core_coverage_mark("_program_prefix_component")
    empty_map = {}
    child = _core_map_merge(empty_map, component)
    child_owner = _core_string_format("{}.{}", owner, node)
    child_id = _core_get(component, "id", "")
    prefixed_id = _core_string_format("{}::{}", child_owner, child_id)
    child["owner"] = child_owner
    child["id"] = prefixed_id
    return child


def _program_slice_component_map(component_map: Any, prefix: str) -> Any:
    _core_coverage_mark("_program_slice_component_map")
    out = {}
    keys = _core_map_keys(component_map)
    for key in keys:
        matches = _core_string_starts_with(key, prefix)
        if matches:
            prefix_len = _core_len(prefix)
            short_key = _core_string_slice(key, prefix_len)
            value = _core_get(component_map, key, None)
            out[short_key] = value
        else:
            pass
    return out


def _flow_decision_policy(flow: Any, options: Any) -> Any:
    _core_coverage_mark("_flow_decision_policy")
    base = _core_get(flow, "options", None)
    global_policy = _core_get(options, "_ax_global_decision", False)
    fallback = _core_get(options, "_ax_parent_decision", global_policy)
    configured = _core_get(base, "decision_model", fallback)
    configured = _core_get(base, "decisionModel", configured)
    selected = _core_get(options, "decision_model", configured)
    selected = _core_get(options, "decisionModel", selected)
    return selected


def _flow_decision_options(program: Any, state: Any, node: Any, runtime: Any, policy: Any) -> Any:
    _core_coverage_mark("_flow_decision_options")
    enabled = _core_truthy(policy)
    disabled = _core_not(enabled)
    if disabled:
        return runtime
    else:
        pass
    empty = {}
    empty_list = []
    base = _core_flow_generator_options(program)
    not_gen = _core_is_none(base)
    if not_gen:
        return runtime
    else:
        pass
    text = _core_program_signature(program)
    absent = _core_is_none(text)
    if absent:
        return runtime
    else:
        pass
    blank = _core_eq(text, "")
    if blank:
        return runtime
    else:
        pass
    signature = parse_signature(text)
    eligible = decision_signature_compatible(signature)
    reject = _core_not(eligible)
    if reject:
        return runtime
    else:
        pass
    pinned = _core_map_merge(base, node)
    pins = []
    pins.append("ai")
    pins.append("model")
    pins.append("functions")
    pins.append("tools")
    pins.append("mcp")
    pins.append("ucp")
    pins.append("thinkingTokenBudget")
    pins.append("thinking_token_budget")
    pins.append("serviceTier")
    pins.append("service_tier")
    pins.append("showThoughts")
    pins.append("show_thoughts")
    pins.append("selfTuning")
    pins.append("self_tuning")
    for key in pins:
        value = _core_get(pinned, key, None)
        set = _core_truthy(value)
        if set:
            return runtime
        else:
            pass
    blocked = []
    blocked.append("functions")
    blocked.append("tools")
    blocked.append("mcp")
    blocked.append("ucp")
    blocked.append("selfTuning")
    blocked.append("self_tuning")
    blocked.append("executionContext")
    for key in blocked:
        value = _core_get(runtime, key, None)
        set = _core_truthy(value)
        if set:
            return runtime
        else:
            pass
    all = _core_map_merge(base, runtime)
    samples = _core_get(all, "sample_count", 1)
    samples = _core_get(all, "sampleCount", samples)
    multiple = _core_ne(samples, 1)
    if multiple:
        return runtime
    else:
        pass
    mode = _core_get(all, "structured_output_mode", "auto")
    mode = _core_get(all, "structuredOutputMode", mode)
    is_native = _core_eq(mode, "native")
    is_auto = _core_eq(mode, "auto")
    allowed = _core_or(is_auto, is_native)
    bad = _core_not(allowed)
    if bad:
        return runtime
    else:
        pass
    choice = _core_get(all, "function_call", "none")
    choice = _core_get(all, "functionCall", choice)
    forced = _core_ne(choice, "none")
    if forced:
        return runtime
    else:
        pass
    route = _core_get(policy, "model", policy)
    is_key = _core_type_is(route, "string")
    invalid = _core_not(is_key)
    if invalid:
        raise RuntimeError("decisionModel requires a model key or a router key with a provider")
    else:
        pass
    provider = _core_get(policy, "provider", route)
    routed = _core_map_merge(empty, runtime)
    controls = []
    controls.append("modelConfig")
    controls.append("model_config")
    controls.append("thinkingTokenBudget")
    controls.append("thinking_token_budget")
    controls.append("showThoughts")
    controls.append("show_thoughts")
    controls.append("serviceTier")
    controls.append("service_tier")
    controls.append("useExpensiveModel")
    controls.append("use_expensive_model")
    controls.append("temperature")
    controls.append("top_p")
    controls.append("max_tokens")
    controls.append("reasoning_effort")
    controls.append("reasoningEffort")
    for key in controls:
        explicit = _core_map_contains(node, key)
        drop = _core_not(explicit)
        if drop:
            _core_map_delete(routed, key)
        else:
            pass
    routed["model"] = route
    valid = True
    try:
        messages = render_prompt(signature, state, empty_list, empty)
        fields = _core_get(signature, "output_fields", None)
        schema = _schema_to_json_schema_impl(fields, "output", empty)
        wrap = {}
        wrap["schema"] = schema
        wrap["name"] = "output"
        format = {}
        format["type"] = "json_schema"
        format["schema"] = wrap
        metadata = _evidence_request_fields_impl(fields)
        format["decisionFields"] = metadata
        request = {}
        request["chat_prompt"] = messages
        request["response_format"] = format
        config = _core_get(routed, "model_config", empty)
        config = _core_get(routed, "modelConfig", config)
        request["model_config"] = config
        provider_validate_chat_request(provider, request, empty)
    except Exception as validation_error:
        valid = False
    if valid:
        return routed
    else:
        pass
    return runtime


def _flow_policy_record(version: Any, decide: Any, id: Any, input: Any) -> Any:
    _core_coverage_mark("_flow_policy_record")
    text = _core_json_stringify(input)
    snapshot = _core_json_parse(text)
    copy = _core_json_parse(text)
    route = _core_object_call_method(decide, "call", copy)
    label = _core_type_is(route, "string")
    if label:
        pass
    else:
        err = _core_runtime_error("Expected a synchronous route label")
        raise err
    record = {}
    record["id"] = id
    record["version"] = version
    record["input"] = snapshot
    record["route"] = route
    return record


def _flow_policy_replay(version: Any, decide: Any, records: Any) -> Any:
    _core_coverage_mark("_flow_policy_replay")
    cases = []
    changed = []
    covered = 0
    for record in records:
        id = _core_get(record, "id", None)
        input = _core_get(record, "input", None)
        previous = _core_get(record, "route", None)
        next = _flow_policy_record(version, decide, id, input)
        route = _core_get(next, "route", None)
        different = _core_ne(previous, route)
        row = {}
        row["id"] = id
        row["previous"] = previous
        row["route"] = route
        row["changed"] = different
        if different:
            changed.append(id)
            row["outcome"] = "unknown"
        else:
            covered = _core_add(covered, 1)
            row["outcome"] = "observed"
        cases.append(row)
    total = _core_len(cases)
    report = {}
    report["version"] = version
    report["cases"] = cases
    report["changed"] = changed
    report["covered"] = covered
    report["total"] = total
    return report


def _flow_public_values(flow: Any, values: Any, side: Any) -> Any:
    _core_coverage_mark("_flow_public_values")
    signature = _core_get(flow, "signature", None)
    absent = _core_is_none(signature)
    if absent:
        return values
    else:
        pass
    key = _core_string_format("{}_fields", side)
    fields = _core_get(signature, key, None)
    public_values = _flow_public_fields(fields, values, side)
    return public_values


def _flow_public_fields(fields: Any, values: Any, side: Any) -> Any:
    _core_coverage_mark("_flow_public_fields")
    object = _core_type_is(values, "object")
    if object:
        pass
    else:
        message = _core_string_format("Expected flow {} to be an object", side)
        err = _core_validation_error(message)
        raise err
    projected_fields = {}
    for field in fields:
        internal = _core_get(field, "is_internal", False)
        if internal:
            continue
        else:
            pass
        name = _core_get(field, "name", None)
        value = _core_get(values, name, None)
        missing = _core_is_none(value)
        if missing:
            optional = _core_get(field, "is_optional", False)
            provided = _core_map_contains(values, name)
            omitted = _core_not(provided)
            skip = _core_and(optional, omitted)
            if skip:
                continue
            else:
                pass
            message = _core_string_format("Missing flow {} field '{}'", side, name)
            error = _core_validation_error(message)
            raise error
        else:
            pass
        _validate_value_impl(field, value, name)
        typ = _core_get(field, "type", None)
        many = _core_get(typ, "is_array", False)
        if many:
            items = []
            for item in value:
                clean = _flow_public_item(typ, item, side, name)
                items.append(clean)
            value = items
        else:
            value = _flow_public_item(typ, value, side, name)
        projected_fields[name] = value
    return projected_fields


def _flow_public_item(typ: Any, value: Any, side: Any, name: Any) -> Any:
    _core_coverage_mark("_flow_public_item")
    children = _core_get(typ, "fields", None)
    nested = _core_truthy(children)
    if nested:
        fields = _validate_keyed_fields_impl(children)
        projected = _flow_public_fields(fields, value, side)
        return projected
    else:
        pass
    evidence = _core_get(typ, "evidence", None)
    rich = _core_is_not_none(evidence)
    if rich:
        policy = _core_get(evidence, "onRefusal", "")
        allow = _core_eq(policy, "return")
        status = _core_get(value, "status", "")
        refused = _core_eq(status, "refused")
        allowed = _core_and(allow, refused)
        if allowed:
            return value
        else:
            pass
        kind = _core_get(typ, "name", None)
        selected = _core_get(value, "value", None)
        is_boolean = _core_eq(kind, "boolean")
        category = _core_eq(kind, "class")
        valid = True
        if is_boolean:
            score = _core_get(value, "probability", None)
            probability = _evidence_probability_impl(score, name)
            cutoff = _core_get(evidence, "threshold", 0.5)
            expected = _core_gte(probability, cutoff)
            valid = _core_eq(expected, selected)
        else:
            pass
        if category:
            labels = _core_get(typ, "options", None)
            valid = _core_contains(labels, selected)
        else:
            pass
        if valid:
            pass
        else:
            message = _core_string_format("Invalid {} evidence for {}", kind, name)
            error = _core_validation_error(message)
            raise error
    else:
        pass
    return value


def _flow_set_returns_node(flow: Any, name: Any) -> Any:
    _core_coverage_mark("_flow_set_returns_node")
    steps = _core_get(flow, "steps", None)
    size = _core_len(steps)
    index = _core_add(size, -1)
    last = _core_list_get(steps, index, None)
    node = _core_get(last, "name", "")
    kind = _core_get(last, "kind", "")
    program = _core_get(last, "program", None)
    text = _core_program_signature(program)
    generator = _core_truthy(text)
    matches = _core_eq(node, name)
    execute = _core_eq(kind, "execute")
    valid = _core_and(matches, execute)
    valid = _core_and(valid, generator)
    settings = _core_get(last, "options", None)
    each = _core_get(settings, "each", None)
    single = _core_is_none(each)
    valid = _core_and(valid, single)
    if valid:
        pass
    else:
        err = _core_runtime_error("returnsNode requires an immediately preceding generator execution")
        raise err
    contract = _core_get(flow, "signature", None)
    explicit = _core_is_not_none(contract)
    identity = True
    if explicit:
        signature = parse_signature(text)
        outputs = _signature_output_fields(signature)
        declared = _signature_output_fields(contract)
        left = _core_json_stable_stringify(outputs)
        right = _core_json_stable_stringify(declared)
        identity = _core_eq(left, right)
    else:
        pass
    flow["streamIdentity"] = identity
    last["isBarrier"] = True
    flow["terminal"] = name
    return flow


def _flow_elapsed(start: Any) -> Any:
    _core_coverage_mark("_flow_elapsed")
    now = _core_flow_now_ms()
    negative = _core_mul(start, -1)
    elapsed = _core_add(now, negative)
    return elapsed


def _flow_new_run(flow: Any) -> Any:
    _core_coverage_mark("_flow_new_run")
    empty = {}
    run = _core_map_merge(flow, empty)
    start = _core_flow_now_ms()
    nonce = _core_math_random()
    id = _core_string_format("flow-{}-{}", start, nonce)
    _core_map_delete(run, "completed_state")
    run["runId"] = id
    run["started"] = start
    events = []
    traces = []
    log = []
    usage = {}
    turns = {}
    run["events"] = events
    run["traces"] = traces
    run["chat_log"] = log
    run["usage"] = usage
    run["node_turns"] = turns
    return run


def _flow_notify(options: Any, key: Any, data: Any) -> Any:
    _core_coverage_mark("_flow_notify")
    fn = _core_get(options, key, None)
    present = _core_is_not_none(fn)
    if present:
        text = _core_json_stringify(data)
        copy = _core_json_parse(text)
        _core_object_call_method(fn, "call", copy)
    else:
        pass
    return data


def _flow_progress(run: Any, options: Any, event: Any) -> Any:
    _core_coverage_mark("_flow_progress")
    events = _core_get(run, "events", None)
    collect = _core_is_not_none(events)
    if collect:
        events.append(event)
    else:
        pass
    worker = _core_get(run, "_ax_owned_node", False)
    if worker:
        pass
    else:
        _flow_notify(options, "onProgress", event)
    return event


def _flow_append_usage(usage: Any, name: Any, rows: Any) -> Any:
    _core_coverage_mark("_flow_append_usage")
    empty = []
    prior = _core_get(usage, name, empty)
    list = _core_type_is(rows, "list")
    if list:
        for row in rows:
            prior.append(row)
        usage[name] = prior
    else:
        usage[name] = rows
    return usage


def _flow_merge_worker(flow: Any, options: Any, report: Any) -> Any:
    _core_coverage_mark("_flow_merge_worker")
    empty = []
    events = _core_get(report, "events", empty)
    for event in events:
        _flow_progress(flow, options, event)
    usage = _core_get(flow, "usage", None)
    worker_usage = _core_get(report, "usage", None)
    names = _core_map_keys(worker_usage)
    for name in names:
        rows = _core_get(worker_usage, name, None)
        _flow_append_usage(usage, name, rows)
    return flow


def _flow_collect_usage(usage: Any, rows: Any) -> Any:
    _core_coverage_mark("_flow_collect_usage")
    groups = _core_map_values(usage)
    for group in groups:
        list = _core_type_is(group, "list")
        if list:
            for row in group:
                rows.append(row)
        else:
            pass
        nested = _core_type_is(group, "object")
        if nested:
            _flow_collect_usage(group, rows)
        else:
            pass
    return rows


def _flow_publish(flow: Any, run: Any, options: Any, status: Any) -> Any:
    _core_coverage_mark("_flow_publish")
    report = {}
    start = _core_get(run, "started", None)
    elapsed = _flow_elapsed(start)
    id = _core_get(run, "runId", None)
    events = _core_get(run, "events", None)
    traces = _core_get(run, "traces", None)
    log = _core_get(run, "chat_log", None)
    usage = _core_get(run, "usage", None)
    rows = []
    _flow_collect_usage(usage, rows)
    report["runId"] = id
    report["durationMs"] = elapsed
    report["status"] = status
    report["events"] = events
    report["usage"] = rows
    flow["usage"] = usage
    flow["traces"] = traces
    flow["chat_log"] = log
    completed = _core_get(run, "completed_state", None)
    flow["completed_state"] = completed
    flow["lastRun"] = report
    _flow_notify(options, "onRun", report)
    return report


def _flow_failure_status(error: Any) -> Any:
    _core_coverage_mark("_flow_failure_status")
    message = _core_exception_message(error)
    lower = _core_string_lower(message)
    abort = _core_contains(lower, "abort")
    cancel = _core_contains(lower, "cancel")
    stopped = _core_or(abort, cancel)
    if stopped:
        return "aborted"
    else:
        pass
    return "failed"


def _flow_factory(options: Any) -> Any:
    _core_coverage_mark("_flow_factory")
    empty_map = {}
    empty_list = []
    opts_missing = _core_is_none(options)
    opts = options
    if opts_missing:
        opts = empty_map
    else:
        pass
    steps = []
    traces = []
    chat_log = []
    usage = {}
    demos = {}
    state = {}
    id = _core_get(opts, "id", "root.flow")
    state["program_kind"] = "axflow"
    state["program_id"] = id
    state["options"] = opts
    text = _core_get(opts, "signature", "")
    explicit = _core_truthy(text)
    if explicit:
        signature = parse_signature(text)
        state["signature"] = signature
    else:
        pass
    state["steps"] = steps
    state["returns"] = empty_map
    state["demos"] = demos
    state["traces"] = traces
    state["chat_log"] = chat_log
    state["usage"] = usage
    return state


def _flow_step(kind: str, name: str, program: Any, options: Any) -> Any:
    _core_coverage_mark("_flow_step")
    trimmed = str(name).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
    missing_name = _core_eq(trimmed, "")
    if missing_name:
        err = _core_runtime_error("flow step name is required")
        raise err
    else:
        pass
    empty_map = {}
    opts_missing = _core_is_none(options)
    opts = options
    if opts_missing:
        opts = empty_map
    else:
        pass
    step = {}
    step["kind"] = kind
    step["name"] = trimmed
    step["nodeName"] = trimmed
    step["program"] = program
    step["options"] = opts
    reads_empty = []
    reads = _core_get(opts, "reads", reads_empty)
    writes_default = []
    is_execute = _core_eq(kind, "execute")
    is_derive = _core_eq(kind, "derive")
    is_parallel = _core_eq(kind, "parallel")
    is_parallel_merge = _core_eq(kind, "parallelMerge")
    if is_execute:
        execute_write = _core_string_format("{}Result", trimmed)
        writes_default.append(execute_write)
    else:
        pass
    if is_derive:
        writes_default.append(trimmed)
    else:
        pass
    if is_parallel:
        writes_default.append("_parallelResults")
    else:
        pass
    if is_parallel_merge:
        writes_default.append(trimmed)
    else:
        pass
    writes = _core_get(opts, "writes", writes_default)
    default_barrier = True
    may_parallel = _core_or(is_execute, is_derive)
    if may_parallel:
        default_barrier = False
    else:
        pass
    io = _flow_step_program_io(kind, trimmed, program, opts)
    infers_io = _core_get(io, "infer", False)
    if infers_io:
        io_has_signature = _core_get(io, "hasSignature", False)
        if io_has_signature:
            reads = _core_get(io, "reads", None)
            writes = _core_get(io, "writes", None)
            io_outputs = _core_get(io, "outputs", None)
            step["outputs"] = io_outputs
        else:
            default_barrier = True
    else:
        pass
    barrier_from_snake = _core_get(opts, "is_barrier", default_barrier)
    barrier_from_camel = _core_get(opts, "isBarrier", barrier_from_snake)
    barrier = _core_get(opts, "barrier", barrier_from_camel)
    fields = _core_get(opts, "fields", None)
    wired = _core_is_not_none(fields)
    if wired:
        reads = []
        sources = _core_map_values(fields)
        for source in sources:
            parts = _core_string_split(source, ".")
            first = _core_list_get(parts, 0, "")
            reads.append(first)
    else:
        pass
    each = _core_get(opts, "each", None)
    listed = _core_is_not_none(each)
    if listed:
        barrier = True
        reads = []
        items = _core_get(each, "items", None)
        reads.append(items)
        writes = writes_default
    else:
        pass
    step["reads"] = reads
    step["writes"] = writes
    step["isBarrier"] = barrier
    return step


def _flow_add_step(flow: Any, step: Any) -> Any:
    _core_coverage_mark("_flow_add_step")
    steps = _core_get(flow, "steps", None)
    name = _core_get(step, "name", "")
    for existing in steps:
        existing_name = _core_get(existing, "name", "")
        duplicate = _core_eq(existing_name, name)
        if duplicate:
            message = _core_string_format("duplicate flow step: {}", name)
            err = _core_runtime_error(message)
            raise err
        else:
            pass
    _core_map_delete(flow, "terminal")
    steps.append(step)
    flow["steps"] = steps
    return flow


def _flow_set_returns(flow: Any, returns: Any) -> Any:
    _core_coverage_mark("_flow_set_returns")
    empty_map = {}
    missing = _core_is_none(returns)
    spec = returns
    if missing:
        spec = empty_map
    else:
        pass
    _core_map_delete(flow, "terminal")
    flow["returns"] = spec
    return flow


def _flow_plan_entry(step: Any, step_index: int) -> Any:
    _core_coverage_mark("_flow_plan_entry")
    empty_list = []
    kind = _core_get(step, "kind", "execute")
    name = _core_get(step, "name", "")
    reads = _core_get(step, "reads", empty_list)
    writes = _core_get(step, "writes", empty_list)
    barrier_snake = _core_get(step, "is_barrier", False)
    barrier_camel = _core_get(step, "isBarrier", barrier_snake)
    barrier = _core_get(step, "barrier", barrier_camel)
    entry = {}
    entry["name"] = name
    entry["kind"] = kind
    entry["reads"] = reads
    entry["writes"] = writes
    has_outputs = _core_map_contains(step, "outputs")
    if has_outputs:
        outputs = _core_get(step, "outputs", None)
        entry["outputs"] = outputs
    else:
        pass
    entry["barrier"] = barrier
    entry["stepIndex"] = step_index
    return entry


def _flow_plan_can_share_group(group: Any, candidate: Any) -> bool:
    _core_coverage_mark("_flow_plan_can_share_group")
    empty_list = []
    candidate_barrier = _core_get(candidate, "barrier", True)
    candidate_writes = _core_get(candidate, "writes", empty_list)
    candidate_reads = _core_get(candidate, "reads", empty_list)
    candidate_outputs = _core_get(candidate, "outputs", empty_list)
    write_count = _core_len(candidate_writes)
    no_writes = _core_eq(write_count, 0)
    can_share = True
    if candidate_barrier:
        can_share = False
    else:
        pass
    if no_writes:
        can_share = False
    else:
        pass
    for existing in group:
        existing_barrier = _core_get(existing, "barrier", True)
        if existing_barrier:
            can_share = False
        else:
            pass
        existing_writes = _core_get(existing, "writes", empty_list)
        existing_reads = _core_get(existing, "reads", empty_list)
        existing_outputs = _core_get(existing, "outputs", empty_list)
        for read in candidate_reads:
            read_conflict = _core_contains(existing_writes, read)
            if read_conflict:
                can_share = False
            else:
                pass
        for existing_read in existing_reads:
            reverse_read_conflict = _core_contains(candidate_writes, existing_read)
            reverse_read_output = _core_contains(candidate_outputs, existing_read)
            reverse_read_ordered = _core_not(reverse_read_output)
            reverse_read_blocks = _core_and(reverse_read_conflict, reverse_read_ordered)
            if reverse_read_blocks:
                can_share = False
            else:
                pass
        for write in candidate_writes:
            write_conflict = _core_contains(existing_writes, write)
            candidate_write_output = _core_contains(candidate_outputs, write)
            existing_write_output = _core_contains(existing_outputs, write)
            write_output = _core_or(candidate_write_output, existing_write_output)
            write_ordered = _core_not(write_output)
            write_blocks = _core_and(write_conflict, write_ordered)
            if write_blocks:
                can_share = False
            else:
                pass
    return can_share


def _flow_plan(flow: Any) -> Any:
    _core_coverage_mark("_flow_plan")
    steps = _core_get(flow, "steps", None)
    plan_steps = []
    step_index = 0
    for step in steps:
        entry = _flow_plan_entry(step, step_index)
        plan_steps.append(entry)
        next_step_index = _core_add(step_index, 1)
        step_index = next_step_index
    empty_map = {}
    returns = _core_get(flow, "returns", empty_map)
    has_returns = _core_truthy(returns)
    if has_returns:
        return_reads = []
        return_writes = []
        returns_entry = {}
        returns_entry["name"] = "returns"
        returns_entry["kind"] = "returns"
        returns_entry["reads"] = return_reads
        returns_entry["writes"] = return_writes
        returns_entry["barrier"] = True
        returns_entry["stepIndex"] = step_index
        plan_steps.append(returns_entry)
        return_next_step_index = _core_add(step_index, 1)
        step_index = return_next_step_index
    else:
        pass
    groups = []
    current_group = []
    for plan_step in plan_steps:
        barrier = _core_get(plan_step, "barrier", True)
        current_count = _core_len(current_group)
        has_current = _core_gt(current_count, 0)
        if barrier:
            if has_current:
                group = {}
                level = _core_len(groups)
                group["level"] = level
                group["steps"] = current_group
                groups.append(group)
                current_group = []
            else:
                pass
            single_steps = []
            single_steps.append(plan_step)
            single_group = {}
            single_level = _core_len(groups)
            single_group["level"] = single_level
            single_group["steps"] = single_steps
            groups.append(single_group)
        else:
            can_add = True
            if has_current:
                can_add = _flow_plan_can_share_group(current_group, plan_step)
            else:
                pass
            if can_add:
                current_group.append(plan_step)
            else:
                group = {}
                level = _core_len(groups)
                group["level"] = level
                group["steps"] = current_group
                groups.append(group)
                current_group = []
                current_group.append(plan_step)
    remaining_count = _core_len(current_group)
    has_remaining = _core_gt(remaining_count, 0)
    if has_remaining:
        group = {}
        level = _core_len(groups)
        group["level"] = level
        group["steps"] = current_group
        groups.append(group)
    else:
        pass
    max_parallelism = 1
    for group in groups:
        group_steps = _core_get(group, "steps", None)
        group_count = _core_len(group_steps)
        bigger = _core_gt(group_count, max_parallelism)
        if bigger:
            max_parallelism = group_count
        else:
            pass
    plan = {}
    total_steps = _core_len(plan_steps)
    parallel_groups = _core_len(groups)
    plan["totalSteps"] = total_steps
    plan["parallelGroups"] = parallel_groups
    plan["maxParallelism"] = max_parallelism
    plan["steps"] = plan_steps
    plan["groups"] = groups
    return plan


def _flow_step_revisions(steps: list[Any]) -> list[Any]:
    _core_coverage_mark("_flow_step_revisions")
    rows = []
    has_steps = _core_type_is(steps, "list")
    if has_steps:
        pass
    else:
        return rows
    for step in steps:
        name = _core_get(step, "name", None)
        program = _core_get(step, "program", None)
        revision = _core_flow_program_revision(program)
        options = _core_get(step, "options", None)
        child_steps = _core_get(step, "steps", None)
        children = _core_get(options, "steps", child_steps)
        branches = _core_get(options, "branches", None)
        nested_steps = _flow_step_revisions(children)
        nested_branches = _flow_step_revisions(branches)
        row = []
        row.append(name)
        row.append(revision)
        row.append(nested_steps)
        row.append(nested_branches)
        rows.append(row)
    return rows


def _flow_cache_revision(flow: Any) -> Any:
    _core_coverage_mark("_flow_cache_revision")
    plan = _flow_plan(flow)
    steps = _core_get(flow, "steps", None)
    revisions = _flow_step_revisions(steps)
    returns = _core_get(flow, "returns", None)
    revision = {}
    revision["plan"] = plan
    revision["nodes"] = revisions
    revision["returns"] = returns
    terminal = _core_get(flow, "terminal", None)
    has_terminal = _core_is_not_none(terminal)
    if has_terminal:
        revision["terminal"] = terminal
    else:
        pass
    return revision


def _flow_cache_key(flow: Any, values: Any) -> str:
    _core_coverage_mark("_flow_cache_key")
    revision = _flow_cache_revision(flow)
    revision_text = _core_json_stable_stringify(revision)
    values_text = _core_json_stable_stringify(values)
    parts = []
    parts.append("axflow")
    parts.append(revision_text)
    parts.append(values_text)
    text = _core_string_join("\n", parts)
    key = _core_crypto_sha256_hex(text)
    return key


def _flow_cache_lookup_impl(flow: Any, values: Any, options: Any) -> Any:
    _core_coverage_mark("_flow_cache_lookup_impl")
    empty_map = {}
    opts_missing = _core_is_none(options)
    opts = options
    if opts_missing:
        opts = empty_map
    else:
        pass
    run = _flow_new_run(flow)
    lookup = {}
    try:
        inputs = _flow_public_values(flow, values, "input")
        lookup = _flow_read_cache(flow, inputs, opts)
        lookup["inputs"] = inputs
        hit = _core_get(lookup, "hit", None)
        if hit:
            cached = _core_get(lookup, "value", None)
            output = _flow_public_values(flow, cached, "output")
            lookup["value"] = output
            event = {}
            root = _core_get(opts, "execution_path", "root")
            root = _core_get(opts, "executionPath", root)
            event["path"] = root
            event["status"] = "cached"
            event["tokens"] = 0
            _flow_progress(run, opts, event)
        else:
            pass
    except Exception as error:
        _flow_publish(flow, run, opts, "failed")
        raise error
    cached_hit = _core_get(lookup, "hit", None)
    if cached_hit:
        _flow_publish(flow, run, opts, "cached")
    else:
        pass
    lookup["run"] = run
    return lookup


def _flow_read_cache(flow: Any, values: Any, opts: Any) -> Any:
    _core_coverage_mark("_flow_read_cache")
    none = _core_none()
    lookup = {}
    lookup["fn"] = none
    lookup["key"] = ""
    lookup["hit"] = False
    bypass = _core_get(opts, "_ax_bypass_result_cache", False)
    if bypass:
        return lookup
    else:
        pass
    controller = _core_get(opts, "control", None)
    controlled = _core_is_not_none(controller)
    if controlled:
        return lookup
    else:
        pass
    routes_snake = _core_get(opts, "node_models", None)
    routes = _core_get(opts, "nodeModels", routes_snake)
    routed = _core_is_not_none(routes)
    if routed:
        return lookup
    else:
        pass
    decisions_snake = _core_get(opts, "node_decision_models", None)
    decisions = _core_get(opts, "nodeDecisionModels", decisions_snake)
    decided = _core_is_not_none(decisions)
    if decided:
        return lookup
    else:
        pass
    cache_fn = _core_flow_caching_function(opts)
    no_cache = _core_is_none(cache_fn)
    if no_cache:
        return lookup
    else:
        pass
    digest = _flow_cache_key(flow, values)
    namespace = _core_get(flow, "cache_namespace", "")
    policy = _flow_decision_policy(flow, opts)
    policy_text = _core_json_stable_stringify(policy)
    scoped = _core_string_format("{}:{}:{}", namespace, policy_text, digest)
    key = _core_crypto_sha256_hex(scoped)
    lookup["fn"] = cache_fn
    lookup["key"] = key
    cached = _core_none()
    try:
        cached = _core_axgen_cache_read(cache_fn, key)
    except Exception as read_error:
        pass
    hit = _core_is_not_none(cached)
    if hit:
        lookup["hit"] = True
        lookup["value"] = cached
    else:
        pass
    return lookup


def _flow_cache_store_impl(cache_fn: Any, key: str, output: Any) -> None:
    _core_coverage_mark("_flow_cache_store_impl")
    no_cache = _core_is_none(cache_fn)
    if no_cache:
        return None
    else:
        pass
    try:
        _core_axgen_cache_write(cache_fn, key, output)
    except Exception as write_error:
        pass
    return None


def _flow_check_abort(options: Any, location: str) -> None:
    _core_coverage_mark("_flow_check_abort")
    none = _core_none()
    abort_snake = _core_get(options, "abort_before_step", False)
    abort_camel = _core_get(options, "abortBeforeStep", abort_snake)
    aborted = _core_get(options, "aborted", abort_camel)
    abort = _core_get(options, "abort", aborted)
    controller = _core_get(options, "control", None)
    control_aborted = _core_run_control_aborted(controller)
    abort = _core_or(abort, control_aborted)
    if abort:
        message = _core_string_format("Flow aborted at {}", location)
        err = _core_runtime_error(message)
        raise err
    else:
        pass
    return none


def _flow_project_returns(state: Any, returns: Any) -> Any:
    _core_coverage_mark("_flow_project_returns")
    empty_map = {}
    spec = returns
    missing = _core_is_none(returns)
    if missing:
        spec = empty_map
    else:
        pass
    has_returns = _core_truthy(spec)
    output = state
    if has_returns:
        projected = {}
        keys = _core_map_keys(spec)
        for key in keys:
            path = _core_get(spec, key, None)
            has_fallbacks = _core_type_is(path, "list")
            value = _core_none()
            if has_fallbacks:
                for candidate in path:
                    candidate_value = _flow_get_path(state, candidate)
                    found = _core_is_not_none(candidate_value)
                    if found:
                        value = candidate_value
                        break
                    else:
                        pass
            else:
                value = _flow_get_path(state, path)
            has_value = _core_is_not_none(value)
            required_path = _core_not(has_fallbacks)
            include = _core_or(required_path, has_value)
            if include:
                projected[key] = value
            else:
                pass
        output = projected
    else:
        pass
    return output


def _flow_get_path(state: Any, path: Any) -> Any:
    _core_coverage_mark("_flow_get_path")
    none = _core_none()
    path_text = _core_string_str(path)
    parts = _core_string_split(path_text, ".")
    current = state
    for part in parts:
        is_object = _core_type_is(current, "object")
        if is_object:
            current = _core_get(current, part, none)
        else:
            current = none
    return current


def _flow_record_child_chat_log(flow: Any, node: str, program: Any) -> Any:
    _core_coverage_mark("_flow_record_child_chat_log")
    empty_list = []
    chat_log = _core_get(flow, "chat_log", empty_list)
    child_log = _core_agent_stage_chat_log(program)
    for entry in child_log:
        entry_name = _core_get(entry, "name", "")
        has_entry_name = _core_truthy(entry_name)
        if has_entry_name:
            prefixed_entry_name = _core_string_format("{}.{}", node, entry_name)
            entry["name"] = prefixed_entry_name
        else:
            entry["name"] = node
        chat_log.append(entry)
    flow["chat_log"] = chat_log
    return chat_log


def _flow_record_child_usage(flow: Any, node: str, program: Any) -> Any:
    _core_coverage_mark("_flow_record_child_usage")
    empty_map = {}
    usage = _core_get(flow, "usage", empty_map)
    child_usage = _core_agent_stage_usage(program)
    has_usage = _core_truthy(child_usage)
    if has_usage:
        _flow_append_usage(usage, node, child_usage)
    else:
        pass
    flow["usage"] = usage
    return usage


def _flow_record_child_traces(flow: Any, node: str, program: Any) -> Any:
    _core_coverage_mark("_flow_record_child_traces")
    empty_list = []
    traces = _core_get(flow, "traces", empty_list)
    child_traces = _core_agent_stage_traces(program)
    for trace in child_traces:
        entry = {}
        entry["kind"] = "flow_child_trace"
        entry["name"] = node
        entry["trace"] = trace
        traces.append(entry)
    flow["traces"] = traces
    return traces


def _flow_bindings(step: Any, state: Any) -> Any:
    _core_coverage_mark("_flow_bindings")
    options = _core_get(step, "options", None)
    inputs = _core_get(options, "_itemInput", state)
    fields = _core_get(options, "fields", None)
    bound = _core_is_not_none(fields)
    if bound:
        inputs = _flow_project_returns(state, fields)
    else:
        pass
    carry = _core_get(options, "_carry", None)
    revision = _core_is_not_none(carry)
    if revision:
        empty = {}
        inputs = _core_map_merge(state, empty)
        keys = _core_map_keys(carry)
        for key in keys:
            path = _core_get(carry, key, None)
            value = _flow_get_path(state, path)
            missing = _core_is_none(value)
            if missing:
                _core_map_delete(inputs, key)
            else:
                inputs[key] = value
    else:
        pass
    return inputs


def _flow_execute_each(flow: Any, step: Any, client: Any, state: Any, options: Any) -> Any:
    _core_coverage_mark("_flow_execute_each")
    name = _core_get(step, "name", None)
    config = _core_get(step, "options", None)
    spec = _core_get(config, "each", None)
    limit = _core_get(spec, "concurrency", 4)
    number = _core_type_is(limit, "number")
    valid = False
    if number:
        whole = _core_math_floor(limit)
        integer = _core_eq(whole, limit)
        positive = _core_gte(whole, 1)
        valid = _core_and(integer, positive)
    else:
        pass
    if valid:
        pass
    else:
        err = _core_runtime_error("Expected positive integer concurrency")
        raise err
    source = _core_get(spec, "items", None)
    items = _flow_get_path(state, source)
    list = _core_type_is(items, "list")
    if list:
        pass
    else:
        err = _core_runtime_error("executeEach expected a list")
        raise err
    id_path = _core_get(spec, "id", None)
    fields = _core_get(spec, "input", None)
    seen = {}
    jobs = []
    turns = _core_get(flow, "node_turns", None)
    next = _core_get(turns, name, 0)
    empty = {}
    for item in items:
        context = {}
        context["item"] = item
        context["state"] = state
        id = _flow_get_path(context, id_path)
        label = _core_type_is(id, "string")
        nonempty = _core_truthy(id)
        usable = _core_and(label, nonempty)
        if usable:
            duplicate = _core_map_contains(seen, id)
            usable = _core_not(duplicate)
        else:
            pass
        if usable:
            pass
        else:
            err = _core_runtime_error("executeEach requires unique non-empty string IDs")
            raise err
        seen[id] = True
        inputs = _flow_project_returns(context, fields)
        child = _core_map_merge(step, empty)
        opts = _core_map_merge(config, empty)
        _core_map_delete(opts, "each")
        opts["_itemInput"] = inputs
        opts["_itemId"] = id
        opts["_itemTurn"] = next
        next = _core_add(next, 1)
        child["options"] = opts
        jobs.append(child)
    turns[name] = next
    remaining = _core_len(jobs)
    batch = []
    rows = []
    for job in jobs:
        batch.append(job)
        remaining = _core_add(remaining, -1)
        size = _core_len(batch)
        full = _core_gte(size, limit)
        last = _core_eq(remaining, 0)
        flush = _core_or(full, last)
        if flush:
            group = {}
            group["steps"] = batch
            parallel = _flow_step("parallel", name, None, group)
            result = _flow_execute_step(flow, parallel, empty, client, state, options)
            outputs = _core_get(result, "_parallelResults", None)
            index = 0
            for member in batch:
                settings = _core_get(member, "options", None)
                item_id = _core_get(settings, "_itemId", None)
                output = _core_list_get(outputs, index, None)
                row = {}
                row["id"] = item_id
                row["output"] = output
                rows.append(row)
                index = _core_add(index, 1)
            batch = []
            _flow_check_abort(options, name)
        else:
            pass
    out = _core_map_merge(state, empty)
    key = _core_string_format("{}Result", name)
    out[key] = rows
    return out


def _flow_event(options: Any, name: Any, status: Any) -> Any:
    _core_coverage_mark("_flow_event")
    parent = _core_get(options, "execution_path", "root")
    parent = _core_get(options, "executionPath", parent)
    path = _core_string_format("{}/{}", parent, name)
    event = {}
    event["path"] = path
    event["status"] = status
    return event


def _flow_complete_event(event: Any, program: Any) -> Any:
    _core_coverage_mark("_flow_complete_event")
    rows = _core_agent_stage_usage(program)
    nested = _core_type_is(rows, "object")
    if nested:
        flat = []
        rows = _flow_collect_usage(rows, flat)
    else:
        pass
    list = _core_type_is(rows, "list")
    if list:
        total = 0
        for row in rows:
            tokens = _core_get(row, "tokens", row)
            count = _core_get(tokens, "total_tokens", 0)
            count = _core_get(tokens, "totalTokens", count)
            total = _core_add(total, count)
            model = _core_get(row, "model", "")
            named = _core_truthy(model)
            if named:
                event["model"] = model
            else:
                pass
        event["tokens"] = total
    else:
        pass
    return event


def _flow_prepare_program_node(flow: Any, step: Any, client: Any, state: Any, options: Any) -> Any:
    _core_coverage_mark("_flow_prepare_program_node")
    empty_map = {}
    name = _core_get(step, "name", "")
    kind = _core_get(step, "kind", "execute")
    program = _core_get(step, "program", None)
    step_options = _core_get(step, "options", empty_map)
    base_options = _core_get(flow, "options", empty_map)
    runtime_base = merge_attributed_options(base_options, options)
    node_client = _core_get(step_options, "ai", client)
    different_service = _core_ne(node_client, client)
    if different_service:
        runtime_base = model_options_for_service(runtime_base)
    else:
        pass
    runtime_options = merge_attributed_options(runtime_base, step_options)
    policy = _flow_decision_policy(flow, options)
    route_parent_snake = _core_get(runtime_base, "execution_path", "root")
    route_parent = _core_get(runtime_base, "executionPath", route_parent_snake)
    base_path = _core_string_format("{}/{}", route_parent, name)
    item_id = _core_get(step_options, "_itemId", None)
    item = _core_is_not_none(item_id)
    if item:
        route_parent = _core_string_format("{}/items/{}", route_parent, item_id)
    else:
        pass
    route_key = _core_string_format("{}/{}", route_parent, name)
    model_map_snake = _core_get(options, "node_models", empty_map)
    model_map = _core_get(options, "nodeModels", model_map_snake)
    assignment = _core_get(model_map, base_path, None)
    choice = _core_get(model_map, route_key, assignment)
    decision_map_snake = _core_get(options, "node_decision_models", empty_map)
    decision_map = _core_get(options, "nodeDecisionModels", decision_map_snake)
    default_decision = _core_get(decision_map, base_path, None)
    decision = _core_get(decision_map, route_key, default_decision)
    has_choice = _core_type_is(choice, "string")
    has_decision = _core_is_not_none(decision)
    routed = _core_or(has_choice, has_decision)
    if routed:
        defaults = _core_flow_generator_options(program)
        generator = _core_is_not_none(defaults)
        if generator:
            pins = _core_map_merge(defaults, step_options)
            model_pin = _core_get(pins, "model", None)
            service_pin = _core_get(pins, "ai", None)
            free_model = _core_is_none(model_pin)
            free_service = _core_is_none(service_pin)
            free = _core_and(free_model, free_service)
            if free:
                if has_choice:
                    runtime_options["model"] = choice
                    policy = False
                else:
                    policy = decision
            else:
                pass
        else:
            pass
    else:
        pass
    inputs = _flow_bindings(step, state)
    runtime_options = _flow_decision_options(program, inputs, step_options, runtime_options, policy)
    _core_map_delete(runtime_options, "decisionModel")
    _core_map_delete(runtime_options, "decision_model")
    runtime_options["_ax_parent_decision"] = policy
    namespace = _core_get(flow, "cache_namespace", "")
    policy_text = _core_json_stable_stringify(policy)
    child_scope = _core_string_format("{}:{}:{}", namespace, name, policy_text)
    runtime_options["_ax_flow_scope"] = child_scope
    node_path = route_key
    runtime_options["execution_path"] = node_path
    runtime_options["executionPath"] = node_path
    controller = _core_get(runtime_base, "control", None)
    controlled = _core_is_not_none(controller)
    if controlled:
        runtime_options["control"] = controller
    else:
        pass
    trace_label_in = _core_get(options, "traceLabel", "")
    has_trace_label = _core_truthy(trace_label_in)
    trace_label = _core_string_format("Node:{}", name)
    if has_trace_label:
        trace_label = _core_string_format("Node:{} ({})", name, trace_label_in)
    else:
        pass
    runtime_options["traceLabel"] = trace_label
    node_turns = _core_get(flow, "node_turns", None)
    counting = _core_type_is(node_turns, "object")
    if counting:
        pass
    else:
        node_turns = {}
        flow["node_turns"] = node_turns
    turn = _core_get(node_turns, name, 0)
    if item:
        turn = _core_get(step_options, "_itemTurn", turn)
    else:
        next_turn = _core_add(turn, 1)
        node_turns[name] = next_turn
    identity = {}
    identity["agentId"] = route_parent
    identity["stage"] = name
    component_id = _core_string_format("flow.node.{}", name)
    identity["componentId"] = component_id
    identity["turn"] = turn
    context_snake = _core_get(runtime_base, "usage_context", None)
    context = _core_get(runtime_base, "usageContext", context_snake)
    has_context = _core_type_is(context, "object")
    if has_context:
        run_id = _core_get(context, "runId", None)
        has_run_id = _core_is_not_none(run_id)
        if has_run_id:
            identity["runId"] = run_id
        else:
            pass
    else:
        pass
    _core_map_delete(runtime_options, "stage")
    runtime_options["stageIdentity"] = identity
    runtime_options["stage_identity"] = identity
    abort_during_snake = _core_get(options, "abort_during_step", False)
    abort_during = _core_get(options, "abortDuringStep", abort_during_snake)
    abort_node_snake = _core_get(options, "abort_during_node", "")
    abort_node = _core_get(options, "abortDuringNode", abort_node_snake)
    abort_named = _core_eq(abort_node, name)
    abort_no_name = _core_eq(abort_node, "")
    abort_this_node = _core_and(abort_during, abort_named)
    abort_any_node = _core_and(abort_during, abort_no_name)
    abort_now = _core_or(abort_this_node, abort_any_node)
    if abort_now:
        abort_message = _core_string_format("Flow aborted at flow-node-{}", name)
        abort_error = _core_runtime_error(abort_message)
        raise abort_error
    else:
        pass
    prepared = {}
    prepared["name"] = name
    prepared["inputs"] = inputs
    progress = {}
    progress["path"] = route_key
    progress["turn"] = turn
    progress["status"] = "started"
    route = "primary"
    pinned = _core_map_contains(step_options, "model")
    pinned = _core_or(pinned, different_service)
    resolved = _core_get(runtime_options, "model", "")
    candidate = _core_eq(resolved, choice)
    selected = _core_and(has_choice, candidate)
    if selected:
        route = "candidate"
    else:
        pass
    deciding = _core_truthy(policy)
    if deciding:
        route = "decision"
    else:
        pass
    if pinned:
        route = "pinned"
    else:
        pass
    progress["route"] = route
    prepared["progress"] = progress
    terminal = _core_get(flow, "terminal", "")
    identity_stream = _core_eq(terminal, name)
    samples = _core_get(options, "sampleCount", 1)
    single = _core_eq(samples, 1)
    stream_identity = _core_get(flow, "streamIdentity", False)
    stream = _core_and(identity_stream, single)
    stream = _core_and(stream, stream_identity)
    if stream:
        sink = _core_get(options, "_ax_flow_sink", None)
        prepared["sink"] = sink
    else:
        pass
    _core_map_delete(runtime_options, "_ax_flow_sink")
    _core_map_delete(runtime_options, "_itemInput")
    _core_map_delete(runtime_options, "_itemId")
    _core_map_delete(runtime_options, "_itemTurn")
    _core_map_delete(runtime_options, "onProgress")
    _core_map_delete(runtime_options, "onRun")
    _core_map_delete(runtime_options, "ai")
    prepared["client"] = node_client
    prepared["program"] = program
    prepared["options"] = runtime_options
    return prepared


def _flow_finish_program_node(flow: Any, prepared: Any, result: Any, state: Any) -> Any:
    _core_coverage_mark("_flow_finish_program_node")
    empty_map = {}
    name = _core_get(prepared, "name", "")
    program = _core_get(prepared, "program", None)
    out = _core_map_merge(state, empty_map)
    result_key = _core_string_format("{}Result", name)
    out[result_key] = result
    out = _core_map_update(out, result)
    _flow_record_child_chat_log(flow, name, program)
    _flow_record_child_usage(flow, name, program)
    _flow_record_child_traces(flow, name, program)
    return out


def _flow_execute_program_node(flow: Any, step: Any, client: Any, state: Any, options: Any) -> Any:
    _core_coverage_mark("_flow_execute_program_node")
    prepared = _flow_prepare_program_node(flow, step, client, state, options)
    owned = _core_get(flow, "_ax_owned_node", False)
    if owned:
        out = _flow_forward_prepared_node(flow, prepared, client, state)
        return out
    else:
        pass
    out = _core_flow_run_prepared_node(flow, prepared, client, state)
    return out


def _flow_forward_prepared_node(flow: Any, prepared: Any, client: Any, state: Any) -> Any:
    _core_coverage_mark("_flow_forward_prepared_node")
    program = _core_get(prepared, "program", None)
    runtime_options = _core_get(prepared, "options", None)
    selected = _core_get(prepared, "client", client)
    inputs = _core_get(prepared, "inputs", state)
    event = _core_get(prepared, "progress", None)
    empty = {}
    callbacks = _core_get(flow, "_callbacks", empty)
    start = _core_flow_now_ms()
    _flow_progress(flow, callbacks, event)
    end = _core_map_merge(empty, event)
    sink = _core_get(prepared, "sink", None)
    stream = _core_is_not_none(sink)
    result = {}
    try:
        _flow_check_abort(runtime_options, "flow-node")
        if stream:
            result = _core_agent_stage_streaming_forward(program, empty, selected, inputs, runtime_options, sink)
        else:
            result = _core_agent_stage_forward(program, selected, inputs, runtime_options)
    except Exception as failure:
        failed_status = _flow_failure_status(failure)
        end["status"] = failed_status
        _flow_progress(flow, callbacks, end)
        raise failure
    duration = _flow_elapsed(start)
    end["durationMs"] = duration
    end["status"] = "completed"
    _flow_complete_event(end, program)
    _flow_progress(flow, callbacks, end)
    out = _flow_finish_program_node(flow, prepared, result, state)
    return out


def _flow_execute_step(flow: Any, step: Any, plan_step: Any, client: Any, state: Any, options: Any) -> Any:
    _core_coverage_mark("_flow_execute_step")
    empty_map = {}
    missing_step = _core_is_none(step)
    if missing_step:
        return state
    else:
        pass
    kind = _core_get(step, "kind", "execute")
    name = _core_get(step, "name", "")
    step_options_for_guard = _core_get(step, "options", empty_map)
    guard = _core_get(step_options_for_guard, "guard", None)
    has_guard = _core_is_not_none(guard)
    if has_guard:
        guard_matches = _flow_evaluate_data_predicate(guard, state, False)
        skip_guarded_step = _core_not(guard_matches)
        if skip_guarded_step:
            skipped = _flow_event(options, name, "skipped")
            _flow_progress(flow, options, skipped)
            return state
        else:
            pass
    else:
        pass
    location = _core_string_format("flow-step-{}", name)
    _flow_check_abort(options, location)
    traces = _core_get(flow, "traces", None)
    program_id = _core_get(flow, "program_id", "root.flow")
    event_payload = {}
    event_payload["name"] = name
    event_payload["kind"] = kind
    step_index = _core_get(plan_step, "stepIndex", 0)
    event_payload["stepIndex"] = step_index
    step_event = _program_trace_event(program_id, "flow_step", event_payload)
    traces.append(step_event)
    is_map = _core_eq(kind, "map")
    if is_map:
        program = _core_get(step, "program", None)
        mapped = _core_object_call_method(program, "call", state)
        out = _core_map_merge(state, empty_map)
        result_key = _core_string_format("{}Result", name)
        out[result_key] = mapped
        out = _core_map_update(out, mapped)
        return out
    else:
        pass
    is_branch = _core_eq(kind, "branch")
    if is_branch:
        step_options = _core_get(step, "options", empty_map)
        predicate = _core_get(step_options, "predicate", None)
        has_predicate = _core_is_not_none(predicate)
        branch_value_default = _core_get(step_options, "value", False)
        branch_value = _core_get(step_options, "branchValue", branch_value_default)
        if has_predicate:
            branch_value = _flow_evaluate_data_predicate(predicate, state, branch_value)
        else:
            pass
        default_branches = []
        branches = _core_get(step_options, "branches", default_branches)
        current = state
        branch_index = 0
        selected_index = -1
        branch_steps = default_branches
        for branch in branches:
            when = _core_get(branch, "when", None)
            matches = _core_eq(when, branch_value)
            if matches:
                selected_index = branch_index
                branch_steps = _core_get(branch, "steps", default_branches)
                break
            else:
                pass
            branch_index = _core_add(branch_index, 1)
        selection = {}
        root = _core_get(options, "execution_path", "root")
        root = _core_get(options, "executionPath", root)
        selection["path"] = root
        selection["status"] = "branch"
        selection["branchIndex"] = selected_index
        _flow_progress(flow, options, selection)
        arm_index = 0
        for arm in branches:
            inactive = _core_ne(arm_index, selected_index)
            if inactive:
                inactive_steps = _core_get(arm, "steps", default_branches)
                for inactive_step in inactive_steps:
                    node = _core_get(inactive_step, "name", "")
                    skip = _flow_event(options, node, "skipped")
                    skip["tokens"] = 0
                    _flow_progress(flow, options, skip)
            else:
                pass
            arm_index = _core_add(arm_index, 1)
        chosen = _core_gte(selected_index, 0)
        if chosen:
            current = _flow_execute_nested_steps(flow, client, branch_steps, current, options)
        else:
            pass
        return current
    else:
        pass
    is_while = _core_eq(kind, "while")
    if is_while:
        step_options = _core_get(step, "options", empty_map)
        condition = _core_get(step_options, "condition", None)
        has_condition = _core_is_not_none(condition)
        default_body = []
        body_steps = _core_get(step_options, "steps", default_body)
        max_iterations_snake = _core_get(step_options, "max_iterations", 100)
        max_iterations = _core_get(step_options, "maxIterations", max_iterations_snake)
        current = state
        iterations = 0
        while True:
            condition_result = _core_get(step_options, "conditionResult", False)
            if has_condition:
                condition_result = _flow_evaluate_data_predicate(condition, current, condition_result)
            else:
                pass
            should_continue = _core_truthy(condition_result)
            done = _core_not(should_continue)
            if done:
                break
            else:
                pass
            too_many = _core_gte(iterations, max_iterations)
            if too_many:
                message = _core_string_format("While loop exceeded maximum iterations ({})", max_iterations)
                err = _core_runtime_error(message)
                raise err
            else:
                pass
            _flow_check_abort(options, "flow-while")
            current = _flow_execute_nested_steps(flow, client, body_steps, current, options)
            iterations = _core_add(iterations, 1)
        return current
    else:
        pass
    is_feedback = _core_eq(kind, "feedback")
    if is_feedback:
        step_options = _core_get(step, "options", empty_map)
        condition = _core_get(step_options, "condition", None)
        has_condition = _core_is_not_none(condition)
        default_body = []
        body_steps = _core_get(step_options, "steps", default_body)
        max_iterations_snake = _core_get(step_options, "max_iterations", 10)
        max_iterations = _core_get(step_options, "maxIterations", max_iterations_snake)
        label = _core_get(step_options, "label", name)
        iteration_key = _core_string_format("_feedback_{}_iterations", label)
        current = _core_map_merge(state, empty_map)
        existing_iterations = _core_get(current, iteration_key, None)
        missing_iterations = _core_is_none(existing_iterations)
        if missing_iterations:
            current[iteration_key] = 1
        else:
            pass
        iterations = 1
        while True:
            condition_result = _core_get(step_options, "conditionResult", False)
            if has_condition:
                condition_result = _flow_evaluate_data_predicate(condition, current, condition_result)
            else:
                pass
            should_continue = _core_truthy(condition_result)
            done = _core_not(should_continue)
            if done:
                break
            else:
                pass
            too_many = _core_gte(iterations, max_iterations)
            if too_many:
                break
            else:
                pass
            location = _core_string_format("flow-feedback-{}", label)
            _flow_check_abort(options, location)
            iterations = _core_add(iterations, 1)
            current[iteration_key] = iterations
            current = _flow_execute_nested_steps(flow, client, body_steps, current, options)
        return current
    else:
        pass
    is_parallel = _core_eq(kind, "parallel")
    if is_parallel:
        step_options = _core_get(step, "options", empty_map)
        parallel_results = []
        empty_steps = []
        branches = _core_get(step_options, "steps", empty_steps)
        branch_flow = _core_map_merge(flow, empty_map)
        branch_flow["steps"] = branches
        plans = []
        index = 0
        for child in branches:
            entry = _flow_plan_entry(child, index)
            plans.append(entry)
            index = _core_add(index, 1)
        reports = _core_flow_dispatch_group(branch_flow, client, plans, state, options)
        serial = _core_is_none(reports)
        index = 0
        for child in branches:
            entry = _core_list_get(plans, index, None)
            branch_state = _core_map_merge(state, empty_map)
            if serial:
                branch_state = _flow_execute_step(flow, child, entry, client, branch_state, options)
            else:
                report = _core_list_get(reports, index, None)
                _flow_merge_worker(flow, options, report)
                error_message = _core_get(report, "error", None)
                failed = _core_is_not_none(error_message)
                if failed:
                    err = _core_runtime_error(error_message)
                    raise err
                else:
                    pass
                branch_state = _core_get(report, "state", None)
                worker_traces = _core_get(report, "traces", empty_steps)
                for trace in worker_traces:
                    traces.append(trace)
                log = _core_get(flow, "chat_log", None)
                worker_log = _core_get(report, "chat_log", empty_steps)
                for item in worker_log:
                    log.append(item)
            branch_name = _core_get(child, "name", None)
            key = _core_string_format("{}Result", branch_name)
            result = _core_get(branch_state, key, branch_state)
            parallel_results.append(result)
            index = _core_add(index, 1)
        out = _core_map_merge(state, empty_map)
        out["_parallelResults"] = parallel_results
        return out
    else:
        pass
    is_parallel_merge = _core_eq(kind, "parallelMerge")
    if is_parallel_merge:
        step_options = _core_get(step, "options", empty_map)
        results = _core_get(state, "_parallelResults", None)
        results_is_list = _core_type_is(results, "list")
        bad_results = _core_not(results_is_list)
        if bad_results:
            err = _core_runtime_error("No parallel results found for merge")
            raise err
        else:
            pass
        merge_output = results
        mapper = _core_get(step, "program", None)
        custom = _core_is_not_none(mapper)
        if custom:
            merge_output = _core_object_call_method(mapper, "call", state)
        else:
            pass
        out = _core_map_merge(state, empty_map)
        _core_map_delete(out, "_parallelResults")
        out[name] = merge_output
        return out
    else:
        pass
    is_derive = _core_eq(kind, "derive")
    if is_derive:
        empty_list = []
        program = _core_get(step, "program", None)
        reads = _core_get(step, "reads", empty_list)
        writes = _core_get(step, "writes", empty_list)
        input_field = _core_list_get(reads, 0, "")
        output_field = _core_list_get(writes, 0, name)
        present = _core_map_contains(state, input_field)
        absent = _core_not(present)
        if absent:
            message = _core_string_format("Input field '{}' not found in state", input_field)
            err = _core_runtime_error(message)
            raise err
        else:
            pass
        input_value = _core_get(state, input_field, None)
        out = _core_map_merge(state, empty_map)
        input_is_list = _core_type_is(input_value, "list")
        if input_is_list:
            results = []
            item_index = 0
            for item in input_value:
                _flow_check_abort(options, "flow-derive")
                item_state = _core_map_merge(state, empty_map)
                item_state["__item"] = item
                item_state["__index"] = item_index
                item_index = _core_add(item_index, 1)
                res_state = _core_object_call_method(program, "call", item_state)
                derived = _core_get(res_state, "__derived", None)
                results.append(derived)
            out[output_field] = results
        else:
            item_state = _core_map_merge(state, empty_map)
            item_state["__item"] = input_value
            res_state = _core_object_call_method(program, "call", item_state)
            derived = _core_get(res_state, "__derived", None)
            out[output_field] = derived
        return out
    else:
        pass
    each = _core_get(step_options_for_guard, "each", None)
    listed = _core_is_not_none(each)
    if listed:
        each_out = _flow_execute_each(flow, step, client, state, options)
        return each_out
    else:
        pass
    program_out = _flow_execute_program_node(flow, step, client, state, options)
    return program_out


def _flow_merge_parallel_results(state: Any, result: Any) -> Any:
    _core_coverage_mark("_flow_merge_parallel_results")
    merged = _core_map_merge(state, result)
    return merged


def _flow_execute_nested_steps(flow: Any, client: Any, steps: Any, state: Any, options: Any) -> Any:
    _core_coverage_mark("_flow_execute_nested_steps")
    empty_map = {}
    nested = _core_map_merge(flow, empty_map)
    traces = _core_get(flow, "traces", None)
    chat_log = _core_get(flow, "chat_log", None)
    usage = _core_get(flow, "usage", None)
    node_turns = _core_get(flow, "node_turns", empty_map)
    nested["steps"] = steps
    nested["returns"] = empty_map
    nested["traces"] = traces
    nested["chat_log"] = chat_log
    nested["usage"] = usage
    nested["node_turns"] = node_turns
    out = _flow_execute_steps(nested, client, state, options)
    nested_traces = _core_get(nested, "traces", None)
    nested_chat_log = _core_get(nested, "chat_log", None)
    nested_usage = _core_get(nested, "usage", None)
    nested_node_turns = _core_get(nested, "node_turns", empty_map)
    flow["traces"] = nested_traces
    flow["chat_log"] = nested_chat_log
    flow["usage"] = nested_usage
    flow["node_turns"] = nested_node_turns
    return out


def flow_execute_owned_worker(flow: Any, step: Any, plan_step: Any, client: Any, state: Any, options: Any) -> Any:
    _core_coverage_mark("flow_execute_owned_worker")
    empty_map = {}
    traces = []
    chat_log = []
    usage = {}
    flow["traces"] = traces
    flow["chat_log"] = chat_log
    flow["usage"] = usage
    events = []
    flow["events"] = events
    flow["_ax_owned_node"] = True
    report = {}
    try:
        result_state = _flow_execute_step(flow, step, plan_step, client, state, options)
        report["state"] = result_state
    except Exception as error:
        message = _core_exception_message(error)
        name = _core_get(step, "name", "")
        message = _core_string_format("Flow node {} failed: {}", name, message)
        report["error"] = message
        program = _core_get(step, "program", None)
        has_program = _core_is_not_none(program)
        if has_program:
            _flow_record_child_chat_log(flow, name, program)
            _flow_record_child_usage(flow, name, program)
            _flow_record_child_traces(flow, name, program)
        else:
            pass
    traces = _core_get(flow, "traces", None)
    chat_log = _core_get(flow, "chat_log", None)
    usage = _core_get(flow, "usage", None)
    report["events"] = events
    report["traces"] = traces
    report["chat_log"] = chat_log
    report["usage"] = usage
    return report


def _flow_execute_steps(flow: Any, client: Any, state: Any, options: Any) -> Any:
    _core_coverage_mark("_flow_execute_steps")
    empty_map = {}
    empty_list = []
    steps = _core_get(flow, "steps", empty_list)
    plan = _flow_plan(flow)
    plan_steps = _core_get(plan, "steps", empty_list)
    planned_groups = _core_get(plan, "groups", empty_list)
    flow_options = _core_get(flow, "options", empty_map)
    flow_auto_camel = _core_get(flow_options, "autoParallel", True)
    flow_auto = _core_get(flow_options, "auto_parallel", flow_auto_camel)
    option_auto_camel = _core_get(options, "autoParallel", True)
    option_auto = _core_get(options, "auto_parallel", option_auto_camel)
    auto_parallel = _core_and(flow_auto, option_auto)
    groups = planned_groups
    if auto_parallel:
        pass
    else:
        sequential_groups = []
        for plan_step in plan_steps:
            single = []
            single.append(plan_step)
            group = {}
            level = _core_len(sequential_groups)
            group["level"] = level
            group["steps"] = single
            sequential_groups.append(group)
        groups = sequential_groups
    current = state
    for group in groups:
        level = _core_get(group, "level", 0)
        location = _core_string_format("flow-parallel-group-{}", level)
        _flow_check_abort(options, location)
        group_steps = _core_get(group, "steps", empty_list)
        group_count = _core_len(group_steps)
        record_groups_snake = _core_get(options, "record_flow_groups", False)
        record_groups = _core_get(options, "recordFlowGroups", record_groups_snake)
        if record_groups:
            traces = _core_get(flow, "traces", empty_list)
            program_id = _core_get(flow, "program_id", "root.flow")
            group_payload = {}
            group_payload["level"] = level
            group_payload["stepCount"] = group_count
            group_payload["steps"] = group_steps
            group_event = _program_trace_event(program_id, "flow_group", group_payload)
            traces.append(group_event)
        else:
            pass
        is_parallel_group = _core_gt(group_count, 1)
        if is_parallel_group:
            group_start = _core_map_merge(current, empty_map)
            reports = _core_flow_dispatch_group(flow, client, group_steps, group_start, options)
            fallback = _core_is_none(reports)
            if fallback:
                traces = _core_get(flow, "traces", empty_list)
                program_id = _core_get(flow, "program_id", "root.flow")
                payload = {}
                payload["level"] = level
                payload["reason"] = "owned-worker-unavailable"
                fallback_event = _program_trace_event(program_id, "flow_parallel_fallback", payload)
                traces.append(fallback_event)
                for plan_step in group_steps:
                    index = _core_get(plan_step, "stepIndex", 0)
                    step = _core_list_get(steps, index, None)
                    result_state = _flow_execute_step(flow, step, plan_step, client, group_start, options)
                    current = _flow_merge_group_step(current, step, group_start, result_state)
            else:
                report_count = _core_len(reports)
                complete_reports = _core_eq(report_count, group_count)
                if complete_reports:
                    pass
                else:
                    error = _core_runtime_error("Flow dispatcher omitted node outcomes")
                    raise error
                failures = []
                report_position = 0
                for report in reports:
                    worker_traces = _core_get(report, "traces", empty_list)
                    traces = _core_get(flow, "traces", empty_list)
                    for trace in worker_traces:
                        traces.append(trace)
                    worker_log = _core_get(report, "chat_log", empty_list)
                    chat_log = _core_get(flow, "chat_log", empty_list)
                    for entry in worker_log:
                        chat_log.append(entry)
                    _flow_merge_worker(flow, options, report)
                    failure = _core_get(report, "error", None)
                    failed = _core_is_not_none(failure)
                    if failed:
                        failures.append(failure)
                    else:
                        result_state = _core_get(report, "state", None)
                        report_plan_step = _core_list_get(group_steps, report_position, None)
                        report_step_index = _core_get(report_plan_step, "stepIndex", 0)
                        report_step = _core_list_get(steps, report_step_index, None)
                        current = _flow_merge_group_step(current, report_step, group_start, result_state)
                    report_position = _core_add(report_position, 1)
                failure_count = _core_len(failures)
                failed = _core_gt(failure_count, 0)
                if failed:
                    flow["completed_state"] = current
                    message = _core_string_join("; ", failures)
                    error = _core_runtime_error(message)
                    raise error
                else:
                    pass
        else:
            for plan_step in group_steps:
                index = _core_get(plan_step, "stepIndex", 0)
                step = _core_list_get(steps, index, None)
                current = _flow_execute_step(flow, step, plan_step, client, current, options)
    return current


def _flow_forward(flow: Any, client: Any, values: Any, options: Any) -> Any:
    _core_coverage_mark("_flow_forward")
    empty_map = {}
    opts_missing = _core_is_none(options)
    opts = options
    if opts_missing:
        opts = empty_map
    else:
        pass
    opts = _core_map_merge(empty_map, opts)
    lookup = _core_get(opts, "_ax_flow_cache_lookup", None)
    missing = _core_is_none(lookup)
    if missing:
        lookup = _flow_cache_lookup_impl(flow, values, opts)
        hit = _core_get(lookup, "hit", None)
        if hit:
            cached = _core_get(lookup, "value", None)
            return cached
        else:
            pass
    else:
        pass
    _core_map_delete(opts, "_ax_flow_cache_lookup")
    run = _core_get(lookup, "run", None)
    callbacks = {}
    observer = _core_get(opts, "onProgress", None)
    callbacks["onProgress"] = observer
    run["_callbacks"] = callbacks
    inputs = _core_get(lookup, "inputs", None)
    output = {}
    try:
        output = _flow_run_steps(run, client, inputs, opts, lookup)
    except Exception as error:
        status = _flow_failure_status(error)
        _flow_publish(flow, run, opts, status)
        raise error
    _flow_publish(flow, run, opts, "completed")
    return output


def _flow_run_steps(flow: Any, client: Any, values: Any, opts: Any, lookup: Any) -> Any:
    _core_coverage_mark("_flow_run_steps")
    empty_map = {}
    cache_fn = _core_get(lookup, "fn", None)
    flow_cache_key = _core_get(lookup, "key", "")
    state = _core_map_merge(empty_map, values)
    traces = _core_get(flow, "traces", None)
    program_id = _core_get(flow, "program_id", "root.flow")
    cache_key = _flow_cache_key(flow, values)
    begin = _program_trace_event(program_id, "flow_start", state)
    traces.append(begin)
    state = _flow_execute_steps(flow, client, state, opts)
    returns = _core_get(flow, "returns", empty_map)
    terminal = _core_get(flow, "terminal", "")
    identity = _core_truthy(terminal)
    output = {}
    if identity:
        result_key = _core_string_format("{}Result", terminal)
        output = _core_get(state, result_key, None)
    else:
        output = _flow_project_returns(state, returns)
    output = _flow_public_values(flow, output, "output")
    _flow_cache_store_impl(cache_fn, flow_cache_key, output)
    done_payload = {}
    done_payload["cache_key"] = cache_key
    done_payload["output"] = output
    done = _program_trace_event(program_id, "flow_done", done_payload)
    traces.append(done)
    return output


def _flow_get_optimizable_components(flow: Any) -> list[Any]:
    _core_coverage_mark("_flow_get_optimizable_components")
    empty_list = []
    empty_map = {}
    owner = _core_get(flow, "program_id", "root.flow")
    plan = _flow_plan(flow)
    current_plan = _core_get(flow, "optimized_graph_plan", plan)
    components = []
    graph_id = _core_string_format("{}::graph-plan", owner)
    constraints = []
    constraints.append("Preserve node names, dependencies, and return contract.")
    validation = {}
    validation["schema"] = "axflow-plan-v1"
    graph = _optimization_component(graph_id, owner, "flow-graph", current_plan, "AxFlow execution graph and planner barrier metadata.", constraints, empty_list, False, "json", validation)
    components.append(graph)
    steps = _core_get(flow, "steps", empty_list)
    for step in steps:
        program = _core_get(step, "program", None)
        name = _core_get(step, "name", "")
        child_components = _core_program_components(program)
        for component in child_components:
            child = _program_prefix_component(component, owner, name)
            components.append(child)
    return components


def _flow_apply_optimized_components(flow: Any, component_map: Any) -> Any:
    _core_coverage_mark("_flow_apply_optimized_components")
    empty_map = {}
    empty_list = []
    updates_missing = _core_is_none(component_map)
    updates = component_map
    if updates_missing:
        updates = empty_map
    else:
        pass
    components = _flow_get_optimizable_components(flow)
    _validate_optimization_component_map(components, updates)
    owner = _core_get(flow, "program_id", "root.flow")
    graph_id = _core_string_format("{}::graph-plan", owner)
    graph_update = _core_get(updates, graph_id, None)
    has_graph_update = _core_is_not_none(graph_update)
    if has_graph_update:
        graph_is_object = _core_type_is(graph_update, "object")
        bad_graph = _core_not(graph_is_object)
        if bad_graph:
            err = _core_runtime_error("optimized flow graph-plan component must be an object")
            raise err
        else:
            pass
        flow["optimized_graph_plan"] = graph_update
    else:
        pass
    steps = _core_get(flow, "steps", empty_list)
    for step in steps:
        program = _core_get(step, "program", None)
        name = _core_get(step, "name", "")
        prefix = _program_child_component_prefix(owner, name)
        child_updates = _program_slice_component_map(updates, prefix)
        has_child_updates = _core_truthy(child_updates)
        if has_child_updates:
            _core_program_apply_components(program, child_updates)
        else:
            pass
    return flow


def _flow_snapshot_components(flow: Any) -> Any:
    _core_coverage_mark("_flow_snapshot_components")
    components = _flow_get_optimizable_components(flow)
    snapshot = _optimization_component_current_map(components)
    return snapshot


def _flow_restore_components(flow: Any, snapshot: Any) -> Any:
    _core_coverage_mark("_flow_restore_components")
    restored = _flow_apply_optimized_components(flow, snapshot)
    return restored


def _flow_evaluate_optimization(flow: Any, client: Any, dataset: Any, candidate_map: Any, options: Any) -> Any:
    _core_coverage_mark("_flow_evaluate_optimization")
    empty_map = {}
    empty_list = []
    opts_missing = _core_is_none(options)
    opts = options
    if opts_missing:
        opts = empty_map
    else:
        pass
    candidate_missing = _core_is_none(candidate_map)
    candidate = candidate_map
    if candidate_missing:
        candidate = empty_map
    else:
        pass
    normalized = _normalize_optimization_dataset(dataset)
    train = _core_get(normalized, "train", empty_list)
    phase = _core_get(opts, "phase", "train")
    max_calls_snake = _core_get(opts, "max_metric_calls", 2147483647)
    max_calls = _core_get(opts, "maxMetricCalls", max_calls_snake)
    forward_options = _optimization_forward_options(opts)
    original = _flow_snapshot_components(flow)
    rows = []
    calls = 0
    result = {}
    try:
        has_candidate = _core_truthy(candidate)
        if has_candidate:
            _flow_apply_optimized_components(flow, candidate)
        else:
            pass
        for task in train:
            too_many = _core_gte(calls, max_calls)
            if too_many:
                message = _core_string_format("max metric calls exceeded: {}", max_calls)
                err = _core_runtime_error(message)
                raise err
            else:
                pass
            next_calls = _core_add(calls, 1)
            calls = next_calls
            error = _core_none()
            prediction = {}
            try:
                input = _core_get(task, "input", task)
                output = _flow_forward(flow, client, input, forward_options)
                trace = {}
                traces = _core_get(flow, "traces", empty_list)
                chat_log = _core_get(flow, "chat_log", empty_list)
                usage = _core_get(flow, "usage", empty_map)
                trace["traces"] = traces
                trace["chat_log"] = chat_log
                prediction = _build_agent_eval_prediction(output, chat_log, usage, trace)
            except Exception as forward_error:
                error_message = _core_exception_message(forward_error)
                error = {}
                error["message"] = error_message
                trace = {}
                traces = _core_get(flow, "traces", empty_list)
                chat_log = _core_get(flow, "chat_log", empty_list)
                usage = _core_get(flow, "usage", empty_map)
                trace["traces"] = traces
                trace["chat_log"] = chat_log
                prediction["completionType"] = "error"
                prediction["error"] = error
                prediction["functionCalls"] = empty_list
                prediction["actionLog"] = chat_log
                prediction["usage"] = usage
                prediction["trace"] = trace
                prediction["turnCount"] = 0
            completion_type = _core_get(prediction, "completionType", "final")
            is_error = _core_eq(completion_type, "error")
            default_score = 1
            if is_error:
                default_score = 0
            else:
                pass
            score_from_score = _core_get(task, "score", default_score)
            score_from_scores = _core_get(task, "scores", score_from_score)
            raw_scores = _core_get(task, "metric_score", score_from_scores)
            scores = _normalize_optimization_metric_scores(raw_scores)
            scalar_base = _scalarize_optimization_scores(scores, opts)
            scalar = _adjust_optimization_score_for_actions(scalar_base, task, prediction)
            trace_for_row = _core_get(prediction, "trace", None)
            row = _build_optimization_eval_row(task, prediction, scores, scalar, trace_for_row, error)
            rows.append(row)
        result = _build_optimization_eval_result(rows, candidate, phase)
        _flow_restore_components(flow, original)
    except Exception as outer_error:
        _flow_restore_components(flow, original)
        raise outer_error
    return result


def _flow_optimize_with(flow: Any, dataset: Any, options: Any, evaluator_available: bool) -> Any:
    _core_coverage_mark("_flow_optimize_with")
    empty_map = {}
    empty_list = []
    components = _flow_get_optimizable_components(flow)
    trace = {}
    traces = _core_get(flow, "traces", empty_list)
    chat_log = _core_get(flow, "chat_log", empty_list)
    trace["traces"] = traces
    trace["chat_log"] = chat_log
    run = _prepare_optimizer_run("axflow", components, dataset, options, trace, evaluator_available)
    request = _core_get(run, "request", empty_map)
    return request


def _flow_evaluate_data_predicate(predicate: Any, state: Any, fallback: Any) -> Any:
    _core_coverage_mark("_flow_evaluate_data_predicate")
    missing = _core_is_none(predicate)
    if missing:
        return fallback
    else:
        pass
    has_node = _core_map_contains(predicate, "nodeName")
    has_field = _core_map_contains(predicate, "field")
    is_data = _core_and(has_node, has_field)
    if is_data:
        node = _core_get(predicate, "nodeName", "")
        field = _core_get(predicate, "field", "")
        result_key = _core_string_format("{}Result", node)
        empty = {}
        result = _core_get(state, result_key, empty)
        value = _core_get(result, field, None)
        missing_nested = _core_is_none(value)
        if missing_nested:
            value = _core_get(state, field, None)
        else:
            pass
        is_evidence = _core_type_is(value, "object")
        if is_evidence:
            status = _core_get(value, "status", "")
            refused = _core_eq(status, "refused")
            value = _core_get(value, "value", None)
            if refused:
                value = "refused"
            else:
                pass
        else:
            pass
        has_expected = _core_map_contains(predicate, "value")
        if has_expected:
            expected = _core_get(predicate, "value", None)
            expected_text = _core_string_lower(expected)
            is_true = _core_eq(expected_text, "true")
            is_false = _core_eq(expected_text, "false")
            if is_true:
                actual = _core_eq(value, True)
                return actual
            else:
                pass
            if is_false:
                actual = _core_eq(value, False)
                return actual
            else:
                pass
            matches = _core_eq(value, expected)
            return matches
        else:
            pass
        truthy = _core_truthy(value)
        return truthy
    else:
        pass
    called = _core_object_call_method(predicate, "call", state)
    return called


def _flow_mermaid_fail(message: str, line: int) -> None:
    _core_coverage_mark("_flow_mermaid_fail")
    with_line = _core_string_format("{} (line {})", message, line)
    err = _core_runtime_error(with_line)
    raise err


def _flow_mermaid_register_node(ast: Any, id: str, shape: str, label: Any, line: int) -> Any:
    _core_coverage_mark("_flow_mermaid_register_node")
    valid = _core_regex_match("^[A-Za-z_][A-Za-z0-9_]*$", id)
    invalid = _core_not(valid)
    if invalid:
        _flow_mermaid_fail("Expected a node id", line)
    else:
        pass
    nodes = _core_get(ast, "nodes", None)
    known = _core_map_contains(nodes, id)
    if known:
        existing = _core_get(nodes, id, None)
        existing_label = _core_get(existing, "label", None)
        missing_existing_label = _core_is_none(existing_label)
        has_label = _core_is_not_none(label)
        replace = _core_and(missing_existing_label, has_label)
        if replace:
            existing["shape"] = shape
            existing["label"] = label
        else:
            pass
        return existing
    else:
        pass
    node = {}
    node["id"] = id
    node["shape"] = shape
    node["label"] = label
    node["line"] = line
    nodes[id] = node
    order = _core_get(ast, "order", None)
    index = _core_len(order)
    order.append(id)
    order_index = _core_get(ast, "orderIndex", None)
    order_index[id] = index
    return node


def _flow_mermaid_parse_node_ref(ast: Any, text: str, line: int) -> str:
    _core_coverage_mark("_flow_mermaid_parse_node_ref")
    source = str(text).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
    source_len = _core_len(source)
    empty = _core_eq(source_len, 0)
    if empty:
        _flow_mermaid_fail("Expected a node id", line)
    else:
        pass
    split_at = source_len
    delimiters = []
    delimiters.append("[")
    delimiters.append("(")
    delimiters.append("{")
    for delimiter in delimiters:
        candidate = _core_string_find_outside_quotes(source, delimiter)
        found = _core_gte(candidate, 0)
        earlier = _core_lt(candidate, split_at)
        use = _core_and(found, earlier)
        if use:
            split_at = candidate
        else:
            pass
    id_raw = _core_string_slice(source, 0, split_at)
    id = str(id_raw).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
    tail = _core_string_slice(source, split_at)
    tail = str(tail).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
    shape = "rect"
    label = _core_none()
    has_tail = _core_truthy(tail)
    if has_tail:
        starts_round_bracket = _core_string_starts_with(tail, "([")
        starts_double_round = _core_string_starts_with(tail, "((")
        starts_round = _core_string_starts_with(tail, "(")
        starts_rect = _core_string_starts_with(tail, "[")
        starts_diamond = _core_string_starts_with(tail, "{")
        group = {}
        if starts_round:
            group = _core_string_extract_leading_group(tail, "(", ")")
            shape = "round"
        else:
            if starts_rect:
                group = _core_string_extract_leading_group(tail, "[", "]")
                shape = "rect"
            else:
                if starts_diamond:
                    group = _core_string_extract_leading_group(tail, "{", "}")
                    shape = "diamond"
                else:
                    _flow_mermaid_fail("Unexpected content after node id", line)
        balanced = _core_get(group, "balanced", False)
        rest = _core_get(group, "rest", "")
        rest = str(rest).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
        trailing = _core_truthy(rest)
        bad = _core_not(balanced)
        bad = _core_or(bad, trailing)
        if bad:
            _flow_mermaid_fail("Unexpected content after node shape", line)
        else:
            pass
        label_text = _core_get(group, "group", "")
        if starts_round_bracket:
            shape = "round"
            inner_len = _core_len(label_text)
            inner_end = _core_add(inner_len, -1)
            label_text = _core_string_slice(label_text, 1, inner_end)
        else:
            pass
        if starts_double_round:
            shape = "rect"
            inner_len = _core_len(label_text)
            inner_end = _core_add(inner_len, -1)
            label_text = _core_string_slice(label_text, 1, inner_end)
        else:
            pass
        label_text = str(label_text).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
        quoted_double = _core_string_starts_with(label_text, "\"")
        quoted_single = _core_string_starts_with(label_text, "'")
        quoted = _core_or(quoted_double, quoted_single)
        if quoted:
            label_len = _core_len(label_text)
            label_end = _core_add(label_len, -1)
            label_text = _core_string_slice(label_text, 1, label_end)
        else:
            pass
        label = label_text
    else:
        pass
    node = _flow_mermaid_register_node(ast, id, shape, label, line)
    is_diamond = _core_eq(shape, "diamond")
    if is_diamond:
        tail_len = _core_len(tail)
        close_index = _core_add(tail_len, -1)
        open_brace = _core_string_slice(tail, 0, 1)
        close_brace = _core_string_slice(tail, close_index)
        node["open"] = open_brace
        node["close"] = close_brace
    else:
        pass
    return id


def _flow_mermaid_parse_group(ast: Any, text: str, line: int) -> list[Any]:
    _core_coverage_mark("_flow_mermaid_parse_group")
    parts = _core_string_split_top_level(text, "&")
    ids = []
    for part in parts:
        id = _flow_mermaid_parse_node_ref(ast, part, line)
        ids.append(id)
    return ids


def _flow_mermaid_parse(text: str) -> Any:
    _core_coverage_mark("_flow_mermaid_parse")
    ast = {}
    directives = {}
    directive_order = []
    nodes = {}
    order = []
    order_index = {}
    edges = []
    ast["direction"] = "TD"
    ast["directives"] = directives
    ast["directiveOrder"] = directive_order
    ast["nodes"] = nodes
    ast["order"] = order
    ast["orderIndex"] = order_index
    ast["edges"] = edges
    saw_header = False
    lines = _core_string_split(text, "\n")
    line_number = 0
    for raw in lines:
        line_number = _core_add(line_number, 1)
        line = str(raw).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
        is_empty = _core_eq(line, "")
        if is_empty:
            pass
        else:
            is_ax = _core_regex_match("^%%ax\\s+", line)
            is_comment = _core_regex_match("^%%", line)
            if is_ax:
                percent = _core_string_slice(line, 0, 1)
                ast["percent"] = percent
                directive_body = _core_string_slice(line, 5)
                parts = _core_string_split_once(directive_body, ":")
                found_colon = _core_get(parts, "found", False)
                if found_colon:
                    pass
                else:
                    _flow_mermaid_fail("Invalid Ax directive", line_number)
                id = _core_get(parts, "left", "")
                id = str(id).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
                sig = _core_get(parts, "right", "")
                sig = str(sig).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
                valid_id = _core_regex_match("^[A-Za-z_][A-Za-z0-9_]*$", id)
                invalid_id = _core_not(valid_id)
                if invalid_id:
                    _flow_mermaid_fail("Invalid Ax directive node id", line_number)
                else:
                    pass
                duplicate = _core_map_contains(directives, id)
                if duplicate:
                    message = _core_string_format("Duplicate Ax directive for node \"{}\"", id)
                    _flow_mermaid_fail(message, line_number)
                else:
                    pass
                directives[id] = sig
                directive_order.append(id)
            else:
                if is_comment:
                    pass
                else:
                    is_flowchart = _core_string_starts_with(line, "flowchart ")
                    is_graph = _core_string_starts_with(line, "graph ")
                    is_header = _core_or(is_flowchart, is_graph)
                    if is_header:
                        if saw_header:
                            _flow_mermaid_fail("Multiple flowchart headers", line_number)
                        else:
                            pass
                        words = _core_string_words(line)
                        direction = _core_list_get(words, 1, "")
                        is_td = _core_eq(direction, "TD")
                        is_lr = _core_eq(direction, "LR")
                        is_bt = _core_eq(direction, "BT")
                        is_rl = _core_eq(direction, "RL")
                        supported_a = _core_or(is_td, is_lr)
                        supported_b = _core_or(is_bt, is_rl)
                        supported = _core_or(supported_a, supported_b)
                        unsupported = _core_not(supported)
                        if unsupported:
                            _flow_mermaid_fail("Unsupported flowchart direction", line_number)
                        else:
                            pass
                        ast["direction"] = direction
                        saw_header = True
                    else:
                        if saw_header:
                            pass
                        else:
                            _flow_mermaid_fail("Missing flowchart header", line_number)
                        unsupported_construct = _core_regex_match("^(subgraph\\b|end\\b|style\\b|classDef\\b|class\\b|linkStyle\\b|click\\b|direction\\b)", line)
                        if unsupported_construct:
                            _flow_mermaid_fail("Unsupported mermaid construct", line_number)
                        else:
                            pass
                        unsupported_arrow = _core_regex_match("(-\\.+->|={2,}>|---|~~~)", line)
                        if unsupported_arrow:
                            _flow_mermaid_fail("Unsupported arrow syntax", line_number)
                        else:
                            pass
                        segments = _core_string_split_top_level(line, "-->")
                        segment_count = _core_len(segments)
                        from_text = _core_list_get(segments, 0, "")
                        from_ids = _flow_mermaid_parse_group(ast, from_text, line_number)
                        segment_index = 1
                        while True:
                            done = _core_gte(segment_index, segment_count)
                            if done:
                                break
                            else:
                                pass
                            segment = _core_list_get(segments, segment_index, "")
                            segment = str(segment).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
                            label = _core_none()
                            has_label = _core_string_starts_with(segment, "|")
                            if has_label:
                                after_bar = _core_string_slice(segment, 1)
                                label_parts = _core_string_split_once(after_bar, "|")
                                label_closed = _core_get(label_parts, "found", False)
                                if label_closed:
                                    pass
                                else:
                                    _flow_mermaid_fail("Unterminated edge label", line_number)
                                label = _core_get(label_parts, "left", "")
                                label = str(label).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
                                segment = _core_get(label_parts, "right", "")
                                segment = str(segment).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
                            else:
                                pass
                            to_ids = _flow_mermaid_parse_group(ast, segment, line_number)
                            for from_node in from_ids:
                                for to in to_ids:
                                    edge = {}
                                    edge["from"] = from_node
                                    edge["to"] = to
                                    edge["label"] = label
                                    edge["line"] = line_number
                                    edges.append(edge)
                            from_ids = to_ids
                            segment_index = _core_add(segment_index, 1)
    if saw_header:
        pass
    else:
        _flow_mermaid_fail("Missing flowchart header", 1)
    node_count = _core_len(order)
    no_nodes = _core_eq(node_count, 0)
    if no_nodes:
        _flow_mermaid_fail("No nodes found in the diagram", 1)
    else:
        pass
    return ast


def _flow_mermaid_reachable(start: str, target: str, edges: Any) -> bool:
    _core_coverage_mark("_flow_mermaid_reachable")
    queue = []
    queue.append(start)
    seen = {}
    seen[start] = True
    index = 0
    while True:
        count = _core_len(queue)
        done = _core_gte(index, count)
        if done:
            break
        else:
            pass
        current = _core_list_get(queue, index, "")
        index = _core_add(index, 1)
        for edge in edges:
            from_node = _core_get(edge, "from", "")
            matches = _core_eq(from_node, current)
            if matches:
                to = _core_get(edge, "to", "")
                found = _core_eq(to, target)
                if found:
                    return True
                else:
                    pass
                known = _core_map_contains(seen, to)
                is_new = _core_not(known)
                if is_new:
                    seen[to] = True
                    queue.append(to)
                else:
                    pass
            else:
                pass
    return False


def _flow_mermaid_topological_order(document_order: Any, edges: Any) -> list[Any]:
    _core_coverage_mark("_flow_mermaid_topological_order")
    result = []
    processed = {}
    total = _core_len(document_order)
    while True:
        count = _core_len(result)
        done = _core_gte(count, total)
        if done:
            break
        else:
            pass
        progress = False
        for id in document_order:
            known = _core_map_contains(processed, id)
            if known:
                pass
            else:
                ready = True
                for edge in edges:
                    to = _core_get(edge, "to", "")
                    incoming = _core_eq(to, id)
                    if incoming:
                        parent = _core_get(edge, "from", "")
                        parent_done = _core_map_contains(processed, parent)
                        waiting = _core_not(parent_done)
                        if waiting:
                            ready = False
                        else:
                            pass
                    else:
                        pass
                if ready:
                    processed[id] = True
                    result.append(id)
                    progress = True
                else:
                    pass
        if progress:
            pass
        else:
            _flow_mermaid_fail("Cycle without a classified back-edge", 1)
    return result


def _flow_mermaid_decision(node: str, ast: Any, infos: Any) -> Any:
    _core_coverage_mark("_flow_mermaid_decision")
    empty = {}
    info = _core_get(infos, node, empty)
    signature = _core_get(info, "signature", None)
    missing_signature = _core_is_none(signature)
    if missing_signature:
        message = _core_string_format("Decision node \"{}\" needs an Ax signature directive", node)
        _flow_mermaid_fail(message, 1)
    else:
        pass
    outputs = _core_get(info, "outputs", None)
    nodes = _core_get(ast, "nodes", None)
    node_ast = _core_get(nodes, node, None)
    shape = _core_get(node_ast, "shape", "rect")
    is_diamond = _core_eq(shape, "diamond")
    field_name = ""
    if is_diamond:
        field_name = _core_get(node_ast, "label", "")
    else:
        candidate_count = 0
        for field in outputs:
            type = _core_get(field, "type", None)
            type_name = _core_get(type, "name", "")
            is_class = _core_eq(type_name, "class")
            is_boolean = _core_eq(type_name, "boolean")
            eligible = _core_or(is_class, is_boolean)
            if eligible:
                candidate_count = _core_add(candidate_count, 1)
                field_name = _core_get(field, "name", "")
            else:
                pass
        one = _core_eq(candidate_count, 1)
        if one:
            pass
        else:
            message = _core_string_format("Cannot infer decision field for node \"{}\"", node)
            _flow_mermaid_fail(message, 1)
    chosen = _core_none()
    for field in outputs:
        name = _core_get(field, "name", "")
        matches = _core_eq(name, field_name)
        if matches:
            chosen = field
        else:
            pass
    missing = _core_is_none(chosen)
    if missing:
        message = _core_string_format("Decision field \"{}\" is not an output of node \"{}\"", field_name, node)
        _flow_mermaid_fail(message, 1)
    else:
        pass
    type = _core_get(chosen, "type", None)
    decision = {}
    decision["nodeName"] = node
    decision["field"] = field_name
    decision_type = _core_get(type, "name", "")
    decision["type"] = decision_type
    empty_options = []
    decision_options = _core_get(type, "options", empty_options)
    decision["options"] = decision_options
    return decision


def _flow_mermaid_guards_compatible(nodes: Any, guards: Any) -> bool:
    _core_coverage_mark("_flow_mermaid_guards_compatible")
    count = _core_len(nodes)
    enough = _core_gt(count, 1)
    if enough:
        pass
    else:
        return False
    first_node = _core_list_get(nodes, 0, "")
    first = _core_get(guards, first_node, None)
    missing_first = _core_is_none(first)
    if missing_first:
        return False
    else:
        pass
    owner = _core_get(first, "nodeName", "")
    field = _core_get(first, "field", "")
    values = {}
    for node in nodes:
        guard = _core_get(guards, node, None)
        missing = _core_is_none(guard)
        if missing:
            return False
        else:
            pass
        guard_owner = _core_get(guard, "nodeName", "")
        guard_field = _core_get(guard, "field", "")
        same_owner = _core_eq(guard_owner, owner)
        same_field = _core_eq(guard_field, field)
        same = _core_and(same_owner, same_field)
        different = _core_not(same)
        if different:
            return False
        else:
            pass
        value = _core_get(guard, "value", None)
        value_key = _core_string_str(value)
        duplicate = _core_map_contains(values, value_key)
        if duplicate:
            return False
        else:
            pass
        values[value_key] = True
    return True


def _flow_mermaid_execute_step(info: Any, guard: Any) -> Any:
    _core_coverage_mark("_flow_mermaid_execute_step")
    name = _core_get(info, "id", "")
    program = _core_get(info, "program", None)
    kind = _core_get(info, "kind", "execute")
    options = {}
    carry = _core_get(info, "carryPaths", None)
    bound = _core_truthy(carry)
    if bound:
        options["_carry"] = carry
    else:
        pass
    reads = _core_get(info, "reads", None)
    resolved_reads = []
    for read in reads:
        resolved_reads.append(read)
    writes = []
    result_key = _core_string_format("{}Result", name)
    writes.append(result_key)
    options["writes"] = writes
    signature_text = _core_get(info, "signatureText", "")
    has_signature = _core_truthy(signature_text)
    if has_signature:
        options["signatureText"] = signature_text
    else:
        pass
    has_guard = _core_is_not_none(guard)
    if has_guard:
        options["guard"] = guard
        guard_node = _core_get(guard, "nodeName", "")
        guard_read = _core_string_format("{}Result", guard_node)
        has_guard_read = _core_contains(resolved_reads, guard_read)
        missing_guard_read = _core_not(has_guard_read)
        if missing_guard_read:
            resolved_reads.append(guard_read)
        else:
            pass
    else:
        pass
    options["reads"] = resolved_reads
    step = _flow_step(kind, name, program, options)
    meta = {}
    meta["kind"] = kind
    meta["nodeName"] = name
    step["meta"] = meta
    return step


def _flow_mermaid_parse_max(label: str, fallback: int) -> i64:
    _core_coverage_mark("_flow_mermaid_parse_max")
    parts = _core_string_split_trim_nonempty(label, ",")
    max = fallback
    for part in parts:
        starts = _core_string_starts_with(part, "max ")
        if starts:
            raw = _core_string_slice(part, 4)
            parsed = _core_json_parse(raw)
            max = parsed
        else:
            pass
    return max


def _flow_carry_path(id: Any, field: Any, path: Any, producers: Any, back_edges: Any, forward_edges: Any) -> Any:
    _core_coverage_mark("_flow_carry_path")
    name = _core_get(field, "name", None)
    optional = _core_get(field, "isOptional", False)
    parts = _core_string_split(path, ".")
    producer = _core_list_get(parts, 0, "")
    output = _core_list_get(parts, 1, "")
    count = _core_len(parts)
    pair = _core_eq(count, 2)
    empty = []
    owners = _core_get(producers, output, empty)
    known = _core_contains(owners, producer)
    valid = _core_and(optional, pair)
    valid = _core_and(valid, known)
    if valid:
        for edge in back_edges:
            target = _core_get(edge, "to", None)
            head = _core_eq(target, id)
            if head:
                tail = _core_get(edge, "from", None)
                after = _flow_mermaid_reachable(id, producer, forward_edges)
                before = _flow_mermaid_reachable(producer, tail, forward_edges)
                from_head = _core_eq(id, producer)
                from_tail = _core_eq(producer, tail)
                after = _core_or(after, from_head)
                before = _core_or(before, from_tail)
                inside = _core_and(after, before)
                if inside:
                    resolved = _core_string_format("{}Result.{}", producer, output)
                    return resolved
                else:
                    pass
            else:
                pass
    else:
        pass
    message = _core_string_format("Invalid loop binding {} for {}.{}", path, id, name)
    error = _core_runtime_error(message)
    raise error


def _flow_mermaid_compile(ast: Any, bindings: Any) -> Any:
    _core_coverage_mark("_flow_mermaid_compile")
    empty_map = {}
    empty_list = []
    opts = _core_get(bindings, "options", empty_map)
    flow = _flow_factory(opts)
    order = _core_get(ast, "order", None)
    order_index = _core_get(ast, "orderIndex", None)
    edges = _core_get(ast, "edges", None)
    directives = _core_get(ast, "directives", None)
    node_bindings = _core_get(bindings, "nodes", empty_map)
    conditions = _core_get(bindings, "conditions", empty_map)
    forward_edges = []
    back_edges = []
    for edge in edges:
        from_node = _core_get(edge, "from", None)
        to = _core_get(edge, "to", None)
        from_index = _core_get(order_index, from_node, None)
        to_index = _core_get(order_index, to, None)
        points_backward = _core_gte(from_index, to_index)
        closes_cycle = _flow_mermaid_reachable(to, from_node, edges)
        is_back = _core_and(points_backward, closes_cycle)
        if is_back:
            label = _core_get(edge, "label", None)
            missing_label = _core_is_none(label)
            if missing_label:
                message = _core_string_format("Back-edges need a label: {} --> {}", from_node, to)
                edge_line_number = _core_get(edge, "line", 1)
                _flow_mermaid_fail(message, edge_line_number)
            else:
                pass
            back_edges.append(edge)
        else:
            forward_edges.append(edge)
    compile_order = _flow_mermaid_topological_order(order, forward_edges)
    compile_order_index = {}
    compile_index = 0
    for compile_id in compile_order:
        compile_order_index[compile_id] = compile_index
        compile_index = _core_add(compile_index, 1)
    ast["compileOrder"] = compile_order
    infos = {}
    producers = {}
    missing_nodes = []
    for id in compile_order:
        has_directive = _core_map_contains(directives, id)
        has_binding = _core_map_contains(node_bindings, id)
        resolved = _core_or(has_directive, has_binding)
        if resolved:
            pass
        else:
            missing_nodes.append(id)
        info = {}
        info_reads = []
        info["id"] = id
        info["kind"] = "execute"
        info["reads"] = info_reads
        signature_text = _core_get(directives, id, "")
        info["signatureText"] = signature_text
        program = _core_get(node_bindings, id, signature_text)
        info["program"] = program
        missing_directive = _core_not(has_directive)
        binding_only = _core_and(has_binding, missing_directive)
        if binding_only:
            info["kind"] = "map"
        else:
            pass
        if has_directive:
            signature = parse_signature(signature_text)
            info["signature"] = signature
            inputs = _signature_input_fields(signature)
            outputs = _signature_output_fields(signature)
            info["inputs"] = inputs
            info["outputs"] = outputs
            for field in outputs:
                field_name = _core_get(field, "name", "")
                field_producers = _core_get(producers, field_name, None)
                missing_field_producers = _core_is_none(field_producers)
                if missing_field_producers:
                    field_producers = []
                    producers[field_name] = field_producers
                else:
                    pass
                field_producers.append(id)
        else:
            pass
        infos[id] = info
    missing_count = _core_len(missing_nodes)
    has_missing = _core_gt(missing_count, 0)
    if has_missing:
        joined = _core_string_join(", ", missing_nodes)
        message = _core_string_format("No signature for node(s): {}", joined)
        _flow_mermaid_fail(message, 1)
    else:
        pass
    guards = {}
    for edge in forward_edges:
        label = _core_get(edge, "label", None)
        has_label = _core_is_not_none(label)
        if has_label:
            starts_if = _core_string_starts_with(label, "if ")
            starts_while = _core_string_starts_with(label, "while ")
            reserved = _core_or(starts_if, starts_while)
            if reserved:
                edge_line_number = _core_get(edge, "line", 1)
                _flow_mermaid_fail("if/while labels are only valid on back-edges", edge_line_number)
            else:
                pass
            from_node = _core_get(edge, "from", None)
            decision = _flow_mermaid_decision(from_node, ast, infos)
            type = _core_get(decision, "type", "")
            is_class = _core_eq(type, "class")
            refusal = _core_eq(label, "refused")
            exhausted = _core_eq(label, "exhausted")
            if exhausted:
                for retry in back_edges:
                    owner = _core_get(retry, "from", None)
                    same = _core_eq(owner, from_node)
                    if same:
                        retry_label = _core_get(retry, "label", "")
                        parts = _core_string_split_trim_nonempty(retry_label, ",")
                        label = _core_list_get(parts, 0, "")
                    else:
                        pass
            else:
                pass
            ordinary = _core_not(refusal)
            check_options = _core_and(is_class, ordinary)
            if check_options:
                options = _core_get(decision, "options", empty_list)
                valid_option = _core_contains(options, label)
                invalid_option = _core_not(valid_option)
                if invalid_option:
                    field = _core_get(decision, "field", "")
                    message = _core_string_format("\"{}\" is not an option of \"{}.{}\"", label, from_node, field)
                    edge_line_number = _core_get(edge, "line", 1)
                    _flow_mermaid_fail(message, edge_line_number)
                else:
                    pass
            else:
                pass
            decision["value"] = label
            to = _core_get(edge, "to", None)
            guards[to] = decision
        else:
            pass
    for id in compile_order:
        already_guarded = _core_map_contains(guards, id)
        if already_guarded:
            pass
        else:
            incoming = []
            for edge in forward_edges:
                to = _core_get(edge, "to", "")
                matches = _core_eq(to, id)
                if matches:
                    incoming_from = _core_get(edge, "from", "")
                    incoming.append(incoming_from)
                else:
                    pass
            incoming_count = _core_len(incoming)
            one_incoming = _core_eq(incoming_count, 1)
            if one_incoming:
                parent = _core_list_get(incoming, 0, "")
                parent_guard = _core_get(guards, parent, None)
                has_parent_guard = _core_is_not_none(parent_guard)
                if has_parent_guard:
                    guards[id] = parent_guard
                else:
                    pass
            else:
                pass
    carry_default = _core_get(opts, "carry", empty_map)
    carry = _core_get(bindings, "carry", carry_default)
    natural_inputs = {}
    for id in compile_order:
        info = _core_get(infos, id, None)
        signature = _core_get(info, "signature", None)
        has_signature = _core_is_not_none(signature)
        if has_signature:
            inputs = _core_get(info, "inputs", empty_list)
            mapping = _core_get(carry, id, empty_map)
            paths = {}
            info["carryPaths"] = paths
            reads = []
            for field in inputs:
                field_name = _core_get(field, "name", "")
                path = _core_get(mapping, field_name, None)
                bound = _core_is_not_none(path)
                if bound:
                    resolved = _flow_carry_path(id, field, path, producers, back_edges, forward_edges)
                    paths[field_name] = resolved
                    continue
                else:
                    pass
                all_producers = _core_get(producers, field_name, empty_list)
                upstream = []
                for producer in all_producers:
                    not_self = _core_ne(producer, id)
                    if not_self:
                        reachable = _flow_mermaid_reachable(producer, id, forward_edges)
                        if reachable:
                            upstream.append(producer)
                        else:
                            pass
                    else:
                        pass
                upstream_count = _core_len(upstream)
                ambiguous = _core_gt(upstream_count, 1)
                if ambiguous:
                    compatible = _flow_mermaid_guards_compatible(upstream, guards)
                    bad_ambiguity = _core_not(compatible)
                    if bad_ambiguity:
                        a = _core_list_get(upstream, 0, "")
                        b = _core_list_get(upstream, 1, "")
                        pair = _core_string_format("{} and {}", a, b)
                        message = _core_string_format("Input \"{}\" of node \"{}\" is produced by {} at the same distance", field_name, id, pair)
                        _flow_mermaid_fail(message, 1)
                    else:
                        pass
                else:
                    pass
                has_upstream = _core_gt(upstream_count, 0)
                if has_upstream:
                    for producer in upstream:
                        read = _core_string_format("{}Result", producer)
                        reads.append(read)
                else:
                    producer_count = _core_len(all_producers)
                    has_other_producer = _core_gt(producer_count, 0)
                    if has_other_producer:
                        producer = _core_list_get(all_producers, 0, "")
                        same_only = _core_eq(producer, id)
                        if same_only:
                            natural_inputs[field_name] = field
                        else:
                            message = _core_string_format("\"{}\" of node \"{}\" is produced by \"{}\" which is not upstream", field_name, id, producer)
                            _flow_mermaid_fail(message, 1)
                    else:
                        natural_inputs[field_name] = field
            info["reads"] = reads
        else:
            pass
    self_while = {}
    for edge in back_edges:
        from_node = _core_get(edge, "from", None)
        to = _core_get(edge, "to", None)
        label = _core_get(edge, "label", "")
        parts = _core_string_split_trim_nonempty(label, ",")
        main = _core_list_get(parts, 0, "")
        is_while = _core_string_starts_with(main, "while ")
        self = _core_eq(from_node, to)
        self_loop = _core_and(is_while, self)
        if self_loop:
            self_while[from_node] = edge
        else:
            pass
    steps = _core_get(flow, "steps", None)
    loop_index = 0
    for id in compile_order:
        info = _core_get(infos, id, None)
        guard = _core_get(guards, id, None)
        has_self_while = _core_map_contains(self_while, id)
        if has_self_while:
            pass
        else:
            step = _flow_mermaid_execute_step(info, guard)
            steps.append(step)
        for edge in back_edges:
            from_node = _core_get(edge, "from", None)
            matches_source = _core_eq(from_node, id)
            if matches_source:
                loop_index = _core_add(loop_index, 1)
                to = _core_get(edge, "to", None)
                label = _core_get(edge, "label", "")
                label_parts = _core_string_split_trim_nonempty(label, ",")
                main = _core_list_get(label_parts, 0, "")
                is_while = _core_string_starts_with(main, "while ")
                is_if = _core_string_starts_with(main, "if ")
                loop_kind = "feedback"
                fallback_max = 10
                if is_while:
                    loop_kind = "while"
                    fallback_max = 100
                else:
                    pass
                max = _flow_mermaid_parse_max(label, fallback_max)
                body = []
                to_index = _core_get(compile_order_index, to, None)
                from_index = _core_get(compile_order_index, from_node, None)
                for body_id in compile_order:
                    body_index = _core_get(compile_order_index, body_id, None)
                    after_start = _core_gte(body_index, to_index)
                    before_end = _core_lte(body_index, from_index)
                    in_body = _core_and(after_start, before_end)
                    if in_body:
                        body_info = _core_get(infos, body_id, None)
                        body_guard = _core_get(guards, body_id, None)
                        body_step = _flow_mermaid_execute_step(body_info, body_guard)
                        body.append(body_step)
                    else:
                        pass
                loop_options = {}
                loop_options["steps"] = body
                loop_options["maxIterations"] = max
                loop_options["label"] = to
                meta = {}
                meta["kind"] = loop_kind
                meta["maxIterations"] = max
                meta["target"] = to
                if is_while:
                    condition_name = _core_string_slice(main, 6)
                    condition_name = str(condition_name).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
                    condition = _core_get(conditions, condition_name, None)
                    missing_condition = _core_is_none(condition)
                    if missing_condition:
                        message = _core_string_format("Missing condition binding \"{}\"", condition_name)
                        edge_line_number = _core_get(edge, "line", 1)
                        _flow_mermaid_fail(message, edge_line_number)
                    else:
                        pass
                    loop_options["condition"] = condition
                    loop_options["conditionName"] = condition_name
                    meta["conditionName"] = condition_name
                else:
                    if is_if:
                        condition_name = _core_string_slice(main, 3)
                        condition_name = str(condition_name).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
                        condition = _core_get(conditions, condition_name, None)
                        missing_condition = _core_is_none(condition)
                        if missing_condition:
                            message = _core_string_format("Missing condition binding \"{}\"", condition_name)
                            edge_line_number = _core_get(edge, "line", 1)
                            _flow_mermaid_fail(message, edge_line_number)
                        else:
                            pass
                        loop_options["condition"] = condition
                        loop_options["conditionName"] = condition_name
                        meta["conditionName"] = condition_name
                    else:
                        decision = _flow_mermaid_decision(from_node, ast, infos)
                        decision["value"] = main
                        loop_options["condition"] = decision
                        loop_options["decision"] = decision
                        meta["decision"] = decision
                loop_name = _core_string_format("{}{}", loop_kind, loop_index)
                loop_step = _flow_step(loop_kind, loop_name, None, loop_options)
                loop_step["meta"] = meta
                steps.append(loop_step)
            else:
                pass
    terminal_fields = {}
    terminal_producers = {}
    terminal_field_order = []
    returns = {}
    for id in compile_order:
        has_outgoing = False
        for edge in forward_edges:
            from_node = _core_get(edge, "from", "")
            matches = _core_eq(from_node, id)
            if matches:
                has_outgoing = True
            else:
                pass
        if has_outgoing:
            pass
        else:
            info = _core_get(infos, id, None)
            signature = _core_get(info, "signature", None)
            has_signature = _core_is_not_none(signature)
            if has_signature:
                outputs = _core_get(info, "outputs", empty_list)
                for field in outputs:
                    name = _core_get(field, "name", "")
                    seen_field = _core_map_contains(terminal_fields, name)
                    field_producers = _core_get(terminal_producers, name, empty_list)
                    if seen_field:
                        pass
                    else:
                        terminal_fields[name] = field
                        terminal_field_order.append(name)
                        field_producers = []
                    field_producers.append(id)
                    terminal_producers[name] = field_producers
            else:
                pass
    for name in terminal_field_order:
        field_producers = _core_get(terminal_producers, name, empty_list)
        producer_count = _core_len(field_producers)
        shared_output = _core_gt(producer_count, 1)
        if shared_output:
            sibling_branches = _flow_mermaid_guards_compatible(field_producers, guards)
            bad_duplicate = _core_not(sibling_branches)
            if bad_duplicate:
                producer_names = _core_string_join(", ", field_producers)
                message = _core_string_format("Output field \"{}\" is produced by multiple terminal nodes: {}", name, producer_names)
                _flow_mermaid_fail(message, 1)
            else:
                pass
            paths = []
            for producer in field_producers:
                branch_path = _core_string_format("{}Result.{}", producer, name)
                paths.append(branch_path)
            returns[name] = paths
        else:
            only_producer = _core_list_get(field_producers, 0, "")
            path = _core_string_format("{}Result.{}", only_producer, name)
            guarded = _core_map_contains(guards, only_producer)
            if guarded:
                alternatives = []
                alternatives.append(path)
                returns[name] = alternatives
            else:
                returns[name] = path
    flow["returns"] = returns
    flow["mermaidAst"] = ast
    flow["mermaidBindings"] = bindings
    flow["mermaidInputFields"] = natural_inputs
    flow["mermaidOutputFields"] = terminal_fields
    return flow


def _flow_mermaid_render_ast(ast: Any, options: Any) -> str:
    _core_coverage_mark("_flow_mermaid_render_ast")
    empty_map = {}
    opts_missing = _core_is_none(options)
    opts = options
    if opts_missing:
        opts = empty_map
    else:
        pass
    direction = _core_get(opts, "direction", "TD")
    lines = []
    header = _core_string_format("flowchart {}", direction)
    lines.append(header)
    directives = _core_get(ast, "directives", None)
    directive_order = _core_get(ast, "directiveOrder", None)
    percent = _core_get(ast, "percent", "")
    for id in directive_order:
        signature_text = _core_get(directives, id, None)
        signature = parse_signature(signature_text)
        canonical = signature_to_string(signature)
        prefix = _core_string_format("{}{}ax", percent, percent)
        directive = _core_string_format("  {} {}: {}", prefix, id, canonical)
        lines.append(directive)
    lines.append("")
    nodes = _core_get(ast, "nodes", None)
    order = _core_get(ast, "order", None)
    compile_order = _core_get(ast, "compileOrder", order)
    order_index = _core_get(ast, "orderIndex", None)
    edges = _core_get(ast, "edges", None)
    for id in compile_order:
        node = _core_get(nodes, id, None)
        shape = _core_get(node, "shape", "rect")
        label = _core_get(node, "label", None)
        is_diamond = _core_eq(shape, "diamond")
        if is_diamond:
            pass
        else:
            spaced_title = _core_string_title_from_camel(id)
            lower_title = _core_string_lower(spaced_title)
            label = _core_string_title_from_camel(lower_title)
        statement = _core_string_format("  {}[{}]", id, label)
        if is_diamond:
            open_brace = _core_get(node, "open", "")
            close_brace = _core_get(node, "close", "")
            wrapped = _core_string_format("{}{}{}", open_brace, label, close_brace)
            statement = _core_string_format("  {}{}", id, wrapped)
        else:
            pass
        lines.append(statement)
        for edge in edges:
            to = _core_get(edge, "to", "")
            arrives = _core_eq(to, id)
            if arrives:
                from_node = _core_get(edge, "from", "")
                from_index = _core_get(order_index, from_node, None)
                to_index = _core_get(order_index, to, None)
                points_backward = _core_gte(from_index, to_index)
                closes_cycle = _flow_mermaid_reachable(to, from_node, edges)
                back = _core_and(points_backward, closes_cycle)
                forward = _core_not(back)
                if forward:
                    label = _core_get(edge, "label", None)
                    has_label = _core_is_not_none(label)
                    edge_line = _core_string_format("  {} --> {}", from_node, to)
                    if has_label:
                        edge_line = _core_string_format("  {} -->|{}| {}", from_node, label, to)
                    else:
                        pass
                    lines.append(edge_line)
                else:
                    pass
            else:
                pass
        for edge in edges:
            from_node = _core_get(edge, "from", "")
            to = _core_get(edge, "to", "")
            from_index = _core_get(order_index, from_node, None)
            to_index = _core_get(order_index, to, None)
            points_backward = _core_gte(from_index, to_index)
            closes_cycle = _flow_mermaid_reachable(to, from_node, edges)
            back = _core_and(points_backward, closes_cycle)
            at_source = _core_eq(from_node, id)
            emit_back = _core_and(back, at_source)
            if emit_back:
                label = _core_get(edge, "label", None)
                has_label = _core_is_not_none(label)
                edge_line = _core_string_format("  {} --> {}", from_node, to)
                if has_label:
                    edge_line = _core_string_format("  {} -->|{}| {}", from_node, label, to)
                else:
                    pass
                lines.append(edge_line)
            else:
                pass
    lines.append("")
    rendered = _core_string_join("\n", lines)
    return rendered


def _flow_mermaid_render_flow(flow: Any, options: Any) -> str:
    _core_coverage_mark("_flow_mermaid_render_flow")
    empty_map = {}
    opts_missing = _core_is_none(options)
    opts = options
    if opts_missing:
        opts = empty_map
    else:
        pass
    direction = _core_get(opts, "direction", "TD")
    lines = []
    header = _core_string_format("flowchart {}", direction)
    lines.append(header)
    steps = _core_get(flow, "steps", None)
    percent = _core_get(flow, "mermaidPercent", "")
    for step in steps:
        kind = _core_get(step, "kind", "execute")
        is_execute = _core_eq(kind, "execute")
        if is_execute:
            step_options = _core_get(step, "options", empty_map)
            signature_text = _core_get(step_options, "signatureText", "")
            has_signature = _core_truthy(signature_text)
            if has_signature:
                signature = parse_signature(signature_text)
                canonical = signature_to_string(signature)
                name = _core_get(step, "name", "")
                prefix = _core_string_format("{}{}ax", percent, percent)
                directive = _core_string_format("  {} {}: {}", prefix, name, canonical)
                lines.append(directive)
            else:
                pass
        else:
            pass
    lines.append("")
    diamonds = {}
    for step in steps:
        meta = _core_get(step, "meta", empty_map)
        decision = _core_get(meta, "decision", None)
        has_decision = _core_is_not_none(decision)
        if has_decision:
            node = _core_get(decision, "nodeName", "")
            field = _core_get(decision, "field", "")
            diamonds[node] = field
        else:
            pass
    seen = {}
    for step in steps:
        kind = _core_get(step, "kind", "execute")
        is_execute = _core_eq(kind, "execute")
        is_map = _core_eq(kind, "map")
        material = _core_or(is_execute, is_map)
        if material:
            name = _core_get(step, "name", "")
            known = _core_map_contains(seen, name)
            if known:
                pass
            else:
                seen[name] = True
                spaced_title = _core_string_title_from_camel(name)
                lower_title = _core_string_lower(spaced_title)
                title = _core_string_title_from_camel(lower_title)
                diamond = _core_get(diamonds, name, None)
                has_diamond = _core_is_not_none(diamond)
                statement = _core_string_format("  {}[{}]", name, title)
                if has_diamond:
                    open_brace = _core_get(flow, "mermaidOpenBrace", "")
                    close_brace = _core_get(flow, "mermaidCloseBrace", "")
                    wrapped = _core_string_format("{}{}{}", open_brace, diamond, close_brace)
                    statement = _core_string_format("  {}{}", name, wrapped)
                else:
                    pass
                lines.append(statement)
                step_options = _core_get(step, "options", empty_map)
                empty_reads = []
                step_reads = _core_get(step, "reads", empty_reads)
                inferred_reads = _core_map_contains(step, "outputs")
                if inferred_reads:
                    step_reads = empty_reads
                else:
                    pass
                reads = _core_get(step_options, "reads", step_reads)
                for read in reads:
                    is_result = _core_string_ends_with(read, "Result")
                    if is_result:
                        read_len = _core_len(read)
                        producer_end = _core_add(read_len, -6)
                        producer = _core_string_slice(read, 0, producer_end)
                        edge_line = _core_string_format("  {} --> {}", producer, name)
                        lines.append(edge_line)
                    else:
                        pass
        else:
            pass
    lines.append("")
    rendered = _core_string_join("\n", lines)
    return rendered


def _flow_from_mermaid(text: str, bindings: Any) -> Any:
    _core_coverage_mark("_flow_from_mermaid")
    empty_map = {}
    missing = _core_is_none(bindings)
    resolved = bindings
    if missing:
        resolved = empty_map
    else:
        pass
    ast = _flow_mermaid_parse(text)
    flow = _flow_mermaid_compile(ast, resolved)
    return flow


def _flow_to_mermaid(flow: Any, options: Any) -> str:
    _core_coverage_mark("_flow_to_mermaid")
    ast = _core_get(flow, "mermaidAst", None)
    has_ast = _core_is_not_none(ast)
    if has_ast:
        rendered = _flow_mermaid_render_ast(ast, options)
        return rendered
    else:
        pass
    rendered = _flow_mermaid_render_flow(flow, options)
    return rendered


def _flow_group_step_changes(step: Any, group_start: Any, result_state: Any) -> list[Any]:
    _core_coverage_mark("_flow_group_step_changes")
    empty_map = {}
    empty_list = []
    changes = []
    missing_step = _core_is_none(step)
    if missing_step:
        return changes
    else:
        pass
    kind = _core_get(step, "kind", "execute")
    name = _core_get(step, "name", "")
    step_options = _core_get(step, "options", empty_map)
    guard = _core_get(step_options, "guard", None)
    has_guard = _core_is_not_none(guard)
    if has_guard:
        guard_matches = _flow_evaluate_data_predicate(guard, group_start, False)
        guard_skipped = _core_not(guard_matches)
        if guard_skipped:
            return changes
        else:
            pass
    else:
        pass
    result_key = _core_string_format("{}Result", name)
    is_derive = _core_eq(kind, "derive")
    if is_derive:
        writes = _core_get(step, "writes", empty_list)
        output_field = _core_list_get(writes, 0, name)
        changes.append(output_field)
        return changes
    else:
        pass
    is_map = _core_eq(kind, "map")
    is_branch = _core_eq(kind, "branch")
    is_while = _core_eq(kind, "while")
    is_feedback = _core_eq(kind, "feedback")
    is_parallel = _core_eq(kind, "parallel")
    is_parallel_merge = _core_eq(kind, "parallelMerge")
    is_loop = _core_or(is_while, is_feedback)
    is_control = _core_or(is_branch, is_loop)
    is_explicit_parallel = _core_or(is_parallel, is_parallel_merge)
    compares_values = _core_or(is_control, is_explicit_parallel)
    not_program = _core_or(is_map, compares_values)
    is_program = _core_not(not_program)
    if is_program:
        changes.append(result_key)
        result = _core_get(result_state, result_key, None)
        result_is_map = _core_type_is(result, "object")
        if result_is_map:
            result_fields = _core_map_keys(result)
            for result_field in result_fields:
                field_listed = _core_contains(changes, result_field)
                if field_listed:
                    pass
                else:
                    changes.append(result_field)
        else:
            pass
        return changes
    else:
        pass
    if is_map:
        changes.append(result_key)
    else:
        pass
    state_keys = _core_map_keys(result_state)
    for state_key in state_keys:
        key_listed = _core_contains(changes, state_key)
        if key_listed:
            pass
        else:
            in_start = _core_map_contains(group_start, state_key)
            if in_start:
                before = _core_get(group_start, state_key, None)
                after = _core_get(result_state, state_key, None)
                unchanged = _core_eq(before, after)
                if unchanged:
                    pass
                else:
                    changes.append(state_key)
            else:
                changes.append(state_key)
    return changes


def _flow_merge_group_step(current: Any, step: Any, group_start: Any, result_state: Any) -> Any:
    _core_coverage_mark("_flow_merge_group_step")
    empty_map = {}
    out = _core_map_merge(current, empty_map)
    changes = _flow_group_step_changes(step, group_start, result_state)
    for change in changes:
        present = _core_map_contains(result_state, change)
        if present:
            value = _core_get(result_state, change, None)
            out[change] = value
        else:
            pass
    return out


def _flow_step_program_io(kind: str, name: str, program: Any, options: Any) -> Any:
    _core_coverage_mark("_flow_step_program_io")
    io = {}
    io["infer"] = False
    is_execute = _core_eq(kind, "execute")
    not_execute = _core_not(is_execute)
    if not_execute:
        return io
    else:
        pass
    declares_reads = _core_map_contains(options, "reads")
    declares_writes = _core_map_contains(options, "writes")
    declares = _core_or(declares_reads, declares_writes)
    if declares:
        return io
    else:
        pass
    io["infer"] = True
    signature_text = _core_program_signature(program)
    has_signature = _core_truthy(signature_text)
    io["hasSignature"] = has_signature
    no_signature = _core_not(has_signature)
    if no_signature:
        return io
    else:
        pass
    signature = parse_signature(signature_text)
    reads = []
    input_fields = _core_get(signature, "input_fields", None)
    for input_field in input_fields:
        input_name = _core_get(input_field, "name", "")
        reads.append(input_name)
    writes = []
    result_key = _core_string_format("{}Result", name)
    writes.append(result_key)
    outputs = []
    output_fields = _core_get(signature, "output_fields", None)
    for output_field in output_fields:
        output_name = _core_get(output_field, "name", "")
        is_result_key = _core_eq(output_name, result_key)
        if is_result_key:
            pass
        else:
            outputs.append(output_name)
            writes.append(output_name)
    io["reads"] = reads
    io["writes"] = writes
    io["outputs"] = outputs
    return io

# END AXIR CORE EMITTED FUNCTIONS


def _owned_program_factory(program):
    method = getattr(program, "owned_worker_factory", None)
    return method() if callable(method) else None


def _core_flow_dispatch_group(flow_state, client, plans, state, options):
    import contextvars
    import queue
    import threading
    import time
    from .session import AxRunControl
    from .ai import AxCancellationToken
    factory_method = getattr(client, "owned_worker_factory", None)
    client_factory = factory_method() if callable(factory_method) else None
    if client_factory is None:
        return None
    tasks = []
    steps = flow_state.get("steps", [])
    for plan in plans:
        index = int(plan.get("stepIndex", 0))
        step = steps[index]
        if step.get("kind", "execute") != "execute":
            return None
        factory = _owned_program_factory(step.get("program"))
        if factory is None:
            return None
        tasks.append((index, plan, step, factory(), client_factory()))
    parent = (options or {}).get("control")
    parent_token = (options or {}).get("cancellation", (options or {}).get("cancellationToken", (options or {}).get("cancellation_token")))
    cancelled = threading.Event()
    deliveries = queue.Queue()
    delivery_lock = threading.Lock()
    accepting_deliveries = True
    def deliver(value):
        with delivery_lock:
            if accepting_deliveries: deliveries.put(value)
    def close_deliveries():
        nonlocal accepting_deliveries
        with delivery_lock: accepting_deliveries = False
    tokens = []
    def stop():
        cancelled.set()
        for token in tokens: token.cancel("Flow group cancelled")
    class Signal:
        def is_set(self):
            return cancelled.is_set() or bool(parent and parent.signal.is_set())
    class WorkerControl(AxRunControl):
        def __init__(self):
            super().__init__()
            self.signal = Signal()
        def _pending(self, path, after):
            return parent._pending(path, after) if parent else []
        def _emit(self, event):
            deliver(("event", dict(event)))
    def run(position, task, owned_flow, owned_state, owned_options):
        index, plan, step, program, owned_client = task
        owned_step = {**copy.deepcopy({key:value for key,value in step.items() if key != "program"}), "program":program}
        try:
            report = flow_execute_owned_worker(owned_flow, owned_step, copy.deepcopy(plan), owned_client, owned_state, owned_options)
        except BaseException as error:
            report = {"error":str(error)}
        deliver(("result", (position, report)))
    for position, task in enumerate(tasks):
        # Programs belonging to other nodes are opaque handles and never run in
        # this worker. The selected program is supplied as an owned instance.
        memo = {id(step.get("program")):step.get("program") for step in steps if step.get("program") is not None}
        owned_flow = copy.deepcopy(flow_state, memo)
        owned_options = copy.deepcopy(options or {}, {id(parent_token): parent_token} if parent_token is not None else {})
        owned_options["control"] = WorkerControl()
        cancellation = AxCancellationToken()
        tokens.append(cancellation)
        owned_options["cancellation"] = cancellation
        context = contextvars.copy_context()
        threading.Thread(target=context.run, args=(run,position,task,owned_flow,copy.deepcopy(state),owned_options), daemon=True).start()
    reports = [None] * len(tasks)
    deadline = None
    pending = {}
    def consume(kind, delivery):
        nonlocal deadline
        if kind == "event":
            key = (delivery.get("path"), delivery.get("call_id"))
            if delivery.get("type") == "tool.started": pending[key] = True
            if delivery.get("type") in ("tool.completed", "tool.failed"): pending.pop(key, None)
            if parent: parent._emit(delivery)
            return
        position, report = delivery
        if reports[position] is not None: return
        reports[position] = report
        if report.get("error") is not None:
            stop()
            if deadline is None: deadline = time.monotonic() + 0.1
        elif not isinstance(tasks[position][3], (AxGen, AxFlow)):
            steps[tasks[position][0]]["program"] = tasks[position][3]
    try:
        while any(report is None for report in reports):
            if (parent and parent.signal.is_set()) or (parent_token and parent_token.cancelled):
                stop()
                if deadline is None: deadline = time.monotonic() + 0.1
            try:
                consume(*deliveries.get(timeout=0.02))
            except queue.Empty:
                pass
            if deadline is not None and time.monotonic() >= deadline:
                close_deliveries()
                while True:
                    try: consume(*deliveries.get_nowait())
                    except queue.Empty: break
                for position, task in enumerate(tasks):
                    if reports[position] is None:
                        node_path = str((options or {}).get("execution_path", (options or {}).get("executionPath", "root"))) + "/" + task[2].get("name", "")
                        unresolved = [call_id for (path,call_id) in pending if path == node_path]
                        reports[position] = {"error":f"Flow cancelled; unresolved node: {node_path}; unresolved calls: {unresolved}"}
                break
    finally:
        close_deliveries()
        stop()
    return reports
