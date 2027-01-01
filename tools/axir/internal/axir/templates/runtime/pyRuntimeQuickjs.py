"""Optional in-process QuickJS runtime profile for AxAgent.

Requires Wasmtime (``pip install axllm[runtime-quickjs]``). This gives the
agent a real JavaScript engine in-process: the executor stage writes JS, this engine runs
it, and ``final(...)`` / ``askClarification(...)`` produce the completion the agent loop
consumes -- the same contract the Go (goja) and other quickjs profiles satisfy.

    from axllm import agent
    from axllm.runtime_quickjs import AxQuickJsCodeRuntime

    runtime = AxQuickJsCodeRuntime().register_callable("search", lambda p: {"hits": []})
    qa = agent("question:string -> answer:string", {"runtime": {"language": "JavaScript"}})
    out = qa.forward(client, {"question": "..."}, {"runtime": runtime})
"""

from __future__ import annotations

import gzip
import json
import time
import weakref
from functools import lru_cache
from itertools import chain
from pathlib import Path
from threading import Lock
from typing import Any

from .agent import AxCodeRuntime, AxCodeSession
from .session import _core_run_control_aborted

# JS prelude: defines the runtime primitives (final/askClarification/discover/recall/used/
# report*/guideAgent) which write a completion cell, plus the host-callable bridge. Helper
# names avoid a leading underscore so they read as JS, not python helpers.
_PRELUDE = (
    "function axComplete(v){return __ax_complete_action(v);}"
    "function final(){return axComplete({type:'final',args:Array.from(arguments)});}"
    "function respond(){return axComplete({type:'respond',args:Array.from(arguments)});}"
    "function askClarification(){return axComplete({type:'askClarification',args:Array.from(arguments)});}"
    "function discover(r){return axComplete({kind:'discover',discover:r});}"
    "function recall(r){return axComplete({kind:'recall',recall:r});}"
    "function used(i,reason){var p=(i&&typeof i==='object')?i:{id:i};if(reason!==undefined&&reason!==null)p.reason=String(reason);return axComplete({kind:'used',used:p});}"
    "function reportSuccess(m){return axComplete({kind:'status',status:{type:'success',message:String(m||'')}});}"
    "function reportFailure(m){return axComplete({kind:'status',status:{type:'failed',message:String(m||'')}});}"
    "function guideAgent(g){return axComplete({type:'guide_agent',guidance:String(g||'')});}"
    "function axHe(m,c){var e=new Error(String(m||'host callable failed'));e.error_category=String(c||'runtime');return e;}"
    "function axHc(name){return function(params){__ax_before_action(name);var args=__ax_host_arguments(name,params===undefined?null:params,arguments);var r=JSON.parse(globalThis.__ax_host_call(name,JSON.stringify(args)));if(r.ok)return __ax_host_result(name,r.result);throw axHe(r.error||('host callable failed: '+name),r.category);};}"
    "function axSnap(){var R=globalThis.__ax_reserved||{};var o={};for(var k of Object.getOwnPropertyNames(globalThis)){if(k.indexOf('__ax_')===0)continue;if(R[k])continue;var v=globalThis[k];if(typeof v==='function'||typeof v==='undefined')continue;try{JSON.stringify(v);o[k]=v;}catch(e){}}return JSON.stringify(o);}"
    # console: the executor inspects intermediate values with console.log; capture each
    # turn's output into __ax_logs so the host can surface it back into the action log.
    "function axLog(){var a=Array.prototype.slice.call(arguments);globalThis.__ax_logs.push(a.map(function(x){return (typeof x==='string')?x:(function(){try{return JSON.stringify(x);}catch(e){return String(x);}})();}).join(' '));}"
    "globalThis.console={log:axLog,error:axLog,warn:axLog,info:axLog,debug:axLog};"
)


_HOST_NAMESPACES = {{AX_HOST_NAMESPACES_QUOTED}}

# TypeScript's action-log code analysis and AxJSRuntime snapshot entries,
# shared by the ports' JavaScript runtimes (scripts/axir-runtime-support.mjs).
_RUNTIME_SUPPORT = {{AX_RUNTIME_SUPPORT_QUOTED}}

# TypeScript's AxJSRuntime.getUsageInstructions() in its default stdout mode.
_USAGE_INSTRUCTIONS = "\n".join(
    "- " + line
    for line in (
        "Don't wrap async code in (async()=>{ ... })() \u2014 the runtime automatically handles async execution.",
        "State is session-scoped: all top-level declarations (`var`, `let`, `const`) persist across calls.",
        "Bare assignment (e.g. `x = 1`) also persists via `globalThis`.",
        "Use `console.log(...)` output is captured as the execution result so use it to inspect intermediate values between steps instead of `return`.",
    )
)


_QUICKJS_MODULE_LOCK = Lock()


def _quickjs_module():
    # Serialize the first cache fill so concurrent sessions compile the module once.
    with _QUICKJS_MODULE_LOCK:
        return _load_quickjs_module()


@lru_cache(maxsize=1)
def _load_quickjs_module():
    import wasmtime

    engine = wasmtime.Engine()
    with gzip.open(Path(__file__).with_name("_quickjs.wasm.gz"), "rb") as source:
        module = wasmtime.Module(engine, source.read())
    return engine, module


class _QuickJsContext:
    def __init__(self, host_call, interrupted):
        import wasmtime as wasm

        self._host_call = weakref.WeakMethod(host_call)
        self._response = b""
        context = weakref.ref(self)
        turn_expired = weakref.WeakMethod(interrupted)
        engine, module = _quickjs_module()
        self.store = wasm.Store(engine)
        self.store.set_wasi(wasm.WasiConfig())
        linker = wasm.Linker(engine)
        linker.define_wasi()
        i32 = wasm.ValType.i32()
        linker.define_func("ax_host", "invoke", wasm.FuncType([i32] * 4, [i32]),
                           lambda *args: context()._invoke(*args), access_caller=True)
        linker.define_func("ax_host", "read_result", wasm.FuncType([i32, i32], []),
                           lambda *args: context()._read_result(*args), access_caller=True)
        linker.define_func("ax_host", "interrupted", wasm.FuncType([], [i32]), lambda: int(turn_expired()()))
        self.exports = linker.instantiate(self.store, module).exports(self.store)
        self.memory = self.exports["memory"]
        self._call("_initialize")
        if self._call("ax_init", 64 * 1024 * 1024) != 0:
            raise RuntimeError("Could not initialize QuickJS")

    def _invoke(self, caller, name, name_length, args, args_length):
        memory = caller["memory"]
        self._response = self._host_call()(
            memory.read(caller, name, name + name_length).decode(),
            memory.read(caller, args, args + args_length).decode(),
        ).encode()
        return len(self._response)

    def _read_result(self, caller, offset, size):
        caller["memory"].write(caller, self._response, offset)
        self._response = b""

    def _call(self, name, *args):
        return self.exports[name](self.store, *args)

    def _output(self):
        start = self._call("ax_output")
        length = self._call("ax_output_length")
        return self.memory.read(self.store, start, start + length).decode()

    def eval(self, code):
        data = code.encode()
        start = self._call("ax_alloc", len(data) + 1)
        if not start:
            raise MemoryError("Could not allocate QuickJS source")
        try:
            self.memory.write(self.store, data, start)
            status = self._call("ax_eval", start, len(data))
        finally:
            self._call("ax_free", start)
        output = self._output()
        if status < 0:
            raise RuntimeError(output or "QuickJS evaluation failed")
        return json.loads(output) if output else None

    def eval_binding_statements(self, statements):
        # Keep each batch small so QuickJS does not have to parse all inputs at once.
        batch = []
        batch_size = 0
        for statement in statements:
            if batch and batch_size + len(statement) > 64 * 1024:
                self.eval("".join(batch) + "void 0;")
                batch.clear()
                batch_size = 0
            batch.append(statement)
            batch_size += len(statement)
        if batch:
            self.eval("".join(batch) + "void 0;")

    def execute_pending_job(self):
        status = self._call("ax_job")
        if status < 0:
            raise RuntimeError(self._output() or "QuickJS job failed")
        return status > 0


class AxQuickJsCodeSession(AxCodeSession):
    def __init__(self, runtime, globals_, options=None):
        self.runtime = runtime
        self.host_callables = dict(runtime.host_callables)
        self.closed = False
        self.timeout_ms = ((options or {}).get("runtimePolicy") or {}).get("timeoutMs", 5000)
        self._turn_deadline_ms = None
        self._turn_deadline = None
        self._turn_options = {}
        self.ctx = _QuickJsContext(self._host_call, self._interrupted)
        self.ctx.eval(_PRELUDE)
        callables = (
            "globalThis[%s]=axHc(%s);" % (json.dumps(name), json.dumps(name))
            for name in self.host_callables
        )
        bindings = (
            "globalThis[%s]=JSON.parse(%s);" % (json.dumps(key), json.dumps(json.dumps(value)))
            for key, value in (globals_ or {}).items()
        )
        self.ctx.eval_binding_statements(chain(callables, bindings))
        self.ctx.eval(_HOST_NAMESPACES)
        self.ctx.eval("__ax_bind_host_namespaces()")
        self.ctx.eval(_RUNTIME_SUPPORT)
        # Baseline of reserved globals: every name present before the agent runs any
        # code (JS built-ins like Math/JSON/Reflect, the prelude helpers, host callables,
        # and injected inputs). axSnap excludes these so the runtime-state summary shows
        # only the model's own variables, not engine built-ins (which would otherwise
        # crowd out real variables under the maxEntries cap).
        self.ctx.eval("globalThis.__ax_reserved=Object.create(null);Object.getOwnPropertyNames(globalThis).forEach(function(k){globalThis.__ax_reserved[k]=1;});")

    def _host_call(self, name, params_json):
        deadline = self._turn_deadline_ms
        if deadline is None:
            return json.dumps({"ok": False, "category": "runtime", "error": "Host calls require an active runtime execution"})
        if self._aborted():
            return json.dumps({"ok": False, "category": "aborted", "error": "QuickJS execution aborted"})
        if self._expired():
            return json.dumps({"ok": False, "category": "timeout", "error": "QuickJS execution timed out"})
        handler = self.host_callables.get(name)
        if handler is None:
            return json.dumps({"ok": False, "category": "runtime", "error": "unknown host callable: " + name})
        try:
            params = json.loads(params_json)
            if isinstance(params, dict) and params.get("__axAgentInvocation") is True:
                params["__axTurnDeadlineMs"] = deadline
            return json.dumps({"ok": True, "result": handler(params)})
        except Exception as exc:
            category = getattr(exc, "error_category", None) or getattr(exc, "category", None) or "runtime"
            if isinstance(exc, TimeoutError):
                category = "timeout"
            return json.dumps({"ok": False, "category": str(category), "error": str(exc)})

    def execute(self, code: str, options: dict[str, Any] | None = None) -> Any:
        if self.closed:
            return {"is_error": True, "error_category": "session_closed", "error": "session closed"}
        settings = options or {}
        policy = settings.get("runtimePolicy") or {}
        timeout_ms = max(1, int(settings.get("timeoutMs") or policy.get("timeoutMs") or self.timeout_ms))
        self._turn_options = settings
        self._turn_deadline = time.monotonic_ns() + timeout_ms * 1_000_000
        self._turn_deadline_ms = time.time_ns() // 1_000_000 + timeout_ms
        try:
            if self._aborted():
                return self._abort()
            return self._execute_turn(code, settings)
        except Exception:
            if self._aborted():
                return self._abort()
            if self._expired():
                return self._timeout()
            raise
        finally:
            self._turn_deadline = None
            self._turn_deadline_ms = None
            self._turn_options = {}

    def _abort(self, analysis=None):
        self.closed = True
        return {"kind": "error", "is_error": True, "error_category": "aborted", "error": "QuickJS execution aborted", "analysis": analysis}

    def _timeout(self, analysis=None):
        self.closed = True
        return {"kind": "error", "is_error": True, "error_category": "timeout", "error": "QuickJS execution timed out", "analysis": analysis}

    def _aborted(self):
        return (self._turn_options.get("abort") is True
                or _core_run_control_aborted(self._turn_options.get("control")))

    def _interrupted(self):
        return self._expired() or self._aborted()

    def _expired(self):
        return self._turn_deadline is not None and time.monotonic_ns() >= self._turn_deadline

    def _execute_turn(self, code, options):
        # The RLM prompt has the model write `await final(...)` / `await llmQuery(...)`, so the
        # code uses top-level await — illegal in a plain script eval. Run it inside an async IIFE
        # (await becomes legal) and drain the job queue so awaited continuations and the
        # synchronous host primitives that set __ax_completion actually run before we read it.
        self.ctx.eval(
            "globalThis.__ax_completion=undefined;globalThis.__ax_result=undefined;"
            "globalThis.__ax_error=undefined;globalThis.__ax_error_category=undefined;globalThis.__ax_logs=[];"
            "globalThis.__ax_settled=false;__ax_clear_rejections();"
        )
        # TS's analysis of the turn's code, for the variables' provenance.
        try:
            analysis = json.loads(self.ctx.eval("__ax_analyze_code(" + json.dumps(code) + ")"))
        except Exception:
            analysis = None
        # TS's distiller final: final(task, evidence) keeps the evidence as the
        # distilledContext global the executor inherits.
        self.ctx.eval("__ax_install_final_evidence()")
        settings = {key: options.get(key) for key in ("agentCallables", "observationChars")}
        wrapper = (
            "__ax_run_turn(" + json.dumps(code) + "," + json.dumps(settings) + ").then("
            "function(r){globalThis.__ax_result=r;globalThis.__ax_settled=true;},"
            "function(e){globalThis.__ax_settled=true;globalThis.__ax_error_category=String((e&&(e.error_category||e.category))||'runtime');globalThis.__ax_error=String((e&&e.message)?((e.name?e.name+': ':'')+e.message+(e.stack?(' '+e.stack):'')):((e&&e.stack)?e.stack:e));});"
        )
        try:
            self.ctx.eval(wrapper)
            while not self._interrupted() and self.ctx.execute_pending_job():
                pass
            if self._aborted():
                return self._abort(analysis)
            if self._expired():
                raise TimeoutError("QuickJS execution timed out")
            detached = self.ctx.eval("__ax_detached_error()")
            err = self.ctx.eval("globalThis.__ax_error===undefined?null:globalThis.__ax_error")
            if err is not None:
                category = self.ctx.eval("globalThis.__ax_error_category || 'runtime'")
                return {"kind": "error", "is_error": True, "error_category": category, "error": err, "analysis": analysis}
            if detached is not None:
                raise RuntimeError(detached)
            if not self.ctx.eval("globalThis.__ax_settled"):
                self.closed = True
                raise RuntimeError("QuickJS execution has a pending promise with no remaining jobs")
        except Exception as exc:
            if self._aborted():
                return self._abort(analysis)
            if self._expired():
                return self._timeout(analysis)
            return {"kind": "error", "is_error": True, "error_category": "runtime", "error": str(exc), "analysis": analysis}
        payload = json.loads(self.ctx.eval(
            "JSON.stringify(__ax_finish_payload(globalThis.__ax_completion!==undefined?globalThis.__ax_completion:"
            "{kind:'result',result:(globalThis.__ax_result===undefined?null:globalThis.__ax_result)},globalThis.__ax_logs));"
        ))
        if analysis is not None and isinstance(payload, dict):
            payload["analysis"] = analysis
        return payload

    def _snap(self):
        try:
            return json.loads(self.ctx.eval("axSnap();"))
        except Exception:
            return {}

    def inspect_globals(self, options=None):
        return self._snap()

    def _entries(self):
        # TS's AxJSRuntime snapshot entries of the user globals (the names
        # present before the agent's code ran are skipped).
        try:
            return json.loads(self.ctx.eval("__ax_inspect_entries(Object.keys(globalThis.__ax_reserved||{}))"))
        except Exception:
            return []

    def snapshot_globals(self, options=None):
        g = self._snap()
        return {"version": 1, "entries": self._entries(), "bindings": g, "globals": g, "closed": self.closed}

    def patch_globals(self, snapshot, options=None):
        snap = snapshot or {}
        if snap.get("merge"):
            # The executor phase: the distiller's final no longer keeps evidence.
            self.ctx.eval("globalThis.__ax_phase='executor'")
        for key, value in (snap.get("bindings") or snap.get("globals") or {}).items():
            self.ctx.eval("globalThis[%s]=JSON.parse(%s);" % (json.dumps(key), json.dumps(json.dumps(value))))
        self.closed = bool(snap.get("closed", False))
        return self.snapshot_globals(options or {})

    def export_state(self, options=None):
        return self.snapshot_globals(options or {})

    def restore_state(self, snapshot, options=None):
        return self.patch_globals(snapshot or {}, options or {})

    def close(self):
        self.closed = True
        self.ctx = None
        return {"closed": True}


class AxQuickJsCodeRuntime(AxCodeRuntime):
    language = "JavaScript"

    def __init__(self):
        _quickjs_module()
        self.host_callables = {}

    def register_callable(self, name, handler):
        self.host_callables[name] = handler
        return self

    def supports_observation_boundaries(self) -> bool:
        return True

    def get_usage_instructions(self) -> str:
        return _USAGE_INSTRUCTIONS

    def create_session(self, globals: dict[str, Any], options: dict[str, Any] | None = None):
        return AxQuickJsCodeSession(self, globals, options)
