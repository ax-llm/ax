package dev.axllm.ax.runtime.quickjs;

import dev.axllm.ax.AxAIServiceAbortedError;
import dev.axllm.ax.AxCodeSession;
import dev.axllm.ax.AxRunControl;
import dev.axllm.ax.Json;
import com.dylibso.chicory.compiler.MachineFactoryCompiler;
import com.dylibso.chicory.runtime.HostFunction;
import com.dylibso.chicory.runtime.ImportValues;
import com.dylibso.chicory.runtime.Instance;
import com.dylibso.chicory.runtime.Machine;
import com.dylibso.chicory.wasi.WasiPreview1;
import com.dylibso.chicory.wasm.Parser;
import com.dylibso.chicory.wasm.WasmModule;
import com.dylibso.chicory.wasm.types.FunctionType;
import com.dylibso.chicory.wasm.types.ValType;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Function;
import java.util.zip.GZIPInputStream;

public final class AxQuickJsCodeSession implements AxCodeSession {
  private final Map<String, Object> bindings = new LinkedHashMap<>();
  private final Map<String, Object> reserved = new LinkedHashMap<>();
  private final Map<String, AxQuickJsHostCallable> hostCallables = new LinkedHashMap<>();
  // TS's AxJSRuntime snapshot entries of the user globals, from the engine's
  // last run over the current bindings.
  private Object entries = List.of();
  // The agent phase: a merge patch starts the executor's, after which the
  // distiller's final no longer keeps evidence.
  private String phase = "distiller";
  private final Map<String, Object> runtimePolicy;
  private final int timeoutMs;
  private boolean closed = false;

  AxQuickJsCodeSession(Map<String, Object> globals, Map<String, Object> options, Map<String, AxQuickJsHostCallable> hostCallables) {
    if (hostCallables != null) this.hostCallables.putAll(hostCallables);
    this.runtimePolicy = AxQuickJsCodeRuntime.mergePolicy(Map.of(), options.get("runtimePolicy"));
    Object reservedNames = options.get("reservedNames");
    if (reservedNames instanceof Iterable<?> items) {
      for (Object item : items) reserved.put(String.valueOf(item), true);
    }
    for (Map.Entry<String, Object> entry : globals.entrySet()) {
      bindings.put(entry.getKey(), entry.getValue());
      if (isHostCallable(entry.getValue())) reserved.put(entry.getKey(), true);
    }
    for (String name : this.hostCallables.keySet()) {
      reserved.put(name, true);
      bindings.putIfAbsent(name, Map.of("__ax_host_callable", true, "native", true));
    }
    this.timeoutMs = intOption(options.get("timeoutMs"), intOption(runtimePolicy.get("timeoutMs"), 5000));
  }

  public Object execute(String code, Map<String, Object> options) {
    if (closed) return Map.of("kind", "error", "is_error", true, "error_category", "session_closed", "error", "session closed");
    try {
      Map<String, Object> payload = new LinkedHashMap<>();
      payload.put("code", code == null ? "" : code);
      if (options != null) {
        payload.put("agentCallables", options.get("agentCallables"));
        payload.put("observationChars", options.get("observationChars"));
      }
      payload.put("phase", phase);
      payload.put("bindings", new LinkedHashMap<>(bindings));
      payload.put("reserved", reserved.keySet().stream().toList());
      Map<String, Object> settings = options == null ? Map.of() : options;
      String raw = runQuickJs(Json.stringify(payload), intOption(settings.get("timeoutMs"), timeoutMs), settings);
      Map<String, Object> response = Json.asObject(Json.parse(raw));
      Object analysis = response.get("analysis");
      if (response.get("bindings") != null) saveBindings(response);
      if (Boolean.FALSE.equals(response.get("ok"))) {
        Map<String, Object> failure = new LinkedHashMap<>();
        failure.put("kind", "error");
        failure.put("is_error", true);
        failure.put("error_category", String.valueOf(response.getOrDefault("category", "runtime")));
        failure.put("error", String.valueOf(response.getOrDefault("error", "QuickJS runtime error")));
        if (analysis != null) failure.put("analysis", analysis);
        return failure;
      }
      Object result = response.get("result");
      if (analysis != null) {
        Map<String, Object> withMetadata = new LinkedHashMap<>();
        if (result instanceof Map<?, ?>) {
          withMetadata.putAll(Json.asObject(result));
        } else {
          withMetadata.put("kind", "result");
          withMetadata.put("result", result);
        }
        if (analysis != null) withMetadata.put("analysis", analysis);
        return withMetadata;
      }
      return result;
    } catch (Exception ex) {
      return Map.of("kind", "error", "is_error", true, "error_category", errorCategory(ex), "error", String.valueOf(ex.getMessage()));
    }
  }

  private void saveBindings(Map<String, Object> response) {
    if (response.get("entries") != null) entries = response.get("entries");
    Map<String, Object> preservedReserved = new LinkedHashMap<>();
    for (String name : reserved.keySet()) {
      if (bindings.containsKey(name)) preservedReserved.put(name, bindings.get(name));
    }
    bindings.clear();
    bindings.putAll(Json.asObject(response.get("bindings")));
    for (String name : reserved.keySet()) {
      if (preservedReserved.containsKey(name)) bindings.put(name, preservedReserved.get(name));
      else bindings.remove(name);
    }
  }

  public Object inspectGlobals(Map<String, Object> options) {
    return snapshotBindings();
  }

  public Object snapshotGlobals(Map<String, Object> options) {
    return Map.of("version", 1, "entries", entries, "bindings", snapshotBindings(), "globals", snapshotBindings());
  }

  public Object patchGlobals(Object snapshot, Map<String, Object> options) {
    // A merge patch (the agent's own globals for the executor, as TS's
    // patchGlobals) keeps the session's variables and updates its reserved
    // values; any other patch replaces the user globals.
    boolean merge = Boolean.TRUE.equals(Json.asObject(snapshot).get("merge"));
    if (merge) phase = "executor";
    Map<String, Object> next = Json.asObject(snapshot);
    if (next.containsKey("bindings")) next = Json.asObject(next.get("bindings"));
    if (!merge) {
      Map<String, Object> preserved = new LinkedHashMap<>();
      for (String name : reserved.keySet()) {
        if (this.bindings.containsKey(name)) preserved.put(name, this.bindings.get(name));
      }
      this.bindings.clear();
      this.bindings.putAll(preserved);
    }
    for (Map.Entry<String, Object> entry : next.entrySet()) {
      if (entry.getKey().startsWith("__ax_") || isHostCallable(entry.getValue())) continue;
      if (reserved.containsKey(entry.getKey()) && !merge) continue;
      this.bindings.put(entry.getKey(), entry.getValue());
    }
    refreshEntries();
    return snapshotGlobals(options);
  }

  // Re-reads the snapshot entries from the engine over the current bindings.
  private void refreshEntries() {
    try {
      Map<String, Object> payload = new LinkedHashMap<>();
      payload.put("code", "");
      payload.put("inspect", true);
      payload.put("bindings", new LinkedHashMap<>(bindings));
      payload.put("reserved", reserved.keySet().stream().toList());
      Map<String, Object> response = Json.asObject(Json.parse(runQuickJs(Json.stringify(payload), timeoutMs, Map.of())));
      if (response.get("entries") != null) entries = response.get("entries");
    } catch (Exception ignored) {
      // The entries stay as they were; the bindings are already patched.
    }
  }

  public Object close() {
    closed = true;
    return Map.of("closed", true);
  }

  private Map<String, Object> snapshotBindings() {
    Map<String, Object> out = new LinkedHashMap<>(bindings);
    for (String name : reserved.keySet()) out.remove(name);
    int maxBytes = intOption(runtimePolicy.get("maxSnapshotBytes"), 262144);
    if (Json.stringify(out).getBytes(java.nio.charset.StandardCharsets.UTF_8).length > maxBytes) {
      Map<String, Object> trimmed = new LinkedHashMap<>();
      for (Map.Entry<String, Object> entry : out.entrySet()) {
        trimmed.put(entry.getKey(), entry.getValue());
        if (Json.stringify(trimmed).getBytes(java.nio.charset.StandardCharsets.UTF_8).length > maxBytes) {
          trimmed.remove(entry.getKey());
          trimmed.put("__ax_snapshot_truncated", true);
          return trimmed;
        }
      }
    }
    return out;
  }

  private static int intOption(Object value, int fallback) {
    if (value instanceof Number n) return Math.max(1, n.intValue());
    if (value instanceof String s) {
      try { return Math.max(1, Integer.parseInt(s)); } catch (NumberFormatException ignored) {}
    }
    return fallback;
  }

  private static boolean isHostCallable(Object value) {
    if (!(value instanceof Map<?, ?> map)) return false;
    return Boolean.TRUE.equals(map.get("__ax_host_callable"));
  }

  private static String errorCategory(Exception ex) {
    if (ex instanceof dev.axllm.ax.AxAIServiceAbortedError) return "aborted";
    String text = String.valueOf(ex.getMessage()).toLowerCase();
    if (text.contains("timeout") || text.contains("timed out") || text.contains("interrupted")) return "timeout";
    return "runtime";
  }

  private String callHost(String name, String paramsJson, long deadlineMs) {
    AxQuickJsHostCallable handler = hostCallables.get(name);
    if (handler == null) {
      return Json.stringify(Map.of("ok", false, "category", "runtime", "error", "unknown QuickJS host callable: " + name));
    }
    try {
      if (System.currentTimeMillis() >= deadlineMs) throw new java.util.concurrent.TimeoutException("QuickJS execution timed out");
      Object params = paramsJson == null || paramsJson.isBlank() ? null : Json.parse(paramsJson);
      if (params instanceof Map<?, ?> && Boolean.TRUE.equals(Json.asObject(params).get("__axAgentInvocation"))) {
        Map<String, Object> invocation = new LinkedHashMap<>(Json.asObject(params));
        invocation.put("__axTurnDeadlineMs", deadlineMs);
        params = invocation;
      }
      Object result = handler.call(params);
      return Json.stringify(Map.of("ok", true, "result", result == null ? Map.of() : result));
    } catch (Exception ex) {
      return Json.stringify(Map.of("ok", false, "category", errorCategory(ex), "error", ex.getMessage() == null ? "QuickJS host callable failed" : ex.getMessage()));
    }
  }

  private String runQuickJs(String payloadJson, int timeoutMs, Map<String, Object> settings) throws IOException, TimeoutException {
    try (var wasi = WasiPreview1.builder().build()) {
      var turn = new QuickJsTurn(wasi, timeoutMs, settings);
      turn.eval(RUNTIME_SUPPORT + "\n" + QUICKJS_SOURCE);
      turn.eval("__ax_run(" + Json.stringify(payloadJson) + ").then(value => { globalThis.__ax_result = value; }); void 0;");
      while (turn.job()) {
        // Drain the native queue, including detached work from this execution.
      }
      Object result = turn.eval("globalThis.__ax_result");
      Object detached = turn.eval("__ax_detached_error()");
      if (!(result instanceof String raw)) {
        throw new IllegalStateException(detached == null ? "QuickJS execution has a pending promise with no remaining jobs" : detached.toString());
      }
      if (detached == null) return raw;
      Map<String, Object> response = new LinkedHashMap<>(Json.asObject(Json.parse(raw)));
      if (!Boolean.FALSE.equals(response.get("ok"))) {
        response.put("ok", false);
        response.put("category", "runtime");
        response.put("error", detached);
      }
      return Json.stringify(response);
    }
  }

  private final class QuickJsTurn {
    private final long deadline;
    private final long deadlineMs;
    private final Instance instance;
    private final Map<String, Object> settings;
    private byte[] response;

    QuickJsTurn(WasiPreview1 wasi, int timeoutMs, Map<String, Object> settings) throws TimeoutException {
      this.settings = settings;
      // Loading the process-wide module is independent of executing actor code.
      WasmModule module = QuickJsModule.MODULE;
      var machineFactory = QuickJsModule.MACHINE_FACTORY;
      deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
      deadlineMs = System.currentTimeMillis() + timeoutMs;
      var i32 = ValType.I32;
      var imports = ImportValues.builder().addFunction(wasi.toHostFunctions()).addFunction(
        new HostFunction("ax_host", "invoke", FunctionType.of(List.of(i32, i32, i32, i32), List.of(i32)), (guest, args) -> {
          String name = guest.memory().readString((int) args[0], (int) args[1]);
          String params = guest.memory().readString((int) args[2], (int) args[3]);
          String raw = aborted()
            ? Json.stringify(Map.of("ok", false, "category", "aborted", "error", "QuickJS execution aborted"))
            : callHost(name, params, deadlineMs);
          response = raw.getBytes(StandardCharsets.UTF_8);
          return new long[] {response.length};
        }),
        new HostFunction("ax_host", "read_result", FunctionType.of(List.of(i32, i32), List.of()), (guest, args) -> {
          guest.memory().write((int) args[0], response);
          response = null;
          return null;
        }),
        new HostFunction("ax_host", "interrupted", FunctionType.returning(i32), (guest, args) ->
          new long[] {expired() || aborted() ? 1 : 0})
      ).build();
      instance = Instance.builder(module).withImportValues(imports).withMachineFactory(machineFactory).build();
      instance.export("_initialize").apply();
      if (call("ax_init", 64 * 1024 * 1024) != 0) throw new IllegalStateException("Could not initialize QuickJS");
      checkDeadline();
    }

    private boolean expired() {
      return System.nanoTime() >= deadline;
    }

    private boolean aborted() {
      return Boolean.TRUE.equals(settings.get("abort")) || Thread.currentThread().isInterrupted()
        || (settings.get("control") instanceof AxRunControl control && control.isAborted());
    }

    private void checkDeadline() throws TimeoutException {
      if (aborted()) throw new AxAIServiceAbortedError("cancelled");
      if (expired()) throw new TimeoutException("QuickJS execution timed out");
    }

    private int call(String name, long... args) {
      return (int) instance.export(name).apply(args)[0];
    }

    private String output() {
      int length = call("ax_output_length");
      return length == 0 ? "" : instance.memory().readString(call("ax_output"), length);
    }

    Object eval(String code) throws TimeoutException {
      checkDeadline();
      byte[] data = code.getBytes(StandardCharsets.UTF_8);
      int offset = call("ax_alloc", data.length + 1);
      if (offset == 0) throw new IllegalStateException("Could not allocate QuickJS source");
      int status;
      try {
        instance.memory().write(offset, data);
        status = call("ax_eval", offset, data.length);
      } finally {
        instance.export("ax_free").apply(offset);
      }
      checkDeadline();
      String raw = output();
      if (status < 0) throw new IllegalStateException(raw.isEmpty() ? "QuickJS evaluation failed" : raw);
      return raw.isEmpty() ? null : Json.parse(raw);
    }

    boolean job() throws TimeoutException {
      checkDeadline();
      int status = call("ax_job");
      checkDeadline();
      if (status < 0) throw new IllegalStateException(output());
      return status > 0;
    }
  }

  private static final class QuickJsModule {
    private static final WasmModule MODULE = load();
    private static final Function<Instance, Machine> MACHINE_FACTORY = MachineFactoryCompiler.compile(MODULE);

    private static WasmModule load() {
      byte[] compressed = Base64.getDecoder().decode(String.join("", {{AX_QUICKJS_WASM_DATA}}));
      try (var source = new GZIPInputStream(new ByteArrayInputStream(compressed))) {
        return Parser.parse(source);
      } catch (IOException ex) {
        throw new ExceptionInInitializerError(ex);
      }
    }
  }

  /* QuickJS license
{{AX_QUICKJS_LICENSE}}
  */

  // TypeScript's action-log code analysis and AxJSRuntime snapshot entries,
  // shared by the ports' JavaScript runtimes (scripts/axir-runtime-support.mjs).
  private static final String RUNTIME_SUPPORT = {{AX_RUNTIME_SUPPORT_QUOTED}};

  private static final String QUICKJS_SOURCE = """
{{AX_HOST_NAMESPACES_RAW}}
// Persistence: top-level const/let/var declared this turn are block-scoped to the async
// wrapper and would vanish next turn, but the RLM prompt promises a long-running REPL.
// Extract the declared names so they can be assigned onto globalThis (which persists),
// mirroring the TS runtime. Fail-open.
async function __ax_run(payloadJson) {
  const payload = JSON.parse(payloadJson || "{}");
  // The globals present before the bindings: the snapshot entries leave them
  // out, as TS's AxJSRuntime does.
  const baseline = Object.getOwnPropertyNames(globalThis);
  let analysis = null;
  try { analysis = JSON.parse(globalThis.__ax_analyze_code(payload.code || "")); } catch (_) {}
  const reserved = new Set([
    "Object", "Function", "Array", "Number", "parseFloat", "parseInt", "Infinity", "NaN",
    "undefined", "Boolean", "String", "Symbol", "Date", "Promise", "RegExp", "Error",
    "AggregateError", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError",
    "URIError", "globalThis", "JSON", "Math", "Reflect", "Proxy", "eval", "isFinite",
    "isNaN", "decodeURI", "decodeURIComponent", "encodeURI", "encodeURIComponent",
    "console", "performance",
    "final", "respond", "askClarification", "discover", "recall", "used", "reportSuccess",
    "reportFailure", "guideAgent"
  ]);
  function isHostCallable(value) {
    return value && typeof value === "object" && value.__ax_host_callable === true;
  }
  function cloneJson(value) {
    if (value === undefined) return null;
    return JSON.parse(JSON.stringify(value));
  }
  function hostCallableError(message, category) {
    const error = new Error(String(message || "host callable failed"));
    error.error_category = String(category || "runtime");
    return error;
  }
  function makeHostCallable(name, spec) {
    return function(params) {
      __ax_before_action(name);
      if (spec.native === true) {
        const args = __ax_host_arguments(name, params === undefined ? null : params, arguments);
        const response = JSON.parse(__ax_host_call(name, JSON.stringify(args)));
        if (response.ok) return __ax_host_result(name, response.result);
        throw hostCallableError(response.error || ("host callable failed: " + name), response.category);
      }
      if (spec.error) {
        throw hostCallableError(spec.error.message || spec.error.error || ("host callable failed: " + name), spec.error.category);
      }
      if (Object.prototype.hasOwnProperty.call(spec, "result")) return cloneJson(spec.result);
      return {kind: "result", result: null};
    };
  }
  for (const [key, value] of Object.entries(payload.bindings || {})) {
    if (!key.startsWith("__ax_") && (!reserved.has(key) || isHostCallable(value))) {
      globalThis[key] = isHostCallable(value) ? makeHostCallable(key, value) : value;
    }
  }
  for (const name of __ax_bind_host_namespaces()) reserved.add(name);
  // console: the actor inspects intermediate values with console.log. Each
  // run's lines come back as the result's logs, which the action log shows, as
  // the TS runtime returns console output as the execution result.
  const logs = [];
  function log() {
    logs.push(Array.prototype.slice.call(arguments).map(function(value) {
      if (typeof value === "string") return value;
      try { return JSON.stringify(value); } catch (_) { return String(value); }
    }).join(" "));
  }
  globalThis.console = {log: log, error: log, warn: log, info: log, debug: log};
  function complete(value) { return __ax_complete_action(value); }
  globalThis.final = function() { return complete({type: "final", args: Array.from(arguments)}); };
  globalThis.respond = function() { return complete({type: "respond", args: Array.from(arguments)}); };
  globalThis.askClarification = function() { return complete({type: "askClarification", args: Array.from(arguments)}); };
  globalThis.discover = function(request) { return complete({kind: "discover", discover: request}); };
  globalThis.recall = function(request) { return complete({kind: "recall", recall: request}); };
  globalThis.used = function(idOrRequest, reason) {
    const payload = (idOrRequest && typeof idOrRequest === "object") ? Object.assign({}, idOrRequest) : {id: idOrRequest};
    if (reason !== undefined && reason !== null) payload.reason = String(reason);
    return complete({kind: "used", used: payload});
  };
  globalThis.reportSuccess = function(message) {
    return complete({kind: "status", status: {type: "success", message: String(message || "")}});
  };
  globalThis.reportFailure = function(message) {
    return complete({kind: "status", status: {type: "failed", message: String(message || "")}});
  };
  globalThis.guideAgent = function(guidance) {
    return complete({type: "guide_agent", guidance: String(guidance || "")});
  };
  // TS's distiller final: final(task, evidence) keeps the evidence as the
  // distilledContext global the executor inherits.
  globalThis.__ax_phase = payload.phase || "distiller";
  globalThis.__ax_install_final_evidence();
  function snapshotEntries() {
    try {
      return JSON.parse(globalThis.__ax_inspect_entries(baseline.concat(Array.from(reserved), Array.isArray(payload.reserved) ? payload.reserved : [])));
    } catch (_) {
      return [];
    }
  }
  if (payload.inspect === true) {
    return JSON.stringify({ok: true, result: null, bindings: {}, entries: snapshotEntries()});
  }
  let result;
  try {
    // Await actor code so both immediate and post-await failures reach the caller.
    await __ax_run_turn(payload.code || "", payload);
    result = globalThis.__ax_completion;
  } catch (error) {
    return JSON.stringify({ok: false, category: String((error && (error.error_category || error.category)) || "runtime"), error: String((error && error.message) || error), analysis});
  }
  const out = {};
  for (const key of Object.getOwnPropertyNames(globalThis)) {
    if (reserved.has(key) || key.startsWith("__ax_")) continue;
    const value = globalThis[key];
    if (typeof value === "function" || typeof value === "undefined") continue;
    try { JSON.stringify(value); out[key] = value; } catch (_) {}
  }
  return JSON.stringify({ok: true, result: __ax_finish_payload(result, logs), bindings: out, entries: snapshotEntries(), analysis});
}
""";
}
