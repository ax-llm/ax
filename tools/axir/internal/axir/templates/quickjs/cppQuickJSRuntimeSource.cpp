#include "axllm/runtime/quickjs/quickjs_runtime.hpp"

#include <chrono>
#include <cstring>
#include <vector>

namespace axllm::runtime::quickjs {

static std::vector<std::pair<std::string, Value>> value_entries(Value value) {
  std::vector<std::pair<std::string, Value>> out;
  for (const auto& key_value : Core::iter(Core::map_keys(value))) {
    std::string key = display(key_value);
    out.push_back({key, Core::get(value, key)});
  }
  return out;
}

static bool contains_name(Value values, const std::string& name) {
  for (const auto& item : Core::iter(values)) {
    if (display(item) == name) return true;
  }
  return false;
}

static bool is_host_callable(Value value) {
  return value.is_object() && Core::truthy(Core::get(value, "__ax_host_callable", Value(false)));
}

static int int_option(Value options, const std::string& key, int fallback) {
  Value value = Core::get(options, key);
  if (value.is_null()) return fallback;
  try {
    int parsed = static_cast<int>(std::stod(display(value)));
    return parsed < 1 ? 1 : parsed;
  } catch (...) {
    return fallback;
  }
}

static Value default_runtime_policy(Value overrides = Value::object()) {
  Value policy = object({
      {"allowFilesystem", false},
      {"allowNetwork", false},
      {"allowProcess", false},
      {"allowNativeHostAccess", false},
      {"maxSnapshotBytes", 262144},
      {"memoryLimitBytes", 32 * 1024 * 1024},
      {"timeoutMs", 5000},
  });
  for (const auto& entry : value_entries(overrides)) {
    Core::set(policy, entry.first, entry.second);
  }
  return policy;
}

static Value merge_runtime_policy(Value base, Value options) {
  Value policy = default_runtime_policy(std::move(base));
  Value overrides = Core::get(options, "runtimePolicy", Value::object());
  for (const auto& entry : value_entries(overrides)) {
    Core::set(policy, entry.first, entry.second);
  }
  return policy;
}

static const char* bootstrap_source = R"JS(
{{AX_HOST_NAMESPACES_RAW}}
{{AX_RUNTIME_SUPPORT_RAW}}
const __ax_builtin_reserved = [
  "Object", "Function", "Array", "Number", "parseFloat", "parseInt", "Infinity", "NaN",
  "undefined", "Boolean", "String", "Symbol", "Date", "Promise", "RegExp", "Error",
  "AggregateError", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError",
  "URIError", "globalThis", "JSON", "Math", "Reflect", "Proxy", "eval", "isFinite",
  "isNaN", "decodeURI", "decodeURIComponent", "encodeURI", "encodeURIComponent",
  "console", "final", "respond", "askClarification", "discover", "recall", "used", "reportSuccess",
  "reportFailure", "guideAgent"
];
// Persistence: top-level const/let/var declared this turn are block-scoped to the async
// wrapper and would vanish next turn, but the RLM prompt promises a long-running REPL.
// Extract the declared names so they can be assigned onto globalThis (which persists),
// mirroring the TS runtime. Fail-open.
function __ax_has_name(values, name) {
  if (!Array.isArray(values)) return false;
  for (let i = 0; i < values.length; i++) {
    if (values[i] === name) return true;
  }
  return false;
}
// Capture console output so the actor's debug logging surfaces as `logs` instead of
// throwing ReferenceError (which would waste an actor step). Mirrors the TS/Python runtimes.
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
// The engine's own globals (Atomics, Map, the bootstrap functions, ...) are
// not user bindings: the snapshot leaves them out, a replacing patch keeps
// them, and a restored snapshot cannot overwrite them.
globalThis.__ax_engine_globals = Object.getOwnPropertyNames(globalThis);
)JS";

struct QuickJsTurnLimits {
  std::chrono::steady_clock::time_point deadline;
  Value control;
  bool pre_aborted;

  bool aborted() const { return pre_aborted || Core::truthy(Core::run_control_aborted(control)); }
  bool expired() const { return std::chrono::steady_clock::now() >= deadline; }
};

static int quickjs_interrupt_handler(JSRuntime*, void* opaque) {
  auto* limits = static_cast<QuickJsTurnLimits*>(opaque);
  return limits && (limits->expired() || limits->aborted());
}

static JSValue quickjs_host_call(JSContext* context, JSValueConst, int argc, JSValueConst* argv) {
  auto* session = static_cast<QuickJsCodeSession*>(JS_GetContextOpaque(context));
  if (session == nullptr || argc < 2) return JS_NewString(context, "{\"ok\":false,\"category\":\"runtime\",\"error\":\"invalid QuickJS host call\"}");
  const char* raw_name = JS_ToCString(context, argv[0]);
  const char* raw_params = JS_ToCString(context, argv[1]);
  std::string name = raw_name ? raw_name : "";
  std::string params = raw_params ? raw_params : "null";
  JS_FreeCString(context, raw_name);
  JS_FreeCString(context, raw_params);
  std::string out = session->call_host_json(name, params);
  return JS_NewString(context, out.c_str());
}

QuickJsCodeSession::QuickJsCodeSession(Value globals, Value options, Value runtime_policy, std::map<std::string, HostCallable> host_callables)
    : runtime_(JS_NewRuntime()), context_(nullptr), reserved_(Core::get(options, "reservedNames", Value::array())), runtime_policy_(merge_runtime_policy(std::move(runtime_policy), options)), host_callables_(std::move(host_callables)) {
  if (!runtime_) throw AxError("runtime", "failed to create QuickJS runtime");
  JS_SetMemoryLimit(runtime_, static_cast<size_t>(int_option(runtime_policy_, "memoryLimitBytes", 32 * 1024 * 1024)));
  context_ = JS_NewContext(runtime_);
  if (!context_) throw AxError("runtime", "failed to create QuickJS context");
  JS_SetContextOpaque(context_, this);
  JSValue global = JS_GetGlobalObject(context_);
  JS_SetPropertyStr(context_, global, "__ax_host_call", JS_NewCFunction(context_, quickjs_host_call, "__ax_host_call", 2));
  JS_FreeValue(context_, global);
  JS_FreeValue(context_, JS_Eval(context_, bootstrap_source, std::strlen(bootstrap_source), "<ax-bootstrap>", JS_EVAL_TYPE_GLOBAL));
  engine_globals_ = eval_json("JSON.stringify(globalThis.__ax_engine_globals)");
  set_global("__ax_session_reserved", reserved_);
  for (const auto& entry : value_entries(globals)) {
    if (is_host_callable(entry.second) && !contains_name(reserved_, entry.first)) Core::append(reserved_, entry.first);
    set_global(entry.first, entry.second);
  }
  for (const auto& entry : host_callables_) {
    if (!contains_name(reserved_, entry.first)) Core::append(reserved_, entry.first);
    set_global(entry.first, object({{"__ax_host_callable", true}, {"native", true}}));
  }
  set_global("__ax_session_reserved", reserved_);
  JS_FreeValue(context_, JS_Eval(context_, "__ax_install_host_callables()", std::strlen("__ax_install_host_callables()"), "<ax-host-callables>", JS_EVAL_TYPE_GLOBAL));
  baseline_ = eval_json("JSON.stringify(Object.getOwnPropertyNames(globalThis))");
}

QuickJsCodeSession::~QuickJsCodeSession() {
  if (context_) JS_FreeContext(context_);
  if (runtime_) JS_FreeRuntime(runtime_);
}

Value QuickJsCodeSession::execute(Value code, Value options) {
  if (closed_) return RuntimeEnvelope::session_closed("session closed");
  std::string source = display(code);
  // TS's analysis of the turn's code: the top-level variables it writes and
  // reads, and its qualified calls.
  Value analysis;
  {
    JSValue global = JS_GetGlobalObject(context_);
    JS_SetPropertyStr(context_, global, "__ax_code", JS_NewStringLen(context_, source.c_str(), source.size()));
    JS_FreeValue(context_, global);
    try {
      analysis = eval_json("__ax_analyze_code(globalThis.__ax_code || '')");
    } catch (...) {
      analysis = Value();
    }
  }
  Value out = execute_turn(source, options);
  if (out.is_object() && analysis.is_object()) Core::set(out, "analysis", analysis);
  return out;
}

Value QuickJsCodeSession::execute_turn(const std::string& source, Value options) {
  int timeout_ms = int_option(options, "timeoutMs", int_option(runtime_policy_, "timeoutMs", 5000));
  QuickJsTurnLimits limits{std::chrono::steady_clock::now() + std::chrono::milliseconds(timeout_ms),
                           Core::get(options, "control", Value()),
                           Core::truthy(Core::get(options, "abort", Value(false)))};
  const auto aborted = [] { return RuntimeEnvelope::error("QuickJS execution aborted", "aborted"); };
  if (limits.aborted()) return aborted();
  turn_deadline_ms_ = std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::system_clock::now().time_since_epoch()).count() + timeout_ms;
  struct ResetDeadline {
    std::int64_t& deadline;
    ~ResetDeadline() { deadline = 0; }
  } reset_deadline{turn_deadline_ms_};
  JS_SetInterruptHandler(runtime_, quickjs_interrupt_handler, &limits);
  struct ResetInterrupt {
    JSRuntime* runtime;
    ~ResetInterrupt() { JS_SetInterruptHandler(runtime, nullptr, nullptr); }
  } reset_interrupt{runtime_};
  if (JS_IsJobPending(runtime_)) {
    static constexpr char end_turn[] = "__ax_end_turn()";
    JS_FreeValue(context_, JS_Eval(context_, end_turn, sizeof(end_turn) - 1, "<ax-end-turn>", JS_EVAL_TYPE_GLOBAL));
    JSContext* pending_ctx = nullptr;
    while (!limits.expired() && !limits.aborted() && JS_ExecutePendingJob(runtime_, &pending_ctx) > 0) {}
    if (limits.aborted()) return aborted();
    if (JS_IsJobPending(runtime_) || limits.expired()) {
      return RuntimeEnvelope::timeout("QuickJS execution timed out");
    }
  }
  static const char kBeforeExecute[] =
      "globalThis.__ax_completion = undefined; globalThis.__ax_error = undefined; globalThis.__ax_error_category = undefined; globalThis.__ax_logs = []; __ax_clear_rejections(); __ax_install_host_callables(); __ax_install_final_evidence();";
  JS_FreeValue(context_, JS_Eval(context_, kBeforeExecute, std::strlen(kBeforeExecute), "<ax-before-execute>", JS_EVAL_TYPE_GLOBAL));
  JS_SetHostPromiseRejectionTracker(runtime_, [](JSContext* ctx, JSValueConst promise, JSValueConst reason, JS_BOOL handled, void*) {
    JSValue global = JS_GetGlobalObject(ctx);
    JSValue track = JS_GetPropertyStr(ctx, global, "__ax_track_rejection");
    JSValueConst args[] = {promise, reason, JS_NewBool(ctx, handled)};
    JS_FreeValue(ctx, JS_Call(ctx, track, JS_UNDEFINED, 3, args));
    JS_FreeValue(ctx, track);
    JS_FreeValue(ctx, global);
  }, nullptr);
  // RLM actor code uses top-level await (`await final(...)`), illegal in a plain script eval.
  // Pass the code in via a global string (avoids host-side JS escaping) and run it through the
  // AsyncFunction constructor so await is legal; then drain the job queue so awaited
  // continuations and the synchronous host primitives that set __ax_completion run.
  {
    JSValue global = JS_GetGlobalObject(context_);
    JS_SetPropertyStr(context_, global, "__ax_code", JS_NewStringLen(context_, source.c_str(), source.size()));
    JS_FreeValue(context_, global);
  }
  Value settings = Value::object();
  Core::set(settings, "agentCallables", Core::get(options, "agentCallables", Value::array()));
  Core::set(settings, "observationChars", Core::get(options, "observationChars", Value()));
  set_global("__ax_turn_options", settings);
  static const char kRunActor[] =
      "__ax_run_turn(globalThis.__ax_code || '', globalThis.__ax_turn_options)"
      ".then(function(){}, function(e){ globalThis.__ax_error_category = String((e && (e.error_category || e.category)) || 'runtime'); globalThis.__ax_error = String((e && e.message) ? ((e.name ? e.name + ': ' : '') + e.message + (e.stack ? (' ' + e.stack) : '')) : ((e && e.stack) ? e.stack : e)); });";
  JSValue result = JS_Eval(context_, kRunActor, std::strlen(kRunActor), "<actor>", JS_EVAL_TYPE_GLOBAL);
  if (JS_IsException(result)) {
    JSValue exception = JS_GetException(context_);
    const char* text = JS_ToCString(context_, exception);
    std::string message = text ? text : "QuickJS exception";
    JS_FreeCString(context_, text);
    JS_FreeValue(context_, exception);
    if (limits.aborted()) return aborted();
    if (limits.expired() || message.find("interrupted") != std::string::npos) {
      return RuntimeEnvelope::timeout("QuickJS execution timed out");
    }
    return RuntimeEnvelope::error(message, "runtime");
  }
  JS_FreeValue(context_, result);
  {
    JSContext* pending_ctx = nullptr;
    while (!limits.expired() && !limits.aborted() && JS_ExecutePendingJob(runtime_, &pending_ctx) > 0) {
    }
  }
  if (limits.aborted()) return aborted();
  if (limits.expired()) {
    return RuntimeEnvelope::timeout("QuickJS execution timed out");
  }
  JSValue actor_error = JS_Eval(context_, "globalThis.__ax_error === undefined ? null : globalThis.__ax_error", std::strlen("globalThis.__ax_error === undefined ? null : globalThis.__ax_error"), "<ax-error>", JS_EVAL_TYPE_GLOBAL);
  if (!JS_IsNull(actor_error) && !JS_IsUndefined(actor_error)) {
    const char* etext = JS_ToCString(context_, actor_error);
    std::string emsg = etext ? etext : "QuickJS actor error";
    JSValue actor_category = JS_Eval(context_, "globalThis.__ax_error_category === undefined ? 'runtime' : globalThis.__ax_error_category", std::strlen("globalThis.__ax_error_category === undefined ? 'runtime' : globalThis.__ax_error_category"), "<ax-error-category>", JS_EVAL_TYPE_GLOBAL);
    const char* ctext = JS_ToCString(context_, actor_category);
    std::string category = ctext ? ctext : "runtime";
    JS_FreeCString(context_, etext);
    JS_FreeCString(context_, ctext);
    JS_FreeValue(context_, actor_category);
    JS_FreeValue(context_, actor_error);
    if (limits.aborted()) return aborted();
    if (limits.expired() || emsg.find("interrupted") != std::string::npos) {
      return RuntimeEnvelope::timeout("QuickJS execution timed out");
    }
    return RuntimeEnvelope::error(emsg, category.empty() ? "runtime" : category);
  }
  JS_FreeValue(context_, actor_error);
  Value detached_error = eval_json("JSON.stringify(__ax_detached_error())");
  if (detached_error.is_string()) {
    return RuntimeEnvelope::error(display(detached_error), "runtime");
  }
  static constexpr char kCompletion[] = "__ax_finish_payload(globalThis.__ax_completion, globalThis.__ax_logs)";
  result = JS_Eval(context_, kCompletion, sizeof(kCompletion) - 1, "<ax-completion>", JS_EVAL_TYPE_GLOBAL);
  JSValue json = JS_JSONStringify(context_, result, JS_UNDEFINED, JS_UNDEFINED);
  const char* text = JS_ToCString(context_, json);
  std::string json_text = text ? text : "";
  JS_FreeCString(context_, text);
  JS_FreeValue(context_, json);
  JS_FreeValue(context_, result);
  if (json_text.empty() || json_text == "undefined") {
    return RuntimeEnvelope::error("QuickJS actor code did not return a JSON-compatible value", "runtime");
  }
  Value payload;
  try {
    payload = parse_json(json_text);
  } catch (const std::exception& error) {
    return RuntimeEnvelope::error(std::string("malformed QuickJS actor output: ") + error.what(), "runtime");
  }
  return payload;
}

Value QuickJsCodeSession::inspect(Value) { return eval_json("__ax_snapshot_json()"); }

Value QuickJsCodeSession::snapshot_globals(Value) {
  Value bindings = inspect(Value::object());
  int max_bytes = int_option(runtime_policy_, "maxSnapshotBytes", 262144);
  if (static_cast<int>(stringify(bindings).size()) > max_bytes) {
    Value trimmed = Value::object();
    for (const auto& entry : value_entries(bindings)) {
      Core::set(trimmed, entry.first, entry.second);
      if (static_cast<int>(stringify(trimmed).size()) > max_bytes) {
        Core::set(trimmed, entry.first, Value());
        Core::set(trimmed, "__ax_snapshot_truncated", true);
        bindings = trimmed;
        break;
      }
    }
  }
  return object({{"version", 1}, {"entries", inspect_entries()}, {"bindings", bindings}, {"globals", bindings}});
}

// TS's AxJSRuntime snapshot entries of the user globals.
Value QuickJsCodeSession::inspect_entries() {
  Value skip = Value::array();
  for (const auto& name : Core::iter(baseline_)) Core::append(skip, name);
  for (const auto& name : Core::iter(reserved_)) Core::append(skip, name);
  try {
    Value entries = eval_json("__ax_inspect_entries(" + stringify(skip) + ")");
    return entries.is_array() ? entries : Value::array();
  } catch (...) {
    return Value::array();
  }
}

Value QuickJsCodeSession::patch_globals(Value snapshot, Value) {
  // A merge patch (the agent's own globals for the executor, as TS's
  // patchGlobals) keeps the session's variables and updates its reserved
  // values; any other patch replaces the user globals.
  bool merge = Core::truthy(Core::get(snapshot, "merge", Value(false)));
  Value bindings = Core::get(snapshot, "bindings", snapshot);
  if (merge) {
    // The executor phase: the distiller's final no longer keeps evidence.
    static const char kExecutorPhase[] = "globalThis.__ax_phase = 'executor';";
    JS_FreeValue(context_, JS_Eval(context_, kExecutorPhase, std::strlen(kExecutorPhase), "<ax-phase>", JS_EVAL_TYPE_GLOBAL));
  } else {
    JS_FreeValue(context_, JS_Eval(context_, "__ax_clear_user_globals()", std::strlen("__ax_clear_user_globals()"), "<ax-clear>", JS_EVAL_TYPE_GLOBAL));
  }
  for (const auto& entry : value_entries(bindings)) {
    if (entry.first.rfind("__ax_", 0) == 0 || is_host_callable(entry.second)) continue;
    if (contains_name(reserved_, entry.first) && !merge) continue;
    // A snapshot saved before the engine's globals were left out (24.x
    // listed Atomics as a binding) must not overwrite them.
    if (contains_name(engine_globals_, entry.first)) continue;
    set_global(entry.first, entry.second);
  }
  return snapshot_globals(Value::object());
}

Value QuickJsCodeSession::close() {
  closed_ = true;
  return object({{"closed", true}});
}

std::string QuickJsCodeSession::call_host_json(const std::string& name, const std::string& params_json) {
  auto it = host_callables_.find(name);
  if (it == host_callables_.end()) {
    return stringify(object({{"ok", false}, {"category", "runtime"}, {"error", "unknown QuickJS host callable: " + name}}));
  }
  try {
    const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
    if (turn_deadline_ms_ == 0) throw AxError("runtime", "Host calls require an active runtime execution");
    if (now >= turn_deadline_ms_) throw AxError("timeout", "QuickJS execution timed out");
    Value params = params_json.empty() ? Value() : parse_json(params_json);
    if (Core::truthy(Core::get(params, "__axAgentInvocation", false))) {
      Core::set(params, "__axTurnDeadlineMs", static_cast<double>(turn_deadline_ms_));
    }
    return stringify(object({{"ok", true}, {"result", it->second(params)}}));
  } catch (const AxError& error) {
    return stringify(object({{"ok", false}, {"category", error.category.empty() ? "runtime" : error.category}, {"error", std::string(error.what())}}));
  } catch (const std::exception& error) {
    return stringify(object({{"ok", false}, {"category", "runtime"}, {"error", std::string(error.what())}}));
  }
}

Value QuickJsCodeSession::eval_json(const std::string& source) {
  JSValue result = JS_Eval(context_, source.c_str(), source.size(), "<ax-inspect>", JS_EVAL_TYPE_GLOBAL);
  const char* text = JS_ToCString(context_, result);
  Value out = text ? parse_json(text) : Value::object();
  JS_FreeCString(context_, text);
  JS_FreeValue(context_, result);
  return out;
}

void QuickJsCodeSession::set_global(const std::string& name, const Value& value) {
  std::string source = "globalThis[" + stringify(Value(name)) + "] = JSON.parse(" + stringify(stringify(value)) + ");";
  JS_FreeValue(context_, JS_Eval(context_, source.c_str(), source.size(), "<ax-set-global>", JS_EVAL_TYPE_GLOBAL));
}

// TypeScript's AxJSRuntime.getUsageInstructions() in its default stdout mode.
std::string QuickJsCodeRuntime::usage_instructions() const {
  return "- Don't wrap async code in (async()=>{ ... })() \xe2\x80\x94 the runtime automatically handles async execution.\n"
         "- State is session-scoped: all top-level declarations (`var`, `let`, `const`) persist across calls.\n"
         "- Bare assignment (e.g. `x = 1`) also persists via `globalThis`.\n"
         "- Use `console.log(...)` output is captured as the execution result so use it to inspect intermediate values between steps instead of `return`.";
}

QuickJsCodeRuntime::QuickJsCodeRuntime(Value runtime_policy) : runtime_policy_(default_runtime_policy(std::move(runtime_policy))) {}

QuickJsCodeRuntime& QuickJsCodeRuntime::register_callable(std::string name, HostCallable handler) {
  if (name.empty()) throw AxError("runtime", "QuickJS host callable name is required");
  if (!handler) throw AxError("runtime", "QuickJS host callable handler is required");
  host_callables_[std::move(name)] = std::move(handler);
  return *this;
}

// Implements the package-neutral AxCodeRuntime seam (used by the agent wrapper
// to wire llmQuery); HostCallable is the same std::function<Value(Value)> type.
void QuickJsCodeRuntime::register_host_callable(std::string name, std::function<Value(Value)> callable) {
  if (!callable) return;
  register_callable(std::move(name), std::move(callable));
}

AxCodeSession* QuickJsCodeRuntime::create_session(Value globals, Value options) {
  return new QuickJsCodeSession(globals, options, runtime_policy_, host_callables_);
}

Value QuickJsCodeRuntime::runtime_policy() const { return runtime_policy_; }

}  // namespace axllm::runtime::quickjs
