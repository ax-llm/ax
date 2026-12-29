package dev.axllm.ax;

public final class Ax {
  /** Novel token overlap after history and stopword exclusion. */
  public static double novelF1Score(String history, String prediction, String groundTruth) { return novelF1Score(history, prediction, groundTruth, false); }
  public static double novelF1Score(String history, String prediction, String groundTruth, boolean returnRecall) { return Core.asDouble(Core.eval_novel_f1(history, prediction, groundTruth, returnRecall)); }
  /** Multiset token overlap between a prediction and the ground truth. */
  public static double f1Score(String prediction, String groundTruth) { return Core.asDouble(Core.eval_f1(prediction, groundTruth)); }

  public static AxAIGoogleGeminiDecisionsClient googleGeminiDecisions(java.util.Map<String,Object> options) { return new AxAIGoogleGeminiDecisionsClient(options); }
  public static AxAIOpenAIDecisionsClient openaiDecisions(java.util.Map<String,Object> options) { return new AxAIOpenAIDecisionsClient(options); }
  public static AxAITypesafeClient typesafe(java.util.Map<String, Object> options) { return new AxAITypesafeClient(options); }
  public static AxRunControl runControl() { return new AxRunControl(); }
  public static AxSignature s(String signature) {
    return AxSignature.create(signature);
  }

  public static Field.Factory f() {
    return new Field.Factory();
  }

  public static Tool.Builder fn(String name) {
    return new Tool.Builder(name);
  }

  public static AxGen ax(String signature) {
    return new AxGen(AxSignature.create(signature));
  }

  public static AxGen ax(AxSignature signature) {
    return new AxGen(signature);
  }

  public static AxGen ax(String signature, java.util.Map<String, Object> options, AxRuntimeHooks hooks) {
    return new AxGen(AxSignature.create(signature), options, hooks);
  }

  public static AxAgent agent(String signature, java.util.Map<String, Object> options) {
    return new AxAgent(signature, options == null ? java.util.Map.of() : options);
  }

  public static AxAgent agent(AxSignature signature, java.util.Map<String, Object> options) {
    return new AxAgent(signature, options == null ? java.util.Map.of() : options);
  }

  public static AxAgent agent(String signature, java.util.Map<String, Object> options, AxRuntimeHooks hooks) {
    return new AxAgent(signature, options == null ? java.util.Map.of() : options, hooks);
  }

  public static AxFlow.Policy flowPolicy(String version, java.util.function.Function<Object, Object> decide) {
    return new AxFlow.Policy(version, decide);
  }

  public static AxFlow flow() {
    return new AxFlow(java.util.Map.of());
  }

  public static AxFlow flow(java.util.Map<String, Object> options) {
    return new AxFlow(options == null ? java.util.Map.of() : options);
  }

  public static AxFlow flow(java.util.Map<String, Object> options, AxRuntimeHooks hooks) {
    return new AxFlow(options == null ? java.util.Map.of() : options, hooks);
  }

  public static AxFlow flow(String mermaid) {
    return new AxFlow(mermaid);
  }

  public static AxFlow flow(String mermaid, java.util.Map<String, Object> bindings) {
    return new AxFlow(mermaid, bindings);
  }

  public static AxFlow flow(String mermaid, java.util.Map<String, Object> bindings, AxRuntimeHooks hooks) {
    return new AxFlow(mermaid, bindings, hooks);
  }

  public static AxAIService ai(String provider, java.util.Map<String, Object> options) {
    java.util.Map<String, Object> resolved = Core.asMap(Core.provider_resolve_profile(provider == null ? "openai" : provider));
    if (!Core.truthy(resolved.get("known"))) {
      throw new IllegalArgumentException("unsupported AxAI provider: " + provider);
    }
    String canonical = String.valueOf(resolved.get("id"));
    java.util.Map<String, Object> descriptor = Core.asMap(Core.provider_descriptor(canonical));
    String transport = String.valueOf(descriptor.get("transport"));
    java.util.Map<String, Object> resolvedOptions = options == null ? java.util.Map.of() : options;
    // A profile without a base URL of its own needs the caller's (TS
    // resolveProfileURL); the generic client also takes OPENAI_BASE_URL.
    java.util.Map<String, Object> urlOptions = new java.util.LinkedHashMap<>(Core.asMap(resolvedOptions.get("options")));
    urlOptions.putAll(resolvedOptions);
    String envBaseUrl = Core.env("OPENAI_BASE_URL");
    if (canonical.equals("openai-compatible") && envBaseUrl != null && !envBaseUrl.isBlank()
        && !Core.truthy(urlOptions.get("base_url")) && !Core.truthy(urlOptions.get("baseUrl")) && !Core.truthy(urlOptions.get("apiURL"))) {
      urlOptions.put("base_url", envBaseUrl);
    }
    Core.provider_require_api_url(canonical, urlOptions);
    if (transport.equals("openai-responses")) {
      return new OpenAIResponsesClient(canonical, resolvedOptions);
    }
    if (transport.equals("gemini-generate-content")) {
      return new GoogleGeminiClient(canonical, resolvedOptions);
    }
    if (transport.equals("anthropic-messages")) {
      return new AnthropicClient(canonical, resolvedOptions);
    }
    if (transport.equals("openai-chat") || transport.equals("typesafe-system-one") || transport.equals("openai-decisions") || transport.equals("google-gemini-decisions")) {
      return new OpenAICompatibleClient(
        canonical,
        canonical,
        resolvedOptions,
        String.valueOf(descriptor.getOrDefault("defaultModel", "")),
        String.valueOf(descriptor.getOrDefault("defaultEmbedModel", ""))
      );
    }
    throw new IllegalArgumentException("unsupported transport for AxAI profile: " + canonical);
  }

  public static AxAIService ai(String provider, java.util.Map<String, Object> options, AxRuntimeHooks hooks) {
    java.util.Map<String, Object> resolved = new java.util.LinkedHashMap<>(options == null ? java.util.Map.of() : options);
    resolved.put("runtimeHooks", hooks);
    return ai(provider, resolved);
  }

  /** Search a replay-safe flow or agent for a saved execution plan. */
  public static java.util.Map<String, Object> optimize(AxProgram program, java.util.Map<String, Object> options) {
    var opts = options == null ? java.util.Map.<String, Object>of() : options;
    Object client = option(opts, "ai", "client");
    if (!(client instanceof AiClient aiClient)) throw new IllegalArgumentException("Execution optimization requires ai or client");
    if (program instanceof AxFlow flow) return flow.optimizeExecution(aiClient, opts);
    if (program instanceof AxAgent agent) return agent.executionFlow().optimizeExecution(aiClient, opts);
    throw new IllegalArgumentException("Execution optimization requires an AxFlow or AxAgent");
  }

  /** Ask several independent questions about the supplied evidence. */
  public static java.util.Map<String, Object> decisionChecks(
      AiClient client, String evidence, java.util.Map<String, Object> checks, java.util.Map<String, Object> options) {
    return Core.asMap(Core._flow_public_decision_checks(client, evidence, checks, options));
  }

  /** Rank previews by relevance while keeping their IDs and metadata local. */
  public static java.util.List<Object> rerank(
      AiClient client, String query, java.util.List<?> candidates, java.util.Map<String, Object> options) {
    return Core.asList(Core._flow_public_rerank(client, query, candidates, options));
  }

  public static java.util.Map<String, Object> optimize(AxGen program, java.util.List<java.util.Map<String, Object>> examples, java.util.Map<String, Object> options) {
    return optimizeProgram(program, examples, options);
  }

  public static java.util.Map<String, Object> optimize(AxFlow program, java.util.List<java.util.Map<String, Object>> examples, java.util.Map<String, Object> options) {
    return optimizeProgram(program, examples, options);
  }

  public static java.util.Map<String, Object> optimize(AxAgent program, java.util.List<java.util.Map<String, Object>> examples, java.util.Map<String, Object> options) {
    return optimizeProgram(program, examples, options);
  }

  public static AxPlaybook playbook(AxGen program, java.util.Map<String, Object> options) {
    return new AxPlaybook(program, options);
  }

  private static java.util.Map<String, Object> optimizeProgram(Object program, java.util.List<java.util.Map<String, Object>> examples, java.util.Map<String, Object> options) {
    java.util.Map<String, Object> opts = options == null ? java.util.Map.of() : options;
    Object student = option(opts, "studentAI", "student_ai", "student", "client", "ai");
    if (!(student instanceof AiClient studentClient)) throw new IllegalArgumentException("optimize() requires studentAI or client");
    Object teacher = option(opts, "teacherAI", "teacher_ai", "teacher", "reflectionAI", "reflection_ai", "reflection_client");
    AiClient teacherClient = teacher instanceof AiClient aiClient ? aiClient : studentClient;
    java.util.List<java.util.Map<String, Object>> data = examples == null ? java.util.List.of() : examples;
    Object bootstrapSetting = opts.containsKey("bootstrap") ? opts.get("bootstrap") : Boolean.valueOf(data.size() <= 8);
    java.util.Map<String, Object> gepaOptions = new java.util.LinkedHashMap<>(opts);
    Object validation = option(opts, "validationExamples", "validation_examples");
    int validationCount = validation instanceof java.util.List<?> list && !list.isEmpty() ? list.size() : data.size();
    gepaOptions.put("maxMetricCalls", Core._gepa_helper_metric_budget(opts, validationCount, !Boolean.FALSE.equals(bootstrapSetting)));
    gepaOptions.put("bootstrap", false);
    gepaOptions.put("client", studentClient);
    gepaOptions.put("apply", false);
    Object demos = java.util.List.of();
    int bootstrapCalls = 0;
    if (!Boolean.FALSE.equals(bootstrapSetting)) {
      java.util.Map<String, Object> baselineOptions = new java.util.LinkedHashMap<>(gepaOptions);
      baselineOptions.put("numTrials", 0);
      AxGEPA baseline = new AxGEPA(teacherClient, baselineOptions);
      optimizeWith(program, baseline, data, baselineOptions);
      gepaOptions.put("_baselineEvaluation", baseline.baselineEvaluation);
      java.util.Map<String, Object> bootstrapOptions = new java.util.LinkedHashMap<>(opts);
      if (bootstrapSetting instanceof java.util.Map<?, ?> map) bootstrapOptions.putAll(Core.asMap(map));
      bootstrapOptions.put("client", teacherClient);
      bootstrapOptions.put("apply", false);
      AxBootstrapFewShot bootstrap = new AxBootstrapFewShot(bootstrapOptions);
      java.util.Map<String, Object> bootstrapArtifact = optimizeWith(program, bootstrap, data, bootstrapOptions);
      demos = bootstrapArtifact.getOrDefault("demos", java.util.List.of());
      if (Core.asList(demos).isEmpty()) throw new RuntimeException("No demonstrations found. Either provide more examples or improve the existing ones.");
      bootstrapCalls = ((Number) Core.asMap(bootstrapArtifact.getOrDefault("metadata", java.util.Map.of())).getOrDefault("totalMetricCalls", 0)).intValue();
      applyDemos(program, demos);
    }
    gepaOptions.put("_bootstrapDemos", demos);
    gepaOptions.put("_bootstrapMetricCalls", bootstrapCalls);
    AxGEPA gepa = new AxGEPA(teacherClient, gepaOptions);
    java.util.Map<String, Object> artifact = optimizeWith(program, gepa, data, gepaOptions);
    if (demos instanceof java.util.List<?> list && !list.isEmpty()) artifact.put("demos", demos);
    return artifact;
  }

  private static java.util.Map<String, Object> optimizeWith(Object program, OptimizerEngine engine, java.util.List<java.util.Map<String, Object>> examples, java.util.Map<String, Object> options) {
    if (program instanceof AxGen gen) return gen.optimizeWith(engine, examples, options);
    if (program instanceof AxFlow flow) return flow.optimizeWith(engine, examples, options);
    if (program instanceof AxAgent agent) return agent.optimizeWith(engine, examples, options);
    throw new IllegalArgumentException("optimize() program must be AxGen, AxFlow, or AxAgent");
  }

  private static Object option(java.util.Map<String, Object> options, String... keys) {
    for (String key : keys) if (options.containsKey(key) && options.get(key) != null) return options.get(key);
    return null;
  }

  private static void applyDemos(Object program, Object demos) {
    if (program instanceof AxGen gen) gen.setDemos(Core.asMapList(demos));
    if (program instanceof AxFlow flow) flow.setDemos(demos);
  }

  public static java.util.List<Object> getSupportedAIModels() {
    return Core.asList(Core.provider_model_catalog(java.util.Map.of()));
  }

  public static java.util.List<Object> getSupportedAIModels(String type) {
    return Core.asList(Core.provider_model_catalog(type == null ? java.util.Map.of() : java.util.Map.of("type", type)));
  }

  private Ax() {}
}
