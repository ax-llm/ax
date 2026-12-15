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
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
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
    fn supports_observation_boundaries(&self) -> bool {
        true
    }
    fn language(&self) -> &str {
        "JavaScript"
    }

    fn usage_instructions(&self) -> &str {
        USAGE_INSTRUCTIONS
    }

    fn create_session(
        &mut self,
        globals: Value,
        options: Value,
    ) -> AxResult<Box<dyn AxCodeSession>> {
        Ok(Box::new(QuickJsCodeSession::new(
            globals,
            options,
            self.runtime_policy.clone(),
            self.host_callables.clone(),
        )?))
    }

    fn register_host_callable(
        &mut self,
        name: &str,
        callable: crate::AxHostCallable,
    ) -> AxResult<()> {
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
        session
            .runtime
            .set_host_promise_rejection_tracker(Some(Box::new(|ctx, promise, reason, handled| {
                if let Ok(track) = ctx.globals().get::<_, Function>("__ax_track_rejection") {
                    let _ = track.call::<_, ()>((promise, reason, handled));
                }
            })));
        let engine_names = session
            .eval_json_string("JSON.stringify(globalThis.__ax_engine_globals || [])".to_string())?;
        session.engine_globals = serde_json::from_str::<Vec<String>>(&engine_names)
            .unwrap_or_default()
            .into_iter()
            .collect();
        session.install_initial_globals(globals)?;
        let names = session.eval_json_string(
            "JSON.stringify(Object.getOwnPropertyNames(globalThis))".to_string(),
        )?;
        session.baseline = serde_json::from_str(&names).unwrap_or_default();
        Ok(session)
    }

    // TS's analysis of a turn's code: the top-level variables it writes and
    // reads, and its qualified calls.
    fn code_analysis(&mut self, code: &str) -> Option<Value> {
        let code_literal = serde_json::to_string(code).ok()?;
        let text = self
            .eval_json_string(format!("__ax_analyze_code({code_literal})"))
            .ok()?;
        serde_json::from_str(&text).ok()
    }

    fn execute_turn(&mut self, code: &str, options: Value) -> AxResult<RuntimeEnvelope> {
        let timeout_ms = int_option(
            &options,
            "timeoutMs",
            int_option(&self.runtime_policy, "timeoutMs", 5_000),
        );
        self.turn_deadline_ms.store(
            runtime_epoch_ms().saturating_add(timeout_ms as u64),
            Ordering::Relaxed,
        );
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
            return Ok(RuntimeEnvelope::error(
                "QuickJS execution aborted",
                "aborted",
            ));
        }
        let interrupted = Arc::new(AtomicBool::new(false));
        let flag = interrupted.clone();
        let engine_control = control.clone();
        let deadline = Instant::now() + Duration::from_millis(timeout_ms as u64);
        self.runtime.set_interrupt_handler(Some(Box::new(move || {
            let stop = Instant::now() >= deadline
                || engine_control
                    .as_ref()
                    .is_some_and(crate::AxRunControl::is_aborted);
            if stop {
                flag.store(true, Ordering::SeqCst);
            }
            stop
        })));
        let execution_stopped = || {
            if control
                .as_ref()
                .is_some_and(crate::AxRunControl::is_aborted)
            {
                Some(RuntimeEnvelope::error(
                    "QuickJS execution aborted",
                    "aborted",
                ))
            } else if interrupted.load(Ordering::SeqCst) || Instant::now() >= deadline {
                Some(RuntimeEnvelope::timeout("QuickJS execution timed out"))
            } else {
                None
            }
        };
        if self.runtime.is_job_pending() {
            let _ = self
                .context
                .with(|ctx| ctx.eval::<(), _>("__ax_end_turn()"));
            while self.runtime.is_job_pending() && execution_stopped().is_none() {
                if self.runtime.execute_pending_job().is_err() {
                    break;
                }
            }
            if self.runtime.is_job_pending() || execution_stopped().is_some() {
                self.runtime.set_interrupt_handler(None);
                return Ok(execution_stopped().unwrap_or_else(|| {
                    RuntimeEnvelope::error("QuickJS could not drain the prior turn", "runtime")
                }));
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
        self.set_global_json(
            "__ax_session_reserved",
            &reserved_names_value(&self.reserved),
        )?;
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
        self.context
            .with(|ctx| ctx.eval::<(), _>(source).map_err(qjs_error))
    }

    fn eval_json_string(&mut self, source: String) -> AxResult<String> {
        self.context
            .with(|ctx| ctx.eval::<String, _>(source).map_err(qjs_error))
    }

    fn snapshot_bindings(&mut self, apply_limit: bool) -> AxResult<Value> {
        let text = self.eval_json_string("__ax_snapshot_json()".to_string())?;
        let bindings: Value = serde_json::from_str(&text)?;
        if apply_limit {
            Ok(limit_snapshot(
                bindings,
                int_option(&self.runtime_policy, "maxSnapshotBytes", 262_144),
            ))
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
        let merge = snapshot
            .get("merge")
            .and_then(Value::as_bool)
            .unwrap_or(false);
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
        || value
            .get("native")
            .and_then(Value::as_bool)
            .unwrap_or(false)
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
var __ax_host_namespaces = Object.create(null);
function __ax_bind_host_namespaces() {
  const roots = [];
  for (const name of Object.getOwnPropertyNames(globalThis)) {
    if (name.indexOf('.') < 0) continue;
    const callable = Object.getOwnPropertyDescriptor(globalThis, name);
    if (!callable || typeof callable.value !== 'function') continue;
    const parts = name.split('.');
    if (parts.some(part => !part)) {
      throw new Error('Invalid host callable namespace: ' + name);
    }
    let target = globalThis;
    let path = '';
    for (let index = 0; index < parts.length - 1; index++) {
      const part = parts[index];
      path += (index ? '.' : '') + part;
      let entry = Object.getOwnPropertyDescriptor(target, part);
      if (!entry) {
        const value = Object.create(null);
        Object.defineProperty(target, part, {value, enumerable: true});
        __ax_host_namespaces[path] = value;
        entry = {value};
      }
      if (entry.value !== __ax_host_namespaces[path]) {
        throw new Error('Host callable namespace conflicts with a global: ' + path);
      }
      target = entry.value;
    }
    const leaf = parts[parts.length - 1];
    const existing = Object.getOwnPropertyDescriptor(target, leaf);
    if (existing && existing.value !== callable.value) {
      throw new Error('Host callable name conflicts with a namespace: ' + name);
    }
    if (!existing) Object.defineProperty(target, leaf, {value: callable.value, enumerable: true});
    if (roots.indexOf(parts[0]) < 0) roots.push(parts[0]);
  }
  if (Array.isArray(globalThis.__ax_session_reserved)) {
    for (const root of roots) {
      if (globalThis.__ax_session_reserved.indexOf(root) < 0) globalThis.__ax_session_reserved.push(root);
    }
  }
  return roots;
}

// Generated by scripts/axir-runtime-support.mjs from
// src/ax/util/jsAnalysis.ts and
// src/ax/funcs/worker.runtime.ts. Do not edit by hand.
(function () {
function isIdentifierChar(ch) {
  return !!ch && /[A-Za-z0-9_$]/.test(ch);
}
const REGEX_PRECEDING_PUNCTUATION = /* @__PURE__ */ new Set([
  "(",
  ",",
  "=",
  ":",
  "[",
  "!",
  "&",
  "|",
  "?",
  "{",
  ";",
  "+",
  "-",
  "*",
  "%",
  "<",
  ">",
  "~",
  "^",
  "/"
]);
const REGEX_PRECEDING_KEYWORDS = /* @__PURE__ */ new Set([
  "return",
  "typeof",
  "instanceof",
  "in",
  "new",
  "delete",
  "void",
  "case",
  "do",
  "else",
  "throw"
]);
const JS_UNICODE_ESCAPE = /\\u(?:[\da-fA-F]{4}|\{[\da-fA-F]+\})/y;
function readJsIdentifier(code, start) {
  var _a;
  let end = start;
  while (end < code.length) {
    const ch = code[end];
    const asciiIdentifier = end === start ? isIdentifierStart(ch) : isIdentifierChar(ch);
    if (asciiIdentifier || ch.charCodeAt(0) > 127 && !/\s/.test(ch)) {
      end++;
      continue;
    }
    if (ch === "\\") {
      JS_UNICODE_ESCAPE.lastIndex = end;
      const unicodeEscape = (_a = JS_UNICODE_ESCAPE.exec(code)) == null ? void 0 : _a[0];
      if (unicodeEscape) {
        end += unicodeEscape.length;
        continue;
      }
    }
    break;
  }
  return code.slice(start, end);
}
function isLineTerminator(ch) {
  return ch === "\n" || ch === "\r" || ch === "\u2028" || ch === "\u2029";
}
function findRegexEnd(code, start) {
  var _a, _b;
  let inCharacterClass = false;
  for (let i = start + 1; i < code.length; i++) {
    const ch = (_a = code[i]) != null ? _a : "";
    if (isLineTerminator(ch)) {
      return -1;
    }
    if (ch === "\\") {
      if (isLineTerminator(code[i + 1])) return -1;
      i++;
      continue;
    }
    if (inCharacterClass) {
      if (ch === "]") {
        inCharacterClass = false;
      }
      continue;
    }
    if (ch === "[") {
      inCharacterClass = true;
      continue;
    }
    if (ch === "/") {
      let end = i + 1;
      while (end < code.length && /[a-z]/i.test((_b = code[end]) != null ? _b : "")) {
        end++;
      }
      return end;
    }
  }
  return -1;
}
function isIdentifierStart(ch) {
  return !!ch && /[A-Za-z_$]/.test(ch);
}
function stripJsStringsAndComments(code) {
  var _a, _b;
  let out = "";
  let i = 0;
  let state = "normal";
  let escaped = false;
  let expressionAllowed = true;
  let previousToken = "";
  while (i < code.length) {
    const ch = (_a = code[i]) != null ? _a : "";
    const next = (_b = code[i + 1]) != null ? _b : "";
    if (state === "lineComment") {
      if (ch === "\n") {
        out += "\n";
        state = "normal";
      } else {
        out += " ";
      }
      i++;
      continue;
    }
    if (state === "blockComment") {
      if (ch === "*" && next === "/") {
        out += "  ";
        i += 2;
        state = "normal";
      } else {
        out += ch === "\n" ? "\n" : " ";
        i++;
      }
      continue;
    }
    if (state === "single" || state === "double" || state === "template") {
      const quote = state === "single" ? "'" : state === "double" ? '"' : "`";
      if (escaped) {
        out += ch === "\n" ? "\n" : " ";
        escaped = false;
        i++;
        continue;
      }
      if (ch === "\\") {
        out += " ";
        escaped = true;
        i++;
        continue;
      }
      if (ch === quote) {
        out += " ";
        state = "normal";
        i++;
        continue;
      }
      out += ch === "\n" ? "\n" : " ";
      i++;
      continue;
    }
    if (ch === "/" && next === "/") {
      out += "  ";
      i += 2;
      state = "lineComment";
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      state = "blockComment";
      continue;
    }
    if (ch === "/" && expressionAllowed) {
      const end = findRegexEnd(code, i);
      if (end !== -1) {
        out += " ".repeat(end - i);
        i = end;
        expressionAllowed = false;
        previousToken = "value";
        continue;
      }
    }
    if (ch === "'") {
      out += " ";
      i++;
      state = "single";
      expressionAllowed = false;
      previousToken = "value";
      continue;
    }
    if (ch === '"') {
      out += " ";
      i++;
      state = "double";
      expressionAllowed = false;
      previousToken = "value";
      continue;
    }
    if (ch === "`") {
      out += " ";
      i++;
      state = "template";
      expressionAllowed = false;
      previousToken = "value";
      continue;
    }
    if (/\s/u.test(ch)) {
      out += ch;
      i++;
      continue;
    }
    const identifier = readJsIdentifier(code, i);
    if (identifier) {
      expressionAllowed = previousToken !== "." && REGEX_PRECEDING_KEYWORDS.has(identifier);
      previousToken = identifier;
      out += identifier;
      i += identifier.length;
      continue;
    }
    if ((ch === "+" || ch === "-") && next === ch) {
      previousToken = ch + next;
      out += previousToken;
      i += 2;
      continue;
    }
    if (code.startsWith("...", i)) {
      expressionAllowed = true;
      previousToken = "...";
      out += previousToken;
      i += 3;
      continue;
    }
    if (ch === "?" && next === ".") {
      expressionAllowed = false;
      previousToken = ".";
      out += "?.";
      i += 2;
      continue;
    }
    expressionAllowed = REGEX_PRECEDING_PUNCTUATION.has(ch);
    previousToken = ch.charCodeAt(0) === 35 ? "." : ch;
    out += ch;
    i++;
  }
  return out;
}
function extractTopLevelDeclaredNames(code, varEnds) {
  function isIdentifierChar2(ch) {
    return !!ch && /[A-Za-z0-9_$]/.test(ch);
  }
  const names = [];
  const len = code.length;
  let i = 0;
  let braceDepth = 0;
  const skipString = (quote) => {
    i++;
    if (quote === "`") {
      let templateDepth = 0;
      while (i < len) {
        const ch = code[i];
        if (ch === "\\") {
          i += 2;
          continue;
        }
        if (templateDepth > 0) {
          if (ch === "{") {
            templateDepth++;
          } else if (ch === "}") {
            templateDepth--;
          }
          i++;
          continue;
        }
        if (ch === "$" && i + 1 < len && code[i + 1] === "{") {
          templateDepth++;
          i += 2;
          continue;
        }
        if (ch === "`") {
          i++;
          return;
        }
        i++;
      }
      return;
    }
    while (i < len) {
      const ch = code[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === quote) {
        i++;
        return;
      }
      i++;
    }
  };
  const skipLineComment = () => {
    i += 2;
    while (i < len && code[i] !== "\n") {
      i++;
    }
  };
  const skipBlockComment = () => {
    i += 2;
    while (i < len) {
      if (code[i] === "*" && i + 1 < len && code[i + 1] === "/") {
        i += 2;
        return;
      }
      i++;
    }
  };
  const readWord = () => {
    const start = i;
    while (i < len && isIdentifierChar2(code[i])) {
      i++;
    }
    return code.slice(start, i);
  };
  const skipWhitespace = () => {
    const start = i;
    while (i < len) {
      const ch = code[i];
      if (ch === " " || ch === "	" || ch === "\n" || ch === "\r") {
        i++;
        continue;
      }
      if (ch === "/" && i + 1 < len) {
        if (code[i + 1] === "/") {
          skipLineComment();
          continue;
        }
        if (code[i + 1] === "*") {
          skipBlockComment();
          continue;
        }
      }
      break;
    }
    return i > start;
  };
  const extractDestructuredNames = (close) => {
    let depth = 1;
    while (i < len && depth > 0) {
      skipWhitespace();
      if (i >= len) return;
      const ch = code[i];
      if (ch === close) {
        depth--;
        i++;
        continue;
      }
      if (ch === "{" || ch === "[") {
        const nestedClose = ch === "{" ? "}" : "]";
        i++;
        extractDestructuredNames(nestedClose);
        continue;
      }
      if (ch === "." && i + 2 < len && code[i + 1] === "." && code[i + 2] === ".") {
        i += 3;
        skipWhitespace();
        if (i < len && isIdentifierChar2(code[i])) {
          const name = readWord();
          if (name) names.push(name);
        }
        continue;
      }
      if (ch === ",") {
        i++;
        continue;
      }
      if (ch === "=") {
        i++;
        let eqDepth = 0;
        while (i < len) {
          const current = code[i];
          if (current === "'" || current === '"' || current === "`") {
            skipString(current);
            continue;
          }
          if (current === "(" || current === "[" || current === "{") {
            eqDepth++;
            i++;
            continue;
          }
          if (current === ")" || current === "]" || current === "}") {
            if (eqDepth > 0) {
              eqDepth--;
              i++;
              continue;
            }
            break;
          }
          if (current === "," && eqDepth === 0) {
            break;
          }
          i++;
        }
        continue;
      }
      if (isIdentifierChar2(ch)) {
        const word = readWord();
        skipWhitespace();
        if (i < len && code[i] === ":") {
          i++;
          skipWhitespace();
          if (i < len) {
            const current = code[i];
            if (current === "{" || current === "[") {
              const nestedClose = current === "{" ? "}" : "]";
              i++;
              extractDestructuredNames(nestedClose);
            } else if (isIdentifierChar2(current)) {
              const renamed = readWord();
              if (renamed) names.push(renamed);
            }
          }
        } else if (word) {
          names.push(word);
        }
        continue;
      }
      i++;
    }
  };
  const skipExpression = (group = false) => {
    let depth = 0;
    while (i < len) {
      const ch = code[i];
      if (ch === "'" || ch === '"' || ch === "`") {
        skipString(ch);
        continue;
      }
      if (ch === "/" && i + 1 < len) {
        if (code[i + 1] === "/") {
          skipLineComment();
          continue;
        }
        if (code[i + 1] === "*") {
          skipBlockComment();
          continue;
        }
      }
      if (ch === "(" || ch === "[" || ch === "{") {
        depth++;
        i++;
        continue;
      }
      if (ch === ")" || ch === "]" || ch === "}") {
        if (depth > 0) {
          depth--;
          i++;
          if (group && depth === 0) return false;
          continue;
        }
        return false;
      }
      if (ch === "," && depth === 0) {
        i++;
        return true;
      }
      if (ch === ";" && depth === 0) {
        i++;
        return false;
      }
      if (ch === "\n" && depth === 0) {
        const savedIndex = i;
        i++;
        skipWhitespace();
        if (i < len && code[i] === ",") {
          i++;
          return true;
        }
        i = savedIndex;
        return false;
      }
      i++;
    }
    return false;
  };
  const extractBindings = (hoisted) => {
    while (i < len) {
      skipWhitespace();
      const ch = code[i];
      const start = names.length;
      if (ch === "{" || ch === "[") {
        i++;
        extractDestructuredNames(ch === "{" ? "}" : "]");
      } else if (isIdentifierChar2(ch)) {
        names.push(readWord());
      } else {
        return;
      }
      const more = skipExpression();
      if (hoisted && varEnds) {
        for (let index = start; index < names.length; index++) {
          const name = names[index];
          if (!varEnds.has(name)) varEnds.set(name, i);
        }
      }
      if (!more) return;
    }
  };
  const isStatementBoundary = (pos) => {
    if (pos === 0) return true;
    let j = pos - 1;
    while (j >= 0) {
      const ch = code[j];
      if (ch === " " || ch === "	" || ch === "\r") {
        j--;
        continue;
      }
      return ch === "\n" || ch === ";" || ch === "{" || ch === "}";
    }
    return true;
  };
  while (i < len) {
    const ch = code[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      skipString(ch);
      continue;
    }
    if (ch === "/" && i + 1 < len) {
      if (code[i + 1] === "/") {
        skipLineComment();
        continue;
      }
      if (code[i + 1] === "*") {
        skipBlockComment();
        continue;
      }
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      skipExpression(true);
      continue;
    }
    if (ch === "}") {
      braceDepth--;
      i++;
      continue;
    }
    if (isIdentifierChar2(ch)) {
      const wordStart = i;
      const word = readWord();
      if (/^(if|else|while|for|do|switch|try|catch|finally)$/.test(word)) {
        skipWhitespace();
        if (code[i] === "(") {
          skipExpression(true);
          skipWhitespace();
        }
        if (code[i] === "{") {
          braceDepth++;
          i++;
        }
      } else if ((word === "var" || braceDepth === 0 && (word === "let" || word === "const")) && i < len && (code[i] === " " || code[i] === "	" || code[i] === "\n") && isStatementBoundary(wordStart)) {
        extractBindings(word === "var");
      }
      continue;
    }
    i++;
  }
  return [...new Set(names)];
}
function extractTopLevelDurableWriteTargets(code) {
  const names = new Set(extractTopLevelDeclaredNames(code));
  const sanitized = stripJsStringsAndComments(code);
  const len = sanitized.length;
  let i = 0;
  let braceDepth = 0;
  let parenDepth = 0;
  const skipWhitespace = (index) => {
    var _a;
    let current = index;
    while (current < len && /\s/.test((_a = sanitized[current]) != null ? _a : "")) {
      current++;
    }
    return current;
  };
  const previousNonWhitespaceIndex = (index) => {
    var _a;
    let current = index;
    while (current >= 0 && /\s/.test((_a = sanitized[current]) != null ? _a : "")) {
      current--;
    }
    return current;
  };
  const isAssignmentOperatorAt = (index) => {
    const threeChars = sanitized.slice(index, index + 3);
    const twoChars = sanitized.slice(index, index + 2);
    if (threeChars === "===" || twoChars === "==" || twoChars === "=>") {
      return false;
    }
    return sanitized[index] === "=" || [
      "+=",
      "-=",
      "*=",
      "/=",
      "%=",
      "&=",
      "|=",
      "^=",
      "&&=",
      "||=",
      "??=",
      "**=",
      "<<=",
      ">>=",
      ">>>="
    ].some((op) => sanitized.startsWith(op, index));
  };
  const readWord = (start) => {
    let nextIndex = start;
    while (nextIndex < len && isIdentifierChar(sanitized[nextIndex])) {
      nextIndex++;
    }
    return { word: sanitized.slice(start, nextIndex), nextIndex };
  };
  const addIfBareAssignment = (word, start, end) => {
    const prevIndex = previousNonWhitespaceIndex(start - 1);
    const prev = prevIndex >= 0 ? sanitized[prevIndex] : void 0;
    const nextIndex = skipWhitespace(end);
    const isMemberAccess = prev === "." || prev === "?";
    if (isMemberAccess) {
      return;
    }
    const hasPrefixUpdate = sanitized.slice(Math.max(0, start - 2), start) === "++" || sanitized.slice(Math.max(0, start - 2), start) === "--";
    const hasSuffixUpdate = sanitized.startsWith("++", nextIndex) || sanitized.startsWith("--", nextIndex);
    if (hasPrefixUpdate || hasSuffixUpdate || isAssignmentOperatorAt(nextIndex)) {
      names.add(word);
    }
  };
  const addIfGlobalAssignment = (start, end) => {
    const dotIndex = skipWhitespace(end);
    if (sanitized[dotIndex] !== ".") {
      return;
    }
    const nameStart = skipWhitespace(dotIndex + 1);
    if (!isIdentifierStart(sanitized[nameStart])) {
      return;
    }
    const { word: propertyName, nextIndex } = readWord(nameStart);
    const operatorIndex = skipWhitespace(nextIndex);
    const hasPrefixUpdate = sanitized.slice(Math.max(0, start - 2), start) === "++" || sanitized.slice(Math.max(0, start - 2), start) === "--";
    const hasSuffixUpdate = sanitized.startsWith("++", operatorIndex) || sanitized.startsWith("--", operatorIndex);
    if (propertyName && (hasPrefixUpdate || hasSuffixUpdate || isAssignmentOperatorAt(operatorIndex))) {
      names.add(propertyName);
    }
  };
  while (i < len) {
    const ch = sanitized[i];
    if (ch === "{") {
      braceDepth++;
      i++;
      continue;
    }
    if (ch === "}") {
      braceDepth--;
      i++;
      continue;
    }
    if (ch === "(") {
      parenDepth++;
      i++;
      continue;
    }
    if (ch === ")") {
      parenDepth--;
      i++;
      continue;
    }
    if (braceDepth === 0 && parenDepth === 0 && isIdentifierStart(ch)) {
      const start = i;
      const { word, nextIndex } = readWord(i);
      i = nextIndex;
      if (!word) {
        continue;
      }
      if (word === "globalThis") {
        addIfGlobalAssignment(start, nextIndex);
        continue;
      }
      addIfBareAssignment(word, start, nextIndex);
      continue;
    }
    i++;
  }
  return [...names];
}
const JS_KEYWORDS = /* @__PURE__ */ new Set([
  "var",
  "let",
  "const",
  "function",
  "return",
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "break",
  "continue",
  "try",
  "catch",
  "finally",
  "throw",
  "new",
  "delete",
  "typeof",
  "void",
  "in",
  "of",
  "instanceof",
  "this",
  "class",
  "extends",
  "super",
  "import",
  "export",
  "default",
  "from",
  "as",
  "async",
  "await",
  "yield",
  "true",
  "false",
  "null",
  "undefined",
  "console",
  "log"
]);
function extractReferencedIdentifiers(code) {
  const sanitized = stripJsStringsAndComments(code);
  const identRegex = /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\b/g;
  const ids = /* @__PURE__ */ new Set();
  let match = identRegex.exec(sanitized);
  while (match !== null) {
    if (match[1] && !JS_KEYWORDS.has(match[1])) {
      ids.add(match[1]);
    }
    match = identRegex.exec(sanitized);
  }
  return ids;
}
function extractReadIdentifiers(code) {
  var _a;
  const varEnds = /* @__PURE__ */ new Map();
  const declared = new Set(extractTopLevelDeclaredNames(code, varEnds));
  const source = stripJsStringsAndComments(code).replace(
    /(^|[;{},\n])\s*(?:(?:const|let|var)\s+|globalThis\.)?[a-zA-Z_$][\w$]*\s*=(?!=|>)/g,
    (target) => " ".repeat(target.length)
  );
  const reads = /* @__PURE__ */ new Set();
  const identifiers = /\b[a-zA-Z_$][\w$]*\b/g;
  for (let match = identifiers.exec(source); match; match = identifiers.exec(source)) {
    const name = match[0];
    if (JS_KEYWORDS.has(name)) continue;
    if (declared.has(name) && match.index >= ((_a = varEnds.get(name)) != null ? _a : 0)) continue;
    reads.add(name);
  }
  return reads;
}
function extractDirectQualifiedCallableUsages(code) {
  const sanitized = stripJsStringsAndComments(code);
  const usages = /* @__PURE__ */ new Set();
  const callPattern = /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\.([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(/g;
  let match = callPattern.exec(sanitized);
  while (match) {
    const namespace = match[1];
    const name = match[2];
    if (namespace && name) {
      usages.add(`${namespace}.${name}`);
    }
    match = callPattern.exec(sanitized);
  }
  return [...usages];
}
const truncateInspectText = (text, maxChars) =>
  text.length <= maxChars ? text : text.slice(0, maxChars - 3) + '...';
const previewInspectAtom = (value) => {
  if (value === null) {
    return 'null';
  }
  if (value === undefined) {
    return 'undefined';
  }
  const valueType = typeof value;
  if (typeof value === 'string') {
    return JSON.stringify(truncateInspectText(value, 40));
  }
  if (valueType === 'number' || valueType === 'boolean' || valueType === 'bigint') {
    return String(value);
  }
  if (valueType === 'symbol') {
    return String(value);
  }
  if (valueType === 'function') {
    const fnName = value.name && typeof value.name === 'string' ? value.name : '';
    return '[function ' + (fnName || 'anonymous') + ']';
  }
  if (Array.isArray(value)) {
    return '[array(' + value.length + ')]';
  }
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : String(value);
  }
  if (value instanceof Error) {
    return (value.name || 'Error') + ': ' + (value.message || '');
  }
  if (typeof Map !== 'undefined' && value instanceof Map) {
    return '[map(' + value.size + ')]';
  }
  if (typeof Set !== 'undefined' && value instanceof Set) {
    return '[set(' + value.size + ')]';
  }
  const ctorName =
    value && typeof value === 'object' && 'constructor' in value && value.constructor &&
    typeof value.constructor.name === 'string'
      ? value.constructor.name
      : '';
  return ctorName && ctorName !== 'Object' ? '[' + ctorName + ']' : '[object]';
};
const describeInspectType = (value) => {
  if (value === null) {
    return { type: 'null' };
  }
  if (Array.isArray(value)) {
    return { type: 'array', ctor: 'Array' };
  }
  if (typeof Map !== 'undefined' && value instanceof Map) {
    return { type: 'map', ctor: 'Map' };
  }
  if (typeof Set !== 'undefined' && value instanceof Set) {
    return { type: 'set', ctor: 'Set' };
  }
  if (value instanceof Date) {
    return { type: 'date', ctor: 'Date' };
  }
  if (value instanceof Error) {
    return {
      type: 'error',
      ctor: typeof value.name === 'string' && value.name.trim() ? value.name : 'Error',
    };
  }
  const valueType = typeof value;
  if (valueType !== 'object') {
    return { type: valueType };
  }
  const ctor =
    value && typeof value === 'object' && 'constructor' in value && value.constructor &&
    typeof value.constructor.name === 'string'
      ? value.constructor.name
      : undefined;
  return { type: 'object', ctor };
};
const describeInspectSize = (value, type) => {
  if (type === 'string') {
    return value.length + ' chars';
  }
  if (type === 'array') {
    return value.length + ' items';
  }
  if (type === 'map' || type === 'set') {
    return value.size + ' items';
  }
  if (type === 'object' && value && typeof value === 'object') {
    return Object.keys(value).length + ' keys';
  }
  return undefined;
};
const previewInspectValue = (value, type, ctor) => {
  if (type === 'array') {
    const items = value.slice(0, 3).map((item) => previewInspectAtom(item));
    return '[' + items.join(', ') + (value.length > 3 ? ', ...' : '') + ']';
  }
  if (type === 'map') {
    const items = Array.from(value.entries())
      .slice(0, 3)
      .map((pair) => previewInspectAtom(pair[0]) + ' => ' + previewInspectAtom(pair[1]));
    return 'Map(' + value.size + ') {' + items.join(', ') + (value.size > 3 ? ', ...' : '') + '}';
  }
  if (type === 'set') {
    const items = Array.from(value.values())
      .slice(0, 5)
      .map((item) => previewInspectAtom(item));
    return 'Set(' + value.size + ') {' + items.join(', ') + (value.size > 5 ? ', ...' : '') + '}';
  }
  if (type === 'date' || type === 'error' || type === 'function') {
    return previewInspectAtom(value);
  }
  if (type === 'object' && value && typeof value === 'object') {
    const keys = Object.keys(value);
    const shown = keys.slice(0, 4);
    const prefix = ctor && ctor !== 'Object' ? ctor + ' ' : '';
    return prefix + '{' + shown.join(', ') + (keys.length > shown.length ? ', ...' : '') + '}';
  }
  return previewInspectAtom(value);
};
const canCloneValue = (value, seen) => {
  const valueType = typeof value;
  if (valueType === 'function' || valueType === 'symbol') {
    return false;
  }
  if (value === null || valueType !== 'object') {
    return true;
  }
  if (seen.indexOf(value) >= 0) {
    return true;
  }
  seen.push(value);
  if (value instanceof Date || value instanceof RegExp || value instanceof Error) {
    return true;
  }
  if (typeof Map !== 'undefined' && value instanceof Map) {
    for (const pair of value.entries()) {
      if (!canCloneValue(pair[0], seen) || !canCloneValue(pair[1], seen)) return false;
    }
    return true;
  }
  if (typeof Set !== 'undefined' && value instanceof Set) {
    for (const item of value.values()) {
      if (!canCloneValue(item, seen)) return false;
    }
    return true;
  }
  for (const key of Object.keys(value)) {
    if (!canCloneValue(value[key], seen)) return false;
  }
  return true;
};
"use strict";
var AxObservationSupport = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
  var __async = (__this, __arguments, generator) => {
    return new Promise((resolve, reject) => {
      var fulfilled = (value) => {
        try {
          step(generator.next(value));
        } catch (e) {
          reject(e);
        }
      };
      var rejected = (value) => {
        try {
          step(generator.throw(value));
        } catch (e) {
          reject(e);
        }
      };
      var step = (x) => x.done ? resolve(x.value) : Promise.resolve(x.value).then(fulfilled, rejected);
      step((generator = generator.apply(__this, __arguments)).next());
    });
  };

  // src/ax/agent/agentInternal/turnObservations.ts
  var turnObservations_exports = {};
  __export(turnObservations_exports, {
    TurnObservations: () => TurnObservations
  });

  // src/ax/agent/truncate.ts
  var ARRAY_TRUNCATION_THRESHOLD = 10;
  var ARRAY_HEAD_ITEMS = 3;
  var ARRAY_TAIL_ITEMS = 2;
  var MAX_OBJECT_DEPTH = 3;
  var STACK_HEAD_FRAMES = 3;
  var STACK_TAIL_FRAMES = 1;
  function smartStringify(value, maxChars) {
    if (value === null || value === void 0) {
      return String(value);
    }
    if (isErrorLike(value)) {
      return stringifyErrorWithStack(value);
    }
    if (Array.isArray(value)) {
      return stringifyArray(value, maxChars);
    }
    if (typeof value === "object") {
      return depthLimitedStringify(value, MAX_OBJECT_DEPTH);
    }
    return JSON.stringify(value, null, 2);
  }
  function truncateStackTrace(stack) {
    const lines = stack.split("\n");
    const frameStart = lines.findIndex((l) => /^\s+at\s/.test(l));
    if (frameStart < 0) return stack;
    const preamble = lines.slice(0, frameStart);
    const frames = lines.slice(frameStart);
    const totalKeep = STACK_HEAD_FRAMES + STACK_TAIL_FRAMES;
    if (frames.length <= totalKeep) return stack;
    const head = frames.slice(0, STACK_HEAD_FRAMES);
    const tail = frames.slice(-STACK_TAIL_FRAMES);
    const hidden = frames.length - totalKeep;
    return [
      ...preamble,
      ...head,
      `    ... [${hidden} frames hidden]`,
      ...tail
    ].join("\n");
  }
  function isErrorLike(value) {
    if (!value || typeof value !== "object") return false;
    return "stack" in value && typeof value.stack === "string";
  }
  function stringifyErrorWithStack(err) {
    const stack = err.stack;
    if (!stack) {
      return JSON.stringify(err, null, 2);
    }
    return truncateStackTrace(stack);
  }
  function stringifyArray(arr, maxChars) {
    if (arr.length <= ARRAY_TRUNCATION_THRESHOLD) {
      return depthLimitedStringify(arr, MAX_OBJECT_DEPTH);
    }
    const perItemBudget = Math.max(
      80,
      Math.floor(maxChars / (ARRAY_HEAD_ITEMS + ARRAY_TAIL_ITEMS + 1))
    );
    const head = arr.slice(0, ARRAY_HEAD_ITEMS).map((item) => {
      const s = safeStringify(item);
      return s.length > perItemBudget ? `${s.slice(0, perItemBudget - 3)}...` : s;
    });
    const tail = arr.slice(-ARRAY_TAIL_ITEMS).map((item) => {
      const s = safeStringify(item);
      return s.length > perItemBudget ? `${s.slice(0, perItemBudget - 3)}...` : s;
    });
    const hidden = arr.length - ARRAY_HEAD_ITEMS - ARRAY_TAIL_ITEMS;
    return `[
  ${head.join(",\n  ")},
  ... [${hidden} hidden items],
  ${tail.join(",\n  ")}
]`;
  }
  function depthLimitedStringify(value, maxDepth) {
    const ancestors = /* @__PURE__ */ new WeakSet();
    const replacer = (depth) => {
      return (_key, val) => {
        if (val === null || typeof val !== "object") {
          return val;
        }
        if (ancestors.has(val)) {
          return "[Circular]";
        }
        if (depth >= maxDepth) {
          if (Array.isArray(val)) {
            return `[Array(${val.length})]`;
          }
          return "[Object]";
        }
        ancestors.add(val);
        try {
          if (Array.isArray(val)) {
            return val.map((item, i) => {
              const inner = replacer(depth + 1)(String(i), item);
              return inner;
            });
          }
          const result = {};
          for (const [k, v] of Object.entries(val)) {
            result[k] = replacer(depth + 1)(k, v);
          }
          return result;
        } finally {
          ancestors.delete(val);
        }
      };
    };
    try {
      const processed = replacer(0)("", value);
      return JSON.stringify(processed, null, 2);
    } catch (e) {
      return String(value);
    }
  }
  function safeStringify(value) {
    try {
      return JSON.stringify(value);
    } catch (e) {
      return String(value);
    }
  }
  function truncateText(text, maxChars) {
    if (text.length <= maxChars) {
      return text;
    }
    return `${text.slice(0, maxChars)}
...[truncated ${text.length - maxChars} chars]`;
  }
  function formatInterpreterOutput(result, maxRuntimeChars) {
    if (result === void 0) {
      return "(no output)";
    }
    if (typeof result === "string") {
      return truncateText(result || "(no output)", maxRuntimeChars);
    }
    try {
      return truncateText(
        smartStringify(result, maxRuntimeChars),
        maxRuntimeChars
      );
    } catch (e) {
      return truncateText(String(result), maxRuntimeChars);
    }
  }

  // src/ax/agent/agentInternal/turnObservations.ts
  function fitObservationText(text, budget) {
    if (budget <= 0) return "";
    if (text.length <= budget) return text;
    return budget <= 3 ? text.slice(0, budget) : `${text.slice(0, budget - 3)}...`;
  }
  var NOTICE_BREAK = "\n";
  function earlierCut(text) {
    const host = /\n\.\.\.\[truncated (\d+) chars\]$/.exec(text);
    if (host) {
      const head = text.slice(0, host.index);
      return { head, total: head.length + Number(host[1]), unit: "chars" };
    }
    const own = /\s\[truncated from (\d+) (chars|bytes)(?:; [^\]\n]*)?\]$/.exec(
      text
    );
    if (own) {
      return {
        head: text.slice(0, own.index),
        total: Number(own[1]),
        unit: own[2]
      };
    }
    return { head: text, total: text.length, unit: "chars" };
  }
  function fitPrintedOutput(text, budget, isError) {
    if (budget <= 0) return "";
    if (text.length <= budget) return text;
    const { head, total, unit } = earlierCut(text);
    const advice = isError ? "" : "; log a slice or fewer fields instead";
    const full = `${NOTICE_BREAK}[truncated from ${total} ${unit}${advice}]`;
    const notice = full.length < budget ? full : `${NOTICE_BREAK}[truncated]`;
    if (notice.length >= budget) return fitObservationText(text, budget);
    let end = budget - notice.length;
    const last = head.charCodeAt(end - 1);
    if (last >= 55296 && last <= 56319) end--;
    return `${head.slice(0, end)}${notice}`;
  }
  function allocatePreviewSpace(needs, budget) {
    const sorted = needs.map((need, index) => ({ need, index })).sort((a, b) => a.need - b.need);
    const allocations = new Array(needs.length);
    let remaining = Math.max(0, budget);
    for (const [position, { need, index }] of sorted.entries()) {
      const share = Math.floor(remaining / (sorted.length - position));
      allocations[index] = Math.min(need, share);
      remaining -= allocations[index];
    }
    return allocations;
  }
  function formatObservationValue(value, budget, prepared, preferCompact = false) {
    if (value === null || typeof value !== "object") {
      return fitObservationText(
        prepared != null ? prepared : formatInterpreterOutput(value, budget),
        budget
      );
    }
    const active = /* @__PURE__ */ new WeakSet();
    const scalar = (text, available) => {
      if (text.length <= available) return text;
      if (available < 3) return fitObservationText("\u2026", available);
      let value2;
      try {
        value2 = JSON.parse(text);
      } catch (e) {
        value2 = text;
      }
      if (typeof value2 !== "string") return '"\u2026"';
      let low = 0;
      let high = value2.length;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (JSON.stringify(`${value2.slice(0, middle)}\u2026`).length <= available)
          low = middle;
        else high = middle - 1;
      }
      return JSON.stringify(`${value2.slice(0, low)}\u2026`);
    };
    const compact = (value2) => {
      try {
        let size = 0;
        let root = true;
        return JSON.stringify(value2, function(key, item) {
          const converted = typeof item === "bigint" ? String(item) : item;
          const omitted = converted === void 0 || typeof converted === "function" || typeof converted === "symbol";
          if (omitted && !Array.isArray(this)) return converted;
          if (!root && !Array.isArray(this)) size += key.length + 3;
          root = false;
          size += typeof converted === "string" ? converted.length + 2 : converted !== null && typeof converted === "object" ? 2 : omitted || typeof converted === "number" && !Number.isFinite(converted) ? 4 : String(converted).length;
          if (size > budget) throw new Error("Preview sizing budget reached");
          return converted;
        });
      } catch (e) {
        return void 0;
      }
    };
    const visit = (current, available, depth) => {
      var _a;
      if (available <= 0) return "";
      if (current === null || typeof current !== "object")
        return scalar(
          (_a = compact(current)) != null ? _a : JSON.stringify(
            typeof current === "string" && current.length > available ? `${current.slice(0, available)}\u2026` : String(current)
          ),
          available
        );
      if (active.has(current)) return scalar('"[Circular]"', available);
      const full = compact(current);
      if (full !== void 0 && full.length <= available) {
        if (preferCompact) return full;
        const pretty = JSON.stringify(JSON.parse(full), null, 2);
        return pretty.length <= available ? pretty : full;
      }
      if (depth >= 6)
        return scalar(
          JSON.stringify(
            Array.isArray(current) ? `[Array(${current.length})]` : "[Object]"
          ),
          available
        );
      active.add(current);
      try {
        const array = Array.isArray(current);
        let fields;
        if (array) {
          const values = current.length <= 6 ? current : [
            ...current.slice(0, 3),
            `[${current.length - 5} more items]`,
            ...current.slice(-2)
          ];
          fields = values.map((item) => ["", item]);
        } else {
          const keys = Object.keys(current);
          const selected = keys.length <= 12 ? keys : [...keys.slice(0, 6), ...keys.slice(-5)];
          fields = selected.map((key) => [
            `${JSON.stringify(key)}:`,
            current[key]
          ]);
          if (selected.length < keys.length)
            fields.splice(6, 0, [
              '"\u2026":',
              `[${keys.length - selected.length} more fields]`
            ]);
        }
        const overhead = 2 + Math.max(0, fields.length - 1) + fields.reduce((sum, [key]) => sum + key.length, 0);
        const space = available - overhead;
        if (space < fields.length * 3)
          return scalar(
            JSON.stringify(
              array ? `[Array(${current.length})]` : "[Object: inspect saved value]"
            ),
            available
          );
        const needs = fields.map(
          ([, item]) => {
            var _a2, _b;
            return Math.max(3, (_b = (_a2 = compact(item)) == null ? void 0 : _a2.length) != null ? _b : space);
          }
        );
        const allocations = allocatePreviewSpace(needs, space);
        const rendered = fields.map(
          ([key, item], index) => `${key}${visit(item, allocations[index], depth + 1)}`
        ).join(",");
        return array ? `[${rendered}]` : `{${rendered}}`;
      } finally {
        active.delete(current);
      }
    };
    try {
      return visit(value, budget, 0);
    } catch (e) {
      return fitObservationText(
        prepared != null ? prepared : formatInterpreterOutput(value, budget),
        budget
      );
    }
  }
  var ObservationRequired = class extends Error {
    constructor() {
      super("Read the new observations before choosing another action.");
      this.name = "AxAgentObservationRequired";
    }
  };
  var TurnObservations = class {
    constructor() {
      __publicField(this, "generation", 0);
      __publicField(this, "results", []);
      __publicField(this, "discovery", false);
      __publicField(this, "blocked", false);
      __publicField(this, "blockedAction");
      __publicField(this, "pending", /* @__PURE__ */ new Map());
      __publicField(this, "blockedAttempts", 0);
      __publicField(this, "onRepeatedBlock");
      __publicField(this, "lastDispatch");
    }
    // Track dispatch separately from results. Data calls don't create an
    // observation, and the session can die before any result comes back.
    markDispatched(name) {
      this.lastDispatch = name;
    }
    getLastDispatch() {
      return this.lastDispatch;
    }
    captureGeneration() {
      return this.generation;
    }
    hasObservations() {
      return this.discovery || this.results.length > 0;
    }
    invalidate() {
      this.generation++;
      this.reset();
      const pending = [...this.pending.values()];
      this.pending.clear();
      for (const { finish } of pending) finish();
    }
    reset() {
      this.blockedAttempts = 0;
      this.lastDispatch = void 0;
      this.results = [];
      this.discovery = false;
      this.blocked = false;
      this.blockedAction = void 0;
    }
    wasBlocked() {
      return this.blocked;
    }
    assertCanAct(currentHandler, attemptedAction) {
      var _a, _b;
      if (this.discovery || this.results.length > 0 || [...this.pending.values()].some(({ name }) => name !== currentHandler)) {
        this.blocked = true;
        (_a = this.blockedAction) != null ? _a : this.blockedAction = attemptedAction;
        if (this.pending.size === 0 && ++this.blockedAttempts === 32)
          (_b = this.onRepeatedBlock) == null ? void 0 : _b.call(this);
        throw new ObservationRequired();
      }
    }
    recordResult(name, value, generation = this.generation) {
      if (generation !== this.generation) return;
      this.results.push({ name, value });
    }
    /** Keep inspection calls without await from being overtaken by another action. */
    beginCall(name) {
      let finish;
      const pending = new Promise((resolve) => {
        finish = resolve;
      });
      this.pending.set(pending, { name, finish });
      return () => {
        this.pending.delete(pending);
        finish();
      };
    }
    waitForPending(signal) {
      return __async(this, null, function* () {
        signal == null ? void 0 : signal.throwIfAborted();
        let onAbort;
        try {
          yield Promise.race([
            Promise.all(this.pending.keys()),
            new Promise((_resolve, reject) => {
              if (!signal) return;
              onAbort = () => {
                var _a;
                return reject((_a = signal.reason) != null ? _a : new Error("Aborted"));
              };
              signal.addEventListener("abort", onAbort, { once: true });
            })
          ]);
        } finally {
          if (signal && onAbort) signal.removeEventListener("abort", onAbort);
        }
      });
    }
    finishDiscovery(generation = this.generation) {
      if (generation !== this.generation) return;
      this.discovery = true;
      this.blocked = true;
      throw new ObservationRequired();
    }
    isPause(error) {
      return this.blocked && (error instanceof ObservationRequired || error instanceof Error && error.name === "AxAgentObservationRequired" || /^AxAgentObservationRequired(?::|\n|$)/.test(String(error)));
    }
    render(maxChars, output = "", isError = false, interrupted = false) {
      const limit = Math.max(0, Math.floor(maxChars));
      const fit = fitObservationText;
      if (!this.discovery && this.results.length === 0)
        return fitPrintedOutput(output, limit, isError);
      const resultTexts = this.results.map(
        ({ value }) => formatObservationValue(value, limit, void 0, this.results.length > 1)
      );
      const printed = output.trim();
      const matchesOutput = (texts) => texts.some((text) => text.trim() === printed) || texts.join("\n").trim() === printed;
      const duplicate = !isError && !!printed && (matchesOutput(resultTexts) || this.results.length > 1 && printed.includes("\n") && matchesOutput(
        this.results.map(
          ({ value }) => formatObservationValue(value, limit)
        )
      ));
      const additionalOutput = duplicate || output === "(no output)" ? "" : output;
      const outputReserve = additionalOutput ? Math.min(additionalOutput.length, Math.floor(limit / 3)) : 0;
      const observationBudget = Math.max(
        0,
        limit - outputReserve - (outputReserve > 0 ? 1 : 0)
      );
      const header = this.blocked && !this.discovery ? `[OBSERVATION] Execution paused${this.blockedAction ? ` before ${this.blockedAction}` : ""}. The blocked call and later statements did not execute. Read the results above, then continue from saved variables. Do not rerun the original block.` : "[OBSERVATION] Review completed results. Reuse assigned values; blocked calls did not run.";
      const discoveryNote = this.discovery ? "Discovery completed. Dependent tool calls did not execute. Read the new docs, skills, or memories and issue needed calls next turn." : "";
      const metadata = interrupted ? "" : [discoveryNote, header].filter(Boolean).join("\n");
      const entryBudget = Math.max(
        0,
        observationBudget - metadata.length - (this.results.length > 0 ? 1 : 0)
      );
      const allocations = allocatePreviewSpace(
        this.results.map(
          ({ name }, index) => name.length + 2 + resultTexts[index].length
        ),
        entryBudget - Math.max(0, this.results.length - 1)
      );
      const entries = this.results.map(({ name, value }, index) => {
        const perEntryBudget = allocations[index];
        const prefix = `${name}: `;
        const budget = Math.max(0, perEntryBudget - prefix.length);
        const prepared = resultTexts[index];
        const preview = prepared.length <= budget ? prepared : formatObservationValue(value, budget, prepared);
        return fit(prefix + preview, perEntryBudget);
      });
      const evidence = entryBudget > 0 ? entries.filter(Boolean).join("\n") : this.results.map(({ name }, index) => `${name}: ${resultTexts[index]}`).join("\n");
      const observationText = fit(
        [evidence, metadata].filter(Boolean).join("\n"),
        observationBudget
      );
      const remaining = Math.max(0, limit - observationText.length - 1);
      return [
        observationText,
        fitPrintedOutput(additionalOutput, remaining, isError)
      ].filter(Boolean).join("\n");
    }
  };
  return __toCommonJS(turnObservations_exports);
})();
let activeTurn;
const AsyncFunction = (async function () {}).constructor;
const rejectedPromises = new Map();
const NativePromise = Promise;
const nativeThen = NativePromise.prototype.then;

// A resolver retained in the session cannot wake continuations from a prior
// turn. Function values remain reusable when called by the next turn itself.
globalThis.Promise = new Proxy(NativePromise, {
  construct(target, args, newTarget) {
    const executor = args[0];
    const owner = activeTurn;
    if (!owner || typeof executor !== 'function') return Reflect.construct(target, args, newTarget);
    return Reflect.construct(target, [function (resolve, reject) {
      executor(
        value => { if (activeTurn === owner) resolve(value); },
        error => { if (activeTurn === owner) reject(error); }
      );
    }], newTarget);
  }
});
NativePromise.prototype.then = function (onFulfilled, onRejected) {
  const owner = activeTurn;
  const own = callback => typeof callback === 'function' && owner
    ? function (value) { if (activeTurn === owner) return callback(value); }
    : callback;
  return nativeThen.call(this, own(onFulfilled), own(onRejected));
};

// src/ax/agent/completion.ts: final/respond/askClarification (and the
// guideAgent protocol call) record the completion and then throw
// AxAgentProtocolCompletionSignal, so the first one reached ends the
// program. A completion recorded earlier in the turn also wins over a later
// error (runtimeExecutionHelpers.ts executeActorCode).
class AxAgentProtocolCompletionSignal extends Error {
  constructor(type) {
    super('AxAgent protocol completion: ' + type);
    this.name = 'AxAgentProtocolCompletionSignal';
    this.type = type;
  }
}
const TERMINAL_COMPLETIONS = new Set(['final', 'respond', 'askClarification', 'guide_agent']);
function isCompletionSignal(error) {
  return error instanceof AxAgentProtocolCompletionSignal;
}
function hasTerminalCompletion() {
  const completed = globalThis.__ax_completion;
  return !!completed && TERMINAL_COMPLETIONS.has(completed.type || completed.kind);
}
globalThis.__ax_completion_signal = function (value) {
  globalThis.__ax_completion = value;
  return new AxAgentProtocolCompletionSignal(value.type || value.kind);
};

globalThis.__ax_track_rejection = function (promise, reason, handled) {
  if (handled) rejectedPromises.delete(promise);
  else if (!isCompletionSignal(reason)) rejectedPromises.set(promise, reason);
};
globalThis.__ax_clear_rejections = function () { rejectedPromises.clear(); };
globalThis.__ax_detached_error = function () {
  const first = rejectedPromises.values().next();
  rejectedPromises.clear();
  if (first.done) return null;
  const reason = first.value;
  return String(reason);
};

globalThis.__ax_end_turn = function () {
  if (activeTurn) {
    activeTurn.finished = true;
    activeTurn.observations.invalidate();
  }
};

globalThis.__ax_before_action = function (name) {
  if (!activeTurn || activeTurn.finished) {
    throw new Error('Host calls require an active runtime execution');
  }
  activeTurn.observations.assertCanAct(undefined, name);
  if (!activeTurn.agentCallables.has(name)) activeTurn.callables.add(name);
};
globalThis.__ax_pause_discovery = function () {
  activeTurn.observations.finishDiscovery();
};
globalThis.__ax_complete_action = function (value) {
  const name = value.type || value.kind;
  __ax_before_action(name);
  if (TERMINAL_COMPLETIONS.has(name)) throw __ax_completion_signal(value);
  globalThis.__ax_completion = value;
  if (name === 'discover' || name === 'recall') __ax_pause_discovery();
  return value;
};
globalThis.__ax_pause_metadata = function () {
  if (!activeTurn || !activeTurn.observations.wasBlocked()) return null;
  return {
    callables: Array.from(activeTurn.callables),
    initializedBindings: Array.from(activeTurn.initialized),
  };
};
globalThis.__ax_host_arguments = function (name, args, positional) {
  if (!activeTurn.agentCallables.has(name)) return args;
  // Preserve positional calls including zero arguments or one array argument.
  if (positional && name !== 'batch') {
    const named = positional.length === 1 && args !== null &&
      typeof args === 'object' && !Array.isArray(args);
    if (!named) args = Array.from(positional);
  }
  return { __axAgentInvocation: true, args };
};
globalThis.__ax_host_result = function (name, outcome) {
  if (!activeTurn.agentCallables.has(name) || !outcome || outcome.__axAgentOutcome !== true) {
    return outcome;
  }
  if (outcome.discover) {
    activeTurn.callables.delete(name);
    activeTurn.callables.add('discover');
    globalThis.__ax_completion = { kind: 'discover', discover: outcome.discover };
    activeTurn.observations.finishDiscovery();
  }
  for (const callable of outcome.callables || (outcome.discover ? [] : [name])) {
    activeTurn.callables.add(callable);
  }
  for (const observation of outcome.observations || []) {
    activeTurn.observations.recordResult(observation.name, observation.value);
  }
  if (outcome.error !== undefined) throw new Error(outcome.error);
  return outcome.value;
};
globalThis.__ax_turn_output = function (stdout, isError) {
  if (!activeTurn || activeTurn.outputLimit === undefined) return stdout;
  return activeTurn.observations.render(activeTurn.outputLimit, stdout, isError);
};
globalThis.__ax_finish_payload = function (payload, logs) {
  const completed = globalThis.__ax_completion;
  const result = completed && completed.kind === 'discover' && !(payload && payload.is_error)
    ? completed
    : payload === undefined ? { kind: 'result', result: null } : payload;
  const pause = __ax_pause_metadata();
  if (pause) result.pause = pause;
  if (activeTurn && activeTurn.agentCallables.size) {
    result.recordedCallNames = Array.from(activeTurn.callables)
      .filter(name => activeTurn.agentCallables.has(name));
  }
  const failed = result.is_error === true;
  if (!failed && logs && logs.length) result.logs = logs;
  const printed = (result.logs || []).join('\n');
  const output = __ax_turn_output(printed, failed);
  if (output !== printed) {
    result.output = output;
    if (!output) delete result.logs;
  }
  return result;
};
globalThis.__ax_run_turn = async function (source, options) {
  const settings = options || {};
  const turn = {
    callables: new Set(),
    initialized: new Set(),
    observations: new AxObservationSupport.TurnObservations(),
    agentCallables: new Set(settings.agentCallables || []),
    outputLimit: typeof settings.observationChars === 'number' ? settings.observationChars : undefined,
    finished: false,
  };
  if (activeTurn) activeTurn.observations.invalidate();
  activeTurn = turn;
  const declared = extractTopLevelDeclaredNames(source)
    .filter(function (name) { return !name.startsWith('__ax_'); });
  const globalWrites = extractTopLevelDurableWriteTargets(source)
    .filter(function (name) {
      return !name.startsWith('__ax_') && !declared.includes(name);
    });
  const previousGlobals = new Map(globalWrites.map(function (name) {
    return [name, Object.getOwnPropertyDescriptor(globalThis, name)];
  }));
  let persist = '__axSaveTurn';
  while (source.includes(persist)) persist += '_';
  const writes = declared.map(function (name) {
    return 'try { ' + persist + '(' + JSON.stringify(name) + ', ' +
      name + '); } catch (_) {}';
  }).join('\n');
  const body = 'with (globalThis) { let ' + persist + '_save; try { ' + persist +
    '_save = () => { ' + writes + ' };\n' + source +
    '\n} finally { ' + persist + '(); ' + persist + '_save(); } }';
  const save = function (name, value) {
    if (name === undefined) {
      turn.finished = true;
    } else if (value !== undefined && declared.includes(name)) {
      globalThis[name] = value;
      turn.initialized.add(name);
    }
  };
  try {
    return await new AsyncFunction(persist, body)(save);
  } catch (error) {
    if (turn.observations.isPause(error)) return undefined;
    if (isCompletionSignal(error) || hasTerminalCompletion()) return undefined;
    throw error;
  } finally {
    turn.finished = true;
    for (const name of globalWrites) {
      const after = Object.getOwnPropertyDescriptor(globalThis, name);
      const before = previousGlobals.get(name);
      if (after && 'value' in after && (!before || !Object.is(before.value, after.value))) {
        turn.initialized.add(name);
      }
    }
  }
};
globalThis.__ax_analyze_code = function (code) {
  const text = typeof code === 'string' ? code : '';
  return JSON.stringify({
    producedVars: extractTopLevelDurableWriteTargets(text),
    readVars: [...extractReadIdentifiers(text)],
    callables: extractDirectQualifiedCallableUsages(text),
  });
};
// src/ax/agent/agentInternal/sharedSession.ts buildDistillerFinalWrapperCode:
// in the distiller phase, final(task, evidence) with an evidence object
// keeps it as the distilledContext global, which the executor inherits with
// the session. The runtime calls this after installing its final primitive;
// a merge patch (the executor phase) sets __ax_phase to 'executor'.
globalThis.__ax_install_final_evidence = function () {
  const hostFinal = globalThis.final;
  if (typeof hostFinal !== 'function' || hostFinal.__ax_final_evidence === true) {
    return;
  }
  const wrapped = function () {
    // Keep the evidence before calling final: final throws the completion
    // signal, so nothing after the call runs (as in buildDistillerFinalWrapperCode).
    const context = arguments[1];
    if (
      globalThis.__ax_phase !== 'executor' &&
      arguments.length === 2 &&
      context !== null &&
      typeof context === 'object' &&
      !Array.isArray(context)
    ) {
      globalThis.distilledContext = context;
    }
    return hostFinal.apply(this, arguments);
  };
  wrapped.__ax_final_evidence = true;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'final') || {};
  try {
    if (descriptor.configurable === false) {
      globalThis.final = wrapped;
    } else {
      Object.defineProperty(globalThis, 'final', {
        value: wrapped,
        writable: descriptor.writable !== false,
        enumerable: descriptor.enumerable === true,
        configurable: true,
      });
    }
  } catch (_error) {
    // A final the runtime cannot replace keeps its behavior.
  }
};
globalThis.__ax_inspect_entries = function (skipNames) {
  const skip = new Set(Array.isArray(skipNames) ? skipNames : []);
  const scope = globalThis;
  const entries = Object.getOwnPropertyNames(scope)
    .filter((name) => !skip.has(name) && !name.startsWith('_'))
    .sort()
    .map((name) => {
      try {
        const descriptor = Object.getOwnPropertyDescriptor(scope, name);
        if (!descriptor) {
          return undefined;
        }
        if ('get' in descriptor && typeof descriptor.get === 'function' && !('value' in descriptor)) {
          return { name, type: 'accessor', preview: '[getter omitted]', restorable: false };
        }
        const value = 'value' in descriptor ? descriptor.value : scope[name];
        const meta = describeInspectType(value);
        const size = describeInspectSize(value, meta.type);
        const preview = previewInspectValue(value, meta.type, meta.ctor);
        const entry = { name, type: meta.type };
        if (meta.ctor) entry.ctor = meta.ctor;
        if (size) entry.size = size;
        if (preview) entry.preview = truncateInspectText(preview, 96);
        entry.restorable = canCloneValue(value, []);
        return entry;
      } catch (_error) {
        return { name, type: 'unknown', preview: '[unavailable]', restorable: false };
      }
    })
    .filter((entry) => entry !== undefined);
  return JSON.stringify(entries);
};
})();

// Shared by the embedded JavaScript runtimes. Core owns tool result policy
// and the pending observation. The runtime owns the code boundary and REPL
// bindings, including when generated code catches a pause.
const __ax_discovery_pause = Object.freeze(new Error("Discovery needs a new model turn."));
let __ax_discovery_paused = false;
let __ax_observation_callback = null;

function __ax_reset_observation_turn(guard) {
  __ax_discovery_paused = false;
  __ax_observation_callback = guard;
}

function __ax_before_observation_action(action) {
  if (__ax_discovery_paused) throw __ax_discovery_pause;
  if (__ax_observation_callback) __ax_observation_callback({ action });
}

function __ax_pause_after_discovery(payload) {
  if (__ax_observation_callback && (payload.kind === "discover" || payload.kind === "recall")) {
    __ax_discovery_paused = true;
    throw __ax_discovery_pause;
  }
}

function __ax_persist_actor_body(code, suffix, observationBoundaries) {
  if (!observationBoundaries || !suffix) return code + "\n" + suffix;
  // Capture lexical bindings from inside the try block. The existing suffix
  // skips bindings that were never initialized because the actor paused.
  let persist = "__ax_persist_turn";
  while (code.includes(persist)) persist += "_";
  return "let " + persist + "; try { " + persist + " = () => { " + suffix +
    " };\n" + code + "\n} finally { " + persist + "(); }";
}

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
