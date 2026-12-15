use crate::{AxCodeRuntime, AxCodeSession, AxError, AxResult, RuntimeEnvelope};
use rquickjs::{Context, Function, Runtime};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc,
};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

// Alias the shared core type so the agent wrapper can register callables
// (e.g. llmQuery) through the AxCodeRuntime::register_host_callable seam.
pub type HostCallable = crate::AxHostCallable;

fn runtime_epoch_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

#[derive(Clone)]
pub struct QuickJsCodeRuntime {
    runtime_policy: Value,
    host_callables: BTreeMap<String, HostCallable>,
}

pub struct QuickJsCodeSession {
    runtime: Runtime,
    context: Context,
    runtime_policy: Value,
    reserved: BTreeSet<String>,
    host_callables: BTreeMap<String, HostCallable>,
    closed: bool,
    turn_deadline_ms: Arc<AtomicU64>,
    // The globals present before the agent's code ran; the snapshot entries
    // leave them out, as TS's AxJSRuntime does.
    baseline: Vec<String>,
    // The engine's own globals, before any session global: never user
    // bindings.
    engine_globals: BTreeSet<String>,
}

// TypeScript's AxJSRuntime.getUsageInstructions() in its default stdout mode.
const USAGE_INSTRUCTIONS: &str = "- Don't wrap async code in (async()=>{ ... })() \u{2014} the runtime automatically handles async execution.\n- State is session-scoped: all top-level declarations (`var`, `let`, `const`) persist across calls.\n- Bare assignment (e.g. `x = 1`) also persists via `globalThis`.\n- Use `console.log(...)` output is captured as the execution result so use it to inspect intermediate values between steps instead of `return`.";

impl Default for QuickJsCodeRuntime {
    fn default() -> Self {
        Self::new()
    }
}

impl QuickJsCodeRuntime {
    pub fn new() -> Self {
        Self {
            runtime_policy: default_runtime_policy(),
            host_callables: BTreeMap::new(),
        }
    }

    pub fn with_runtime_policy(mut self, policy: Value) -> Self {
        merge_object(&mut self.runtime_policy, policy);
        self
    }

    pub fn runtime_policy(&self) -> &Value {
        &self.runtime_policy
    }

    pub fn register_callable<F>(&mut self, name: impl Into<String>, callable: F) -> AxResult<()>
    where
        F: Fn(Value) -> AxResult<Value> + Send + Sync + 'static,
    {
        let name = name.into();
        if is_reserved_name(&name) {
            return Err(AxError::runtime(format!(
                "QuickJS host callable conflicts with reserved runtime name: {name}"
            )));
        }
        self.host_callables.insert(name, Arc::new(callable));
        Ok(())
    }

    pub fn with_callable<F>(mut self, name: impl Into<String>, callable: F) -> AxResult<Self>
    where
        F: Fn(Value) -> AxResult<Value> + Send + Sync + 'static,
    {
        self.register_callable(name, callable)?;
        Ok(self)
    }
}

impl AxCodeRuntime for QuickJsCodeRuntime {
    fn supports_observation_boundaries(&self) -> bool { true }
    fn language(&self) -> &str {
        "JavaScript"
    }

    fn usage_instructions(&self) -> &str {
        USAGE_INSTRUCTIONS
    }

    fn create_session(&mut self, globals: Value, options: Value) -> AxResult<Box<dyn AxCodeSession>> {
        Ok(Box::new(QuickJsCodeSession::new(
            globals,
            options,
            self.runtime_policy.clone(),
            self.host_callables.clone(),
        )?))
    }

    fn register_host_callable(&mut self, name: &str, callable: crate::AxHostCallable) -> AxResult<()> {
        if is_reserved_name(name) {
            return Err(AxError::runtime(format!(
                "QuickJS host callable conflicts with reserved runtime name: {name}"
            )));
        }
        self.host_callables.insert(name.to_string(), callable);
        Ok(())
    }
}

impl QuickJsCodeSession {
    fn new(
        globals: Value,
        options: Value,
        runtime_policy: Value,
        host_callables: BTreeMap<String, HostCallable>,
    ) -> AxResult<Self> {
        let runtime = Runtime::new().map_err(qjs_error)?;
        if let Some(limit) = runtime_policy
            .get("memoryLimitBytes")
            .and_then(Value::as_u64)
            .filter(|limit| *limit > 0)
        {
            runtime.set_memory_limit(limit as usize);
        }
        let context = Context::full(&runtime).map_err(qjs_error)?;
        let mut reserved = reserved_names_from_options(&options);
        for name in host_callables.keys() {
            // Only reject names the runtime itself installs (JS built-ins and
            // bootstrap primitives like final). Agent-declared reserved names
            // (e.g. llmQuery) are *meant* to be host-provided, so a host
            // callable claiming one is the provisioning mechanism, not a
            // conflict — mirroring the Python reference runtime.
            if is_reserved_name(name) {
                return Err(AxError::runtime(format!(
                    "QuickJS host callable conflicts with reserved runtime name: {name}"
                )));
            }
            reserved.insert(name.clone());
        }
        let mut session = Self {
            runtime,
            context,
            runtime_policy,
            reserved,
            host_callables,
            closed: false,
            turn_deadline_ms: Arc::new(AtomicU64::new(0)),
            baseline: Vec::new(),
            engine_globals: BTreeSet::new(),
        };
        session.bootstrap()?;
        session.runtime.set_host_promise_rejection_tracker(Some(Box::new(
            |ctx, promise, reason, handled| {
                if let Ok(track) = ctx.globals().get::<_, Function>("__ax_track_rejection") {
                    let _ = track.call::<_, ()>((promise, reason, handled));
                }
            },
        )));
        let engine_names = session.eval_json_string("JSON.stringify(globalThis.__ax_engine_globals || [])".to_string())?;
        session.engine_globals = serde_json::from_str::<Vec<String>>(&engine_names)
            .unwrap_or_default()
            .into_iter()
            .collect();
        session.install_initial_globals(globals)?;
        let names = session.eval_json_string("JSON.stringify(Object.getOwnPropertyNames(globalThis))".to_string())?;
        session.baseline = serde_json::from_str(&names).unwrap_or_default();
        Ok(session)
    }

    // TS's analysis of a turn's code: the top-level variables it writes and
    // reads, and its qualified calls.
    fn code_analysis(&mut self, code: &str) -> Option<Value> {
        let code_literal = serde_json::to_string(code).ok()?;
        let text = self.eval_json_string(format!("__ax_analyze_code({code_literal})")).ok()?;
        serde_json::from_str(&text).ok()
    }

    fn execute_turn(&mut self, code: &str, options: Value) -> AxResult<RuntimeEnvelope> {
        let timeout_ms = int_option(
            &options,
            "timeoutMs",
            int_option(&self.runtime_policy, "timeoutMs", 5_000),
        );
        self.turn_deadline_ms.store(runtime_epoch_ms().saturating_add(timeout_ms as u64), Ordering::Relaxed);
        struct ResetDeadline(Arc<AtomicU64>);
        impl Drop for ResetDeadline {
            fn drop(&mut self) {
                self.0.store(0, Ordering::Relaxed);
            }
        }
        let _turn = ResetDeadline(self.turn_deadline_ms.clone());
        let control = if options.get("control") == Some(&Value::Bool(true)) {
            crate::session::current_control()
        } else {
            None
        };
        if options.get("abort") == Some(&Value::Bool(true)) {
            return Ok(RuntimeEnvelope::error("QuickJS execution aborted", "aborted"));
        }
        let interrupted = Arc::new(AtomicBool::new(false));
        let flag = interrupted.clone();
        let engine_control = control.clone();
        let deadline = Instant::now() + Duration::from_millis(timeout_ms as u64);
        self.runtime.set_interrupt_handler(Some(Box::new(move || {
            let stop = Instant::now() >= deadline || engine_control.as_ref().is_some_and(crate::AxRunControl::is_aborted);
            if stop {
                flag.store(true, Ordering::SeqCst);
            }
            stop
        })));
        let execution_stopped = || {
            if control.as_ref().is_some_and(crate::AxRunControl::is_aborted) {
                Some(RuntimeEnvelope::error("QuickJS execution aborted", "aborted"))
            } else if interrupted.load(Ordering::SeqCst) || Instant::now() >= deadline {
                Some(RuntimeEnvelope::timeout("QuickJS execution timed out"))
            } else {
                None
            }
        };
        if self.runtime.is_job_pending() {
            let _ = self.context.with(|ctx| ctx.eval::<(), _>("__ax_end_turn()"));
            while self.runtime.is_job_pending() && execution_stopped().is_none() {
                if self.runtime.execute_pending_job().is_err() {
                    break;
                }
            }
            if self.runtime.is_job_pending() || execution_stopped().is_some() {
                self.runtime.set_interrupt_handler(None);
                return Ok(execution_stopped().unwrap_or_else(|| RuntimeEnvelope::error("QuickJS could not drain the prior turn", "runtime")));
            }
        }
        // The RLM prompt has the model write `await final(...)` / `await llmQuery(...)`, so actor
        // code uses top-level await — illegal in a plain script eval. Compile it as an async
        // function (AsyncFunction constructor) so await is legal. A synchronous `throw` inside an
        // async function becomes a *rejected promise*, so attach a rejection handler that records
        // __ax_error and drain the job queue before reading the completion; otherwise the throw's
        // error_category would be silently swallowed. The synchronous host primitives that set the
        // completion run before the first await suspends, so the completion is captured too.
        let code_literal = serde_json::to_string(code)?;
        let settings = json!({
            "observationChars": options.get("observationChars"),
            "agentCallables": options.get("agentCallables"),
        });
        let run_source = format!(
            "globalThis.__ax_completion = undefined; globalThis.__ax_error = undefined; globalThis.__ax_error_category = undefined; globalThis.__ax_logs = []; __ax_clear_rejections(); __ax_install_host_callables(); __ax_install_final_evidence(); __ax_run_turn({code_literal}, {settings}).then(function(){{}}, function(e){{ globalThis.__ax_error_category = String((e && (e.error_category || e.category)) || 'runtime'); globalThis.__ax_error = String((e && e.message) ? ((e.name ? e.name + ': ' : '') + e.message + (e.stack ? (' ' + e.stack) : '')) : ((e && e.stack) ? e.stack : e)); }});"
        );
        let run_result = self
            .context
            .with(|ctx| ctx.eval::<(), _>(run_source).map_err(qjs_error));
        // A timeout fires the interrupt handler during the synchronous run-eval and surfaces as an
        // Err here (the `while (true) {}` path); report it before draining so it is categorized as
        // a timeout rather than a generic runtime error.
        if let Err(error) = run_result {
            self.runtime.set_interrupt_handler(None);
            if let Some(stopped) = execution_stopped() {
                return Ok(stopped);
            }
            return Ok(RuntimeEnvelope::error(error.message, "runtime"));
        }
        // Drain awaited continuations and the rejection handler so __ax_error / __ax_completion
        // reflect the final actor state (rquickjs does not run pending jobs automatically).
        while self.runtime.is_job_pending() {
            if self.runtime.execute_pending_job().is_err() {
                break;
            }
        }
        self.runtime.set_interrupt_handler(None);
        if let Some(stopped) = execution_stopped() {
            return Ok(stopped);
        }
        let detached_error: Value = serde_json::from_str(
            &self.eval_json_string("JSON.stringify(__ax_detached_error())".to_string())?,
        )?;
        let actor_error: Value = serde_json::from_str(&self.eval_json_string(
            "JSON.stringify(globalThis.__ax_error === undefined ? null : globalThis.__ax_error)"
                .to_string(),
        )?)?;
        if let Some(message) = actor_error.as_str() {
            let actor_category: Value = serde_json::from_str(&self.eval_json_string(
                "JSON.stringify(globalThis.__ax_error_category === undefined ? 'runtime' : globalThis.__ax_error_category)"
                    .to_string(),
            )?)?;
            return Ok(RuntimeEnvelope::error(
                message,
                actor_category.as_str().unwrap_or("runtime"),
            ));
        }
        if let Some(message) = detached_error.as_str() {
            return Ok(RuntimeEnvelope::error(message, "runtime"));
        }
        let completion = self.eval_json_string(
            "JSON.stringify(__ax_finish_payload(globalThis.__ax_completion, globalThis.__ax_logs))"
                .to_string(),
        )?;
        let payload: Value = serde_json::from_str(&completion).map_err(|error| {
            AxError::runtime(format!("malformed QuickJS actor output: {error}"))
        })?;
        Ok(RuntimeEnvelope { payload })
    }

    // TS's AxJSRuntime snapshot entries of the user globals.
    fn inspect_entries(&mut self) -> Value {
        let mut skip: Vec<String> = self.baseline.clone();
        skip.extend(self.reserved.iter().cloned());
        let skip_literal = match serde_json::to_string(&skip) {
            Ok(text) => text,
            Err(_) => return json!([]),
        };
        match self.eval_json_string(format!("__ax_inspect_entries({skip_literal})")) {
            Ok(text) => serde_json::from_str(&text).unwrap_or_else(|_| json!([])),
            Err(_) => json!([]),
        }
    }

    fn bootstrap(&mut self) -> AxResult<()> {
        let callables = self.host_callables.clone();
        let turn_deadline = self.turn_deadline_ms.clone();
        self.context.with(|ctx| -> AxResult<()> {
            let host_call = Function::new(ctx.clone(), move |name: String, params_json: String| -> String {
                let deadline = turn_deadline.load(Ordering::Relaxed);
                if deadline == 0 {
                    return json!({"ok": false, "category": "runtime", "error": "Host calls require an active runtime execution"}).to_string();
                }
                if runtime_epoch_ms() >= deadline {
                    return json!({"ok": false, "category": "timeout", "error": "QuickJS execution timed out"}).to_string();
                }
                let mut params = serde_json::from_str::<Value>(&params_json).unwrap_or(Value::Null);
                if params.get("__axAgentInvocation").and_then(Value::as_bool) == Some(true) {
                    params["__axTurnDeadlineMs"] = json!(deadline);
                }
                let response = match callables.get(&name) {
                    Some(callable) => match callable(params) {
                        Ok(result) => json!({"ok": true, "result": result}),
                        Err(err) => json!({"ok": false, "category": err.category, "error": err.message}),
                    },
                    None => json!({
                        "ok": false,
                        "category": "runtime",
                        "error": format!("host callable not registered: {name}")
                    }),
                };
                serde_json::to_string(&response).unwrap_or_else(|error| {
                    json!({"ok": false, "category": "runtime", "error": error.to_string()}).to_string()
                })
            })
            .map_err(qjs_error)?;
            ctx.globals()
                .set("__ax_host_call", host_call)
                .map_err(qjs_error)?;
            ctx.eval::<(), _>(QUICKJS_BOOTSTRAP).map_err(qjs_error)?;
            Ok(())
        })?;
        self.set_global_json("__ax_session_reserved", &reserved_names_value(&self.reserved))?;
        Ok(())
    }

    fn install_initial_globals(&mut self, globals: Value) -> AxResult<()> {
        if let Some(obj) = globals.as_object() {
            for (name, value) in obj {
                if name.starts_with("__ax_") || is_builtin_reserved_name(name) {
                    continue;
                }
                self.set_global_json(name, value)?;
            }
        }
        for name in self.host_callables.keys().cloned().collect::<Vec<_>>() {
            self.set_global_json(&name, &json!({"__ax_host_callable": true, "native": true}))?;
        }
        self.install_host_callables()
    }

    fn install_host_callables(&mut self) -> AxResult<()> {
        self.context.with(|ctx| {
            ctx.eval::<(), _>("__ax_install_host_callables()")
                .map_err(qjs_error)
        })
    }

    fn set_global_json(&mut self, name: &str, value: &Value) -> AxResult<()> {
        let name_json = serde_json::to_string(name)?;
        let value_json = serde_json::to_string(value)?;
        let value_json_literal = serde_json::to_string(&value_json)?;
        let source = format!("globalThis[{name_json}] = JSON.parse({value_json_literal});");
        self.context.with(|ctx| ctx.eval::<(), _>(source).map_err(qjs_error))
    }

    fn eval_json_string(&mut self, source: String) -> AxResult<String> {
        self.context
            .with(|ctx| ctx.eval::<String, _>(source).map_err(qjs_error))
    }

    fn snapshot_bindings(&mut self, apply_limit: bool) -> AxResult<Value> {
        let text = self.eval_json_string("__ax_snapshot_json()".to_string())?;
        let bindings: Value = serde_json::from_str(&text)?;
        if apply_limit {
            Ok(limit_snapshot(bindings, int_option(&self.runtime_policy, "maxSnapshotBytes", 262_144)))
        } else {
            Ok(bindings)
        }
    }
}

impl AxCodeSession for QuickJsCodeSession {
    fn execute(&mut self, code: &str, options: Value) -> AxResult<RuntimeEnvelope> {
        if self.closed {
            return Ok(RuntimeEnvelope::session_closed("session closed"));
        }
        let analysis = self.code_analysis(code);
        let mut envelope = self.execute_turn(code, options)?;
        if let (Some(analysis), Some(fields)) = (analysis, envelope.payload.as_object_mut()) {
            fields.insert("analysis".to_string(), analysis);
        }
        Ok(envelope)
    }

    fn inspect_globals(&mut self, _options: Value) -> AxResult<Value> {
        if self.closed {
            return Ok(RuntimeEnvelope::session_closed("session closed").payload);
        }
        self.snapshot_bindings(false)
    }

    fn snapshot_globals(&mut self, _options: Value) -> AxResult<Value> {
        if self.closed {
            return Ok(RuntimeEnvelope::session_closed("session closed").payload);
        }
        let bindings = self.snapshot_bindings(true)?;
        let entries = self.inspect_entries();
        Ok(json!({
            "version": 1,
            "entries": entries,
            "bindings": bindings,
            "globals": bindings,
            "closed": false
        }))
    }

    fn patch_globals(&mut self, snapshot: Value, _options: Value) -> AxResult<Value> {
        if self.closed {
            return Ok(RuntimeEnvelope::session_closed("session closed").payload);
        }
        // A merge patch (the agent's own globals for the executor, as TS's
        // patchGlobals) keeps the session's variables and updates its reserved
        // values; any other patch replaces the user globals.
        let merge = snapshot.get("merge").and_then(Value::as_bool).unwrap_or(false);
        let bindings = snapshot
            .get("bindings")
            .or_else(|| snapshot.get("globals"))
            .cloned()
            .unwrap_or(snapshot);
        if merge {
            // The executor phase: the distiller's final no longer keeps evidence.
            self.context.with(|ctx| {
                ctx.eval::<(), _>("globalThis.__ax_phase = 'executor';")
                    .map_err(qjs_error)
            })?;
        } else {
            self.context.with(|ctx| {
                ctx.eval::<(), _>("__ax_clear_user_globals()")
                    .map_err(qjs_error)
            })?;
        }
        if let Some(obj) = bindings.as_object() {
            for (name, value) in obj {
                // A snapshot saved before the engine's globals were left out
                // (24.x listed Atomics and performance as bindings) must not
                // overwrite them.
                if name.starts_with("__ax_")
                    || (self.reserved.contains(name) && !merge)
                    || (is_builtin_reserved_name(name) && !(merge && name == "inputs"))
                    || self.engine_globals.contains(name)
                    || is_host_callable_marker(value)
                {
                    continue;
                }
                self.set_global_json(name, value)?;
            }
        }
        self.install_host_callables()?;
        self.snapshot_globals(json!({}))
    }

    fn close(&mut self) -> AxResult<Value> {
        self.closed = true;
        Ok(json!({"closed": true}))
    }
}

fn default_runtime_policy() -> Value {
    json!({
        "timeoutMs": 5000,
        "memoryLimitBytes": 0,
        "maxSnapshotBytes": 262144,
        "allowFilesystem": false,
        "allowNetwork": false,
        "allowProcess": false,
        "allowNativeHostAccess": false
    })
}

fn merge_object(base: &mut Value, patch: Value) {
    if let (Some(base), Some(patch)) = (base.as_object_mut(), patch.as_object()) {
        for (key, value) in patch {
            base.insert(key.clone(), value.clone());
        }
    }
}

fn reserved_names_from_options(options: &Value) -> BTreeSet<String> {
    let mut names = BTreeSet::new();
    if let Some(items) = options.get("reservedNames").and_then(Value::as_array) {
        for item in items {
            if let Some(name) = item.as_str() {
                names.insert(name.to_string());
            }
        }
    }
    names
}

fn reserved_names_value(names: &BTreeSet<String>) -> Value {
    Value::Array(names.iter().cloned().map(Value::String).collect())
}

fn int_option(value: &Value, key: &str, fallback: i64) -> i64 {
    value
        .get(key)
        .and_then(Value::as_i64)
        .or_else(|| value.get(snake_case(key)).and_then(Value::as_i64))
        .unwrap_or(fallback)
}

fn snake_case(key: &str) -> String {
    let mut out = String::new();
    for ch in key.chars() {
        if ch.is_ascii_uppercase() {
            out.push('_');
            out.push(ch.to_ascii_lowercase());
        } else {
            out.push(ch);
        }
    }
    out
}

fn limit_snapshot(bindings: Value, max_bytes: i64) -> Value {
    if max_bytes <= 0 {
        return bindings;
    }
    let encoded = serde_json::to_vec(&bindings).unwrap_or_default();
    if encoded.len() <= max_bytes as usize {
        return bindings;
    }
    let Some(obj) = bindings.as_object() else {
        return bindings;
    };
    let mut keys = obj.keys().cloned().collect::<Vec<_>>();
    keys.sort();
    let mut trimmed = Map::new();
    for key in keys {
        if let Some(value) = obj.get(&key) {
            trimmed.insert(key.clone(), value.clone());
            let data = serde_json::to_vec(&Value::Object(trimmed.clone())).unwrap_or_default();
            if data.len() > max_bytes as usize {
                trimmed.remove(&key);
                trimmed.insert("__ax_snapshot_truncated".to_string(), Value::Bool(true));
                break;
            }
        }
    }
    Value::Object(trimmed)
}

fn qjs_error(error: rquickjs::Error) -> AxError {
    AxError::runtime(error.to_string())
}

fn is_host_callable_marker(value: &Value) -> bool {
    value
        .get("__ax_host_callable")
        .and_then(Value::as_bool)
        .unwrap_or(false)
        || value.get("native").and_then(Value::as_bool).unwrap_or(false)
}

fn is_reserved_name(name: &str) -> bool {
    name.starts_with("__ax_") || is_builtin_reserved_name(name)
}

fn is_builtin_reserved_name(name: &str) -> bool {
    matches!(
        name,
        "Object"
            | "Function"
            | "Array"
            | "Number"
            | "parseFloat"
            | "parseInt"
            | "Infinity"
            | "NaN"
            | "undefined"
            | "Boolean"
            | "String"
            | "Symbol"
            | "Date"
            | "Promise"
            | "RegExp"
            | "Error"
            | "AggregateError"
            | "EvalError"
            | "RangeError"
            | "ReferenceError"
            | "SyntaxError"
            | "TypeError"
            | "URIError"
            | "globalThis"
            | "JSON"
            | "Math"
            | "Reflect"
            | "Proxy"
            | "eval"
            | "isFinite"
            | "isNaN"
            | "decodeURI"
            | "decodeURIComponent"
            | "encodeURI"
            | "encodeURIComponent"
            | "console"
            | "final"
            | "respond"
            | "askClarification"
            | "discover"
            | "recall"
            | "used"
            | "reportSuccess"
            | "reportFailure"
            | "guideAgent"
            | "fetch"
            | "require"
            | "process"
            | "module"
            | "exports"
            | "prototype"
            | "__proto__"
            | "constructor"
    )
}

const QUICKJS_BOOTSTRAP: &str = r#"
{{AX_HOST_NAMESPACES_RAW}}
{{AX_RUNTIME_SUPPORT_RAW}}
const __ax_builtin_reserved = [
  "Object", "Function", "Array", "Number", "parseFloat", "parseInt", "Infinity", "NaN",
  "undefined", "Boolean", "String", "Symbol", "Date", "Promise", "RegExp", "Error",
  "AggregateError", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError",
  "URIError", "globalThis", "JSON", "Math", "Reflect", "Proxy", "eval", "isFinite",
  "isNaN", "decodeURI", "decodeURIComponent", "encodeURI", "encodeURIComponent",
  "console", "final", "respond", "askClarification", "discover", "recall", "used", "reportSuccess",
  "reportFailure", "guideAgent", "fetch", "require", "process", "module", "exports",
  "prototype", "__proto__", "constructor"
];
function __ax_has_name(values, name) {
  if (!Array.isArray(values)) return false;
  for (let i = 0; i < values.length; i++) {
    if (values[i] === name) return true;
  }
  return false;
}
globalThis.__ax_logs = [];
function __ax_log() {
  var parts = Array.prototype.slice.call(arguments).map(function (x) {
    if (typeof x === "string") return x;
    try { return JSON.stringify(x); } catch (e) { return String(x); }
  });
  globalThis.__ax_logs.push(parts.join(" "));
}
globalThis.console = { log: __ax_log, error: __ax_log, warn: __ax_log, info: __ax_log, debug: __ax_log };
function __ax_complete(value) { return __ax_complete_action(value); }
function __ax_clone_json(value) {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value));
}
function __ax_host_callable_error(message, category) {
  const error = new Error(String(message || "host callable failed"));
  error.error_category = String(category || "runtime");
  return error;
}
function __ax_make_host_callable(name, spec) {
  return function(params) {
    __ax_before_action(name);
    if (spec && spec.native === true) {
      const args = __ax_host_arguments(name, params === undefined ? null : params, arguments);
      const response = JSON.parse(globalThis.__ax_host_call(name, JSON.stringify(args)));
      if (response.ok) return __ax_host_result(name, response.result);
      throw __ax_host_callable_error(response.error || ("host callable failed: " + name), response.category);
    }
    if (spec && spec.error) {
      throw __ax_host_callable_error(spec.error.message || spec.error.error || ("host callable failed: " + name), spec.error.category);
    }
    if (spec && Object.prototype.hasOwnProperty.call(spec, "result")) return __ax_clone_json(spec.result);
    return { kind: "result", result: null };
  };
}
function __ax_install_host_callables() {
  for (const key of Object.getOwnPropertyNames(globalThis)) {
    if (key.startsWith("__ax_")) continue;
    const value = globalThis[key];
    if (value && typeof value === "object" && value.__ax_host_callable === true) {
      globalThis[key] = __ax_make_host_callable(key, value);
    }
  }
  __ax_bind_host_namespaces();
}
function final() { return __ax_complete({ type: "final", args: Array.from(arguments) }); }
function respond() { return __ax_complete({ type: "respond", args: Array.from(arguments) }); }
function askClarification() { return __ax_complete({ type: "askClarification", args: Array.from(arguments) }); }
function discover(request) { return __ax_complete({ kind: "discover", discover: request }); }
function recall(request) { return __ax_complete({ kind: "recall", recall: request }); }
function used(idOrRequest, reason) {
  const payload = (idOrRequest && typeof idOrRequest === "object") ? idOrRequest : { id: idOrRequest };
  if (reason !== undefined && reason !== null) payload.reason = String(reason);
  return __ax_complete({ kind: "used", used: payload });
}
function reportSuccess(message) { return __ax_complete({ kind: "status", status: { type: "success", message: String(message || "") } }); }
function reportFailure(message) { return __ax_complete({ kind: "status", status: { type: "failed", message: String(message || "") } }); }
function guideAgent(guidance) { return __ax_complete({ type: "guide_agent", guidance: String(guidance || "") }); }
function __ax_snapshot_json() {
  const out = {};
  const sessionReserved = Array.isArray(globalThis.__ax_session_reserved) ? globalThis.__ax_session_reserved : [];
  for (const key of Object.getOwnPropertyNames(globalThis)) {
    if (key.startsWith("__ax_")) continue;
    if (__ax_has_name(__ax_builtin_reserved, key) || __ax_has_name(sessionReserved, key)) continue;
    if (__ax_has_name(globalThis.__ax_engine_globals, key)) continue;
    const value = globalThis[key];
    if (typeof value === "function" || typeof value === "undefined") continue;
    try { JSON.stringify(value); out[key] = value; } catch (_) {}
  }
  return JSON.stringify(out);
}
function __ax_clear_user_globals() {
  const sessionReserved = Array.isArray(globalThis.__ax_session_reserved) ? globalThis.__ax_session_reserved : [];
  for (const key of Object.getOwnPropertyNames(globalThis)) {
    if (key.startsWith("__ax_")) continue;
    if (__ax_has_name(__ax_builtin_reserved, key) || __ax_has_name(sessionReserved, key)) continue;
    if (__ax_has_name(globalThis.__ax_engine_globals, key)) continue;
    try { delete globalThis[key]; } catch (_) {}
  }
}
// The engine's own globals (Atomics, performance, the bootstrap functions,
// ...) are not user bindings: the snapshot leaves them out, a replacing patch
// keeps them, and a restored snapshot cannot overwrite them.
globalThis.__ax_engine_globals = Object.getOwnPropertyNames(globalThis);
"#;
