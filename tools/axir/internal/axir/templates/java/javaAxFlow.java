package dev.axllm.ax;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class AxFlow implements AxProgram {
  public java.util.function.Supplier<AxProgram> ownedWorkerFactory() {
    if(executionContext!=null)return null;
    Map<String,Object> snapshot=Core.asMap(Core.ownedCopy(state));
    Map<Integer,java.util.function.Supplier<AxProgram>> factories=new LinkedHashMap<>();
    List<Object> steps=Core.asList(snapshot.get("steps"));
    for(int index=0;index<steps.size();index++){
      Object value=Core.get(steps.get(index),"program",null);if(value==null)continue;
      if(!(value instanceof AxProgram program))return null;
      var factory=program.ownedWorkerFactory();if(factory==null)return null;factories.put(index,factory);
    }
    var ownedOptions=Core.asMap(Core.ownedCopy(options));AxRuntimeHooks hooks=runtimeHooks;
    return ()->{
      AxFlow owned=new AxFlow(Core.asMap(Core.ownedCopy(ownedOptions)),hooks);owned.state.clear();owned.state.putAll(Core.asMap(Core.ownedCopy(snapshot)));
      List<Object> ownedSteps=Core.asList(owned.state.get("steps"));
      for(var entry:factories.entrySet())Core.set(ownedSteps.get(entry.getKey()),"program",entry.getValue().get());
      return owned;
    };
  }
  public interface Mapper {
    Object apply(Map<String, Object> state);
  }

  final Map<String, Object> state;
  final Map<String, Object> options;
  final AxExecutionContext executionContext;
  volatile AxRuntimeHooks runtimeHooks;

  public AxFlow() {
    this(Map.of());
  }

  public AxFlow(Map<String, Object> options) {
    this(options, AxRuntimeHooks.empty());
  }

  public AxFlow(Map<String, Object> options, AxRuntimeHooks hooks) {
    this.runtimeHooks = AxRuntimeHooks.merge(hooks, AxRuntimeHooks.fromOptions(options));
    this.options = AxRuntimeHooks.strip(options);
    this.executionContext = AxExecutionContext.resolve(this.options, null);
    this.state = Core.asMap(Core._flow_factory(this.options));
    Core._flow_contract(this.state);
    this.state.put("cache_namespace", java.util.UUID.randomUUID().toString());
    this.state.put("mermaidPercent", "%");
    this.state.put("mermaidOpenBrace", "{");
    this.state.put("mermaidCloseBrace", "}");
  }

  public AxFlow(String mermaid) {
    this(mermaid, Map.of());
  }

  public AxFlow(String mermaid, Map<String, Object> bindings) {
    this(mermaid, bindings, AxRuntimeHooks.empty());
  }

  public AxFlow(String mermaid, Map<String, Object> bindings, AxRuntimeHooks hooks) {
    Map<String, Object> normalized = normalizeMermaidBindings(bindings);
    Map<String, Object> rawOptions = Core.asMap(normalized.getOrDefault("options", Map.of()));
    this.runtimeHooks = AxRuntimeHooks.merge(hooks, AxRuntimeHooks.fromOptions(rawOptions));
    this.options = AxRuntimeHooks.strip(rawOptions);
    normalized.put("options", this.options);
    this.executionContext = AxExecutionContext.resolve(this.options, null);
    this.state = Core.asMap(Core._flow_from_mermaid(mermaid, normalized));
    Core._flow_contract(this.state);
    this.state.put("cache_namespace", java.util.UUID.randomUUID().toString());
    this.state.put("mermaidPercent", "%");
    this.state.put("mermaidOpenBrace", "{");
    this.state.put("mermaidCloseBrace", "}");
    hydrateMermaidSteps(Core.asList(this.state.getOrDefault("steps", List.of())), normalized);
  }

  public AxFlow setRateLimiter(AxRateLimiter limiter) { this.runtimeHooks = new AxRuntimeHooks(limiter, runtimeHooks.tracer(), runtimeHooks.meter()); return this; }
  public AxFlow setTracer(AxTracer tracer) { this.runtimeHooks = new AxRuntimeHooks(runtimeHooks.rateLimiter(), tracer, runtimeHooks.meter()); return this; }
  public AxFlow setMeter(AxMeter meter) { this.runtimeHooks = new AxRuntimeHooks(runtimeHooks.rateLimiter(), runtimeHooks.tracer(), meter); return this; }

  public AxFlow execute(String name, AxProgram program) {
    return execute(name, program, Map.of());
  }

  public AxFlow execute(String name, AxProgram program, Map<String, Object> options) {
    Map<String, Object> opts = new LinkedHashMap<>(options == null ? Map.of() : options);
    if (program instanceof AxGen gen) opts.putIfAbsent("signatureText", gen.signature.toString());
    return addStep("execute", name, program, opts);
  }

  public AxFlow executeFields(String name, AxProgram program, Map<String, Object> fields) {
    return execute(name, program, new LinkedHashMap<>(Map.of("bindings", fields)));
  }

  public AxFlow executeEach(String name, AxProgram program, String items, String idField,
                            Map<String, Object> fields, int concurrency) {
    return addStep("each", name, program,
        Map.of("items", items, "itemId", idField, "itemBindings", fields, "concurrency", concurrency));
  }

  public AxFlow returnsNode(String name) {
    Core._flow_returns_node(state, name);
    return this;
  }

  public AxSignature getSignature() {
    return (AxSignature) Core._flow_contract(state);
  }

  /** Compare held-out examples with explicit per-node model candidates. */
  public List<Map<String, Object>> compareModels(AiClient client, Map<String, Object> options) {
    return Core.asMapList(Core._flow_compare_models(state, client, options));
  }

  public Map<String, Object> getLogicalExecutionPlan(String revision) {
    return Core.asMap(Core._flow_logical_execution_plan(state, revision));
  }

  public Map<String, Object> optimizeExecution(AiClient client, Map<String, Object> options) {
    return Core.asMap(Core._flow_optimize_execution(state, client, options));
  }

  public Map<String, Object> getLastRunReport() {
    return Core.asMap(Core.ownedCopy(state.get("last_run_report")));
  }

  public record Policy(String version, java.util.function.Function<Object, Object> decide) {
    public Map<String, Object> record(String id, Object input) {
      return Core.asMap(Core._flow_policy_record(version, decide, id, input));
    }

    public Map<String, Object> replay(List<Map<String, Object>> records) {
      return Core.asMap(Core._flow_policy_replay(version, decide, records));
    }
  }

  public AxFlow derive(String name, String input, java.util.function.Function<Object,Object> transform) {
    Mapper mapper = state -> java.util.Collections.singletonMap("__derived", transform.apply(state.get("__item")));
    return addStep("derive", name, mapper, Map.of("reads", List.of(input)));
  }

  public AxFlow derive(String name, AxProgram program) {
    return derive(name, program, Map.of());
  }

  public AxFlow derive(String name, AxProgram program, Map<String, Object> options) {
    return addStep("derive", name, program, options);
  }

  public AxFlow map(String name, Mapper mapper) {
    return addStep("map", name, mapper, Map.of());
  }

  public AxFlow map(String name, Mapper mapper, Map<String, Object> options) {
    return addStep("map", name, mapper, options == null ? Map.of() : options);
  }

  public AxFlow branch(String name, Mapper predicate, List<Map<String, Object>> branches) {
    return branch(name, predicate, branches, Map.of());
  }

  public AxFlow branch(String name, Mapper predicate, List<Map<String, Object>> branches, Map<String, Object> options) {
    Map<String, Object> opts = new LinkedHashMap<>(options == null ? Map.of() : options);
    opts.put("predicate", predicate);
    opts.put("branches", branches == null ? List.of() : branches);
    return addStep("branch", name, null, opts);
  }

  public AxFlow whileLoop(String name, Mapper condition, List<Map<String, Object>> steps, int maxIterations) {
    Map<String, Object> opts = new LinkedHashMap<>();
    opts.put("condition", condition);
    opts.put("steps", steps == null ? List.of() : steps);
    opts.put("maxIterations", maxIterations);
    return addStep("while", name, null, opts);
  }

  public AxFlow feedback(String name, Mapper condition, List<Map<String, Object>> steps, int maxIterations) {
    Map<String, Object> opts = new LinkedHashMap<>();
    opts.put("condition", condition);
    opts.put("steps", steps == null ? List.of() : steps);
    opts.put("maxIterations", maxIterations);
    opts.put("label", name);
    return addStep("feedback", name, null, opts);
  }

  public AxFlow nodeExtended(String name, String baseSignature, Map<String, Object> extensions, Map<String, Object> options) {
    String signature = String.valueOf(Core.flow_extended_signature(baseSignature, extensions == null ? Map.of() : extensions));
    return execute(name, new AxGen(AxSignature.create(signature), options == null ? Map.of() : options), options == null ? Map.of() : options);
  }

  public AxFlow nx(String name, String baseSignature, Map<String, Object> extensions, Map<String, Object> options) {
    return nodeExtended(name, baseSignature, extensions, options);
  }

  public AxFlow parallel(List<Map<String, Object>> steps) {
    List<Object> children = new ArrayList<>();
    for (var step : steps) {
      children.add(Core._flow_step(step.getOrDefault("kind", "execute"), step.get("name"), step.get("program"), step.getOrDefault("options", Map.of())));
    }
    return addStep("parallel", "_parallel" + Core.asList(state.get("steps")).size(), null, Map.of("steps", children));
  }

  public AxFlow merge(String name, java.util.function.Function<List<Object>, Object> merge) {
    Mapper mapper = state -> merge.apply(Core.asList(state.get("_parallelResults")));
    return addStep("parallelMerge", name, mapper, Map.of());
  }

  public AxFlow returns(Map<String, Object> spec) {
    Core._flow_set_returns(state, spec == null ? Map.of() : spec);
    return this;
  }

  public AxFlow setDemos(Object demos) {
    if (demos instanceof Map<?, ?>) return setDemos(Core.asMap(demos));
    List<Object> demoList = Core.asList(demos);
    if (!demoList.isEmpty()) {
      String owner = String.valueOf(state.getOrDefault("program_id", "root.flow"));
      java.util.Set<String> knownIds = new java.util.LinkedHashSet<>();
      knownIds.add(owner);
      knownIds.add("root");
      for (Object raw : Core.asList(state.getOrDefault("steps", List.of()))) {
        String name = String.valueOf(Core.asMap(raw).getOrDefault("name", ""));
        if (!name.isBlank()) {
          knownIds.add(owner + "." + name);
          knownIds.add("root." + name);
        }
      }
      java.util.Set<String> unknown = new java.util.TreeSet<>();
      for (Object raw : demoList) {
        Object id = Core.asMap(raw).get("programId");
        if (id != null && !knownIds.contains(String.valueOf(id))) unknown.add(String.valueOf(id));
      }
      if (!unknown.isEmpty()) throw new RuntimeException("Unknown program ID(s) in demos: " + String.join(", ", unknown));
      state.put("demos", new ArrayList<>(demoList));
    }
    return this;
  }

  public AxFlow setDemos(Map<String, Object> demos) {
    Map<String, Object> demoMap = demos == null ? Map.of() : demos;
    List<Object> steps = Core.asList(state.getOrDefault("steps", List.of()));
    for (String name : demoMap.keySet()) {
      boolean found = false;
      for (Object raw : steps) {
        Map<String, Object> step = Core.asMap(raw);
        if (name.equals(step.get("name"))) {
          found = true;
          Object program = step.get("program");
          if (program instanceof AxGen gen) gen.setDemos(Core.asMapList(demoMap.get(name)));
        }
      }
      if (!found) throw new RuntimeException("unknown flow node in demos: " + name);
    }
    state.put("demos", new LinkedHashMap<>(demoMap));
    return this;
  }

  public static Map<String, Object> selectExecution(Map<String, Object> baseline, List<?> candidates, String objective, Map<String, Object> constraints) {
    return Core.asMap(Core._flow_select_execution(baseline, candidates, objective, constraints));
  }

  public Map<String, Object> getPlan() {
    return Core.asMap(Core._flow_plan(state));
  }

  public List<Map<String, Object>> getTraces() {
    return Core.asMapList(state.getOrDefault("traces", List.of()));
  }

  public List<Map<String, Object>> getChatLog() {
    return Core.asMapList(state.getOrDefault("chat_log", List.of()));
  }

  public Map<String, Object> getUsage() {
    return Core.asMap(state.getOrDefault("usage", Map.of()));
  }

  public List<Map<String, Object>> getOptimizableComponents() {
    return Core.asMapList(Core._flow_get_optimizable_components(state));
  }

  public AxFlow applyOptimizedComponents(Map<String, Object> componentMap) {
    Core._flow_apply_optimized_components(state, componentMap == null ? Map.of() : componentMap);
    return this;
  }

  public AxFlow applyOptimization(Object artifact) {
    List<Map<String, Object>> components = getOptimizableComponents();
    Map<String, Object> map = artifact instanceof String text
      ? Core.asMap(Core._deserialize_optimized_artifact(text, components))
      : Core.asMap(Core._validate_optimized_artifact(artifact == null ? Map.of() : artifact, components));
    return applyOptimizedComponents(Core.asMap(map.getOrDefault("componentMap", Map.of())));
  }

  public Map<String, Object> evaluateOptimization(AiClient client, Object dataset, Map<String, Object> candidateMap, Map<String, Object> options) {
    if (options != null && options.get("demos") instanceof List<?> demos && !demos.isEmpty()) setDemos(demos);
    return Core.asMap(Core._flow_evaluate_optimization(state, client, dataset == null ? List.of() : dataset, candidateMap == null ? Map.of() : candidateMap, options == null ? Map.of() : options));
  }

  public Map<String, Object> optimizeWith(OptimizerEngine engine, List<Map<String, Object>> dataset, Map<String, Object> options) {
    Map<String, Object> opts = options == null ? Map.of() : options;
    Object client = opts.getOrDefault("client", opts.get("ai"));
    Map<String, Object> request = Core.asMap(Core._flow_optimize_with(state, dataset == null ? List.of() : dataset, opts, client instanceof AiClient));
    OptimizerEvaluator evaluator = null;
      if (client instanceof AiClient aiClient) {
      evaluator = (candidateMap, evalOptions) -> {
        Map<String, Object> merged = new LinkedHashMap<>(Core.asMap(Core.mapMerge(opts, evalOptions == null ? Map.of() : evalOptions)));
        Object evalDataset = merged.containsKey("dataset") ? merged.remove("dataset") : merged.remove("_dataset");
        return evaluateOptimization(aiClient, evalDataset == null ? (dataset == null ? List.of() : dataset) : evalDataset, candidateMap, merged);
      };
      }
    Map<String, Object> response = evaluator == null ? engine.optimize(request) : engine.optimize(request, evaluator);
    Map<String, Object> artifact = Core.asMap(Core._normalize_optimizer_engine_response(response, engine.name(), engine.version(), getOptimizableComponents()));
    if (!Boolean.FALSE.equals(opts.getOrDefault("apply", Boolean.TRUE))) applyOptimization(artifact);
    return artifact;
  }

  public Map<String, Object> optimize(List<Map<String, Object>> dataset, Map<String, Object> options) {
    Object engine = options == null ? null : options.getOrDefault("engine", options.get("optimizer"));
    if (!(engine instanceof OptimizerEngine optimizer)) throw new IllegalArgumentException("options.engine must implement OptimizerEngine for optimize()");
    return optimizeWith(optimizer, dataset, options);
  }

  public Map<String, Object> forward(AiClient client, Map<String, Object> values) {
    return forward(client, values, Map.of());
  }

  public Map<String, Object> forward(AiClient client, Map<String, Object> values, Map<String, Object> options) {
    return forward(client, values, options, AxRuntimeHooks.fromOptions(options));
  }

  public Map<String,Object> forwardWithCancellation(AiClient client,Map<String,Object> values,AxCancellationToken cancellation){return forwardWithCancellation(client,values,Map.of(),cancellation);}
  public Map<String,Object> forwardWithCancellation(AiClient client,Map<String,Object> values,Map<String,Object> options,AxCancellationToken cancellation){Map<String,Object> resolved=new LinkedHashMap<>(options==null?Map.of():options);resolved.put("cancellation",cancellation);return forward(client,values,resolved);}

  public Map<String, Object> forward(AiClient client, Map<String, Object> values, Map<String, Object> options, AxRuntimeHooks hooks) {
    // As in TypeScript, the flow reads its cache before its span and metrics,
    // so a stored output runs no node and records neither.
    Map<String, Object> callOptions = AxRuntimeHooks.strip(options);
    if (callOptions.get("cancellation") instanceof AxCancellationToken cancellation) cancellation.throwIfCancelled();
    callOptions.put("_ax_global_decision", AxGlobals.decisionModel);
    AxGlobals.checkProgramExecution("flow", client, this.options, callOptions, String.valueOf(state.getOrDefault("program_id", "root.flow")), false);
    Map<String, Object> cached = readCacheFirst(values == null ? Map.of() : values, callOptions);
    if (cached != null) return forwardUnscoped(client, values, callOptions);
    // As TypeScript's AxFlow.forward does, a run control hears the flow's own
    // lifecycle at its path; each node reports at <path>/<node>.
    AxRunControl control = callOptions.get("control") instanceof AxRunControl given ? given : null;
    String runPath = String.valueOf(callOptions.getOrDefault("execution_path", callOptions.getOrDefault("executionPath", "root")));
    if (control != null) control.emit(Map.of("type", "started", "path", runPath));
    AxGlobals.Scope scope = AxGlobals.openScope(
        hooks,
        runtimeHooks,
        "ax_gen_flow_forward",
        "ax_gen_flow",
        Map.of("ax.program.id", String.valueOf(state.getOrDefault("program_id", "root.flow")), "ax.program.type", "AxFlow"));
    Map<String, Object> output;
    try {
      output = forwardUnscoped(client, values, callOptions);
    } catch (RuntimeException | Error error) {
      scope.fail(error);
      if (control != null) control.emit(Map.of("type", "failed", "path", runPath, "error", String.valueOf(error.getMessage())));
      throw error;
    } finally {
      scope.close();
    }
    if (control != null) control.emit(Map.of("type", "completed", "path", runPath));
    return output;
  }

  // The flow's cache read (Core._flow_cache_lookup_impl), made before the run
  // opens its span and metrics. It returns the stored output on a hit; after
  // a miss it adds the lookup to callOptions as _ax_flow_cache_lookup, so the
  // forward only stores, and returns null. Options that already carry a
  // lookup are left as they are, and without a caching function (or under a
  // run control) the options stay unchanged.
  private Map<String, Object> readCacheFirst(Map<String, Object> values, Map<String, Object> callOptions) {
    if (callOptions.containsKey(CACHE_LOOKUP)) return null;
    Map<String, Object> lookup = Core.asMap(Core._flow_cache_lookup_impl(state, values, callOptions));
    if (lookup.get("fn") == null) return null;
    callOptions.put(CACHE_LOOKUP, lookup);
    return Core.truthy(lookup.get("hit")) ? Core.asMap(lookup.get("value")) : null;
  }

  private static final String CACHE_LOOKUP = "_ax_flow_cache_lookup";

  private Map<String, Object> forwardUnscoped(AiClient client, Map<String, Object> values, Map<String, Object> options) {
    Map<String, Object> callOptions = new LinkedHashMap<>(options == null ? Map.of() : options);
    AxExecutionContext context = AxExecutionContext.resolve(callOptions, executionContext);
    if (context != null) {
      callOptions.put("executionContext", context);
      callOptions.put("mcp", context.mcp());
      callOptions.put("ucp", context.ucp());
    }
    return Core.asMap(Core._flow_forward(state, client, values == null ? Map.of() : values, callOptions));
  }

  public List<Map<String, Object>> streamingForward(AiClient client, Map<String, Object> values, Map<String, Object> options) {
    List<Map<String, Object>> deltas = new ArrayList<>();
    streamingForward(client, values, options, deltas::add);
    return deltas;
  }

  public Map<String, Object> streamingForward(AiClient client, Map<String, Object> values,
      Map<String, Object> options, java.util.function.Consumer<Map<String, Object>> sink) {
    Map<String, Object> call = new LinkedHashMap<>(options == null ? Map.of() : options);
    boolean[] emitted = {false};
    java.util.function.Consumer<Object> deliver = envelope -> {
      emitted[0] = true;
      sink.accept(Core.asMap(envelope));
    };
    call.put("_ax_flow_stream_sink", deliver);
    Map<String, Object> output = forward(client, values, call);
    if (!emitted[0]) sink.accept(Map.of("version", 1, "index", 0, "delta", output));
    return output;
  }

  public String toString(Map<String, Object> options) {
    return String.valueOf(Core._flow_to_mermaid(state, options == null ? Map.of() : options));
  }

  @Override public String toString() {
    return toString(Map.of());
  }

  private static Map<String, Object> normalizeMermaidBindings(Map<String, Object> bindings) {
    Map<String, Object> out = new LinkedHashMap<>(bindings == null ? Map.of() : bindings);
    out.put("nodes", new LinkedHashMap<>(Core.asMap(out.getOrDefault("nodes", Map.of()))));
    out.put("conditions", new LinkedHashMap<>(Core.asMap(out.getOrDefault("conditions", Map.of()))));
    return out;
  }

  private static void hydrateMermaidSteps(List<Object> rawSteps, Map<String, Object> bindings) {
    Map<String, Object> nodes = Core.asMap(bindings.getOrDefault("nodes", Map.of()));
    for (Object raw : rawSteps) {
      Map<String, Object> step = Core.asMap(raw);
      String name = String.valueOf(step.getOrDefault("name", ""));
      Object binding = nodes.get(name);
      if (binding instanceof Mapper) {
        step.put("kind", "map");
        step.put("program", binding);
      } else if (binding instanceof AxProgram) {
        step.put("program", binding);
      } else if (binding instanceof String signature) {
        step.put("program", new AxGen(AxSignature.create(signature)));
      } else if ("execute".equals(step.get("kind")) && step.get("program") instanceof String signature) {
        step.put("program", new AxGen(AxSignature.create(signature), Core.asMap(step.getOrDefault("options", Map.of()))));
      }
      List<Object> nested = Core.asList(Core.asMap(step.getOrDefault("options", Map.of())).getOrDefault("steps", List.of()));
      if (!nested.isEmpty()) hydrateMermaidSteps(nested, bindings);
    }
  }

  private AxFlow addStep(String kind, String name, Object program, Map<String, Object> options) {
    Core._flow_add_step(state, Core._flow_step(kind, name, program, options == null ? Map.of() : options));
    return this;
  }
}
