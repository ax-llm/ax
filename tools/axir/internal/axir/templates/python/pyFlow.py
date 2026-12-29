from __future__ import annotations
import os
import time
import uuid
from .session import _core_run_control_aborted

from abc import ABC, abstractmethod
import copy
import json
from typing import Any, Callable

from .ai import (
    AIClient,
    _check_program_execution,
    _core_div,
    _core_math_floor,
    _core_math_is_finite,
    _core_math_random,
    _core_mul,
    _core_url_encode_component,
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
    _gen_cache_revision,
    _stream_program_deltas,
    AxGen,
    ax,
    _core_axgen_cache_read,
    _core_axgen_cache_write,
    _core_crypto_sha256_hex,
    _core_exception_is_aborted,
    _core_exception_message,
    _core_eq,
    _core_gte,
    _core_json_parse,
    _core_json_parse_strict,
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
from .schema import _core_field_item, _core_validation_error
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
    _core_sorted_strings,
    _optimization_component,
)
from .mcp import resolve_execution_context
# AXIR_CORE_IMPORTS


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


class AxFlow(AxProgram):
    @classmethod
    def _from_agent(cls, agent):
        program = cls(hooks=agent.runtime_hooks)
        program.state = _flow_execution_agent_owner(agent)
        program.options = program.state["options"]
        return program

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
            _flow_contract(self.state)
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
        _flow_contract(self.state)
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

    def execute_fields(self, name, program, fields, options=None):
        """Bind a node's inputs to named paths in the flow state."""
        return self.execute(name, program, {**(options or {}), "bindings": dict(fields)})

    def execute_each(self, name, program, items, *, id_field="id", fields=None, concurrency=10, options=None):
        """Run the node once per item and save ordered id/output pairs."""
        opts = {**(options or {}), "items": items, "itemId": id_field, "concurrency": concurrency}
        if fields is not None:
            opts["itemBindings"] = dict(fields)
        return self._add_step("each", name, program, opts)

    def returns_node(self, name):
        _flow_returns_node(self.state, name)
        return self

    def get_signature(self):
        return _flow_contract(self.state)

    def get_last_run_report(self):
        return copy.deepcopy(self.state.get("last_run_report"))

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

    def get_logical_execution_plan(self, revision: str):
        """Describe the workflow and its public contract for a saved execution plan."""
        return _flow_logical_execution_plan(self.state, revision)

    def optimize_execution(self, client: AIClient, options: dict[str, Any]):
        """Search named model assignments with a budget and independent validation."""
        return _flow_optimize_execution(self.state, client, options)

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
        run_options["_ax_global_decision"] = _decision_model
        lookup = _flow_cache_lookup_impl(self.state, values or {}, run_options)
        if lookup.get("hit"):
            return _flow_forward(self.state, client, values or {}, {**run_options, "_ax_flow_cache_lookup": lookup})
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
        if not self.state.get("terminal_node"):
            yield {"version": 1, "index": 0, "delta": self.forward(client, values, options)}
            return

        def produce(sink):
            emitted = False

            def deliver(envelope):
                nonlocal emitted
                emitted = True
                sink(envelope)

            result = self.forward(client, values, {**(options or {}), "_ax_flow_stream_sink": deliver})
            if not emitted:
                sink({"version": 1, "index": 0, "delta": result})

        yield from _stream_program_deltas(produce)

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


class AxFlowPolicy:
    """Record inputs and replay a synchronous routing rule without running a flow."""
    def __init__(self, version, decide):
        self.version = version
        self.decide = decide

    def record(self, id, input):
        return _flow_policy_record(self.version, self.decide, id, input)

    def replay(self, records):
        return _flow_policy_replay(self.version, self.decide, records)


def ax_flow_policy(version, decide):
    return AxFlowPolicy(version, decide)


def ax_decision_checks(client, evidence: str, checks, options=None):
    """Ask several independent questions about the supplied evidence."""
    return _flow_public_decision_checks(client, evidence, checks, options or {})


def ax_rerank(client, query: str, candidates, options=None):
    """Rank previews by relevance while keeping their IDs and metadata local."""
    return _flow_public_rerank(client, query, candidates, options or {})


def ax_compare_flow_models(program, ai, *, path, candidates, examples, score, price, accept, forward_options=None):
    """Compare explicit model choices using held-out examples and caller scoring."""
    return _flow_compare_models(program.state, ai, {
        "path": path, "candidates": candidates, "examples": examples,
        "score": lambda row: score(row["output"], row["label"], row["report"]),
        "price": price, "accept": accept, "forwardOptions": forward_options or {},
    })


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


def _core_flow_child_report(program):
    return program.state.get("last_run_report") if isinstance(program, AxFlow) else None


def _core_flow_nested_state(program):
    return program.state if isinstance(program, AxFlow) else None


def _core_flow_agent_state(program):
    return program.state if isinstance(program, AxAgent) else None


def _core_flow_now():
    return time.monotonic_ns() // 1_000_000


def _core_flow_forward_rewrite(owner, client, values, options, specs):
    nodes = []
    for spec in specs:
        program = ax(spec["signature"])
        if examples := spec.get("examples"):
            program.set_examples(examples)
        nodes.append({**spec, "program": program})
    return _flow_execution_synthetic_forward(owner, client, values, options, nodes)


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


# AXIR_CORE_FLOW_FUNCTIONS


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
