package dev.axllm.ax;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

public abstract class AxBaseAI implements AxAIService {
  private static final ThreadLocal<AxCancellationToken> ACTIVE_CANCELLATION=new ThreadLocal<>();
  protected final String id = UUID.randomUUID().toString();
  protected final String name;
  protected final String model;
  protected final String embedModel;
  protected Map<String, Object> modelConfig;
  protected Map<String, Object> options;
  protected String lastUsedChatModel;
  protected String lastUsedEmbedModel;
  protected Map<String, Object> lastUsedModelConfig;
  protected volatile AxRuntimeHooks runtimeHooks;
  protected volatile Map<String, Object> lastModelUsage;

  protected AxBaseAI(String name, String model, String embedModel, Map<String, Object> modelConfig, Map<String, Object> options) {
    if (model == null || model.isBlank()) throw new IllegalArgumentException("No model defined");
    this.name = name;
    this.model = model;
    this.embedModel = embedModel;
    this.modelConfig = new LinkedHashMap<>();
    this.modelConfig.put("temperature", 0);
    if (modelConfig != null) this.modelConfig.putAll(modelConfig);
    this.runtimeHooks = AxRuntimeHooks.fromOptions(options);
    this.options = AxRuntimeHooks.strip(options);
  }

  public String getId() { return id; }
  public String getName() { return name; }
  public Map<String, Object> getFeatures(String model) { return Core.defaultFeatures(); }
  public Map<String, Object> getMetrics() { return new LinkedHashMap<>(); }
  public java.util.List<Map<String, Object>> getModelList() {
    for(String key:java.util.List.of("models","model_list","modelList"))if(options.containsKey(key))return Core.asList(options.get(key)).stream().map(Core::asMap).toList();
    java.util.List<Map<String, Object>> models = new java.util.ArrayList<>();
    if (model != null && !model.isBlank()) models.add(Map.of("key", model, "description", name + " chat model", "model", model));
    if (embedModel != null && !embedModel.isBlank()) models.add(Map.of("key", embedModel, "description", name + " embed model", "embedModel", embedModel));
    return models;
  }
  public String getLastUsedChatModel() { return lastUsedChatModel; }
  public String getLastUsedEmbedModel() { return lastUsedEmbedModel; }
  public Map<String, Object> getLastUsedModelConfig() { return lastUsedModelConfig == null ? null : new LinkedHashMap<>(lastUsedModelConfig); }
  public void setOptions(Map<String, Object> options) {
    this.runtimeHooks = AxRuntimeHooks.fromOptions(options);
    this.options = AxRuntimeHooks.strip(options);
  }
  public AxBaseAI setRateLimiter(AxRateLimiter limiter) { this.runtimeHooks = new AxRuntimeHooks(limiter, runtimeHooks.tracer(), runtimeHooks.meter()); return this; }
  public AxBaseAI setTracer(AxTracer tracer) { this.runtimeHooks = new AxRuntimeHooks(runtimeHooks.rateLimiter(), tracer, runtimeHooks.meter()); return this; }
  public AxBaseAI setMeter(AxMeter meter) { this.runtimeHooks = new AxRuntimeHooks(runtimeHooks.rateLimiter(), runtimeHooks.tracer(), meter); return this; }
  public Map<String, Object> getOptions() { return new LinkedHashMap<>(options); }

  /** Provider key for the model catalog lookup of the expensive-model gate. */
  protected String modelCatalogProvider() { return name; }

  protected Map<String, Object> mergedOptions(Map<String, Object> callOptions) {
    return Core.asMap(Core.merge_attributed_options(options, AxRuntimeHooks.strip(callOptions)));
  }

  protected static AxCancellationToken cancellation(Map<String,Object> options){
    if(options==null)return null;
    Object value=options.getOrDefault("cancellation",options.getOrDefault("cancellationToken",options.get("cancellation_token")));
    if(value==null)return null;
    if(!(value instanceof AxCancellationToken token))throw new IllegalArgumentException("cancellation must be an AxCancellationToken");
    return token;
  }
  protected static AxCancellationToken activeCancellation(){return ACTIVE_CANCELLATION.get();}

  public Map<String, Object> chat(Map<String, Object> request) throws Exception {
    return chat(request, Map.of());
  }

  // The call options of the stream being opened on this thread. A service
  // without streaming of its own answers a stream with one chat() reply, and
  // that reply gets the caller's options (stage identity, model choice,
  // cancellation) as a plain chat() call would.
  private static final ThreadLocal<Map<String, Object>> OPENING_STREAM_OPTIONS = new ThreadLocal<>();

  @Override
  public AxChatStream openStream(Map<String, Object> request, Map<String, Object> callOptions, AxCancellationToken cancellation) throws Exception {
    Map<String, Object> previous = OPENING_STREAM_OPTIONS.get();
    OPENING_STREAM_OPTIONS.set(callOptions == null ? Map.of() : callOptions);
    try {
      return openStream(request, cancellation);
    } finally {
      if (previous == null) OPENING_STREAM_OPTIONS.remove(); else OPENING_STREAM_OPTIONS.set(previous);
    }
  }

  /** The call options of the stream being opened on this thread; empty outside openStream. */
  protected static Map<String, Object> openingStreamOptions() {
    Map<String, Object> value = OPENING_STREAM_OPTIONS.get();
    return value == null ? Map.of() : value;
  }

  @Override
  public Iterable<Map<String, Object>> stream(Map<String, Object> request) throws Exception {
    Map<String, Object> callOptions = new LinkedHashMap<>(openingStreamOptions());
    callOptions.remove("stream");
    return AxChatStream.lazy(() -> AxChatStream.fromIterable(java.util.List.of(chat(request, callOptions))));
  }

  // A key from the client's model list stands for that entry's model and brings
  // the entry's defaults underneath the caller's settings. Returns the resolved
  // "request" and "options".
  protected Map<String, Object> resolveModelKey(Map<String, Object> request, Map<String, Object> callOptions, boolean embed) {
    return Core.asMap(Core.resolve_model_key(options, request, callOptions == null ? Map.of() : callOptions, embed ? embedModel : model, embed));
  }

  public Map<String, Object> chat(Map<String, Object> request, Map<String, Object> callOptions) throws Exception {
    AxCancellationToken cancellation=cancellation(callOptions);if(cancellation!=null)cancellation.throwIfCancelled();
    AxRuntimeHooks hooks = AxGlobals.effective(callOptions, runtimeHooks);
    Map<String, Object> resolved = resolveModelKey(Core.coerceChatRequest(request), callOptions, false);
    Map<String, Object> req = Core.asMap(resolved.get("request"));
    callOptions = Core.asMap(resolved.get("options"));
    Core.validate_chat_request(req);
    Map<String, Object> mergedOptions = mergedOptions(callOptions);
    Object rawModel = req.get("model");
    String selectedModel = rawModel == null ? model : String.valueOf(rawModel);
    // Expensive models need confirmation before any request. Only the call
    // options (or a model-key entry) confirm; the client's own options don't.
    Core.provider_require_expensive_model_confirmation(modelCatalogProvider(), selectedModel, options, AxRuntimeHooks.strip(callOptions));
    Map<String, Object> mergedConfig = Core.asMap(Core.merge_model_config(modelConfig, req.get("model_config"), mergedOptions));
    if (mergedOptions.containsKey("stream")) mergedConfig.put("stream", Boolean.TRUE.equals(mergedOptions.get("stream")));
    req = new LinkedHashMap<>(req);
    req.put("model", selectedModel);
    req.put("model_config", mergedConfig);
    lastUsedChatModel = selectedModel;
    lastUsedModelConfig = new LinkedHashMap<>(mergedConfig);
    Map<String, Object> finalRequest = req;
    boolean streaming = Boolean.TRUE.equals(mergedConfig.get("stream"));
    AxGlobals.checkExecution("chat", mergedOptions, Map.of("provider", name, "model", selectedModel, "streaming", streaming));
    if(cancellation!=null)ACTIVE_CANCELLATION.set(cancellation);
    Map<String, Object> attributes = Map.of("ax.operation", "chat", "ax.ai", name, "ax.model", selectedModel, "ax.streaming", streaming);
    AxSpan span = AxGlobals.startSpan(hooks, "ax_llm_chat", "client", attributes, AxGlobals.currentSpan());
    AxGlobals.recordMetric(hooks.meter(), "counter", "ax_llm_requests_total", 1, AxGlobals.labeled(attributes, options, callOptions, false));
    long started = System.nanoTime();
    Throwable failure = null;
    try {
      AxRequestExecutor next = () -> doChat(finalRequest, mergedOptions);
      Object raw = hooks.rateLimiter() == null
          ? next.execute()
          : hooks.rateLimiter().run(next, new AxRateLimitInfo("chat", name, selectedModel, streaming, lastModelUsage == null ? null : new LinkedHashMap<>(lastModelUsage)));
      Map<String, Object> response = Core.asMap(raw);
      lastModelUsage = Core.asMap(response.getOrDefault("model_usage", response.get("modelUsage")));
      AxGlobals.emitUsage("chat", response, mergedOptions, streaming);
      return response;
    } catch (Throwable error) {
      failure = error;
      if (error instanceof Exception exception) throw exception;
      if (error instanceof Error fatal) throw fatal;
      throw new RuntimeException(error);
    } finally {
      if(cancellation!=null)ACTIVE_CANCELLATION.remove();
      if (failure != null) AxGlobals.recordMetric(hooks.meter(), "counter", "ax_llm_errors_total", 1, AxGlobals.labeled(attributes, options, callOptions, true));
      AxGlobals.recordMetric(hooks.meter(), "histogram", "ax_llm_request_duration_ms", (System.nanoTime() - started) / 1_000_000.0, AxGlobals.labeled(attributes, options, callOptions, true));
      AxGlobals.finishSpan(span, failure);
    }
  }

  public Map<String, Object> embed(Map<String, Object> request) throws Exception {
    return embed(request, Map.of());
  }

  public Map<String, Object> embed(Map<String, Object> request, Map<String, Object> callOptions) throws Exception {
    AxCancellationToken cancellation=cancellation(callOptions);if(cancellation!=null)cancellation.throwIfCancelled();
    AxRuntimeHooks hooks = AxGlobals.effective(callOptions, runtimeHooks);
    Map<String, Object> resolved = resolveModelKey(request, callOptions, true);
    request = Core.asMap(resolved.get("request"));
    callOptions = Core.asMap(resolved.get("options"));
    Object texts = request.get("texts");
    if (!(texts instanceof java.util.List<?> list) || list.isEmpty()) throw new AxAIServiceResponseError("Embed texts is empty");
    Object modelValue = request.getOrDefault("embed_model", request.get("embedModel"));
    String selected = modelValue == null ? embedModel : String.valueOf(modelValue);
    if (selected == null || selected.isBlank()) throw new AxAIServiceResponseError("Embed model not set");
    Map<String, Object> req = new LinkedHashMap<>(request);
    req.put("embed_model", selected);
    lastUsedEmbedModel = selected;
    Map<String, Object> mergedOptions = mergedOptions(callOptions);
    AxGlobals.checkExecution("embed", mergedOptions, Map.of("provider", name, "model", selected, "streaming", false));
    if(cancellation!=null)ACTIVE_CANCELLATION.set(cancellation);
    Map<String, Object> attributes = Map.of("ax.operation", "embed", "ax.ai", name, "ax.model", selected, "ax.streaming", false);
    AxSpan span = AxGlobals.startSpan(hooks, "ax_llm_embed", "client", attributes, AxGlobals.currentSpan());
    AxGlobals.recordMetric(hooks.meter(), "counter", "ax_llm_requests_total", 1, AxGlobals.labeled(attributes, options, callOptions, false));
    long started = System.nanoTime();
    Throwable failure = null;
    try {
      AxRequestExecutor next = () -> doEmbed(req, mergedOptions);
      Object raw = hooks.rateLimiter() == null
          ? next.execute()
          : hooks.rateLimiter().run(next, new AxRateLimitInfo("embed", name, selected, false, lastModelUsage == null ? null : new LinkedHashMap<>(lastModelUsage)));
      Map<String, Object> response = Core.asMap(raw);
      lastModelUsage = Core.asMap(response.getOrDefault("model_usage", response.get("modelUsage")));
      AxGlobals.emitUsage("embed", response, mergedOptions, false);
      return response;
    } catch (Throwable error) {
      failure = error;
      if (error instanceof Exception exception) throw exception;
      if (error instanceof Error fatal) throw fatal;
      throw new RuntimeException(error);
    } finally {
      if(cancellation!=null)ACTIVE_CANCELLATION.remove();
      if (failure != null) AxGlobals.recordMetric(hooks.meter(), "counter", "ax_llm_errors_total", 1, AxGlobals.labeled(attributes, options, callOptions, true));
      AxGlobals.recordMetric(hooks.meter(), "histogram", "ax_llm_request_duration_ms", (System.nanoTime() - started) / 1_000_000.0, AxGlobals.labeled(attributes, options, callOptions, true));
      AxGlobals.finishSpan(span, failure);
    }
  }

  public Map<String, Object> complete(Map<String, Object> request) throws Exception {
    return Core.asMap(Core.chat_response_to_completion(chat(Core.coerceChatRequest(request))));
  }

  protected abstract Map<String, Object> doChat(Map<String, Object> request, Map<String, Object> options) throws Exception;
  protected abstract Map<String, Object> doEmbed(Map<String, Object> request, Map<String, Object> options) throws Exception;
}
