package dev.axllm.ax;

import java.util.Map;
import java.util.LinkedHashMap;
import java.util.IdentityHashMap;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

public final class AxGlobals {
  private static final AtomicReference<Consumer<AxUsageEvent>> USAGE_OBSERVER =
      new AtomicReference<>();
  private static final AtomicReference<AxBeforeExecution> BEFORE_EXECUTION = new AtomicReference<>();
  private static final AtomicReference<AxRateLimiter> RATE_LIMITER = new AtomicReference<>();
  private static final AtomicReference<AxTracer> TRACER = new AtomicReference<>();
  private static final AtomicReference<AxMeter> METER = new AtomicReference<>();
  private static final AtomicReference<AxCachingFunction> CACHING_FUNCTION = new AtomicReference<>();
  private static final AtomicReference<AxGen.FunctionResultFormatter> FUNCTION_RESULT_FORMATTER =
      new AtomicReference<>();
  private static final ThreadLocal<Frame> FRAME = new ThreadLocal<>();
  private static final Map<AxMeter, Instruments> INSTRUMENTS = new IdentityHashMap<>();

  private AxGlobals() {}

  static volatile Object decisionModel = false;
  public static void setDecisionModel(String key) { decisionModel = key == null ? false : key; }

  static Runnable inherit(Runnable action) {
    Frame captured=FRAME.get();
    return ()->{Frame previous=FRAME.get();FRAME.set(captured);try{action.run();}finally{if(previous==null)FRAME.remove();else FRAME.set(previous);}};
  }

  /** Installs the process-wide execution guard. Pass null to clear it. */
  public static void setBeforeExecution(AxBeforeExecution guard) {
    BEFORE_EXECUTION.set(guard);
  }

  static void checkExecution(String operation, Map<String, Object> options, Map<String, Object> metadata) {
    AxBeforeExecution guard = BEFORE_EXECUTION.get();
    if (guard != null) checkExecution(guard, operation, options, metadata);
  }

  private static void checkExecution(AxBeforeExecution guard, String operation, Map<String, Object> options, Map<String, Object> metadata) {
    boolean allowed;
    try {
      var event = new AxBeforeExecutionEvent(Core.asMap(Core.build_before_execution_event(operation, options, metadata)));
      allowed = guard.check(event);
    } catch (Exception failure) {
      throw new AxExecutionDeniedError(operation, failure);
    }
    if (!allowed) throw new AxExecutionDeniedError(operation, null);
  }

  static void checkProgramExecution(String operation, AiClient client, Map<String, Object> defaults, Map<String, Object> options, String programId, boolean streaming) {
    AxBeforeExecution guard = BEFORE_EXECUTION.get();
    if (guard == null) return;
    var serviceOptions = client instanceof AxAIService service ? service.getOptions() : Map.<String, Object>of();
    var attributed = Core.inherit_usage_context(defaults, options);
    checkExecution(guard, operation, Core.asMap(Core.inherit_usage_context(serviceOptions, attributed)), Map.of("programId", programId, "streaming", streaming));
  }

  public static void setUsageObserver(Consumer<AxUsageEvent> observer) {
    USAGE_OBSERVER.set(observer);
  }

  public static void setRateLimiter(AxRateLimiter limiter) {
    RATE_LIMITER.set(limiter);
  }

  /**
   * Sets the process-wide {@link AxCachingFunction}; {@code null} clears it. AxGen uses it when
   * neither the forward call nor the constructor options set {@code cachingFunction}, and reads it
   * at each call.
   */
  public static void setCachingFunction(AxCachingFunction cachingFunction) {
    CACHING_FUNCTION.set(cachingFunction);
  }

  static AxCachingFunction cachingFunction() {
    return CACHING_FUNCTION.get();
  }

  /**
   * Sets the process-wide tool result formatter, as TypeScript's {@code
   * axGlobals.functionResultFormatter}; {@code null} restores the default. AxGen uses it when
   * neither the forward call nor the program sets {@code functionResultFormatter}.
   */
  public static void setFunctionResultFormatter(AxGen.FunctionResultFormatter formatter) {
    FUNCTION_RESULT_FORMATTER.set(formatter);
  }

  static AxGen.FunctionResultFormatter functionResultFormatter() {
    return FUNCTION_RESULT_FORMATTER.get();
  }

  public static void setTracer(AxTracer tracer) {
    TRACER.set(tracer);
  }

  public static void setMeter(AxMeter meter) {
    METER.set(meter);
  }

  static AxRuntimeHooks snapshot() {
    return new AxRuntimeHooks(RATE_LIMITER.get(), TRACER.get(), METER.get());
  }

  static AxRuntimeHooks effective(Map<String, Object> options, AxRuntimeHooks serviceHooks) {
    Frame frame = FRAME.get();
    return AxRuntimeHooks.merge(
        AxRuntimeHooks.fromOptions(options),
        frame == null ? null : frame.hooks,
        serviceHooks,
        frame == null ? snapshot() : frame.globals);
  }

  // Where verbose blocks go: System.out, as TS's apiCall uses console.log
  // (the conformance runner collects them instead).
  static volatile java.util.function.Consumer<String> verboseSink;

  static void verboseLog(String text) {
    java.util.function.Consumer<String> sink = verboseSink;
    if (sink != null) sink.accept(text); else System.out.println(text);
  }

  // A transport result's HTTP status.
  static int transportStatus(Object result) {
    if (result instanceof Map<?, ?> map && map.get("status") != null) return Core.asInt(map.get("status"));
    return 200;
  }

  // A metric's attributes with TypeScript's custom labels: the service's
  // customLabels, then the call's (ai_custom_labels), cut to 100 characters
  // when sanitize is set (TS cuts them for the request duration and errors,
  // not for the request counter).
  static Map<String, Object> labeled(Map<String, Object> attributes, Object serviceOptions, Object callOptions, boolean sanitize) {
    Map<String, Object> out = new LinkedHashMap<>(attributes);
    try {
      out.putAll(Core.asMap(Core.ai_custom_labels(serviceOptions == null ? Map.of() : serviceOptions, callOptions == null ? Map.of() : callOptions, sanitize)));
    } catch (RuntimeException ignored) {
      // Labels never fail a request.
    }
    return out;
  }

  // An AxGen run's custom labels, as TypeScript's getMergedCustomLabels: the
  // AI service's, then the AxGen constructor's with the call's over them,
  // each value cut to 100 characters.
  static Map<String, Object> genMetricLabels(Object client, Map<String, Object> genOptions, Map<String, Object> callOptions) {
    try {
      Object runLabels = Core.ai_custom_labels(genOptions == null ? Map.of() : genOptions, callOptions == null ? Map.of() : callOptions, false);
      Object serviceOptions = client instanceof AxBaseAI base ? base.getOptions() : Map.of();
      return Core.asMap(Core.ai_custom_labels(serviceOptions, Map.of("customLabels", runLabels), true));
    } catch (RuntimeException ignored) {
      return Map.of();
    }
  }

  static Scope openScope(
      AxRuntimeHooks callHooks,
      AxRuntimeHooks programHooks,
      String spanName,
      String metricPrefix,
      Map<String, Object> attributes) {
    return openScope(callHooks, programHooks, spanName, metricPrefix, attributes, Map.of());
  }

  // openScope whose metrics also carry metricLabels (TS's custom labels),
  // which the span does not.
  static Scope openScope(
      AxRuntimeHooks callHooks,
      AxRuntimeHooks programHooks,
      String spanName,
      String metricPrefix,
      Map<String, Object> attributes,
      Map<String, Object> metricLabels) {
    Frame parent = FRAME.get();
    AxRuntimeHooks hooks = AxRuntimeHooks.merge(
        callHooks,
        parent == null ? null : parent.hooks,
        programHooks);
    AxRuntimeHooks globals = parent == null ? snapshot() : parent.globals;
    AxRuntimeHooks effective = AxRuntimeHooks.merge(hooks, globals);
    AxSpan ownSpan = startSpan(effective, spanName, "internal", attributes, parent == null ? null : parent.span);
    AxSpan span = ownSpan == null && parent != null ? parent.span : ownSpan;
    Frame frame = new Frame(hooks, globals, span, parent);
    FRAME.set(frame);
    Map<String, Object> metricAttributes = new LinkedHashMap<>(attributes);
    if (metricLabels != null) metricAttributes.putAll(metricLabels);
    recordMetric(effective.meter(), "counter", metricPrefix + "_requests_total", 1, metricAttributes);
    return new Scope(frame, effective, ownSpan, metricPrefix, metricAttributes);
  }

  static AxSpan currentSpan() {
    Frame frame = FRAME.get();
    return frame == null ? null : frame.span;
  }

  static AxSpan startSpan(
      AxRuntimeHooks hooks,
      String name,
      String kind,
      Map<String, Object> attributes,
      AxSpan parent) {
    if (hooks == null || hooks.tracer() == null) return null;
    try {
      return hooks.tracer().startSpan(new AxSpanStart(name, kind, new LinkedHashMap<>(attributes), parent));
    } catch (Throwable ignored) {
      return null;
    }
  }

  static void finishSpan(AxSpan span, Throwable error) {
    if (span == null) return;
    try {
      if (error == null) {
        span.setStatus("ok", null);
      } else {
        span.recordException(error);
        span.setStatus("error", error.getMessage());
      }
      span.end();
    } catch (Throwable ignored) {
      // Telemetry hooks are deliberately fail-open.
    }
  }

  static void recordMetric(
      AxMeter meter,
      String kind,
      String name,
      double value,
      Map<String, Object> attributes) {
    if (meter == null) return;
    try {
      Instruments cached;
      synchronized (INSTRUMENTS) {
        cached = INSTRUMENTS.computeIfAbsent(meter, ignored -> new Instruments());
      }
      if ("counter".equals(kind)) {
        AxCounter counter;
        synchronized (cached) {
          counter = cached.counters.get(name);
        }
        if (counter == null) {
          AxCounter created = meter.createCounter(name, AxMetricInstrumentOptions.empty());
          synchronized (cached) {
            counter = cached.counters.computeIfAbsent(name, ignored -> created);
          }
        }
        counter.add(value, new LinkedHashMap<>(attributes));
      } else {
        AxHistogram histogram;
        synchronized (cached) {
          histogram = cached.histograms.get(name);
        }
        if (histogram == null) {
          AxHistogram created = meter.createHistogram(name, AxMetricInstrumentOptions.empty());
          synchronized (cached) {
            histogram = cached.histograms.computeIfAbsent(name, ignored -> created);
          }
        }
        histogram.record(value, new LinkedHashMap<>(attributes));
      }
    } catch (Throwable ignored) {
      // Meter creation and recording are deliberately fail-open.
    }
  }

  static final class Scope implements AutoCloseable {
    private final Frame frame;
    private final AxRuntimeHooks hooks;
    private final AxSpan ownSpan;
    private final String metricPrefix;
    private final Map<String, Object> attributes;
    private final long startedNanos = System.nanoTime();
    private Throwable error;
    private boolean closed;

    Scope(
        Frame frame,
        AxRuntimeHooks hooks,
        AxSpan ownSpan,
        String metricPrefix,
        Map<String, Object> attributes) {
      this.frame = frame;
      this.hooks = hooks;
      this.ownSpan = ownSpan;
      this.metricPrefix = metricPrefix;
      this.attributes = new LinkedHashMap<>(attributes);
    }

    void fail(Throwable error) {
      this.error = error;
    }

    @Override
    public void close() {
      if (closed) return;
      closed = true;
      if (error != null) recordMetric(hooks.meter(), "counter", metricPrefix + "_errors_total", 1, attributes);
      recordMetric(hooks.meter(), "histogram", metricPrefix + "_duration_ms", (System.nanoTime() - startedNanos) / 1_000_000.0, attributes);
      finishSpan(ownSpan, error);
      if (frame.parent == null) FRAME.remove(); else FRAME.set(frame.parent);
    }
  }

  private record Frame(AxRuntimeHooks hooks, AxRuntimeHooks globals, AxSpan span, Frame parent) {}

  private static final class Instruments {
    final Map<String, AxCounter> counters = new LinkedHashMap<>();
    final Map<String, AxHistogram> histograms = new LinkedHashMap<>();
  }

  static void emitUsage(
      String operation,
      Map<String, Object> response,
      Map<String, Object> options,
      boolean streaming) {
    Object raw;
    try {
      raw = Core.build_usage_event(operation, response, options, streaming);
    } catch (Throwable ignored) {
      return;
    }
    Core.environmentDiagnostic(options, "modelCalls", raw);
    Map<String, Object> event = Core.asMap(raw);
    if (event.isEmpty()) return;
    Consumer<AxUsageEvent> observer = USAGE_OBSERVER.get();
    if (observer == null) return;
    try {
      observer.accept(new AxUsageEvent(event));
    } catch (Throwable ignored) {
      // Usage observers are deliberately fail-open.
    }
  }
}
