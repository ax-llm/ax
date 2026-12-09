package dev.axllm.ax;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import java.util.function.Supplier;

/**
 * Serves an Ax agent to a trainer in another process.
 *
 * <p>Training engines are Python; AxStepServer lets one train the model behind
 * a Java agent. It speaks {@code ax-step/1} (docs/AGENT_TRAINING_STEP_PROTOCOL.md
 * in the Ax repository): every model call from a trained stage is parked and
 * handed to the trainer as an observation, the trainer's completion is the
 * model's reply, and when the run ends the server scores it with the metric
 * and returns the score and the run's turn records. The Python client is
 * {@code axllm.train.remote.RemoteAgent}.
 *
 * <p>{@link #handle(String, String, String)} answers one request without any
 * HTTP stack; the server is also a JDK {@link HttpHandler}, and
 * {@link #start(String, int)} serves it on the JDK's built-in HTTP server.
 */
public final class AxStepServer implements HttpHandler, AutoCloseable {
  /** The protocol AxStepServer speaks. */
  public static final String PROTOCOL = "ax-step/1";
  private static final int MAX_BODY = 4 << 20;

  /** Scores a finished run: the agent's prediction against the example. */
  @FunctionalInterface
  public interface Metric {
    double score(Map<String, Object> prediction, Map<String, Object> example) throws Exception;
  }

  /** Configures an AxStepServer. */
  public static final class Options {
    final Supplier<AxAgent> program;
    final Metric metric;
    AiClient support;
    List<String> stages = List.of("executor");
    Map<String, Object> forwardOptions = Map.of();
    double errorScore;
    Duration timeout = Duration.ofMinutes(5);
    int capacity;

    /** {@code program} returns a fresh agent: every episode runs its own. */
    public Options(Supplier<AxAgent> program, Metric metric) {
      this.program = program;
      this.metric = metric;
    }

    /** Answers the stages the trainer does not train. Without one the trainer is asked for those too, and they are recorded as not trained. */
    public Options support(AiClient support) { this.support = support; return this; }
    /** The stages the trainer trains. Default: executor. */
    public Options stages(List<String> stages) { this.stages = List.copyOf(stages); return this; }
    /** Forward options for every run; onTurnRecord is the server's. */
    public Options forwardOptions(Map<String, Object> forwardOptions) { this.forwardOptions = new LinkedHashMap<>(forwardOptions); return this; }
    /** The score of a run whose agent failed. */
    public Options errorScore(double errorScore) { this.errorScore = errorScore; return this; }
    /** How long the server waits for the agent's next call, and how long an episode nobody drives can wait before it is reclaimed. Default 5 minutes. */
    public Options timeout(Duration timeout) { this.timeout = timeout; return this; }
    /** Caps open episodes; 0 for no limit. */
    public Options capacity(int capacity) { this.capacity = capacity; return this; }
  }

  /** A response: the HTTP status and the JSON body. */
  public record Response(int status, Map<String, Object> body) {}

  private final Options options;
  private final Set<String> stages;
  private final Map<String, Episode> open = new LinkedHashMap<>();
  private long next;
  private Map<String, Object> contracts;
  private HttpServer http;
  private ExecutorService requests;
  private ScheduledExecutorService reaper;

  public AxStepServer(Options options) {
    if (options == null || options.program == null || options.metric == null) {
      throw new IllegalArgumentException("a step server needs a program and a metric");
    }
    if (options.timeout == null || options.timeout.isZero() || options.timeout.isNegative()) options.timeout = Duration.ofMinutes(5);
    if (options.stages == null || options.stages.isEmpty()) options.stages = List.of("executor");
    this.options = options;
    this.stages = new HashSet<>(options.stages);
  }

  /** Answers one request: {@code body} is the request's text, or null. */
  public Response handle(String method, String path, String body) {
    int query = path.indexOf('?');
    if (query >= 0) path = path.substring(0, query);
    if ("GET".equals(method) && "/step/info".equals(path)) return info();
    if ("POST".equals(method) && ("/step/reset".equals(path) || "/step".equals(path))) {
      Map<String, Object> request = null;
      try {
        if (body != null && body.length() <= MAX_BODY && Json.parse(body) instanceof Map<?, ?> parsed) request = Core.asMap(parsed);
      } catch (RuntimeException ignored) {
        request = null;
      }
      if (request == null) return failure(400, "invalid_body", "the body must be a JSON object");
      return "/step/reset".equals(path) ? reset(request) : step(request);
    }
    if ("DELETE".equals(method) && path.startsWith("/step/")) {
      String id = path.substring("/step/".length());
      if (!id.isEmpty() && !id.contains("/")) return abandon(id);
    }
    return failure(404, "not_found", path);
  }

  @Override
  public void handle(HttpExchange exchange) throws IOException {
    Response response;
    try (InputStream input = exchange.getRequestBody()) {
      byte[] data = input.readNBytes(MAX_BODY + 1);
      response = handle(exchange.getRequestMethod(), exchange.getRequestURI().getRawPath(), new String(data, StandardCharsets.UTF_8));
    }
    byte[] out;
    int status = response.status();
    try {
      out = Json.stringify(response.body()).getBytes(StandardCharsets.UTF_8);
    } catch (RuntimeException error) {
      status = 500;
      out = "{\"error\":\"episode_failed\",\"message\":\"unencodable response\"}".getBytes(StandardCharsets.UTF_8);
    }
    exchange.getResponseHeaders().set("Content-Type", "application/json");
    exchange.sendResponseHeaders(status, out.length);
    try (OutputStream output = exchange.getResponseBody()) {
      output.write(out);
    }
  }

  private synchronized Response info() {
    if (contracts == null) {
      try {
        AxAgent agent = options.program.get();
        Map<String, Object> out = new LinkedHashMap<>();
        for (String stage : List.of("executor", "distiller")) out.put(stage, agent.getReplyContract(stage));
        contracts = out;
      } catch (RuntimeException error) {
        return failure(500, "episode_failed", String.valueOf(error.getMessage()));
      }
    }
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("protocol", PROTOCOL);
    body.put("stages", options.stages);
    body.put("capacity", options.capacity);
    body.put("reply_contracts", contracts);
    return new Response(200, body);
  }

  private Response reset(Map<String, Object> request) {
    if (!(request.get("example") instanceof Map<?, ?> example)) return failure(400, "invalid_body", "reset takes {\"example\": {...}}");
    Episode episode;
    synchronized (this) {
      if (options.capacity > 0 && open.size() >= options.capacity) {
        return failure(503, "no_capacity", "all " + options.capacity + " episode slots are in use");
      }
      episode = new Episode("step-" + (++next), Core.asMap(Core.ownedCopy(example)), System.nanoTime() + options.timeout.toNanos());
      open.put(episode.id, episode);
    }
    Object runId = request.get("run_id");
    Thread playing = new Thread(() -> play(episode, runId instanceof String text ? text : ""), "axllm-step-episode");
    playing.setDaemon(true);
    playing.start();
    try {
      return advance(episode);
    } finally {
      synchronized (episode) { episode.busy = false; }
    }
  }

  private Response step(Map<String, Object> request) {
    String id = request.get("episode_id") instanceof String text ? text : "";
    if (!(request.get("completion") instanceof String completion)) return failure(400, "invalid_body", "step takes {\"episode_id\", \"completion\"}");
    Episode episode = lookup(id);
    if (episode == null) return gone();
    synchronized (episode) {
      if (episode.closed) return gone();
      if (episode.busy || !episode.parked) return failure(409, "nothing_awaiting", "This episode is not waiting for a completion.");
      episode.busy = true;
      episode.parked = false;
      episode.reply = new Answer(completion, number(request.get("prompt_tokens")), number(request.get("completion_tokens")));
      episode.notifyAll();
    }
    try {
      return advance(episode);
    } finally {
      synchronized (episode) { episode.busy = false; }
    }
  }

  private Response abandon(String id) {
    Episode episode = lookup(id);
    if (episode == null) return gone();
    finish(episode);
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("episode_id", id);
    body.put("done", true);
    body.put("status", "abandoned");
    return new Response(200, body);
  }

  /** Ends episodes nobody has driven for longer than the timeout and returns how many it ended. */
  public int reap() {
    long now = System.nanoTime();
    List<Episode> stale = new ArrayList<>();
    synchronized (this) {
      for (Episode episode : open.values()) {
        synchronized (episode) {
          if (now - episode.deadline > 0 && !episode.busy) stale.add(episode);
        }
      }
    }
    for (Episode episode : stale) finish(episode);
    return stale.size();
  }

  /** Abandons every open episode. */
  @Override
  public void close() {
    List<Episode> episodes;
    synchronized (this) { episodes = new ArrayList<>(open.values()); }
    for (Episode episode : episodes) finish(episode);
  }

  /**
   * Serves this server on the JDK's HTTP server at {@code host:port} (port 0
   * picks one), with a thread per request, and reaps idle episodes every
   * second. Returns the base URL.
   */
  public String start(String host, int port) throws IOException {
    return start(host, port, this);
  }

  /**
   * Serves {@code handler} instead of this server, so a host can wrap the
   * protocol (to log, authenticate or rewrite it) and still use this server's
   * HTTP loop, reaper and {@link #stop()}.
   */
  public synchronized String start(String host, int port, HttpHandler handler) throws IOException {
    if (http != null) throw new IllegalStateException("the step server is already serving");
    http = HttpServer.create(new InetSocketAddress(host, port), 0);
    requests = Executors.newCachedThreadPool(daemon("axllm-step-request"));
    http.setExecutor(requests);
    http.createContext("/", handler);
    http.start();
    reaper = Executors.newSingleThreadScheduledExecutor(daemon("axllm-step-reaper"));
    reaper.scheduleWithFixedDelay(this::reap, 1, 1, TimeUnit.SECONDS);
    return "http://" + host + ":" + http.getAddress().getPort();
  }

  /** Stops serving and abandons every open episode. */
  public void stop() {
    HttpServer server;
    synchronized (this) {
      server = http;
      http = null;
      if (reaper != null) reaper.shutdownNow();
      if (requests != null) requests.shutdownNow();
      reaper = null;
      requests = null;
    }
    if (server != null) server.stop(0);
    close();
  }

  private static ThreadFactory daemon(String name) {
    return task -> {
      Thread thread = new Thread(task, name);
      thread.setDaemon(true);
      return thread;
    };
  }

  private synchronized Episode lookup(String id) {
    return open.get(id);
  }

  // finish ends an episode once: it wakes a parked call and cancels the run.
  // It does not wait for the run to stop: an agent stuck in a tool keeps its
  // thread until that returns, but no request, reap or close waits on it.
  private void finish(Episode episode) {
    synchronized (this) { open.remove(episode.id); }
    synchronized (episode) {
      if (episode.closed) return;
      episode.closed = true;
      episode.parked = false;
      episode.notifyAll();
    }
    episode.cancellation.cancel("the episode was abandoned");
  }

  // advance waits for the agent's next call or the end of the run.
  private Response advance(Episode episode) {
    long until = System.nanoTime() + options.timeout.toNanos();
    synchronized (episode) {
      while (true) {
        // Abandoned (DELETE, reap or close) while this request was in flight.
        if (episode.closed) return gone();
        if (episode.pending != null) {
          Map<String, Object> observation = episode.pending;
          episode.pending = null;
          episode.parked = true;
          episode.deadline = System.nanoTime() + options.timeout.toNanos();
          Map<String, Object> body = new LinkedHashMap<>();
          body.put("episode_id", episode.id);
          body.put("done", false);
          body.put("observation", observation);
          return new Response(200, body);
        }
        if (episode.done) break;
        long left = until - System.nanoTime();
        if (left <= 0) {
          finish(episode);
          return failure(504, "episode_timeout", "The agent neither asked for a completion nor finished in time.");
        }
        try {
          TimeUnit.NANOSECONDS.timedWait(episode, left);
        } catch (InterruptedException error) {
          Thread.currentThread().interrupt();
          finish(episode);
          return gone();
        }
      }
    }
    return completed(episode);
  }

  private Response completed(Episode episode) {
    Map<String, Object> prediction;
    String runError;
    List<Map<String, Object>> records;
    synchronized (episode) {
      if (episode.closed) return gone();
      prediction = episode.prediction;
      runError = episode.runError;
      records = new ArrayList<>(episode.records);
    }
    finish(episode);
    String status = "completed";
    double score = options.errorScore;
    if (runError != null) {
      status = "failed";
    } else {
      try {
        score = options.metric.score(prediction, episode.example);
      } catch (Exception error) {
        return failure(500, "episode_failed", "the metric failed: " + error.getMessage());
      }
    }
    List<Object> turns = new ArrayList<>();
    for (Map<String, Object> record : records) {
      boolean trained = stages.contains(stageOf(record.get("identity")));
      Map<String, Object> turn = new LinkedHashMap<>();
      turn.put("trained", trained);
      turn.put("from_trainer", trained || options.support == null);
      turn.put("record", plain(record));
      turns.add(turn);
    }
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("episode_id", episode.id);
    body.put("done", true);
    body.put("status", status);
    body.put("score", score);
    body.put("error", runError);
    body.put("prediction", plain(prediction));
    body.put("turns", turns);
    return new Response(200, body);
  }

  // play runs the agent; trained-stage calls are parked for the trainer.
  private void play(Episode episode, String runId) {
    Map<String, Object> prediction = null;
    String runError = null;
    try {
      AxAgent agent = options.program.get();
      Map<String, Object> values = new LinkedHashMap<>();
      for (String name : inputNames(agent.signature)) {
        if (episode.example.containsKey(name)) values.put(name, episode.example.get(name));
      }
      Map<String, Object> forward = new LinkedHashMap<>(options.forwardOptions == null ? Map.of() : options.forwardOptions);
      if (!runId.isEmpty()) {
        Map<String, Object> usage = new LinkedHashMap<>(Core.asMap(forward.getOrDefault("usageContext", Map.of())));
        usage.put("runId", runId);
        forward.put("usageContext", usage);
      }
      forward.put("onTurnRecord", (Consumer<Map<String, Object>>) record -> {
        synchronized (episode) { episode.records.add(record); }
      });
      prediction = agent.forwardWithCancellation(new StepClient(episode), values, forward, episode.cancellation);
    } catch (Throwable error) {
      runError = error.getMessage() == null ? error.toString() : error.getMessage();
    }
    synchronized (episode) {
      episode.prediction = prediction;
      if (runError != null && !episode.closed) episode.runError = runError;
      episode.done = true;
      episode.notifyAll();
    }
  }

  // StepClient is the model the agent sees: support for the stages nobody
  // trains, the trainer for the rest.
  private final class StepClient extends AxBaseAI {
    private final Episode episode;

    StepClient(Episode episode) {
      super("ax-step", "ax-step", "ax-step", Map.of(), Map.of());
      this.episode = episode;
    }

    // The prompts are rendered for no native functions and no streaming, as in
    // the other Ax step servers.
    @Override
    public Map<String, Object> getFeatures(String model) {
      return Map.of("functions", false, "streaming", false);
    }

    @Override
    public Map<String, Object> chat(Map<String, Object> request, Map<String, Object> callOptions) throws Exception {
      Map<String, Object> callMap = callOptions == null ? Map.of() : callOptions;
      AiClient support = AxStepServer.this.options.support;
      if (!stages.contains(stageOf(identity(callMap))) && support != null) {
        if (support instanceof AxAIService service) return service.chat(request, callMap);
        return support.chat(request);
      }
      return super.chat(request, callOptions);
    }

    @Override
    protected Map<String, Object> doChat(Map<String, Object> request, Map<String, Object> callOptions) {
      Object identity = identity(callOptions == null ? Map.of() : callOptions);
      Map<String, Object> observation = new LinkedHashMap<>();
      observation.put("identity", identity == null ? new LinkedHashMap<>() : plain(identity));
      observation.put("messages", messages(request.containsKey("chat_prompt") ? request.get("chat_prompt") : request.get("chatPrompt")));
      observation.put("functions", plain(request.get("functions")));
      observation.put("response_format", plain(request.containsKey("response_format") ? request.get("response_format") : request.get("responseFormat")));
      Answer answer;
      synchronized (episode) {
        if (episode.closed) throw abandoned();
        episode.pending = observation;
        episode.notifyAll();
        while (episode.reply == null) {
          if (episode.closed) throw abandoned();
          try {
            episode.wait();
          } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw abandoned();
          }
        }
        if (episode.closed) throw abandoned();
        answer = episode.reply;
        episode.reply = null;
      }
      Map<String, Object> result = new LinkedHashMap<>();
      result.put("index", 0);
      result.put("content", answer.text);
      result.put("finish_reason", "stop");
      Map<String, Object> tokens = new LinkedHashMap<>();
      tokens.put("promptTokens", answer.promptTokens);
      tokens.put("completionTokens", answer.completionTokens);
      tokens.put("totalTokens", answer.promptTokens + answer.completionTokens);
      Map<String, Object> usage = new LinkedHashMap<>();
      usage.put("ai", "ax-step");
      usage.put("model", "ax-step");
      usage.put("tokens", tokens);
      Map<String, Object> response = new LinkedHashMap<>();
      response.put("results", List.of(result));
      response.put("model_usage", usage);
      return response;
    }

    @Override
    protected Map<String, Object> doEmbed(Map<String, Object> request, Map<String, Object> callOptions) {
      throw new UnsupportedOperationException("a step-driven agent does not embed");
    }

    @Override
    public Map<String, Object> transcribe(Map<String, Object> request) {
      throw new UnsupportedOperationException("a step-driven agent does not transcribe");
    }

    @Override
    public Map<String, Object> speak(Map<String, Object> request) {
      throw new UnsupportedOperationException("a step-driven agent does not speak");
    }
  }

  // inputNames lists the input fields of an agent's signature, which it keeps
  // as a signature, its text or its record.
  private static List<String> inputNames(Object signature) {
    List<String> names = new ArrayList<>();
    if (signature instanceof String text) signature = AxSignature.create(text);
    if (signature instanceof AxSignature parsed) {
      for (Field field : parsed.getInputFields()) names.add(field.name);
      return names;
    }
    Map<String, Object> record = Core.asMap(signature);
    Object fields = record.containsKey("inputFields") ? record.get("inputFields") : record.containsKey("input_fields") ? record.get("input_fields") : record.get("inputs");
    for (Object field : Core.asList(fields)) {
      Object name = field instanceof Field typed ? typed.name : Core.asMap(field).get("name");
      if (name != null) names.add(String.valueOf(name));
    }
    return names;
  }

  private static RuntimeException abandoned() {
    return new AxAIServiceAbortedError("the episode was abandoned");
  }

  private static Object identity(Map<String, Object> callOptions) {
    return callOptions.containsKey("stageIdentity") ? callOptions.get("stageIdentity") : callOptions.get("stage_identity");
  }

  private static String stageOf(Object identity) {
    return identity instanceof Map<?, ?> map && map.get("stage") instanceof String stage ? stage : "";
  }

  // messages renders the prompt as sent: an assistant message's finishReason
  // is Ax's bookkeeping, which no provider sends to the model.
  private static List<Object> messages(Object prompt) {
    List<Object> out = new ArrayList<>();
    if (!(plain(prompt) instanceof List<?> list)) return out;
    for (Object item : list) {
      if (item instanceof Map<?, ?> message && "assistant".equals(message.get("role"))) {
        Map<String, Object> copy = new LinkedHashMap<>(Core.asMap(message));
        copy.remove("finishReason");
        copy.remove("finish_reason");
        out.add(copy);
      } else {
        out.add(item);
      }
    }
    return out;
  }

  // plain turns a value into plain JSON data, copied at the time of the call:
  // the agent goes on changing the conversation it built a request from.
  private static Object plain(Object value) {
    return value == null ? null : Json.parse(Json.stringify(value));
  }

  private static long number(Object value) {
    return value instanceof Number n ? n.longValue() : 0L;
  }

  private static Response failure(int status, String code, String message) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("error", code);
    body.put("message", message);
    return new Response(status, body);
  }

  private static Response gone() {
    return failure(410, "episode_gone", "That episode has ended or was reclaimed.");
  }

  private record Answer(String text, long promptTokens, long completionTokens) {}

  private static final class Episode {
    final String id;
    final Map<String, Object> example;
    final AxCancellationToken cancellation = new AxCancellationToken();
    final List<Map<String, Object>> records = new ArrayList<>();
    // A call the agent made that no request has handed out yet.
    Map<String, Object> pending;
    // A call handed to the trainer and waiting for its completion.
    boolean parked;
    Answer reply;
    boolean busy = true;
    boolean closed;
    boolean done;
    long deadline;
    Map<String, Object> prediction;
    String runError;

    Episode(String id, Map<String, Object> example, long deadline) {
      this.id = id;
      this.example = example;
      this.deadline = deadline;
    }
  }
}
