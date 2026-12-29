package dev.axllm.ax;

import java.io.ByteArrayOutputStream;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;

public class OpenAICompatibleClient extends AxBaseAI implements AxChatSession.Provider {
  private boolean ownedWorker;
  public java.util.function.Supplier<AiClient> ownedWorkerFactory() {
    if(!ownedWorker && getClass()!=OpenAICompatibleClient.class && getClass()!=OpenAIResponsesClient.class && getClass()!=GoogleGeminiClient.class && getClass()!=AnthropicClient.class)return null;
    var transportFactory=transport==null?null:transport.ownedWorkerFactory();
    if(transport!=null&&transportFactory==null)return null;
    Map<String,Object> snapshot=Core.asMap(Core.ownedCopy(options));
    snapshot.put("api_key",apiKey);snapshot.put("base_url",baseUrl);snapshot.put("model",model);snapshot.put("embed_model",embedModel);snapshot.put("model_config",Core.ownedCopy(modelConfig));
    if(credentialProvider!=null)snapshot.put("credentialProvider",credentialProvider);
    AxRuntimeHooks hooks=runtimeHooks;String sourceId=getId();
    var cache=Core.asMap(Core.ownedCopy(contextCacheEntries));
    return ()->{
      var ownedOptions=Core.asMap(Core.ownedCopy(snapshot));if(transportFactory!=null)ownedOptions.put("transport",transportFactory.get());
      OpenAICompatibleClient owned=new OpenAICompatibleClient(profile,name,ownedOptions,model,embedModel){public String getId(){return sourceId;}};
      owned.runtimeHooks=hooks;owned.ownedWorker=true;
      for(var entry:cache.entrySet())owned.contextCacheEntries.put(entry.getKey(),Core.asMap(Core.ownedCopy(entry.getValue())));
      return owned;
    };
  }
  public AxChatSession openChatSession(Map<String,Object> request,Map<String,Object> options) throws Exception {
    Map<String, Object> resolved = resolveModelKey(request, options, false);
    return new ResponsesChatSession(this,Core.asMap(resolved.get("request")),Core.asMap(resolved.get("options")));
  }
  public interface Transport {
    default java.util.function.Supplier<Transport> ownedWorkerFactory() { return null; }
    Object call(Map<String, Object> request) throws Exception;
    default Object stream(Map<String, Object> request) throws Exception { return call(request); }
    default Object call(Map<String,Object> request,AxCancellationToken cancellation)throws Exception{if(cancellation!=null)cancellation.throwIfCancelled();Object value=call(request);if(cancellation!=null)cancellation.throwIfCancelled();return value;}
    default Object stream(Map<String,Object> request,AxCancellationToken cancellation)throws Exception{if(cancellation!=null)cancellation.throwIfCancelled();Object value=stream(request);if(cancellation!=null)cancellation.throwIfCancelled();return value;}
  }

  static final class RawSseStream implements AutoCloseable {
    private final BufferedReader reader;
    private final Iterator<?> events;
    private final AutoCloseable close;
    private final List<String> dataLines = new ArrayList<>();
    private boolean atStart = true;
    private volatile boolean closed;

    private RawSseStream(BufferedReader reader, Iterator<?> events, AutoCloseable close) {
      this.reader = reader;
      this.events = events;
      this.close = close;
    }

    static RawSseStream from(Object raw) {
      if (raw instanceof InputStream input) {
        return new RawSseStream(new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8)), null, input);
      }
      if (raw instanceof byte[] bytes) {
        ByteArrayInputStream input = new ByteArrayInputStream(bytes);
        return new RawSseStream(new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8)), null, input);
      }
      if (raw instanceof Iterable<?> iterable && !(raw instanceof String)) {
        AutoCloseable close = raw instanceof AutoCloseable closeable ? closeable : () -> {};
        return new RawSseStream(null, iterable.iterator(), close);
      }
      ByteArrayInputStream input = new ByteArrayInputStream(String.valueOf(raw == null ? "" : raw).getBytes(StandardCharsets.UTF_8));
      return new RawSseStream(new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8)), null, input);
    }

    Object nextEvent() throws Exception {
      if (closed) return null;
      if (events != null) {
        while (events.hasNext()) {
          Object event = events.next();
          if ("[DONE]".equals(String.valueOf(event))) { close(); return null; }
          return event;
        }
        close();
        return null;
      }
      while (true) {
        String line = reader.readLine();
        if (line == null) {
          Object event = flushEvent();
          close();
          return event;
        }
        if (atStart) {
          atStart = false;
          if (line.startsWith("\uFEFF")) line = line.substring(1);
        }
        if (line.isEmpty()) {
          Object event = flushEvent();
          if (closed || event != null) return event;
          continue;
        }
        if (line.startsWith(":")) continue;
        int colon = line.indexOf(':');
        String field = colon < 0 ? line : line.substring(0, colon);
        String value = colon < 0 ? "" : line.substring(colon + 1);
        if (value.startsWith(" ")) value = value.substring(1);
        if ("data".equals(field)) dataLines.add(value);
      }
    }

    private Object flushEvent() throws Exception {
      if (dataLines.isEmpty()) return null;
      String payload = String.join("\n", dataLines);
      dataLines.clear();
      if ("[DONE]".equals(payload.trim())) { close(); return null; }
      return Json.parse(payload);
    }

    @Override public void close() throws Exception {
      if (closed) return;
      closed = true;
      close.close();
    }
  }

  public record CredentialRequest(String profile, String operation, String method, String url) {}

  @FunctionalInterface
  public interface CredentialProvider {
    Map<String, String> credentials(CredentialRequest request) throws Exception;
  }

  // Host registries receive a tenant namespace separately from the stable
  // provider:model:contentHash key.
  public interface ContextCacheRegistry {
    Map<String,Object> get(String namespace, String key);
    void set(String namespace, String key, Map<String,Object> entry);
  }

  private static final String MULTIPART_BOUNDARY = "----axllmFormBoundary" + UUID.randomUUID().toString().replace("-", "");

  protected final String profile;
  private final Map<String, Object> descriptor;
  private final String baseUrl;
  private final String apiKey;
  private final String apiVersion;
  private final double timeoutSeconds;
  private final Transport transport;
  private final CredentialProvider credentialProvider;
  private final HttpClient http = HttpClient.newHttpClient();
  private final Map<String, Map<String,Object>> contextCacheEntries = new LinkedHashMap<>();

  public OpenAICompatibleClient(String model) {
    this(Map.of("model", model));
  }

  public OpenAICompatibleClient(Map<String, Object> options) {
    this("openai-compatible", "openai", withDefaultBaseUrl(options == null ? Map.of() : options), "gpt-4.1-mini", "text-embedding-3-small");
  }

  private static final java.util.Set<String> OPENAI_ENV_PROFILES = java.util.Set.of("openai", "openai-responses", "openai-compatible");

  // Built directly without a base_url (or OPENAI_BASE_URL), the generic client
  // talks to OpenAI, as it does in the other languages.
  private static Map<String, Object> withDefaultBaseUrl(Map<String, Object> options) {
    if (options.get("base_url") != null || options.get("baseUrl") != null || Core.env("OPENAI_BASE_URL") != null) return options;
    Map<String, Object> resolved = new LinkedHashMap<>(options);
    resolved.put("base_url", "https://api.openai.com/v1");
    return resolved;
  }

  public OpenAICompatibleClient(String profile, String name, Map<String, Object> options, String defaultModel, String defaultEmbedModel) {
    super(
      name,
      String.valueOf(options.getOrDefault("model", defaultModel)),
      String.valueOf(options.getOrDefault("embed_model", options.getOrDefault("embedModel", defaultEmbedModel))),
      Core.asMap(options.get("model_config")),
      Core.asMap(Core.mapMerge(options, Core.asMap(options.get("options"))))
    );
    this.profile = profile == null || profile.isBlank() ? "openai-compatible" : profile;
    // Only the caller's settings: provider_build_chat_request adds the
    // provider's sampling defaults (as its TS class starts from) under them,
    // after dropping the explicit ones the model rejects.
    this.modelConfig = new LinkedHashMap<>(Core.asMap(options.get("model_config")));
    if (this.profile.equals("google-gemini-decisions")) {
      Core.google_decisions_require_number(this.options.getOrDefault("trueThreshold", this.options.getOrDefault("true_threshold", 0.5)), "trueThreshold", 0, 1);
    }
    if (this.profile.equals("openai-decisions")) {
      Core.decisions_require_number(this.options.getOrDefault("trueThreshold", this.options.getOrDefault("true_threshold", 0.5)), "trueThreshold", 0, 1);
    }
    if (this.profile.equals("typesafe")) {
      Core.typesafe_require_number(this.options.getOrDefault("trueThreshold", this.options.getOrDefault("true_threshold", 0.5)), "trueThreshold", 0, 1);
    }
    Map<String, Object> resolvedOptions = Core.asMap(Core.mapMerge(options, Core.asMap(options.get("options"))));
    this.descriptor = Core.asMap(Core.provider_resolve_descriptor(this.profile, resolvedOptions));
    // OPENAI_BASE_URL and OPENAI_API_KEY belong to OpenAI's own profiles and the
    // generic client: any other provider's key never goes to that host, and the
    // OpenAI key never goes to another provider.
    boolean readsOpenAIEnv = OPENAI_ENV_PROFILES.contains(this.profile);
    Object explicitBaseUrl = options.get("base_url") != null ? options.get("base_url") : options.get("baseUrl");
    String envBaseUrl = readsOpenAIEnv ? Core.env("OPENAI_BASE_URL") : null;
    Object descriptorBaseUrl = this.descriptor.get("baseUrl");
    String resolvedBaseUrl = explicitBaseUrl != null ? String.valueOf(explicitBaseUrl)
        : envBaseUrl != null && !envBaseUrl.isBlank() ? envBaseUrl
        : descriptorBaseUrl != null ? String.valueOf(descriptorBaseUrl)
        : "https://api.openai.com/v1";
    this.baseUrl = resolvedBaseUrl.replaceAll("/+$", "");
    Object explicitApiKey = options.get("api_key") != null ? options.get("api_key") : options.get("apiKey");
    String envApiKey = this.profile.equals("typesafe")
        ? (Core.env("TYPESAFE_APIKEY") != null ? Core.env("TYPESAFE_APIKEY") : Core.env("TYPESAFE_API_KEY"))
        : readsOpenAIEnv ? Core.env("OPENAI_API_KEY") : null;
    this.apiKey = explicitApiKey != null ? String.valueOf(explicitApiKey) : envApiKey;
    this.apiVersion = String.valueOf(this.descriptor.getOrDefault("apiVersion", options.getOrDefault("api_version", options.getOrDefault("apiVersion", ""))));
    Object timeout = options.getOrDefault("timeout", 60.0);
    this.timeoutSeconds = timeout instanceof Number n ? n.doubleValue() : 60.0;
    this.transport = options.get("transport") instanceof Transport t ? t : null;
    Object rawCredentialProvider = options.getOrDefault("credential_provider", options.get("credentialProvider"));
    this.credentialProvider = rawCredentialProvider instanceof CredentialProvider provider ? provider : null;
    if (Core.truthy(this.descriptor.get("authRequired")) &&
        (this.apiKey == null || this.apiKey.isBlank() || "null".equals(this.apiKey)) &&
        this.credentialProvider == null) {
      throw new AxAIServiceAuthenticationError(String.valueOf(Core.provider_missing_api_key_message(this.profile)), null, null, null, null);
    }
  }

  @Override
  public double getEstimatedCost(Map<String, Object> modelUsage) {
    Object modelInfo = options.getOrDefault("modelInfo", options.get("model_info"));
    return Core.asDouble(Core.provider_estimate_cost(modelUsage == null ? Map.of() : modelUsage, modelInfo));
  }

  @Override
  protected String modelCatalogProvider() { return profile; }

  @Override
  public Map<String, Object> getFeatures(String model) {
    return Core.asMap(Core.provider_resolve_features(
      profile,
      model == null || model.isBlank() ? this.model : model,
      options
    ));
  }

  protected Map<String, Object> doChat(Map<String, Object> request, Map<String, Object> options) throws Exception {
    Object realtimeModel = request.getOrDefault("model", model);
    if (Boolean.TRUE.equals(Core.provider_should_use_realtime(profile, String.valueOf(realtimeModel), request, options))) {
      return realtimeChat(request, null);
    }
    Map<String, Object> payload = Core.asMap(Core.provider_build_chat_request(profile, request, options));
    Object stream = payload.get("stream");
    if (Boolean.TRUE.equals(stream)) {
      Object modelName = request.getOrDefault("model", payload.getOrDefault("model", model));
      return Map.of("results", streamEvents(payload, modelName, cancellation(options), options, Core.asMap(Core.provider_response_context(payload, request.getOrDefault("model_config", Map.of()), options))));
    }
    Object modelName = request.getOrDefault("model", payload.getOrDefault("model", model));
    Object raw = contextCacheChat(request, options, payload, modelName);
    if (raw == null) raw = requestJsonRetried(chatOperationPath("chat", modelName, payload), payload, operationMethod("chat"), "openai-responses".equals(descriptor.get("transport")) ? "responses" : "chat", activeCancellation(), options);
    return Core.asMap(Core.provider_normalize_chat_response(profile, raw, name, modelName, profile.equals("google-gemini-decisions") ? Core.google_decisions_response_context(payload, options, request) : profile.equals("openai-decisions") ? Core.decisions_response_context(payload, options, request) : profile.equals("typesafe") ? Core.typesafe_response_context(payload, options, request) : Core.provider_response_context(payload, request.getOrDefault("model_config", Map.of()), options)));
  }

  @Override public void validateChatRequest(Map<String, Object> request) {
    Map<String, Object> req = Core.asMap(resolveModelKey(Core.coerceChatRequest(request), null, false).get("request"));
    req.put("model", req.get("model") == null ? model : req.get("model"));
    req.put("model_config", Core.merge_model_config(modelConfig, req.get("model_config"), options));
    Core.provider_validate_chat_request(profile, req, options);
  }

  protected Map<String, Object> doEmbed(Map<String, Object> request, Map<String, Object> options) throws Exception {
    Map<String, Object> payload = Core.asMap(Core.provider_build_embed_request(profile, request, options));
    Object modelName = request.getOrDefault("embed_model", request.getOrDefault("embedModel", payload.getOrDefault("model", embedModel)));
    String embedUrl = String.valueOf(Core.provider_embed_url(profile, String.valueOf(modelName), options));
    Object raw = requestJsonRetried(embedUrl.isEmpty() ? operationPath("embed", modelName) : embedUrl, payload, operationMethod("embed"), "embed", activeCancellation(), options);
    return Core.asMap(Core.provider_normalize_embed_response(profile, raw, name, modelName));
  }

  @SuppressWarnings("unchecked")
  private Object contextCacheChat(Map<String,Object> request, Map<String,Object> options, Map<String,Object> payload, Object modelName) throws Exception {
    Object rawCfg = options.getOrDefault("contextCache", options.get("context_cache"));
    boolean supported = Core.truthy(Core.asMap(Core.asMap(descriptor.get("features")).get("caching")).get("supported"));
    if (!"google-gemini".equals(profile) || !supported || !Core.truthy(rawCfg)) return null;
    Map<String,Object> cfg = rawCfg instanceof Map<?,?> ? Core.asMap(rawCfg) : new LinkedHashMap<>();
    String explicit = String.valueOf(cfg.getOrDefault("name", cfg.getOrDefault("cacheName", cfg.getOrDefault("cache_name", ""))));
    if (!explicit.isBlank()) {
      Map<String,Object> cached = new LinkedHashMap<>(payload);
      cached.put("cachedContent", explicit);
      return requestJsonRetried(chatOperationPath("chat", modelName, cached), cached, operationMethod("chat"), "chat", activeCancellation(), options);
    }
    List<Object> prompts = Core.asList(request.getOrDefault("chat_prompt", request.getOrDefault("chatPrompt", request.getOrDefault("messages", List.of()))));
    int nonSystem = 0, cachedCount = 0;
    for (Object raw : prompts) {
      Map<String,Object> prompt = Core.asMap(raw);
      if ("system".equals(String.valueOf(prompt.getOrDefault("role", "")))) continue;
      nonSystem++;
      if (Core.truthy(prompt.get("cache"))) cachedCount = nonSystem;
    }
    Map<String,Object> cacheBody = new LinkedHashMap<>();
    for (String key : List.of("systemInstruction", "tools", "toolConfig")) if (payload.containsKey(key)) cacheBody.put(key, payload.get(key));
    List<Object> contents = Core.asList(payload.getOrDefault("contents", List.of()));
    if (cachedCount > 0) cacheBody.put("contents", new ArrayList<>(contents.subList(0, Math.min(cachedCount, contents.size()))));
    if (!cacheBody.containsKey("systemInstruction") && Core.asList(cacheBody.get("contents")).isEmpty()) return null;
    String encoded = String.valueOf(Core.jsonStableStringify(cacheBody));
    int minTokens = Core.asInt(cfg.getOrDefault("minTokens", cfg.getOrDefault("min_tokens", 2048)));
    boolean eligible = Math.ceil(encoded.length() / 4.0) >= minTokens;
    int ttlSeconds = Core.asInt(cfg.getOrDefault("ttlSeconds", cfg.getOrDefault("ttl_seconds", 3600)));
    long refreshWindow = (long)(Core.asDouble(cfg.getOrDefault("refreshWindowSeconds", cfg.getOrDefault("refresh_window_seconds", 300))) * 1000);
    String contentHash;
    try { contentHash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(encoded.getBytes(StandardCharsets.UTF_8))); }
    catch (Exception error) { throw new AxAIServiceError("Unable to hash context cache content: " + error.getMessage()); }
    String cacheKey = profile + ":" + modelName + ":" + contentHash;
    String namespace = String.valueOf(cfg.getOrDefault("namespace", "default"));
    ContextCacheRegistry registry = cfg.get("registry") instanceof ContextCacheRegistry value ? value : null;
    java.util.function.Supplier<Map<String,Object>> getEntry = () -> {
      Map<String,Object> value = registry == null ? contextCacheEntries.get(cacheKey) : registry.get(namespace, cacheKey);
      return value == null ? new LinkedHashMap<>() : new LinkedHashMap<>(value);
    };
    java.util.function.Consumer<Map<String,Object>> setEntry = value -> {
      if (registry == null) contextCacheEntries.put(cacheKey, new LinkedHashMap<>(value)); else registry.set(namespace, cacheKey, new LinkedHashMap<>(value));
    };
    Map<String,Object> plan = Core.asMap(Core.ai_context_cache_plan(true, true, "", getEntry.get(), System.currentTimeMillis(), refreshWindow, eligible));
    String[] cacheName = {String.valueOf(plan.getOrDefault("cacheName", ""))};
    java.util.function.Function<Object,Long> expiry = value -> {
      Object raw = Core.asMap(value).getOrDefault("expireTime", Core.asMap(value).get("expire_time"));
      long millis = raw instanceof Number n ? n.longValue() : 0;
      if (raw instanceof String text) try { millis = Instant.parse(text).toEpochMilli(); } catch (RuntimeException ignored) {}
      return (long)Core.asDouble(Core.ai_context_cache_expiry(millis, System.currentTimeMillis()));
    };
    java.util.function.Function<Object,Object> callOp = value -> {
      Map<String,Object> op = Core.asMap(value);
      try {
        String endpoint = String.valueOf(op.get("path"));
        if (op.get("base_url") != null) endpoint = String.valueOf(op.get("base_url")).replaceAll("/+$", "") + endpoint;
        return requestJsonRetried(endpoint, Core.asMap(op.get("request")), String.valueOf(op.getOrDefault("method", "POST")), "chat", activeCancellation(), options);
      }
      catch (Exception error) { if (error instanceof RuntimeException runtime) throw runtime; throw new RuntimeException(error); }
    };
    java.util.function.BooleanSupplier create = () -> {
      try {
        Map<String,Object> ops = Core.asMap(Core.ai_gemini_cache_ops("", ttlSeconds, apiKey, String.valueOf(modelName), cacheBody, options));
        Object created = callOp.apply(ops.get("create"));
        cacheName[0] = String.valueOf(Core.asMap(created).getOrDefault("name", ""));
        long expiresAt = expiry.apply(created);
        if (cacheName[0].isBlank() || expiresAt == 0) return false;
        setEntry.accept(new LinkedHashMap<>(Map.of("cacheName", cacheName[0], "expiresAt", expiresAt)));
        return true;
      } catch (AxAIServiceError error) { return false; }
    };
    String action = String.valueOf(plan.getOrDefault("action", "none"));
    if ("refresh".equals(action)) {
      try {
        Map<String,Object> ops = Core.asMap(Core.ai_gemini_cache_ops(cacheName[0], ttlSeconds, apiKey, String.valueOf(modelName), cacheBody, options));
        Object refreshed = callOp.apply(ops.get("update"));
        long expiresAt = expiry.apply(refreshed);
        if (expiresAt == 0) throw new AxAIServiceResponseError("Gemini cache refresh omitted a future expireTime", refreshed);
        setEntry.accept(new LinkedHashMap<>(Map.of("cacheName", cacheName[0], "expiresAt", expiresAt)));
      } catch (AxAIServiceError error) {
        if (!create.getAsBoolean()) return requestJsonRetried(chatOperationPath("chat", modelName, payload), payload, operationMethod("chat"), "chat", activeCancellation(), options);
      }
    } else if ("create".equals(action)) {
      if (!create.getAsBoolean()) return requestJsonRetried(chatOperationPath("chat", modelName, payload), payload, operationMethod("chat"), "chat", activeCancellation(), options);
    } else if ("none".equals(action)) return null;
    if (cacheName[0].isBlank()) return null;
    Map<String,Object> cached = new LinkedHashMap<>(payload);
    cached.remove("systemInstruction"); cached.remove("tools"); cached.remove("toolConfig");
    cached.put("contents", new ArrayList<>(contents.subList(Math.min(cachedCount, contents.size()), contents.size())));
    cached.put("cachedContent", cacheName[0]);
    try {
      return requestJsonRetried(chatOperationPath("chat", modelName, cached), cached, operationMethod("chat"), "chat", activeCancellation(), options);
    } catch (AxAIServiceError error) {
      if (!Core.truthy(Core.ai_context_cache_rejection(error.status == null ? 0 : error.status, error.responseBody))) throw error;
      Map<String,Object> recovery = Core.asMap(Core.ai_context_cache_recovery(getEntry.get(), cacheName[0], registry != null));
      if (Core.truthy(recovery.get("invalidated"))) {
        if (registry != null) registry.set(namespace, cacheKey, Core.asMap(recovery.get("externalEntry")));
        else if (Core.truthy(recovery.get("deleteInMemory"))) contextCacheEntries.remove(cacheKey);
      }
      return requestJsonRetried(chatOperationPath("chat", modelName, payload), payload, operationMethod("chat"), "chat", activeCancellation(), options);
    }
  }

  protected List<Map<String, Object>> streamEvents(Map<String, Object> payload, Object modelName, AxCancellationToken cancellation) throws Exception {
    return streamEvents(payload, modelName, cancellation, options);
  }

  protected AxChatStream streamEventsIncremental(Map<String, Object> payload, Object modelName, AxCancellationToken cancellation) throws Exception {
    return streamEventsIncremental(payload, modelName, cancellation, options);
  }

  // errorOptions are the call's merged options; their includeRequestBodyInErrors
  // decides whether a provider error keeps the request body.
  protected List<Map<String, Object>> streamEvents(Map<String, Object> payload, Object modelName, AxCancellationToken cancellation, Map<String, Object> errorOptions) throws Exception {
    return streamEvents(payload, modelName, cancellation, errorOptions, Core.asMap(Core.provider_response_context(payload, Map.of(), errorOptions)));
  }

  protected List<Map<String, Object>> streamEvents(Map<String, Object> payload, Object modelName, AxCancellationToken cancellation, Map<String, Object> errorOptions, Map<String, Object> responseContext) throws Exception {
    List<Map<String, Object>> out = new ArrayList<>();
    try (AxChatStream stream = streamEventsIncremental(payload, modelName, cancellation, errorOptions, responseContext)) {
      for (Map<String, Object> event : stream) out.add(event);
    }
    return out;
  }

  protected AxChatStream streamEventsIncremental(Map<String, Object> payload, Object modelName, AxCancellationToken cancellation, Map<String, Object> errorOptions) throws Exception {
    return streamEventsIncremental(payload, modelName, cancellation, errorOptions, Core.asMap(Core.provider_response_context(payload, Map.of(), errorOptions)));
  }

  protected AxChatStream streamEventsIncremental(Map<String, Object> payload, Object modelName, AxCancellationToken cancellation, Map<String, Object> errorOptions, Map<String, Object> responseContext) throws Exception {
    if(cancellation!=null)cancellation.throwIfCancelled();
    // The call's retry options, else the client's (TS: options.retry ?? this.retry).
    Map<String, Object> retryCfg = Core.asMap(Core.resolve_stream_retry(errorOptions == null ? options : errorOptions));
    double initialDelay = Core.asDouble(retryCfg.getOrDefault("initial_delay_ms", 1000));
    double maxDelay = Core.asDouble(retryCfg.getOrDefault("max_delay_ms", 60000));
    double backoff = Core.asDouble(retryCfg.getOrDefault("backoff_factor", 2));
    int startAttempt = 0;
    while (true) {
      // The stream's request goes through apiCall's request-layer retry; its
      // first event is read once, as TS reads it after apiCall returns, and a
      // failure to read it surfaces.
      RawSseStream raw = requestSseRetried(chatOperationPath("stream_chat", modelName, payload), payload, modelName, cancellation, errorOptions, retryCfg);
      Object first;
      try {
        first = raw.nextEvent();
      } catch (Exception failure) {
        try { raw.close(); } catch (Exception ignored) {}
        if (failure instanceof AxAIServiceError serviceError) throw serviceError;
        throw networkError(failure, null);
      }
      // The first frame has its own retry budget and no jitter.
      Map<String, Object> state = new LinkedHashMap<>();
      Map<String, Object> firstNormalized;
      try {
        if (first != null && Core.truthy(Core.provider_should_retry_stream_start(profile, first, modelName, responseContext, retryCfg, startAttempt))) {
          raw.close();
          startAttempt++;
          double delay = Math.min(initialDelay * Math.pow(backoff, startAttempt - 1), maxDelay);
          requestRetrySleep(delay, cancellation);
          continue;
        }
        firstNormalized = first == null ? null : Core.asMap(Core.provider_normalize_stream_delta(profile, first, state, name, modelName, responseContext));
      } catch (RuntimeException failure) {
        try { raw.close(); } catch (Exception ignored) {}
        throw failure;
      }
      boolean[] emitFirst = {firstNormalized != null};
      RawSseStream selectedRaw = raw;
      return new AxChatStream(
        () -> {
          if(cancellation!=null)cancellation.throwIfCancelled();
          if (emitFirst[0]) { emitFirst[0] = false; return firstNormalized; }
          try {
            Object event = selectedRaw.nextEvent();
            if(cancellation!=null)cancellation.throwIfCancelled();
            return event == null ? null : Core.asMap(Core.provider_normalize_stream_delta(profile, event, state, name, modelName, responseContext));
          } catch (AxAIServiceError error) {
            throw error;
          } catch (Exception error) {
            if(cancellation!=null&&cancellation.cancelled())cancellation.throwIfCancelled();
            throw new AxAIServiceStreamTerminatedError(error.getMessage() == null ? error.toString() : error.getMessage(), null, true);
          }
        },
        selectedRaw
      );
    }
  }

  @Override public AxChatStream openStream(Map<String, Object> request) throws Exception {return openStream(request,null);}

  @Override public AxChatStream openStream(Map<String,Object> request,AxCancellationToken cancellation)throws Exception {return openStream(request,Map.of(),cancellation);}

  @Override public Map<String, Object> chat(Map<String, Object> request, Map<String, Object> callOptions) throws Exception {
    if (!"openai-decisions".equals(profile) && !"google-gemini-decisions".equals(profile)) return super.chat(request, callOptions);
    var inherited = cancellation(options);
    var perCall = cancellation(callOptions);
    boolean merge = inherited != null && perCall != null && inherited != perCall;
    var token = merge ? new AxCancellationToken() : inherited != null ? inherited : perCall;
    var subscriptions = new java.util.ArrayList<AxCancellationToken.Subscription>();
    try {
      if (merge) {
        subscriptions.add(inherited.subscribe(() -> token.cancel(inherited.reason())));
        subscriptions.add(perCall.subscribe(() -> token.cancel(perCall.reason())));
      }
      if (token != null) token.throwIfCancelled();
      var resolved = new LinkedHashMap<String,Object>(callOptions == null ? Map.of() : callOptions);
      if (token != null) resolved.put("cancellation", token);
      return super.chat(request, resolved);
    } finally {
      for (var subscription : subscriptions) subscription.close();
    }
  }

  @Override public Map<String, Object> embed(Map<String, Object> request, Map<String, Object> callOptions) throws Exception {
    return super.embed(request, callOptions);
  }

  @Override public AxChatStream openStream(Map<String,Object> request,Map<String,Object> options,AxCancellationToken cancellation)throws Exception {
    Map<String, Object> resolved = resolveModelKey(Core.coerceChatRequest(request), options, false);
    request = Core.asMap(resolved.get("request"));
    Map<String,Object> callOptions=new LinkedHashMap<>(Core.asMap(resolved.get("options")));
    if(Boolean.FALSE.equals(getFeatures((String)request.get("model")).get("streaming"))) {
      callOptions.put("stream",false);if(cancellation!=null)callOptions.put("cancellation",cancellation);
      return AxChatStream.fromIterable(List.of(chat(request,callOptions)));
    }
    if(cancellation!=null)cancellation.throwIfCancelled();
    Map<String, Object> req = Core.coerceChatRequest(request);
    Core.validate_chat_request(req);
    callOptions.put("stream",true);if(cancellation!=null)callOptions.put("cancellation",cancellation);
    AxRuntimeHooks hooks = AxGlobals.effective(callOptions, runtimeHooks);
    Map<String, Object> streamOptions = mergedOptions(callOptions);
    Map<String, Object> modelConfig = Core.asMap(Core.merge_model_config(modelConfig(), req.get("model_config"), streamOptions));
    modelConfig.put("stream", true);
    // A request without a model, or with a null one (AxGen sends one when the
    // forward names no model), uses the client's model, as chat() does.
    Object requestedModel = req.get("model");
    req.put("model", requestedModel == null ? model : requestedModel);
    req.put("model_config", modelConfig);
    // Streamed requests skip chat(), so gate them here the same way: only the
    // stream call's options (or a model-key entry) confirm an expensive model.
    Core.provider_require_expensive_model_confirmation(modelCatalogProvider(), String.valueOf(req.get("model") == null ? model : req.get("model")), this.options, AxRuntimeHooks.strip(callOptions));
    Map<String, Object> payload = Core.asMap(Core.provider_build_chat_request(profile, req, streamOptions));
    Object modelName = req.getOrDefault("model", payload.getOrDefault("model", model));
    String selectedModel = String.valueOf(modelName);
    AxGlobals.checkExecution("chat", streamOptions, Map.of("provider", name, "model", selectedModel, "streaming", true));
    lastUsedChatModel = selectedModel;
    lastUsedModelConfig = new LinkedHashMap<>(modelConfig);
    Map<String, Object> spanAttributes = Map.of("ax.operation", "chat", "ax.ai", name, "ax.model", selectedModel, "ax.streaming", true);
    AxSpan span = AxGlobals.startSpan(hooks, "ax_llm_chat", "client", spanAttributes, AxGlobals.currentSpan());
    AxGlobals.recordMetric(hooks.meter(), "counter", "ax_llm_requests_total", 1, AxGlobals.labeled(spanAttributes, this.options, callOptions, false));
    // The duration and errors carry the custom labels cut to 100 characters.
    Map<String, Object> attributes = AxGlobals.labeled(spanAttributes, this.options, callOptions, true);
    long started = System.nanoTime();
    Throwable failure = null;
    try {
      AxRequestExecutor next = () -> Boolean.TRUE.equals(Core.provider_should_use_realtime(profile, selectedModel, req, streamOptions))
          ? realtimeStream(req) : streamEventsIncremental(payload, modelName, cancellation, streamOptions, Core.asMap(Core.provider_response_context(payload, req.getOrDefault("model_config", Map.of()), streamOptions)));
      Object raw = hooks.rateLimiter() == null
          ? next.execute()
          : hooks.rateLimiter().run(next, new AxRateLimitInfo("chat", name, selectedModel, true, lastModelUsage == null ? null : new LinkedHashMap<>(lastModelUsage)));
      if (!(raw instanceof AxChatStream source)) throw new AxAIServiceResponseError("rate limiter returned a non-stream response", raw);
      Iterator<Map<String, Object>> iterator = source.iterator();
      Map<String, Object>[] lastUsage = new Map[] {null};
      return new AxChatStream(
        () -> {
          if(cancellation!=null)cancellation.throwIfCancelled();
          if (!iterator.hasNext()) return null;
          Map<String, Object> value = iterator.next();
          if (value.get("model_usage") instanceof Map<?, ?> || value.get("modelUsage") instanceof Map<?, ?>) lastUsage[0] = value;
          return value;
        },
        source,
        (streamFailure, cancelled) -> {
          Throwable terminal = streamFailure;
          if (terminal == null && cancelled) terminal = new AxAIServiceStreamTerminatedError("stream cancelled", null, true);
          if (terminal == null) AxGlobals.emitUsage("chat", lastUsage[0] == null ? Map.of() : lastUsage[0], streamOptions, true);
          if (terminal != null) AxGlobals.recordMetric(hooks.meter(), "counter", "ax_llm_errors_total", 1, attributes);
          AxGlobals.recordMetric(hooks.meter(), "histogram", "ax_llm_request_duration_ms", (System.nanoTime() - started) / 1_000_000.0, attributes);
          AxGlobals.finishSpan(span, terminal);
        }
      );
    } catch (Throwable error) {
      failure = error;
      if (error instanceof Exception exception) throw exception;
      if (error instanceof Error fatal) throw fatal;
      throw new RuntimeException(error);
    } finally {
      if (failure != null) {
        AxGlobals.recordMetric(hooks.meter(), "counter", "ax_llm_errors_total", 1, attributes);
        AxGlobals.recordMetric(hooks.meter(), "histogram", "ax_llm_request_duration_ms", (System.nanoTime() - started) / 1_000_000.0, attributes);
        AxGlobals.finishSpan(span, failure);
      }
    }
  }

  @Override public AxChatStream stream(Map<String, Object> request) { return AxChatStream.lazy(() -> openStream(request)); }
  @Override public Iterable<Map<String,Object>> stream(Map<String,Object> request,AxCancellationToken cancellation){return AxChatStream.lazy(()->openStream(request,cancellation));}

  public Map<String, Object> transcribe(Map<String, Object> request) throws Exception {
    return transcribe(request,Map.of());
  }

  @Override public Map<String,Object> transcribe(Map<String,Object> request,Map<String,Object> options)throws Exception{
    AxCancellationToken cancellation=cancellation(options);if(cancellation!=null)cancellation.throwIfCancelled();
    Map<String, Object> descriptor = Core.asMap(Core.provider_operation_descriptor(profile, "transcribe"));
    Object modelName = request.getOrDefault("model", descriptor.getOrDefault("defaultModel", model));
    AxGlobals.checkExecution("transcribe", mergedOptions(options), Map.of("provider", name, "model", String.valueOf(modelName)));
    Map<String, Object> payload = Core.asMap(Core.provider_build_transcribe_request(profile, request));
    String bodyKey = "multipart".equals(String.valueOf(descriptor.getOrDefault("body", "json"))) ? "data" : "json";
    Map<String, Object> query = Core.asMap(payload.remove("query"));
    String endpoint = operationPath("transcribe", modelName);
    if (!query.isEmpty()) {
      List<String> parts = new ArrayList<>();
      for (Map.Entry<String, Object> entry : query.entrySet()) {
        parts.add(URLEncoder.encode(entry.getKey(), StandardCharsets.UTF_8) + "=" + URLEncoder.encode(String.valueOf(entry.getValue()), StandardCharsets.UTF_8));
      }
      endpoint += (endpoint.contains("?") ? "&" : "?") + String.join("&", parts);
    }
    Object raw = requestJson(endpoint, payload, false, bodyKey, false, operationMethod("transcribe"), "transcribe", cancellation, mergedOptions(options));
    if ("meta".equals(profile) && raw instanceof String) {
      List<Object> events = new ArrayList<>();
      for (Object event : iterSseJson(raw)) events.add(event);
      raw = Map.of("events", events);
    }
    return Core.asMap(Core.provider_normalize_transcribe_response(profile, raw, request));
  }

  public Map<String, Object> speak(Map<String, Object> request) throws Exception {
    return speak(request,Map.of());
  }

  @Override public Map<String,Object> speak(Map<String,Object> request,Map<String,Object> options)throws Exception{
    AxCancellationToken cancellation=cancellation(options);if(cancellation!=null)cancellation.throwIfCancelled();
    Map<String, Object> callOptions = mergedOptions(options);
    Map<String, Object> descriptor = Core.asMap(Core.provider_resolve_speak_operation(profile, request, callOptions));
    Object modelName = request.getOrDefault("model", descriptor.getOrDefault("defaultModel", model));
    AxGlobals.checkExecution("speak", callOptions, Map.of("provider", name, "model", String.valueOf(modelName)));
    Map<String, Object> payload = Core.asMap(Core.provider_build_speak_request(profile, request));
    if ("openai-realtime-speech".equals(descriptor.get("dialect"))) {
      Object override = callOptions.get("_realtime_transport");
      var response = realtimeChat(payload, override instanceof RealtimeTransport transport ? transport : null, null, cancellation);
      if (cancellation != null) cancellation.throwIfCancelled();
      var result = Core.asMap(Core._openai_realtime_speech_result(response, request));
      if ("wav".equals(result.get("format"))) {
        byte[] pcm = java.util.Base64.getDecoder().decode(String.valueOf(result.get("data")));
        var header = Core.asList(Core._openai_realtime_wav_header(pcm.length));
        byte[] audio = new byte[header.size() + pcm.length];
        for (int i = 0; i < header.size(); i++) audio[i] = (byte) Core.asInt(header.get(i));
        System.arraycopy(pcm, 0, audio, header.size(), pcm.length);
        result.put("data", java.util.Base64.getEncoder().encodeToString(audio));
      }
      return result;
    }
    String bodyKey = "multipart".equals(String.valueOf(descriptor.getOrDefault("body", "json"))) ? "data" : "json";
    boolean binary = "binary".equals(String.valueOf(descriptor.get("response")));
    Object raw = requestJson(operationPath("speak", modelName, descriptor), payload, false, bodyKey, binary, String.valueOf(descriptor.getOrDefault("method", "POST")), "speak", cancellation, callOptions);
    // As TS's axFetchJsonSpeech: a JSON body arrives parsed, and a binary one
    // as base64 with its Content-Type, which names its mime type.
    Object contentType = null;
    if (raw instanceof BinaryBody body) {
      raw = body.data();
      contentType = body.contentType().isEmpty() ? null : body.contentType();
    }
    return Core.asMap(Core.provider_normalize_speak_response(profile, raw, request, contentType));
  }

  /** A binary response body as base64 text, with its Content-Type. */
  record BinaryBody(String data, String contentType) {}

  public Iterable<Map<String, Object>> realtime(Iterable<?> events) {
    List<Map<String, Object>> out = new ArrayList<>();
    Map<String, Object> state = new LinkedHashMap<>();
    for (Object event : events) out.add(Core.asMap(Core.provider_normalize_realtime_event(profile, event, state, name, model)));
    return out;
  }

  public Map<String, Object> realtimeAudioSetup(Map<String, Object> request) {
    return Core.asMap(Core.provider_build_realtime_audio_setup(profile, request, options));
  }

  public List<Object> realtimeAudioInput(Map<String, Object> request) {
    return Core.asList(Core.provider_build_realtime_audio_input(profile, request));
  }

  /** Transport seam for the realtime turn driver: a ScriptedRealtimeTransport for
   * deterministic offline turns, the JDK-WebSocket-backed transport for live ones. */
  @FunctionalInterface public interface SessionWebSocketFactory {
    RealtimeTransport connect(String url, Map<String,String> headers);
  }
  RealtimeTransport openSessionSocket(SessionWebSocketFactory factory, String modelName) throws Exception {
    String endpoint=operationPath("stream_chat",modelName);
    String target=endpoint.startsWith("http://") || endpoint.startsWith("https://")?endpoint:baseUrl+endpoint;
    Map<String,Object> resolved=headers();
    if(credentialProvider!=null) {
      Map<String,String> fresh=credentialProvider.credentials(new CredentialRequest(profile,"stream_chat","GET",target));
      if(fresh==null)throw new AxAIServiceAuthenticationError("credential_provider returned null headers",null,null,null,null);
      resolved.putAll(fresh);
    }
    Map<String,String> headers=new LinkedHashMap<>();resolved.forEach((key,value)->headers.put(key,String.valueOf(value)));
    return factory.connect(target.replaceFirst("^https:","wss:").replaceFirst("^http:","ws:"),headers);
  }
  public interface RealtimeTransport {
    void send(Map<String, Object> event);
    Map<String, Object> recv();
    void close();
  }

  public static final class ScriptedRealtimeTransport implements RealtimeTransport {
    private final java.util.Deque<Map<String, Object>> inbound = new java.util.ArrayDeque<>();
    public final List<Map<String, Object>> sent = new ArrayList<>();
    private final java.util.concurrent.CountDownLatch ended = new java.util.concurrent.CountDownLatch(1);
    private boolean meta = false;
    public ScriptedRealtimeTransport(List<?> inbound) {
      for (Object event : inbound) { Map<String, Object> frame = Core.asMap(event); this.inbound.add(frame); if (frame.containsKey("sessionId") && !frame.containsKey("type")) meta = true; }
    }
    public void send(Map<String, Object> event) { sent.add(event); if ("endStream".equals(event.get("type"))) ended.countDown(); }
    public Map<String, Object> recv() {
      if (!inbound.isEmpty()) return inbound.poll();
      try { if (meta && !ended.await(30, java.util.concurrent.TimeUnit.SECONDS)) throw new AxAIServiceError("scripted realtime input did not finish"); }
      catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new AxAIServiceError("scripted realtime interrupted"); }
      return null;
    }
    public void close() { ended.countDown(); }
  }

  // Bridges the JDK WebSocket's async, fragment-delivering listener to a blocking
  // recv(): onText/onBinary reassemble fragments and enqueue whole messages; recv()
  // polls the queue. request(1) drives the one-at-a-time backpressure the JDK API needs.
  static final class WebSocketRealtimeTransport implements RealtimeTransport {
    private static final Object CLOSED = new Object();
    private final java.net.http.WebSocket ws;
    private final boolean persistent;
    private final java.util.concurrent.BlockingQueue<Object> queue = new java.util.concurrent.LinkedBlockingQueue<>();
    private final StringBuilder buffer = new StringBuilder();
    private final java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();

    // A failed handshake keeps its HTTP response, whose request URI holds the
    // Gemini Live ?key= credential, so the failure is rethrown without it.
    private static java.net.http.WebSocket connected(java.util.concurrent.CompletableFuture<java.net.http.WebSocket> connecting) {
      try { return connecting.join(); }
      catch (java.util.concurrent.CompletionException failure) {
        if (!(failure.getCause() instanceof java.net.http.WebSocketHandshakeException handshake)) throw failure;
        int status = handshake.getResponse() == null ? 0 : handshake.getResponse().statusCode();
        throw new java.util.concurrent.CompletionException(new IOException("realtime WebSocket handshake returned HTTP " + status));
      }
    }

    WebSocketRealtimeTransport(String url, Map<String, String> headers) {
      this(url, headers, false, 30000);
    }

    WebSocketRealtimeTransport(String url, Map<String, String> headers, boolean persistent, long timeoutMillis) {
      this.persistent = persistent;
      java.net.http.WebSocket.Builder builder = HttpClient.newHttpClient().newWebSocketBuilder()
          .connectTimeout(java.time.Duration.ofMillis(timeoutMillis));
      for (Map.Entry<String, String> header : headers.entrySet()) builder.header(header.getKey(), header.getValue());
      URI uri;
      try { uri = URI.create(url); }
      catch (IllegalArgumentException invalid) { throw new IllegalArgumentException("realtime WebSocket URL is invalid"); }
      this.ws = connected(builder.buildAsync(uri, new java.net.http.WebSocket.Listener() {
        @Override public java.util.concurrent.CompletionStage<?> onText(java.net.http.WebSocket socket, CharSequence data, boolean last) {
          buffer.append(data);
          if (last) { queue.offer(buffer.toString()); buffer.setLength(0); }
          socket.request(1);
          return null;
        }
        // Gemini Live sends its JSON messages as binary frames. The JDK's default
        // onBinary discards them. Copy each fragment now (the buffer is reused
        // once this returns) and decode the whole message, since a UTF-8
        // character can span fragments.
        @Override public java.util.concurrent.CompletionStage<?> onBinary(java.net.http.WebSocket socket, java.nio.ByteBuffer data, boolean last) {
          byte[] fragment = new byte[data.remaining()];
          data.get(fragment);
          bytes.writeBytes(fragment);
          if (last) { queue.offer(bytes.toString(java.nio.charset.StandardCharsets.UTF_8)); bytes.reset(); }
          socket.request(1);
          return null;
        }
        @Override public void onError(java.net.http.WebSocket socket, Throwable error) { queue.offer(new AxAIServiceError(error.toString())); }
        @Override public java.util.concurrent.CompletionStage<?> onClose(java.net.http.WebSocket socket, int statusCode, String reason) {
          queue.offer(statusCode == 1000 ? CLOSED : new AxAIServiceError("realtime WebSocket closed abnormally (code " + statusCode + ")" + (reason == null || reason.isEmpty() ? "" : ": " + reason)));
          return null;
        }
      }));
      this.ws.request(1);
    }
    public void send(Map<String, Object> event) {
      if ("binary".equals(String.valueOf(event.get("type")))) {
        byte[] bytes = Base64.getDecoder().decode(String.valueOf(event.getOrDefault("data", "")));
        ws.sendBinary(java.nio.ByteBuffer.wrap(bytes), true).join();
      } else {
        ws.sendText(Json.stringify(event), true).join();
      }
    }
    public Map<String, Object> recv() {
      try {
        Object item = persistent ? queue.take() : queue.poll(30, java.util.concurrent.TimeUnit.SECONDS);
        if (item == null) throw new AxAIServiceError("realtime WebSocket timed out");
        if (item instanceof RuntimeException error) throw error;
        if (item == CLOSED) return null;
        return Core.asMap(Json.parse((String) item));
      } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new AxAIServiceError("realtime WebSocket interrupted"); }
    }
    public void close() { ws.abort(); queue.offer(CLOSED); }
  }

  /** A persistent Gemini Live interaction with one event reader. */
  public static final class GeminiLiveSession implements AutoCloseable {
    private static final String SILENCE = Base64.getEncoder().encodeToString(new byte[6400]);
    private final String model;
    private final String interactionId;
    private final RealtimeTransport transport;
    private final Map<String, Object> state;
    private final Map<String, Object> options;
    private final java.util.Deque<Map<String, Object>> pending = new java.util.ArrayDeque<>();
    private final Object readLock = new Object();
    private final long timeoutMillis;
    private final java.util.concurrent.ScheduledExecutorService timers =
        java.util.concurrent.Executors.newSingleThreadScheduledExecutor(task -> {
          Thread thread = new Thread(task, "ax-gemini-live");
          thread.setDaemon(true);
          return thread;
        });
    private java.util.concurrent.ScheduledFuture<?> silence;
    private long silenceGeneration;
    private boolean closed;
    private RuntimeException error;

    private GeminiLiveSession(String model, String id, Map<String, Object> connect,
        RealtimeTransport transport, long timeoutMillis, Map<String, Object> options) {
      this.model = model;
      this.interactionId = id;
      this.transport = transport;
      this.timeoutMillis = timeoutMillis;
      this.options = new LinkedHashMap<>(options);
      this.state = Core.asMap(Core.gemini_live_session_state(model));
      var setup = deadline("connection");
      try {
        transport.send(connect);
        while (state.get("phase").equals("connecting")) {
          receive();
          synchronized (this) {
            if (closed) throw error == null ? new AxAIServiceError("Gemini Live disconnected during setup") : error;
          }
        }
        synchronized (this) {
          if (isDuplex()) scheduleSilence(200);
        }
      } catch (RuntimeException failure) {
        finish(failure);
        throw failure;
      } finally {
        setup.cancel(false);
      }
    }

    public String model() { return model; }
    public String interactionId() { return interactionId; }

    private boolean isDuplex() { return model.equals("gemini-live-duplex-1"); }

    private java.util.concurrent.ScheduledFuture<?> deadline(String operation) {
      return timers.schedule(() -> finish(new AxAIServiceError("Gemini Live " + operation + " timed out")),
          timeoutMillis, java.util.concurrent.TimeUnit.MILLISECONDS);
    }

    private void finish(RuntimeException failure) {
      synchronized (this) {
        if (closed) return;
        closed = true;
        error = failure;
        if (silence != null) silence.cancel(false);
        timers.shutdown();
      }
      transport.close();
    }

    @Override public void close() { finish(new AxAIServiceError("Gemini Live session closed")); }

    private void receive() {
      RuntimeException failure = null;
      boolean terminal = false;
      try {
        Map<String, Object> event = transport.recv();
        synchronized (this) {
          if (closed) return;
          if (event == null) {
            throw new AxAIServiceError(Boolean.TRUE.equals(state.get("reconnect"))
                ? "Gemini Live interaction requires reconnection"
                : "Gemini Live transport closed before completion");
          }
          for (Object item : Core.asList(Core.gemini_live_session_receive(state, event))) {
            pending.addLast(Core.asMap(item));
          }
          String phase = String.valueOf(state.get("phase"));
          terminal = phase.equals("completed") || phase.equals("cancelled");
          if (phase.equals("cancelled")) failure = new AxAIServiceError("Gemini Live interaction cancelled");
        }
      } catch (RuntimeException caught) {
        failure = caught;
      }
      if (terminal || failure != null) finish(failure);
    }

    /** Read the next normalized event. Returns null after completion. */
    public Map<String, Object> nextEvent() {
      Map<String, Object> next;
      synchronized (readLock) {
        for (;;) {
          synchronized (this) {
            if (!pending.isEmpty()) {
              next = pending.removeFirst();
              break;
            }
            if (closed) {
              if (error != null) throw error;
              return null;
            }
          }
          receive();
        }
      }
      if (next.containsKey("token_delta")) {
        var usage = Map.of("ai", "GoogleGeminiAI", "model", model, "tokens", next.get("token_delta"));
        AxGlobals.emitUsage("chat", Map.of("model_usage", usage, "remote_session_id", interactionId), options, true);
      }
      return next;
    }

    private void scheduleSilence(long delay) {
      if (closed || !state.get("phase").equals("connected")) return;
      if (silence != null) silence.cancel(false);
      long generation = ++silenceGeneration;
      silence = timers.schedule(() -> {
        synchronized (this) {
          if (closed || generation != silenceGeneration || !state.get("phase").equals("connected")) return;
          send(Map.of("type", "audio", "data", SILENCE), true);
        }
      }, delay, java.util.concurrent.TimeUnit.MILLISECONDS);
    }

    private synchronized void send(Map<String, Object> command, boolean padding) {
      if (closed) throw new AxAIServiceError("Gemini Live session is not accepting input");
      Map<String, Object> wire = Core.asMap(Core.gemini_live_session_command(state, command));
      try {
        transport.send(wire);
      } catch (RuntimeException failure) {
        finish(failure);
        throw failure;
      }
      if (isDuplex() && command.get("type").equals("audio")) scheduleSilence(padding ? 200 : 300);
      if (command.get("type").equals("complete") && silence != null) silence.cancel(false);
    }

    /** Send base64 signed little-endian 16 kHz mono PCM. */
    public void sendAudio(String data) { send(Map.of("type", "audio", "data", data), false); }

    /** Send a base64 JPEG frame, up to one per second. */
    public void sendVideo(String data) { send(Map.of("type", "video", "data", data), false); }

    public void sendText(String text) { send(Map.of("type", "text", "text", text), false); }

    public void submitToolResult(String callId, Object result, boolean isError) {
      Map<String, Object> command = new LinkedHashMap<>(Map.of("type", "tool.result", "call_id", callId, "is_error", isError));
      command.put("result", result);
      send(command, false);
    }

    /** Request graceful completion and return the events drained during completion. */
    public List<Map<String, Object>> complete() {
      java.util.concurrent.ScheduledFuture<?> timer = null;
      synchronized (this) {
        if (!closed) {
          if (state.get("phase").equals("connected")) send(Map.of("type", "complete"), false);
          timer = deadline("completion");
        }
      }
      try {
        List<Map<String, Object>> events = new ArrayList<>();
        Map<String, Object> event;
        while ((event = nextEvent()) != null) events.add(event);
        return events;
      } finally {
        if (timer != null) timer.cancel(false);
      }
    }
  }

  private String geminiLiveModel(Map<String, Object> config) {
    Map<String, Object> credentials = Core.asMap(config.get("credentials"));
    return String.valueOf(Core.gemini_live_session_model(profile,
        String.valueOf(config.getOrDefault("model", credentials.getOrDefault("model", model))), options));
  }

  /** Provision a Gemini Live interaction and mint its scoped credentials. */
  public Map<String, Object> createRealtimeSessionToken(Map<String, Object> config) throws Exception {
    String chosen = geminiLiveModel(config);
    AxGlobals.checkExecution("chat", options, Map.of("provider", name, "model", chosen, "streaming", true));
    Map<String, Object> quiet = new LinkedHashMap<>(options);
    quiet.put("verbose", false);
    quiet.put("includeRequestBodyInErrors", false);
    Map<String, Object> body = Core.asMap(Core.gemini_live_interaction_request(chosen, config));
    Object interaction = requestJson("/interactions", body, false, "json", false, "POST", "chat", activeCancellation(), quiet);
    String tokenPath = String.valueOf(Core.gemini_live_token_path(interaction));
    Object token = requestJson(tokenPath, Map.of(), false, "json", false, "POST", "chat", activeCancellation(), quiet);
    return Core.asMap(Core.gemini_live_credentials(chosen, interaction, token));
  }

  public GeminiLiveSession openRealtimeSession(Map<String, Object> config) throws Exception {
    return openRealtimeSession(config, null);
  }

  /** Open a persistent Gemini Live 1 or Live Duplex 1 WebSocket session. */
  public GeminiLiveSession openRealtimeSession(Map<String, Object> config, RealtimeTransport transport) throws Exception {
    String chosen = geminiLiveModel(config);
    Map<String, Object> credentials;
    if (config.get("credentials") == null) {
      credentials = createRealtimeSessionToken(config);
    } else {
      AxGlobals.checkExecution("chat", options, Map.of("provider", name, "model", chosen, "streaming", true));
      credentials = Core.asMap(config.get("credentials"));
    }
    Map<String, Object> target = Core.asMap(Core.gemini_live_session_target(chosen, credentials));
    long timeoutMillis = Math.max(1, ((Number) options.getOrDefault("timeoutMs", options.getOrDefault("timeout_ms", 30000))).longValue());
    if (transport == null) {
      try {
        transport = new WebSocketRealtimeTransport(String.valueOf(target.get("url")), Map.of(), true, timeoutMillis);
      } catch (RuntimeException failure) {
        throw new AxAIServiceError("Gemini Live WebSocket connection failed");
      }
    }
    return new GeminiLiveSession(chosen, String.valueOf(credentials.get("interaction_id")),
        Core.asMap(target.get("connect")), transport, timeoutMillis, options);
  }

  /** Drive a realtime audio turn over a WebSocket transport: send the Core-built
   * setup + input events, fold the inbound stream through the shared realtime
   * codec, and merge the per-delta results into one turn response (transcript
   * concatenated, audio chunks base64-joined). Pass a ScriptedRealtimeTransport
   * to exercise the loop offline without a socket. */
  public Map<String, Object> realtimeChat(Map<String, Object> request, RealtimeTransport transport) {
    return realtimeChat(request, transport, null);
  }

  private AxChatStream realtimeStream(Map<String, Object> request) {
    java.util.concurrent.BlockingQueue<Object> queue = new java.util.concurrent.ArrayBlockingQueue<>(1);
    Object done = new Object();
    Thread worker = new Thread(() -> {
      try {
        Map<String, Object> finalResponse = realtimeChat(request, null, event -> {
          try { queue.put(event); } catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new AxAIServiceError("realtime stream cancelled"); }
        });
        queue.put(Core.provider_realtime_terminal_response(finalResponse));
        queue.put(done);
      } catch (Throwable error) {
        if (!Thread.currentThread().isInterrupted()) {
          try { queue.put(error); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
        }
      }
    }, "ax-realtime-stream");
    worker.setDaemon(true);
    worker.start();
    return new AxChatStream(() -> {
      Object value = queue.take();
      if (value == done) return null;
      if (value instanceof Throwable error) throw Core.asRuntime(error);
      return Core.asMap(value);
    }, worker::interrupt);
  }

  private Map<String, Object> realtimeChat(Map<String, Object> request, RealtimeTransport transport, java.util.function.Consumer<Map<String, Object>> emit) {
    return realtimeChat(request, transport, emit, null);
  }

  private Map<String, Object> realtimeChat(Map<String, Object> request, RealtimeTransport transport,
      java.util.function.Consumer<Map<String, Object>> emit, AxCancellationToken cancellation) {
    if (cancellation != null) cancellation.throwIfCancelled();
    Object model = request.getOrDefault("model", this.model);
    Map<String, Object> setup = realtimeAudioSetup(request);
    List<Object> inputs = realtimeAudioInput(request);
    if ("meta".equals(profile) && credentialProvider != null) {
      try {
        Map<String, String> fresh = credentialProvider.credentials(new CredentialRequest(profile, "realtime", "WS", (String) realtimeWsTarget(String.valueOf(model))[0]));
        setup = Core.asMap(Core.provider_apply_realtime_credentials(setup, fresh));
      } catch (Exception error) { throw Core.asRuntime(error); }
    }
    boolean ownTransport = transport == null;
    if (ownTransport) {
      Object[] target = realtimeWsTarget(String.valueOf(model));
      @SuppressWarnings("unchecked")
      Map<String, String> wsHeaders = (Map<String, String>) target[1];
      if (Core.truthy(request.get("_ax_realtime_speech")) && credentialProvider != null) {
        try {
          var fresh = credentialProvider.credentials(new CredentialRequest(profile, "speak", "GET", (String) target[0]));
          if (fresh == null) throw new AxAIServiceAuthenticationError("credential_provider returned null headers", null, null, null, null);
          Map<String, String> merged = new LinkedHashMap<>();
          Core.asMap(Core.provider_merge_headers(wsHeaders, fresh)).forEach((key, value) -> merged.put(key, String.valueOf(value)));
          wsHeaders = merged;
        } catch (Exception error) { throw Core.asRuntime(error); }
      }
      transport = new WebSocketRealtimeTransport((String) target[0], wsHeaders);
    }
    final RealtimeTransport sendingTransport = transport;
    final Map<String, Object> sendingSetup = setup;
    final java.util.concurrent.atomic.AtomicReference<RuntimeException> sendError = new java.util.concurrent.atomic.AtomicReference<>();
    final java.util.concurrent.atomic.AtomicBoolean endStreamSent = new java.util.concurrent.atomic.AtomicBoolean();
    Thread sender = null;
    var subscription = cancellation == null ? null : cancellation.subscribe(sendingTransport::close);
    try {
      transport.send(setup);
      boolean inputSent = false;
      List<Object> events = new ArrayList<>();
      Map<String, Object> state = new LinkedHashMap<>();
      state.put("partial_mode", setup.get("partialMode"));
      state.put("_ax_realtime_speech", request.getOrDefault("_ax_realtime_speech", false));
      while (true) {
        Map<String, Object> event = transport.recv();
        if (cancellation != null) cancellation.throwIfCancelled();
        if (event == null) break;
        if ("error".equals(String.valueOf(event.get("type")))) {
          Map<String, Object> err = Core.asMap(event.get("error"));
          throw new AxAIServiceError(String.valueOf(event.getOrDefault("message", err.getOrDefault("message", "realtime error"))));
        }
        if (realtimeEventIsReady(event)) {
          if (event.get("sessionId") != null) state.put("session_id", event.get("sessionId"));
          if (!inputSent) {
            inputSent = true;
            Runnable sendInputs = () -> {
            try {
            for (Object item : inputs) {
              if (Thread.currentThread().isInterrupted()) return;
              Map<String, Object> input = Core.asMap(item);
              if (sendingSetup.containsKey("audioEncoding") && "binary".equals(String.valueOf(input.get("type")))) {
                int rate = "PCM_16KHZ".equals(String.valueOf(sendingSetup.get("audioEncoding"))) ? 16000 : 24000;
                byte[] bytes = Base64.getDecoder().decode(String.valueOf(input.getOrDefault("data", "")));
                if (bytes.length % 2 != 0) throw new AxAIServiceError("PCM16 audio must contain complete 16-bit samples");
                int chunkSize = rate * 2 * 80 / 1000;
                for (int offset = 0; offset < bytes.length; offset += chunkSize) {
                  if (Thread.currentThread().isInterrupted()) return;
                  byte[] chunk = java.util.Arrays.copyOfRange(bytes, offset, Math.min(offset + chunkSize, bytes.length));
                  sendingTransport.send(Map.of("type", "binary", "data", Base64.getEncoder().encodeToString(chunk)));
                  long millis = Math.round(chunk.length * 1000.0 / (rate * 2.0));
                  try { Thread.sleep(millis); } catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); return; }
                }
              } else {
                if ("endStream".equals(input.get("type"))) endStreamSent.set(true);
                sendingTransport.send(input);
              }
            }
            } catch (RuntimeException error) {
              sendError.set(error);
              sendingTransport.close();
            }
            };
            if (setup.containsKey("audioEncoding")) {
              sender = new Thread(sendInputs, "ax-meta-audio");
              sender.setDaemon(true);
              sender.start();
            } else sendInputs.run();
          }
          continue;
        }
        if (setup.containsKey("audioEncoding") && !inputSent) throw new AxAIServiceError("Meta Voice server did not acknowledge setup");
        boolean done = realtimeEventIsDone(event);
        Map<String, Object> normalized = Core.asMap(Core.provider_normalize_realtime_event(profile, event, state, name, model));
        events.add(normalized);
        if (emit != null) emit.accept(normalized);
        if (done) break;
      }
      if (setup.containsKey("audioEncoding") && !inputSent) throw new AxAIServiceError("Meta Voice closed before acknowledging setup");
      if (setup.containsKey("audioEncoding") && !endStreamSent.get()) throw new AxAIServiceError("Meta Voice closed before audio upload completed");
      StringBuilder content = new StringBuilder();
      ByteArrayOutputStream audio = new ByteArrayOutputStream();
      boolean hasAudio = false;
      List<Object> functionCalls = new ArrayList<>();
      String responseId = "";
      String finishReason = "";
      Object modelUsage = null;
      for (Object eventObj : events) {
        Map<String, Object> out = Core.asMap(eventObj);
        List<Object> results = Core.asList(out.get("results"));
        if (results.isEmpty()) continue;
        Map<String, Object> result = Core.asMap(results.get(0));
        Object contentObj = result.get("content");
        if (contentObj != null) content.append(contentObj);
        Object audioObj = result.get("audio");
        if (audioObj instanceof Map) {
          Object data = ((Map<?, ?>) audioObj).get("data");
          if (data != null && !String.valueOf(data).isEmpty()) { audio.writeBytes(Base64.getDecoder().decode(String.valueOf(data))); hasAudio = true; }
        }
        Object fcObj = result.get("function_calls");
        if (fcObj instanceof List) functionCalls.addAll((List<Object>) fcObj);
        Object fr = result.get("finish_reason");
        if (fr != null && !String.valueOf(fr).isEmpty()) finishReason = String.valueOf(fr);
        Object rid = out.getOrDefault("remote_id", result.get("id"));
        if (rid != null && !String.valueOf(rid).isEmpty() && !"0".equals(String.valueOf(rid))) responseId = String.valueOf(rid);
        Object usage = out.get("model_usage");
        if (usage != null) modelUsage = usage;
      }
      if (responseId.isEmpty()) responseId = "realtime";
      if (finishReason.isEmpty()) finishReason = "stop";
      Map<String, Object> result = new LinkedHashMap<>();
      result.put("index", 0);
      result.put("id", responseId);
      result.put("content", content.toString());
      result.put("function_calls", functionCalls);
      result.put("finish_reason", finishReason);
      if (hasAudio) {
        Map<String, Object> audioMap = new LinkedHashMap<>();
        audioMap.put("data", Base64.getEncoder().encodeToString(audio.toByteArray()));
        audioMap.put("format", "pcm16");
        audioMap.put("transcript", content.toString());
        result.put("audio", audioMap);
      }
      Map<String, Object> response = new LinkedHashMap<>();
      response.put("results", List.of(result));
      response.put("remote_id", responseId);
      response.put("model_usage", modelUsage);
      return Core.asMap(Core.provider_finalize_realtime_response(profile, state, response));
    } catch (RuntimeException error) {
      if (cancellation != null) cancellation.throwIfCancelled();
      throw error;
    } finally {
      if (subscription != null) subscription.close();
      if (sender != null) sender.interrupt();
      if (ownTransport) transport.close();
      if (sender != null) {
        try { sender.join(); }
        catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new AxAIServiceError("realtime audio interrupted"); }
      }
      if (sendError.get() != null) throw sendError.get();
    }
  }

  private static boolean realtimeEventIsReady(Map<String, Object> event) {
    if (event.get("type") == null && event.get("sessionId") != null) return true;
    String type = String.valueOf(event.get("type"));
    if (type.equals("session.created") || type.equals("session.updated") || type.equals("transcription_session.created") || type.equals("transcription_session.updated") || type.equals("ready") || type.equals("sessionStarted")) return true;
    return event.containsKey("setupComplete");
  }

  private static boolean realtimeEventIsDone(Map<String, Object> event) {
    String type = String.valueOf(event.get("type"));
    if (type.equals("response.done") || type.equals("response.completed")) return true;
    Object sc = event.get("serverContent");
    // Extended thinking ends an acknowledgement turn IN_PROGRESS and answers in the next turn.
    return sc instanceof Map && Boolean.TRUE.equals(((Map<?, ?>) sc).get("turnComplete"))
        && !"IN_PROGRESS".equals(((Map<?, ?>) sc).get("interactionStatus"));
  }

  private Object[] realtimeWsTarget(String model) {
    // Grammar-specific URL + auth construction lives in Core so the client stays
    // provider-agnostic.
    String key = apiKey == null || "null".equals(apiKey) ? "" : apiKey;
    Map<String, Object> target = Core.asMap(Core.provider_realtime_ws_url(profile, model, key, options));
    Map<String, String> wsHeaders = new LinkedHashMap<>();
    for (Map.Entry<String, Object> header : Core.asMap(target.get("headers")).entrySet()) {
      wsHeaders.put(header.getKey(), String.valueOf(header.getValue()));
    }
    return new Object[] { String.valueOf(target.getOrDefault("url", "")), wsHeaders };
  }

  private Map<String, Object> modelConfig() {
    return new LinkedHashMap<>(this.modelConfig);
  }

  private Object requestJson(String endpoint, Map<String, Object> payload, boolean stream) throws Exception {
    return requestJson(endpoint, payload, stream, "json", false);
  }

  private Object requestJson(String endpoint, Map<String, Object> payload, boolean stream, String bodyKey) throws Exception {
    return requestJson(endpoint, payload, stream, bodyKey, false);
  }

  private Object requestJson(String endpoint, Map<String, Object> payload, boolean stream, String bodyKey, boolean binaryResponse) throws Exception {
    return requestJson(endpoint, payload, stream, bodyKey, binaryResponse, "POST");
  }

  private String operationMethod(String operation) {
    return String.valueOf(Core.asMap(Core.asMap(descriptor.get("operations")).get(operation)).getOrDefault("method", "POST")).toUpperCase(Locale.ROOT);
  }

  private Object requestJson(String endpoint, Map<String, Object> payload, boolean stream, String bodyKey, boolean binaryResponse, String method) throws Exception {
    return requestJson(endpoint, payload, stream, bodyKey, binaryResponse, method, stream ? "stream_chat" : "chat");
  }

  private Object requestJson(String endpoint, Map<String, Object> payload, boolean stream, String bodyKey, boolean binaryResponse, String method, String operation) throws Exception {
    return requestJson(endpoint,payload,stream,bodyKey,binaryResponse,method,operation,activeCancellation());
  }

  Object requestJson(String endpoint, Map<String, Object> payload, boolean stream, String bodyKey, boolean binaryResponse, String method, String operation,AxCancellationToken cancellation) throws Exception {
    return requestJson(endpoint,payload,stream,bodyKey,binaryResponse,method,operation,cancellation,options);
  }

  // errorOptions are the call's merged options; their includeRequestBodyInErrors
  // decides whether a provider error keeps the request body.
  Object requestJson(String endpoint, Map<String, Object> payload, boolean stream, String bodyKey, boolean binaryResponse, String method, String operation,AxCancellationToken cancellation,Map<String, Object> errorOptions) throws Exception {
    if(cancellation!=null)cancellation.throwIfCancelled();
    Map<String, Object> call = new LinkedHashMap<>();
    method = method == null || method.isBlank() ? "POST" : method.toUpperCase(Locale.ROOT);
    call.put("method", method);
    String routedBase = String.valueOf(Core.provider_chat_base_url(profile, payload, callBaseUrl(errorOptions), Core.mapMerge(options, errorOptions == null ? Map.of() : errorOptions)));
    String requestUrl = endpoint.startsWith("http://") || endpoint.startsWith("https://") ? endpoint : routedBase + endpoint;
    // TS applies the call's timeout to chat, embed and cache requests, not to
    // speech or transcription.
    Object timeoutMs = "transcribe".equals(operation) || "speak".equals(operation) ? null : Core.provider_call_timeout_ms(errorOptions == null ? Map.of() : errorOptions);
    call.put("url", requestUrl);
    Map<String, Object> resolvedHeaders = headers();
    if ("typesafe".equals(profile)) resolvedHeaders = Core.asMap(Core.provider_merge_headers(resolvedHeaders, Core.typesafe_image_headers(payload)));
    resolvedHeaders = Core.asMap(Core.provider_merge_headers(resolvedHeaders, Core.provider_prompt_cache_headers(profile, operation, errorOptions == null ? Map.of() : errorOptions)));
    if ("meta".equals(profile) && "transcribe".equals(operation)) resolvedHeaders.put("Accept", "text/event-stream");
    if (credentialProvider != null) {
      Map<String, Object> credentialContext = Core.asMap(Core.provider_chat_credential_context(profile, payload, operation));
      Map<String, String> fresh = credentialProvider.credentials(
        new CredentialRequest(String.valueOf(credentialContext.get("profile")), String.valueOf(credentialContext.get("operation")), method, requestUrl)
      );
      if (fresh == null) throw new AxAIServiceAuthenticationError("credential_provider returned null headers", null, null, null, null);
      resolvedHeaders = Core.asMap(Core.provider_merge_headers(resolvedHeaders, fresh));
    }
    call.put("headers", resolvedHeaders);
    String resolvedBodyKey = bodyKey == null || bodyKey.isBlank() ? "json" : bodyKey;
    if (!method.equals("GET") && !method.equals("HEAD")) call.put(resolvedBodyKey, payload);
    call.put("stream", stream);
    // The call's timeoutMs, for a custom transport to honor.
    if (timeoutMs != null) call.put("timeout_ms", timeoutMs);
    Map<String, Object> errorRequest = errorRequest(call, errorOptions);
    // As TS's apiCall, a verbose call (the call's verbose, else the client's)
    // logs the request, then its JSON response or the stream's start.
    boolean verbose = Core.truthy((errorOptions == null ? options : errorOptions).get("verbose"));
    if (verbose) AxGlobals.verboseLog(String.valueOf(Core.ai_verbose_request_log(requestUrl, method, resolvedHeaders, payload)));
    if (transport != null){Object value=transport.call(call,cancellation);if(cancellation!=null)cancellation.throwIfCancelled();if(binaryResponse)return binaryTransportResult(value,errorRequest);Object result=transportResult(value,errorRequest);if(verbose)AxGlobals.verboseLog(String.valueOf(stream?Core.ai_verbose_stream_log(AxGlobals.transportStatus(value)):Core.ai_verbose_response_log(AxGlobals.transportStatus(value),result)));return result;}
    if (credentialProvider == null && (apiKey == null || apiKey.isBlank() || "null".equals(apiKey))) throw new AxAIServiceAuthenticationError("api_key or credential_provider is required", null, null, null, errorRequest);
    HttpRequest.Builder builder = HttpRequest.newBuilder()
      .uri(URI.create(requestUrl))
      .timeout(requestTimeout(timeoutMs));
    Map<String, Object> requestHeaders = new LinkedHashMap<>(resolvedHeaders);
    HttpRequest.BodyPublisher bodyPublisher;
    if (method.equals("GET") || method.equals("HEAD")) {
      bodyPublisher = HttpRequest.BodyPublishers.noBody();
    } else if ("data".equals(resolvedBodyKey)) {
      byte[] multipartBody = encodeMultipart(payload, MULTIPART_BOUNDARY);
      requestHeaders.put("Content-Type", "multipart/form-data; boundary=" + MULTIPART_BOUNDARY);
      bodyPublisher = HttpRequest.BodyPublishers.ofByteArray(multipartBody);
    } else {
      bodyPublisher = HttpRequest.BodyPublishers.ofString(Json.stringify(payload));
    }
    for (Map.Entry<String, Object> header : requestHeaders.entrySet()) builder.header(header.getKey(), String.valueOf(header.getValue()));
    HttpRequest req = builder.method(method, bodyPublisher).build();
    if (binaryResponse) {
      // Binary operations (e.g. OpenAI /audio/speech returns raw mp3) must not be UTF-8
      // decoded; read the response as bytes and return them as a base64 String.
      HttpResponse<byte[]> res = sendTimed(req, HttpResponse.BodyHandlers.ofByteArray(), cancellation, timeoutMs, errorRequest, typedTransportErrors(errorOptions));
      if (res.statusCode() >= 400) {
        String errorBody = new String(res.body(), StandardCharsets.UTF_8);
        Object parsed;
        try { parsed = Json.parse(errorBody); } catch (RuntimeException ex) { parsed = errorBody; }
        throw statusError(res.statusCode(), parsed, errorRequest, res.headers().firstValue("Retry-After").orElse(null));
      }
      // The bytes go on as base64 with their Content-Type; a JSON body (as TS
      // reads one by its Content-Type) goes on parsed.
      String contentType = res.headers().firstValue("content-type").orElse("");
      if (contentType.contains("application/json")) return Json.parse(new String(res.body(), StandardCharsets.UTF_8));
      return new BinaryBody(Base64.getEncoder().encodeToString(res.body()), contentType);
    }
    HttpResponse<String> res = sendTimed(req, HttpResponse.BodyHandlers.ofString(), cancellation, timeoutMs, errorRequest, typedTransportErrors(errorOptions));
    String responseBody = res.body();
    if (res.statusCode() >= 400) {
      Object parsed;
      try { parsed = Json.parse(responseBody); } catch (RuntimeException ex) { parsed = responseBody; }
      throw statusError(res.statusCode(), parsed, errorRequest, res.headers().firstValue("Retry-After").orElse(null));
    }
    // Streaming responses are SSE text (text/event-stream): return the raw body
    // for iterSseJson to fold. This explicit branch matches the other ports
    // rather than relying on Json.parse throwing on the SSE body to fall back.
    if (stream) {
      if (verbose) AxGlobals.verboseLog(String.valueOf(Core.ai_verbose_stream_log(res.statusCode())));
      return responseBody;
    }
    Object parsedBody;
    try { parsedBody = Json.parse(responseBody); } catch (RuntimeException ignored) { parsedBody = responseBody; }
    if (verbose) AxGlobals.verboseLog(String.valueOf(Core.ai_verbose_response_log(res.statusCode(), parsedBody)));
    return parsedBody;
  }

  RawSseStream requestSse(String endpoint, Map<String, Object> payload, Object modelName) throws Exception {
    return requestSse(endpoint,payload,modelName,null,options);
  }
  RawSseStream requestSse(String endpoint, Map<String, Object> payload, Object modelName,Map<String, Object> errorOptions) throws Exception {
    return requestSse(endpoint,payload,modelName,null,errorOptions);
  }
  private RawSseStream requestSse(String endpoint, Map<String, Object> payload, Object modelName,AxCancellationToken cancellation,Map<String, Object> errorOptions) throws Exception {
    if(cancellation!=null)cancellation.throwIfCancelled();
    Map<String, Object> call = new LinkedHashMap<>();
    String method = operationMethod("stream_chat").toUpperCase(Locale.ROOT);
    String routedBase = String.valueOf(Core.provider_chat_base_url(profile, payload, callBaseUrl(errorOptions), Core.mapMerge(options, errorOptions == null ? Map.of() : errorOptions)));
    String requestUrl = endpoint.startsWith("http://") || endpoint.startsWith("https://") ? endpoint : routedBase + endpoint;
    Object timeoutMs = Core.provider_call_timeout_ms(errorOptions == null ? Map.of() : errorOptions);
    Map<String, Object> resolvedHeaders = Core.asMap(Core.provider_merge_headers(headers(), Core.provider_prompt_cache_headers(profile, "stream_chat", errorOptions == null ? Map.of() : errorOptions)));
    if (credentialProvider != null) {
      Map<String, Object> credentialContext = Core.asMap(Core.provider_chat_credential_context(profile, payload, "stream_chat"));
      Map<String, String> fresh = credentialProvider.credentials(new CredentialRequest(String.valueOf(credentialContext.get("profile")), String.valueOf(credentialContext.get("operation")), method, requestUrl));
      if (fresh == null) throw new AxAIServiceAuthenticationError("credential_provider returned null headers", null, null, null, null);
      resolvedHeaders = Core.asMap(Core.provider_merge_headers(resolvedHeaders, fresh));
    }
    call.put("method", method);
    call.put("url", requestUrl);
    call.put("headers", resolvedHeaders);
    call.put("json", payload);
    call.put("stream", true);
    // The call's timeoutMs, for a custom transport to honor.
    if (timeoutMs != null) call.put("timeout_ms", timeoutMs);
    Map<String, Object> errorRequest = errorRequest(call, errorOptions);
    // As TS's apiCall, a verbose call logs the request and that its stream
    // started.
    boolean verbose = Core.truthy((errorOptions == null ? options : errorOptions).get("verbose"));
    if (verbose) AxGlobals.verboseLog(String.valueOf(Core.ai_verbose_request_log(requestUrl, method, resolvedHeaders, payload)));
    if (transport != null) {
      Object streamed = transport.stream(call,cancellation);
      Object result = transportResult(streamed, errorRequest);
      if (verbose) AxGlobals.verboseLog(String.valueOf(Core.ai_verbose_stream_log(AxGlobals.transportStatus(streamed))));
      return RawSseStream.from(result);
    }
    if (apiKey == null || apiKey.isBlank() || "null".equals(apiKey)) throw new AxAIServiceAuthenticationError("OPENAI_API_KEY is required", null, null, null, errorRequest);
    HttpRequest.Builder builder = HttpRequest.newBuilder()
      .uri(URI.create(requestUrl))
      .timeout(requestTimeout(timeoutMs));
    for (Map.Entry<String, Object> header : resolvedHeaders.entrySet()) builder.header(header.getKey(), String.valueOf(header.getValue()));
    HttpRequest req = builder.method(method, HttpRequest.BodyPublishers.ofString(Json.stringify(payload))).build();
    HttpResponse<InputStream> res = sendTimed(req, HttpResponse.BodyHandlers.ofInputStream(), cancellation, timeoutMs, errorRequest, true);
    if (res.statusCode() >= 400) {
      try (InputStream body = res.body()) {
        String errorBody = new String(body.readAllBytes(), StandardCharsets.UTF_8);
        Object parsed;
        try { parsed = Json.parse(errorBody); } catch (RuntimeException ex) { parsed = errorBody; }
        throw statusError(res.statusCode(), parsed, errorRequest, res.headers().firstValue("Retry-After").orElse(null));
      }
    }
    if (verbose) AxGlobals.verboseLog(String.valueOf(Core.ai_verbose_stream_log(res.statusCode())));
    InputStream body=res.body();
    AxCancellationToken.Subscription subscription=cancellation==null?()->{}:cancellation.subscribe(()->{try{body.close();}catch(IOException ignored){}});
    return new RawSseStream(new BufferedReader(new InputStreamReader(body,StandardCharsets.UTF_8)),null,()->{subscription.close();body.close();});
  }

  private static void waitBackoff(long milliseconds,AxCancellationToken cancellation)throws InterruptedException{
    if(milliseconds<=0){if(cancellation!=null)cancellation.throwIfCancelled();return;}
    if(cancellation==null){Thread.sleep(milliseconds);return;}
    if(cancellation.await(milliseconds))cancellation.throwIfCancelled();
  }

  // The call's options can move the provider's base URL (a Vertex beta selects
  // v1beta1), as TS resolves it for each call. An explicit base_url or
  // OPENAI_BASE_URL still wins.
  private String callBaseUrl(Map<String, Object> callOptions) {
    Object descriptorBase = descriptor.get("baseUrl");
    if (callOptions == null || callOptions.isEmpty() || descriptorBase == null) return baseUrl;
    if (!baseUrl.equals(String.valueOf(descriptorBase).replaceAll("/+$", ""))) return baseUrl;
    Object resolved = Core.asMap(Core.provider_resolve_descriptor(profile, callOptions)).get("baseUrl");
    return resolved == null ? baseUrl : String.valueOf(resolved).replaceAll("/+$", "");
  }

  // Conformance hooks for the request-layer retry: a sleep that records the
  // delay instead of waiting, and fixed random and clock sources.
  static volatile java.util.function.DoubleConsumer requestRetrySleepHook;
  static volatile java.util.function.DoubleSupplier requestRetryRandomHook;
  static volatile java.util.function.DoubleSupplier requestRetryNowHook;

  // TS apiCall's view of a failed request: its HTTP status (with its
  // Retry-After) or a network failure. Anything else is null and not retried.
  static Map<String, Object> requestRetryFailure(Throwable failure) {
    if (failure instanceof AxAIServiceAuthenticationError || failure instanceof AxAIServiceAbortedError) return null;
    if (failure instanceof AxAIServiceError service) {
      if (service.status != null) {
        Map<String, Object> described = new LinkedHashMap<>();
        described.put("status", service.status);
        if (service.retryAfter != null) described.put("retry_after", service.retryAfter);
        return described;
      }
      return failure instanceof AxAIServiceNetworkError ? Map.of("network", true) : null;
    }
    // Legacy transport exceptions: failed connections are retried, timeouts are not.
    if (failure instanceof java.net.http.HttpTimeoutException) return null;
    if (failure instanceof IOException) return Map.of("network", true);
    return null;
  }

  // Waits before the failed request goes out again, as TS apiCall does, and
  // says whether it does.
  static boolean requestRetryWait(Map<String, Object> config, int attempt, Throwable failure, AxCancellationToken cancellation) throws InterruptedException {
    Map<String, Object> described = requestRetryFailure(failure);
    if (described == null) return false;
    java.util.function.DoubleSupplier now = requestRetryNowHook;
    java.util.function.DoubleSupplier random = requestRetryRandomHook;
    Object delay = Core.request_retry_delay(config, attempt, described,
        now != null ? now.getAsDouble() : (double) System.currentTimeMillis(),
        random != null ? random.getAsDouble() : Math.random());
    if (delay == null) return false;
    requestRetrySleep(Core.asDouble(delay), cancellation);
    return true;
  }

  static void requestRetrySleep(double delay, AxCancellationToken cancellation) throws InterruptedException {
    java.util.function.DoubleConsumer sleep = requestRetrySleepHook;
    if (sleep != null) {
      if (cancellation != null) cancellation.throwIfCancelled();
      sleep.accept(delay);
      return;
    }
    waitBackoff((long) delay, cancellation);
  }

  // TS apiCall's request-layer retry around one request: a listed status or a
  // network failure goes out again after its jittered backoff (or its
  // Retry-After), under the call's retry options, else the client's. Each
  // retry builds the request again, as apiCall resolves its headers again.
  Object requestJsonRetried(String endpoint, Map<String, Object> payload, String method, String operation, AxCancellationToken cancellation, Map<String, Object> errorOptions) throws Exception {
    Map<String, Object> config = Core.asMap(Core.resolve_stream_retry(errorOptions == null ? options : errorOptions));
    for (int attempt = 0; ; attempt++) {
      try {
        if (attempt > 0) Core.environmentDiagnostic(errorOptions, "httpRetries", null);
        return requestJson(endpoint, payload, false, "json", false, method, operation, cancellation, errorOptions);
      } catch (Exception failure) {
        if (cancellation != null) cancellation.throwIfCancelled();
        if (!requestRetryWait(config, attempt, failure, cancellation)) throw failure;
      }
    }
  }

  private RawSseStream requestSseRetried(String endpoint, Map<String, Object> payload, Object modelName, AxCancellationToken cancellation, Map<String, Object> errorOptions, Map<String, Object> config) throws Exception {
    for (int attempt = 0; ; attempt++) {
      try {
        if (attempt > 0) Core.environmentDiagnostic(errorOptions, "httpRetries", null);
        return requestSse(endpoint, payload, modelName, cancellation, errorOptions);
      } catch (Exception failure) {
        if (cancellation != null) cancellation.throwIfCancelled();
        if (!requestRetryWait(config, attempt, failure, cancellation)) throw failure;
      }
    }
  }

  // A status response's error, with its Retry-After.
  private static RuntimeException statusError(int status, Object body, Map<String, Object> request, String retryAfter) {
    RuntimeException error = Core.asRuntime(Core.openai_normalize_error(status, body, request, null));
    if (error instanceof AxAIServiceError service) service.retryAfter = retryAfter;
    return error;
  }

  private static String retryAfterHeader(Object headers) {
    if (!(headers instanceof Map<?, ?> map)) return null;
    for (Map.Entry<?, ?> entry : map.entrySet()) {
      if ("retry-after".equalsIgnoreCase(String.valueOf(entry.getKey()))) return entry.getValue() == null ? null : String.valueOf(entry.getValue());
    }
    return null;
  }

  // The client's timeout stays the request's timeout; a longer timeoutMs
  // raises it.
  private Duration requestTimeout(Object timeoutMs) {
    long clientMillis = (long) (timeoutSeconds * 1000);
    if (timeoutMs instanceof Number ms) return Duration.ofMillis(Math.max(clientMillis, (long) Math.ceil(ms.doubleValue())));
    return Duration.ofMillis(clientMillis);
  }

  // A call's timeoutMs bounds the wait for the response headers, as TS
  // apiCall's timer does: the body handler sees them arrive, and a request
  // without them in time is cancelled with TS's AxAIServiceTimeoutError.
  // (HttpRequest.timeout can't do it: newer JDKs apply it to the body too.)
  private <T> HttpResponse<T> sendTimed(HttpRequest request, HttpResponse.BodyHandler<T> handler, AxCancellationToken cancellation, Object timeoutMs, Map<String, Object> errorRequest, boolean typed) throws Exception {
    if (!(timeoutMs instanceof Number ms)) return sendCancellable(request, handler, cancellation, errorRequest, typed);
    if (cancellation != null) cancellation.throwIfCancelled();
    java.util.concurrent.CountDownLatch started = new java.util.concurrent.CountDownLatch(1);
    HttpResponse.BodyHandler<T> timed = info -> {
      started.countDown();
      return handler.apply(info);
    };
    CompletableFuture<HttpResponse<T>> future = http.sendAsync(request, timed);
    future.whenComplete((response, error) -> started.countDown());
    AxCancellationToken.Subscription subscription = cancellation == null ? () -> {} : cancellation.subscribe(() -> future.cancel(true));
    try {
      if (!started.await(Math.max(1L, (long) Math.ceil(ms.doubleValue())), java.util.concurrent.TimeUnit.MILLISECONDS)) {
        future.cancel(true);
        if (cancellation != null) cancellation.throwIfCancelled();
        throw new AxAIServiceTimeoutError(String.valueOf(Core.provider_call_timeout_message(timeoutMs)), null, null, null, errorRequest, true);
      }
      return future.get();
    } catch (CancellationException error) {
      if (cancellation != null) cancellation.throwIfCancelled();
      throw error;
    } catch (ExecutionException error) {
      if (cancellation != null && cancellation.cancelled()) cancellation.throwIfCancelled();
      Throwable cause = error.getCause();
      if (cause instanceof Exception exception) throw typed ? transportFailure(exception, request, errorRequest) : untypedTransportFailure(exception);
      if (cause instanceof Error fatal) throw fatal;
      throw new RuntimeException(cause);
    } catch (InterruptedException error) {
      Thread.currentThread().interrupt();
      if (cancellation != null && cancellation.cancelled()) cancellation.throwIfCancelled();
      throw error;
    } finally {
      subscription.close();
    }
  }

  private <T> HttpResponse<T> sendCancellable(HttpRequest request,HttpResponse.BodyHandler<T> handler,AxCancellationToken cancellation,Map<String, Object> errorRequest,boolean typed)throws Exception{
    if(cancellation!=null)cancellation.throwIfCancelled();
    CompletableFuture<HttpResponse<T>> future=http.sendAsync(request,handler);
    AxCancellationToken.Subscription subscription=cancellation==null?()->{}:cancellation.subscribe(()->future.cancel(true));
    try{return future.get();}
    catch(CancellationException error){if(cancellation!=null)cancellation.throwIfCancelled();throw error;}
    catch(ExecutionException error){if(cancellation!=null&&cancellation.cancelled())cancellation.throwIfCancelled();Throwable cause=error.getCause();if(cause instanceof Exception exception)throw typed?transportFailure(exception,request,errorRequest):untypedTransportFailure(exception);if(cause instanceof Error fatal)throw fatal;throw new RuntimeException(cause);}
    catch(InterruptedException error){Thread.currentThread().interrupt();if(cancellation!=null&&cancellation.cancelled())cancellation.throwIfCancelled();throw error;}
    finally{subscription.close();}
  }

  // How the HTTP client's failure surfaces, as TS apiCall reports fetch's: the
  // request's own timeout is TS's AxAIServiceTimeoutError in its words (the
  // client's timeout in milliseconds), any other I/O failure is a network
  // error, and the JDK's exception stays the cause.
  private static Exception transportFailure(Exception failure, HttpRequest request, Map<String, Object> errorRequest) {
    if (failure instanceof java.net.http.HttpTimeoutException) {
      long ms = request.timeout().map(Duration::toMillis).orElse(0L);
      AxAIServiceTimeoutError timeout = new AxAIServiceTimeoutError(String.valueOf(Core.provider_call_timeout_message(ms)), null, null, null, errorRequest, true);
      timeout.initCause(failure);
      return timeout;
    }
    if (failure instanceof IOException) return networkError(failure, errorRequest);
    return failure;
  }

  // Typed failures retain the JDK exception as their cause. Explicit false
  // preserves the legacy exception contract for callers migrating from 24.x.
  private boolean typedTransportErrors(Map<String, Object> callOptions) {
    Map<String, Object> resolved = callOptions == null ? options : callOptions;
    return Core.truthy(resolved.getOrDefault("typedTransportErrors", resolved.getOrDefault("typed_transport_errors", true)));
  }

  private static Exception untypedTransportFailure(Exception failure) {
    return failure;
  }

  // TS's AxAIServiceNetworkError: "Network Error: " and the transport's message.
  private static AxAIServiceNetworkError networkError(Throwable failure, Map<String, Object> errorRequest) {
    AxAIServiceNetworkError error = new AxAIServiceNetworkError("Network Error: " + (failure.getMessage() == null ? failure.toString() : failure.getMessage()), errorRequest);
    error.initCause(failure);
    return error;
  }

  // Encode a request payload as multipart/form-data. Multipart operations (e.g. OpenAI
  // /audio/transcriptions) carry audio as a binary `file` or `audio` part; every other field is a
  // plain form field. The binary value is a base64 String (optionally a data: URL) or a
  // Map {data, mimeType?, filename?}. The body is binary: text parts are UTF-8 bytes and the
  // file part is the raw decoded bytes.
  private static byte[] encodeMultipart(Map<String, Object> payload, String boundary) throws IOException {
    byte[] crlf = "\r\n".getBytes(StandardCharsets.UTF_8);
    byte[] dashes = ("--" + boundary).getBytes(StandardCharsets.UTF_8);
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    for (Map.Entry<String, Object> entry : payload.entrySet()) {
      String key = entry.getKey();
      Object value = entry.getValue();
      if (value == null) continue;
      if ("file".equals(key) || "audio".equals(key)) {
        String data;
        String filename;
        String contentType;
        if (value instanceof Map<?, ?> map) {
          Map<String, Object> fileMap = Core.asMap(map);
          data = String.valueOf(fileMap.getOrDefault("data", ""));
          Object rawFilename = fileMap.get("filename");
          filename = rawFilename == null || String.valueOf(rawFilename).isBlank() ? "audio.wav" : String.valueOf(rawFilename);
          Object rawMime = fileMap.get("mimeType");
          if (rawMime == null) rawMime = fileMap.get("mime_type");
          contentType = rawMime == null || String.valueOf(rawMime).isBlank() ? "audio/wav" : String.valueOf(rawMime);
        } else {
          data = String.valueOf(value);
          filename = "audio.wav";
          contentType = "audio/wav";
        }
        if (data.startsWith("data:") && data.contains(",")) {
          data = data.substring(data.indexOf(',') + 1);
        }
        byte[] fileBytes;
        try {
          fileBytes = Base64.getDecoder().decode(data);
        } catch (IllegalArgumentException ex) {
          fileBytes = data.getBytes(StandardCharsets.UTF_8);
        }
        out.write(dashes);
        out.write(crlf);
        out.write(("Content-Disposition: form-data; name=\"" + key + "\"; filename=\"" + filename + "\"").getBytes(StandardCharsets.UTF_8));
        out.write(crlf);
        out.write(("Content-Type: " + contentType).getBytes(StandardCharsets.UTF_8));
        out.write(crlf);
        out.write(crlf);
        out.write(fileBytes);
        out.write(crlf);
      } else {
        out.write(dashes);
        out.write(crlf);
        out.write(("Content-Disposition: form-data; name=\"" + key + "\"").getBytes(StandardCharsets.UTF_8));
        out.write(crlf);
        if ("request".equals(key)) {
          out.write("Content-Type: application/json".getBytes(StandardCharsets.UTF_8));
          out.write(crlf);
        }
        out.write(crlf);
        out.write(String.valueOf(value).getBytes(StandardCharsets.UTF_8));
        out.write(crlf);
      }
    }
    out.write(dashes);
    out.write("--".getBytes(StandardCharsets.UTF_8));
    out.write(crlf);
    return out.toByteArray();
  }

  private String operationPath(String operation) {
    return operationPath(operation, null);
  }

  String operationPath(String operation, Object modelName) {
    Map<String, Object> desc = Core.asMap(Core.asMap(descriptor.get("operations")).get(operation));
    return operationPath(operation, modelName, desc);
  }

  private String chatOperationPath(String operation, Object modelName, Map<String, Object> payload) {
    Map<String, Object> desc = Core.asMap(Core.asMap(descriptor.get("operations")).get(operation));
    return operationPath(operation, modelName, desc, payload);
  }

  private String operationPath(String operation, Object modelName, Map<String, Object> desc) {
    return operationPath(operation, modelName, desc, Map.of());
  }

  private String operationPath(String operation, Object modelName, Map<String, Object> desc, Map<String, Object> payload) {
    String path = String.valueOf(Core.provider_chat_operation_path(profile, String.valueOf(modelName), operation, String.valueOf(desc.getOrDefault("path", "/" + operation)), payload));
    if (modelName != null) {
      path = path.replace("{model}", URLEncoder.encode(String.valueOf(modelName), StandardCharsets.UTF_8));
    }
    if (apiVersion != null && !apiVersion.isBlank() && !"null".equals(apiVersion)) {
      path += (path.contains("?") ? "&" : "?") + "api-version=" + URLEncoder.encode(apiVersion, StandardCharsets.UTF_8);
    }
    return path;
  }

  private Map<String, Object> headers() {
    Map<String, Object> headers = new LinkedHashMap<>();
    headers.put("Content-Type", "application/json");
    if ("bearer".equals(String.valueOf(descriptor.get("auth")))) {
      headers.put("Authorization", "Bearer " + (apiKey == null ? "" : apiKey));
    }
    if (java.util.Set.of("anthropic_key", "x-api-key").contains(String.valueOf(descriptor.get("auth")))) {
      headers.put("x-api-key", apiKey == null ? "" : apiKey);
    }
    if ("api_key_header".equals(String.valueOf(descriptor.get("auth")))) {
      headers.put(String.valueOf(descriptor.getOrDefault("apiKeyHeader", "api-key")), apiKey == null ? "" : apiKey);
    }
    headers = Core.asMap(Core.provider_merge_headers(headers, descriptor.getOrDefault("headers", Map.of())));
    headers = Core.asMap(Core.provider_merge_headers(headers, options.getOrDefault("headers", Map.of())));
    return headers;
  }

  // A transport's binary answer: `body` (base64 text or bytes) with its
  // headers' Content-Type, or parsed `json`. A JSON Content-Type makes a text
  // body JSON, as TS reads it.
  private Object binaryTransportResult(Object result, Map<String, Object> request) {
    String contentType = "";
    if (result instanceof Map<?, ?> raw && raw.get("headers") instanceof Map<?, ?> headers) {
      for (Map.Entry<?, ?> header : headers.entrySet()) {
        if ("content-type".equalsIgnoreCase(String.valueOf(header.getKey()))) contentType = String.valueOf(header.getValue());
      }
    }
    Object body = transportResult(result, request);
    if (body instanceof byte[] bytes) body = Base64.getEncoder().encodeToString(bytes);
    if (body instanceof String text) {
      if (contentType.contains("application/json")) return Json.parse(text);
      return new BinaryBody(text, contentType);
    }
    return body;
  }

  // TypeScript's includeRequestBodyInErrors: on unless the call or client options set it false.
  // The request this call's provider errors keep; Core owns the view (the URL,
  // plus the body unless includeRequestBodyInErrors is false, never headers).
  static Map<String, Object> errorRequest(Map<String, Object> call, Map<String, Object> options) {
    return Core.asMap(Core._ai_error_request(call, options));
  }

  private Object transportResult(Object result, Map<String, Object> request) {
    if (result instanceof Map<?, ?> raw) {
      Map<String, Object> map = Core.asMap(raw);
      if (map.containsKey("status")) {
        int status = Core.asInt(map.getOrDefault("status", 200));
        Object body = map.containsKey("json") ? map.get("json") : map.containsKey("body") ? map.get("body") : map.get("data");
        if (status >= 400) throw statusError(status, body, request, retryAfterHeader(map.get("headers")));
        return body;
      }
    }
    return result;
  }

  private Iterable<Object> iterSseJson(Object raw) {
    if (raw instanceof Iterable<?> items) {
      List<Object> out = new ArrayList<>();
      for (Object item : items) if (!"[DONE]".equals(item)) out.add(item);
      return out;
    }
    // Mirror src/ax/util/sse.ts: normalize CRLF/CR, then fold the data: lines of
    // each event (events are blank-line separated) into a single payload before
    // parsing. A spec-legal SSE event may split one JSON value across several
    // data: lines, joined with "\n"; parsing each line on its own would choke.
    String text = String.valueOf(raw).replace("\r\n", "\n").replace("\r", "\n");
    List<Object> out = new ArrayList<>();
    StringBuilder buffer = new StringBuilder();
    for (String line : text.split("\n", -1)) {
      if (line.isEmpty()) {
        flushSseEvent(buffer, out);
        continue;
      }
      if (line.startsWith(":")) continue; // comment line
      String value;
      int colon = line.indexOf(':');
      if (colon >= 0) {
        if (!"data".equals(line.substring(0, colon).trim())) continue; // not a data: line
        value = line.substring(colon + 1).trim();
      } else {
        value = line.trim();
      }
      if (buffer.length() > 0 && buffer.charAt(buffer.length() - 1) != '\n') buffer.append('\n');
      buffer.append(value);
    }
    flushSseEvent(buffer, out);
    return out;
  }

  private static void flushSseEvent(StringBuilder buffer, List<Object> out) {
    String payload = buffer.toString().trim();
    buffer.setLength(0);
    if (payload.isEmpty() || "[DONE]".equals(payload)) return;
    out.add(Json.parse(payload));
  }
}
