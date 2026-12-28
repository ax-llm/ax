import dev.axllm.ax.*;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// The step server over real HTTP, with a real agent behind it: a scripted
// support model answers the distiller and the responder, and the trainer's
// replies are parsed and refused exactly as in a normal run. The code runtime
// runs only final("task", {...json...}) calls, which is all these runs write.
public final class AxStepServerTest {
  static final String PASSING = "Javascript Code: await final(\"answer\", {\"answer\": \"5\"})";
  static final String REFUSED = "```js\nconsole.log(1)\n```\n```js\nconsole.log(2)\n```";
  static final Map<String, Object> EXAMPLE = Map.of("question", "What is 2 + 3?", "answer", "5");
  static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
  static final Pattern ANSWER = Pattern.compile("answer\\\\*\":\\s*\\\\*\"?([0-9]+)");

  // FinalRuntime runs final("task", {...}) and nothing else.
  static final class FinalRuntime implements AxCodeRuntime {
    public AxCodeSession createSession(Map<String, Object> globals, Map<String, Object> options) {
      return new AxCodeSession() {
        private boolean retried;
        public Object execute(String code, Map<String, Object> options) {
          String call = code.trim();
          if (call.startsWith("await ")) call = call.substring("await ".length()).trim();
          if (call.startsWith("final(\"retry\"") && !retried) {
            retried = true;
            return new LinkedHashMap<>(Map.of("is_error", true, "error_category", "runtime", "error", "temporary failure"));
          }
          if (call.startsWith("final(") && call.endsWith(")")) {
            try {
              Object args = Json.parse("[" + call.substring("final(".length(), call.length() - 1) + "]");
              return new LinkedHashMap<>(Map.of("type", "final", "args", args));
            } catch (RuntimeException ignored) {
              // reported below
            }
          }
          return new LinkedHashMap<>(Map.of("is_error", true, "error_category", "runtime", "error", "cannot run " + code));
        }
        public Object snapshotGlobals(Map<String, Object> options) {
          return new LinkedHashMap<>(Map.of("version", 1, "entries", List.of(), "bindings", Map.of(), "globals", Map.of()));
        }
        public Object patchGlobals(Object snapshot, Map<String, Object> options) { return snapshotGlobals(options); }
        public Object close() { return Map.of("closed", true); }
      };
    }
  }

  static AxAgent makeAgent() {
    return Ax.agent("question:string -> answer:string", new LinkedHashMap<>(Map.of(
      "runtime", new FinalRuntime(), "directResponse", "off", "functionDiscovery", false)));
  }

  static double exact(Map<String, Object> prediction, Map<String, Object> example) {
    return Objects.equals(String.valueOf(prediction.get("answer")), String.valueOf(example.get("answer"))) ? 1 : 0;
  }

  // Support answers the distiller and the responder; it refuses any other stage.
  static class Support extends AxBaseAI {
    final String fail;
    final long slowMillis;
    final long deafMillis;
    final boolean blocking;

    Support() { this("", 0, 0, false); }

    Support(String fail, long slowMillis, long deafMillis, boolean blocking) {
      super("support", "support", "support", Map.of(), Map.of());
      this.fail = fail;
      this.slowMillis = slowMillis;
      this.deafMillis = deafMillis;
      this.blocking = blocking;
    }

    @Override public Map<String, Object> getFeatures(String model) { return Map.of("functions", false, "streaming", false); }

    @Override
    protected Map<String, Object> doChat(Map<String, Object> request, Map<String, Object> options) throws Exception {
      Object identity = options.get("stageIdentity");
      String stage = identity instanceof Map<?, ?> map ? String.valueOf(map.get("stage")) : "";
      if (deafMillis > 0) {
        Thread.sleep(deafMillis);
        throw new RuntimeException("too late");
      }
      if (blocking || ("responder".equals(stage) && slowMillis > 0)) {
        AxCancellationToken token = options.get("cancellation") instanceof AxCancellationToken t ? t : null;
        long until = System.currentTimeMillis() + (slowMillis > 0 ? slowMillis : 30_000);
        while (System.currentTimeMillis() < until) {
          if (token != null && token.cancelled()) throw new RuntimeException("cancelled");
          Thread.sleep(10);
        }
      }
      if (stage.equals(fail)) throw new RuntimeException("the " + stage + " model is down");
      String content;
      if ("distiller".equals(stage)) {
        content = "Javascript Code: await final(\"Answer the question\", {})";
      } else if ("responder".equals(stage)) {
        Matcher matcher = ANSWER.matcher(Json.stringify(request.get("chat_prompt")));
        String found = null;
        while (matcher.find()) found = matcher.group(1);
        content = "Answer: " + (found == null ? "unknown" : found);
      } else {
        throw new RuntimeException("support asked for the " + stage + " stage");
      }
      return new LinkedHashMap<>(Map.of("results", List.of(new LinkedHashMap<>(Map.of("index", 0, "content", content, "finish_reason", "stop")))));
    }

    @Override protected Map<String, Object> doEmbed(Map<String, Object> request, Map<String, Object> options) { throw new UnsupportedOperationException(); }
    @Override public Map<String, Object> transcribe(Map<String, Object> request) { throw new UnsupportedOperationException(); }
    @Override public Map<String, Object> speak(Map<String, Object> request) { throw new UnsupportedOperationException(); }
  }

  record Reply(int status, Map<String, Object> body) {}

  static Reply call(String method, String url, Object body) throws Exception {
    HttpRequest.BodyPublisher publisher = body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(Json.stringify(body));
    HttpRequest request = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(30)).method(method, publisher).build();
    HttpResponse<String> response = HTTP.send(request, HttpResponse.BodyHandlers.ofString());
    Object parsed = response.body().isEmpty() ? Map.of() : Json.parse(response.body());
    @SuppressWarnings("unchecked") Map<String, Object> map = parsed instanceof Map<?, ?> ? (Map<String, Object>) parsed : Map.of();
    return new Reply(response.statusCode(), map);
  }

  @SuppressWarnings("unchecked")
  static Map<String, Object> map(Object value) { return (Map<String, Object>) value; }

  @SuppressWarnings("unchecked")
  static List<Object> list(Object value) { return (List<Object>) value; }

  static void check(boolean ok, String message) {
    if (!ok) throw new AssertionError(message);
  }

  static AxStepServer.Options options() {
    return new AxStepServer.Options(AxStepServerTest::makeAgent, AxStepServerTest::exact).support(new Support());
  }

  interface Body { void run(AxStepServer server, String url) throws Exception; }

  static void serve(AxStepServer.Options options, Body body) throws Exception {
    AxStepServer server = new AxStepServer(options);
    String url = server.start("127.0.0.1", 0);
    try {
      body.run(server, url);
    } finally {
      server.stop();
    }
  }

  static Map<String, Object> reset(String url) throws Exception {
    return call("POST", url + "/step/reset", Map.of("example", EXAMPLE)).body();
  }

  static void infoCarriesTheReplyContracts() throws Exception {
    serve(options(), (server, url) -> {
      Reply reply = call("GET", url + "/step/info", null);
      check(reply.status() == 200 && AxStepServer.PROTOCOL.equals(reply.body().get("protocol")), "info: " + reply);
      check(((Number) reply.body().get("revision")).intValue() == 3, "revision " + reply.body());
      Map<String, Object> executor = map(map(reply.body().get("reply_contracts")).get("executor"));
      check(executor.equals(Json.parse(Json.stringify(makeAgent().getReplyContract("executor")))), "executor contract " + executor);
      check("JavaScript".equals(executor.get("language")), "language " + executor);
      check(List.of("executor").equals(reply.body().get("stages")), "stages " + reply.body());
    });
  }

  static void aRunIsParkedAnsweredAndScored() throws Exception {
    serve(options(), (server, url) -> {
      Reply first = call("POST", url + "/step/reset", Map.of("example", EXAMPLE, "run_id", "run-9"));
      check(first.status() == 200 && Boolean.FALSE.equals(first.body().get("done")), "reset: " + first);
      Map<String, Object> identity = map(map(first.body().get("observation")).get("identity"));
      check("executor".equals(identity.get("stage")) && "run-9".equals(identity.get("runId")), "identity " + identity);
      check(!list(map(first.body().get("observation")).get("messages")).isEmpty(), "no messages");
      Object id = first.body().get("episode_id");
      Reply second = call("POST", url + "/step", Map.of("episode_id", id, "completion", REFUSED));
      check(Boolean.FALSE.equals(second.body().get("done")), "a refused reply comes back as the next observation: " + second);
      Reply last = call("POST", url + "/step", Map.of("episode_id", id, "completion", PASSING, "prompt_tokens", 100, "completion_tokens", 9));
      check(last.status() == 200 && Boolean.TRUE.equals(last.body().get("done")) && "completed".equals(last.body().get("status")), "result: " + last);
      check(((Number) last.body().get("score")).doubleValue() == 1.0, "score " + last.body());
      List<Object> got = new ArrayList<>();
      List<Object> fromTrainer = new ArrayList<>();
      for (Object raw : list(last.body().get("turns"))) {
        Map<String, Object> turn = map(raw);
        Map<String, Object> record = map(turn.get("record"));
        got.add(List.of(map(record.get("identity")).get("stage"), turn.get("trained"), record.get("accepted")));
        if (Boolean.TRUE.equals(turn.get("from_trainer"))) fromTrainer.add(record.get("reply"));
      }
      List<Object> want = List.of(List.of("distiller", false, true), List.of("executor", true, false), List.of("executor", true, true), List.of("responder", false, true));
      check(got.equals(want), "turns " + got);
      check(fromTrainer.equals(List.of(REFUSED, PASSING)), "trainer replies " + fromTrainer);
      check(call("POST", url + "/step", Map.of("episode_id", id, "completion", PASSING)).status() == 410, "a finished episode is gone");
    });
  }

  static void withoutSupportTheTrainerAnswersEveryStage() throws Exception {
    serve(new AxStepServer.Options(AxStepServerTest::makeAgent, AxStepServerTest::exact), (server, url) -> {
      Map<String, Object> body = reset(url);
      String[][] replies = {
        {"distiller", "Javascript Code: await final(\"Answer the question\", {})"},
        {"executor", PASSING},
        {"responder", "Answer: 5"},
      };
      for (String[] reply : replies) {
        check(reply[0].equals(map(map(body.get("observation")).get("identity")).get("stage")), "stage " + body);
        body = call("POST", url + "/step", Map.of("episode_id", body.get("episode_id"), "completion", reply[1])).body();
      }
      check(((Number) body.get("score")).doubleValue() == 1.0, "score " + body);
      List<Object> marks = new ArrayList<>();
      for (Object raw : list(body.get("turns"))) marks.add(List.of(map(raw).get("trained"), map(raw).get("from_trainer")));
      check(marks.equals(List.of(List.of(false, true), List.of(true, true), List.of(false, true))), "marks " + marks);
      List<Object> reasons = new ArrayList<>();
      for (Object raw : list(body.get("turns"))) reasons.add(map(raw).get("finish_reason"));
      check(reasons.equals(List.of("stop", "stop", "stop")), "finish reasons " + reasons);
    });
  }

  static void aSummarizerCallIsAStagedTurnPairedWithItsFinishReason() throws Exception {
    // A tombstoning agent summarizes a resolved error with a call of stage
    // "summarizer". Untrained, and with no support model it goes to the
    // trainer; its turn must take the finish reason sent for it.
    java.util.function.Supplier<AxAgent> tombstoning = () -> Ax.agent("question:string -> answer:string", new LinkedHashMap<>(Map.of(
      "runtime", new FinalRuntime(), "directResponse", "off", "functionDiscovery", false, "tombstoning", true)));
    serve(new AxStepServer.Options(tombstoning, AxStepServerTest::exact), (server, url) -> {
      Map<String, Object> body = reset(url);
      String[][] replies = {
        {"distiller", "Javascript Code: await final(\"Answer the question\", {})", "stop"},
        {"executor", "Javascript Code: await final(\"retry\", {\"answer\": \"5\"})", "stop"},
        {"executor", "Javascript Code: await final(\"retry\", {\"answer\": \"5\"})", "stop"},
        {"summarizer", "[TOMBSTONE]: The identical retry succeeded after a temporary failure.", "length"},
        {"responder", "Answer: 5", "stop"},
      };
      for (String[] reply : replies) {
        check(reply[0].equals(map(map(body.get("observation")).get("identity")).get("stage")), "stage " + body);
        body = call("POST", url + "/step", Map.of("episode_id", body.get("episode_id"), "completion", reply[1], "finish_reason", reply[2])).body();
      }
      check(((Number) body.get("score")).doubleValue() == 1.0, "score " + body);
      List<Object> marks = new ArrayList<>();
      for (Object raw : list(body.get("turns"))) {
        Map<String, Object> turn = map(raw);
        marks.add(List.of(map(map(turn.get("record")).get("identity")).get("stage"), turn.get("trained"), turn.get("from_trainer"), turn.get("finish_reason")));
      }
      check(marks.equals(List.of(
        List.of("distiller", false, true, "stop"),
        List.of("executor", true, true, "stop"),
        List.of("executor", true, true, "stop"),
        List.of("summarizer", false, true, "length"),
        List.of("responder", false, true, "stop"))), "marks " + marks);
    });
  }

  static void aCutOffCompletionIsAskedForAgain() throws Exception {
    serve(options(), (server, url) -> {
      Map<String, Object> first = reset(url);
      Object id = first.get("episode_id");
      Reply refused = call("POST", url + "/step", Map.of("episode_id", id, "completion", PASSING, "finish_reason", "truncated"));
      check(refused.status() == 400 && "invalid_body".equals(refused.body().get("error")), "a bad finish_reason: " + refused);
      Map<String, Object> second = call("POST", url + "/step", Map.of("episode_id", id, "completion", PASSING, "finish_reason", "length")).body();
      check(Boolean.FALSE.equals(second.get("done")), "a cut-off reply is asked for again: " + second);
      check(map(second.get("observation")).get("messages").equals(map(first.get("observation")).get("messages")), "the same prompt again");
      Map<String, Object> withNull = new LinkedHashMap<>();
      withNull.put("episode_id", id);
      withNull.put("completion", PASSING);
      withNull.put("finish_reason", null);
      Map<String, Object> last = call("POST", url + "/step", withNull).body();
      check(((Number) last.get("score")).doubleValue() == 1.0, "score " + last);
      List<Object> got = new ArrayList<>();
      for (Object raw : list(last.get("turns"))) {
        Map<String, Object> turn = map(raw);
        Map<String, Object> record = map(turn.get("record"));
        got.add(Arrays.asList(map(record.get("identity")).get("stage"), turn.get("from_trainer"), turn.get("finish_reason"), record.get("accepted")));
      }
      List<Object> want = List.of(Arrays.asList("distiller", false, null, true), Arrays.asList("executor", true, "length", false),
        Arrays.asList("executor", true, "stop", true), Arrays.asList("responder", false, null, true));
      check(got.equals(want), "turns " + got);
      Map<String, Object> cut = map(map(list(last.get("turns")).get(1)).get("record"));
      Object correction = cut.get("correction");
      check((correction == null || "".equals(correction)) && cut.get("execution") == null, "the cut-off turn " + cut);
    });
  }

  static void aRunFunctionGradesTheRunAndItsInfoJoinsTheResult() throws Exception {
    AxStepServer.Options graded = new AxStepServer.Options(AxStepServerTest::makeAgent, (client, example, forward) -> {
      Map<String, Object> prediction = makeAgent().forward(client, Map.of("question", example.get("question")), forward);
      boolean passed = String.valueOf(prediction.get("answer")).equals(String.valueOf(example.get("answer")));
      Map<String, Object> info = new LinkedHashMap<>();
      info.put("passed", passed);
      info.put("grade", Map.of("exact", passed ? 1 : 0));
      info.put("score", 99);
      info.put("turns", "mine");
      return new AxStepServer.Result(prediction, passed ? 1 : 0, info);
    }).support(new Support()).examples(() -> List.of(EXAMPLE));
    serve(graded, (server, url) -> {
      Reply examples = call("GET", url + "/step/examples", null);
      check(examples.status() == 200 && examples.body().equals(Map.of("examples", List.of(EXAMPLE))), "examples " + examples);
      Map<String, Object> first = call("POST", url + "/step/reset", Map.of("example", EXAMPLE, "run_id", "graded")).body();
      check("graded".equals(map(map(first.get("observation")).get("identity")).get("runId")), "run id " + first);
      Map<String, Object> last = call("POST", url + "/step", Map.of("episode_id", first.get("episode_id"), "completion", PASSING)).body();
      check(((Number) last.get("score")).doubleValue() == 1.0 && Boolean.TRUE.equals(last.get("passed")), "result " + last);
      check("{\"exact\":1}".equals(Json.stringify(last.get("grade"))), "grade " + last);
      check(last.get("turns") instanceof List<?> turns && turns.size() == 3, "run info cannot replace the turns: " + last);
    });
    serve(options(), (server, url) -> {
      Reply none = call("GET", url + "/step/examples", null);
      check(none.status() == 404 && "not_found".equals(none.body().get("error")), "no examples " + none);
    });
  }

  static void aRunGradedAtResetIsAResultWithNoTurns() throws Exception {
    AxStepServer.Options decided = new AxStepServer.Options(AxStepServerTest::makeAgent, (client, example, forward) -> {
      if (example.containsKey("fail")) throw new IllegalStateException("verifier unavailable at reset");
      return new AxStepServer.Result(null, 1, Map.of("passed", true));
    }).support(new Support()).capacity(1).errorScore(-1);
    serve(decided, (server, url) -> {
      Reply reset = call("POST", url + "/step/reset", Map.of("example", EXAMPLE));
      Map<String, Object> body = reset.body();
      check(reset.status() == 200 && !body.containsKey("observation"), "reset " + reset);
      check(Boolean.TRUE.equals(body.get("done")) && "completed".equals(body.get("status"))
          && ((Number) body.get("score")).doubleValue() == 1 && body.containsKey("error") && body.get("error") == null
          && List.of().equals(body.get("turns")) && Boolean.TRUE.equals(body.get("passed")), "result " + body);
      // The episode is over and its slot is free.
      check(call("POST", url + "/step", Map.of("episode_id", body.get("episode_id"), "completion", PASSING)).status() == 410, "step after a result at reset");
      check(call("DELETE", url + "/step/" + body.get("episode_id"), null).status() == 410, "delete after a result at reset");
      Map<String, Object> failing = new LinkedHashMap<>(EXAMPLE);
      failing.put("fail", true);
      Reply failed = call("POST", url + "/step/reset", Map.of("example", failing));
      check(failed.status() == 500 && !failed.body().containsKey("score"), "failed " + failed);
      check(call("POST", url + "/step/reset", Map.of("example", EXAMPLE)).status() == 200, "the slot is free");
    });
  }

  static void routesSendAStageToTheTrainerAndAreChecked() throws Exception {
    serve(options().routes(Map.of("distiller", "policy")), (server, url) -> {
      Map<String, Object> first = reset(url);
      check("distiller".equals(map(map(first.get("observation")).get("identity")).get("stage")), "first stage " + first);
      Map<String, Object> second = call("POST", url + "/step", Map.of("episode_id", first.get("episode_id"), "completion", "Javascript Code: await final(\"Answer the question\", {})")).body();
      Map<String, Object> last = call("POST", url + "/step", Map.of("episode_id", second.get("episode_id"), "completion", PASSING)).body();
      List<Object> marks = new ArrayList<>();
      for (Object raw : list(last.get("turns"))) {
        Map<String, Object> turn = map(raw);
        marks.add(List.of(map(map(turn.get("record")).get("identity")).get("stage"), turn.get("trained"), turn.get("from_trainer")));
      }
      check(marks.equals(List.of(List.of("distiller", false, true), List.of("executor", true, true), List.of("responder", false, false))), "marks " + marks);
    });
    Object[][] bad = {{"distiller", "elsewhere", true}, {"executor", "support", true}, {"distiller", "support", false}};
    for (Object[] route : bad) {
      AxStepServer.Options given = new AxStepServer.Options(AxStepServerTest::makeAgent, AxStepServerTest::exact).routes(Map.of((String) route[0], (String) route[1]));
      if ((Boolean) route[2]) given.support(new Support());
      boolean refused = false;
      try {
        new AxStepServer(given);
      } catch (IllegalArgumentException expected) {
        refused = true;
      }
      check(refused, "route " + route[0] + " -> " + route[1]);
    }
  }

  static void supportOutageStopsTraining() throws Exception {
    try (AxStepServer server = new AxStepServer(options().support(new Support("responder", 0, 0, false)))) {
      var first = server.handle("POST", "/step/reset", Json.stringify(Map.of("example", EXAMPLE)));
      var last = server.handle("POST", "/step", Json.stringify(Map.of("episode_id", first.body().get("episode_id"), "completion", PASSING)));
      check(last.status() == 500 && "episode_failed".equals(last.body().get("error")), "result " + last);
    }
  }

  static void statusCodes() throws Exception {
    serve(options().capacity(1), (server, url) -> {
      Map<String, Object> first = reset(url);
      check(call("POST", url + "/step/reset", Map.of("example", EXAMPLE)).status() == 503, "over capacity");
      CyclicBarrier barrier = new CyclicBarrier(2);
      ExecutorService pool = Executors.newFixedThreadPool(2);
      List<Future<Integer>> answers = new ArrayList<>();
      for (int i = 0; i < 2; i++) {
        answers.add(pool.submit(() -> {
          barrier.await();
          return call("POST", url + "/step", Map.of("episode_id", first.get("episode_id"), "completion", PASSING)).status();
        }));
      }
      List<Integer> statuses = new ArrayList<>();
      for (Future<Integer> answer : answers) statuses.add(answer.get());
      pool.shutdown();
      Collections.sort(statuses);
      check(statuses.get(0) == 200 && (statuses.get(1) == 409 || statuses.get(1) == 410), "two answers to one call: " + statuses);
      check(call("DELETE", url + "/step/" + first.get("episode_id"), null).status() == 410, "delete after finish");
      check(call("POST", url + "/step/reset", Map.of("example", 3)).status() == 400, "bad example");
      check(call("POST", url + "/step", Map.of("episode_id", "x")).status() == 400, "no completion");
      check(call("GET", url + "/nope", null).status() == 404, "unknown path");
      check(call("POST", url + "/step", Map.of("episode_id", "x", "completion", "y")).status() == 410, "unknown episode");
      check(server.handle("POST", "/step", "not json").status() == 400, "not json");
    });
  }

  static void idleEpisodesAreReclaimedAndStuckOnesTimeOut() throws Exception {
    serve(options().timeout(Duration.ofSeconds(1)), (server, url) -> {
      Map<String, Object> first = reset(url);
      check(Boolean.FALSE.equals(first.get("done")), "reset " + first);
      Thread.sleep(1100);
      // The server's own reaper may have run first.
      check(server.reap() <= 1, "reaped too many");
      check(call("POST", url + "/step", Map.of("episode_id", first.get("episode_id"), "completion", PASSING)).status() == 410, "a reclaimed episode is gone");
    });
    serve(options().support(new Support("", 0, 0, true)).timeout(Duration.ofMillis(100)), (server, url) -> {
      check(call("POST", url + "/step/reset", Map.of("example", EXAMPLE)).status() == 504, "stuck agent");
    });
  }

  static void aTimeoutDoesNotWaitForAStuckAgent() throws Exception {
    AxStepServer server = new AxStepServer(options().support(new Support("", 0, 2000, false)).timeout(Duration.ofMillis(100)));
    String url = server.start("127.0.0.1", 0);
    long started = System.nanoTime();
    check(call("POST", url + "/step/reset", Map.of("example", EXAMPLE)).status() == 504, "stuck agent");
    check(System.nanoTime() - started < TimeUnit.SECONDS.toNanos(1), "the 504 took too long");
    started = System.nanoTime();
    server.stop();
    check(System.nanoTime() - started < TimeUnit.MILLISECONDS.toNanos(500), "stop took too long");
  }

  static void aStepWaitingWhenItsEpisodeIsAbandonedGets410() throws Exception {
    serve(options().support(new Support("", 500, 0, false)), (server, url) -> {
      Object id = reset(url).get("episode_id");
      CompletableFuture<Integer> stepping = CompletableFuture.supplyAsync(() -> {
        try {
          return call("POST", url + "/step", Map.of("episode_id", id, "completion", PASSING)).status();
        } catch (Exception error) {
          return 0;
        }
      });
      Thread.sleep(100);
      check(call("DELETE", url + "/step/" + id, null).status() == 200, "delete");
      check(stepping.get(5, TimeUnit.SECONDS) == 410, "the waiting step's status");
    });
  }

  static void environment() throws Exception {
    for (double reward : new double[]{0, -1, .3, .75}) {
      var result = new AxEnvironment.Verdict(Map.of("exact",false),Map.of(),reward).grade(Map.of());
      check(result.score() == reward && Boolean.FALSE.equals(result.info().get("passed")), "custom reward");
    }
    try {
      new AxEnvironment.Verdict(Map.of("exact",true),Map.of(),Double.NaN).grade(Map.of());
      throw new AssertionError("accepted NaN");
    } catch (IllegalArgumentException expected) {}
    int[] calls = {0,0};
    boolean[] fail = {false};
    boolean[] partial = {false};
    class TestWorld implements AxEnvironment.World {
      public AxEnvironment.Task generateTask(AxEnvironment.Scenario s) {
        return new AxEnvironment.Task(Map.of("question",s.seed()),42);
      }
      public AxAgent program() { return makeAgent(); }
      public Map<String,Object> policy(AxAgent a, AiClient c, Map<String,Object> input, Map<String,Object> opts) {
        check(input.size()==1 && opts.containsKey("onTurnRecord"),"private label or missing recorder");
        input.put("question", -1L);
        return Map.of("answer",partial[0] ? 41 : 42);
      }
      public AxEnvironment.Verdict verify(AxEnvironment.Task t, Map<String,Object> p, List<Map<String,Object>> turns) {
        check(!t.input().get("question").equals(-1L), "policy mutated verifier input");
        if (partial[0]) return new AxEnvironment.Verdict(Map.of("exact",false),Map.of(),.95);
        if (fail[0] && t.input().get("question").equals(21L)) throw new IllegalStateException("verifier unavailable");
        return new AxEnvironment.Verdict(Map.of("exact",p.get("answer").equals(t.expected())),Map.of("tokens",AxEnvironment.minimize(5,5)));
      }
      public void close() { calls[1]++; }
    }
    var env = new AxEnvironment<>(7,1,1,s -> { calls[0]++; return new TestWorld(); });
    var example = env.examples("train").get(0);
    check(example.get("seed").equals(21L) && env.run(null,example,Map.of()).score()==0.75,"reward");
    try (var server = env.stepServer(AxStepServerTest::makeAgent,2)) {
      for (var s : List.of(new AxEnvironment.Scenario("test",23,1),new AxEnvironment.Scenario("train",24,1),new AxEnvironment.Scenario("train",21,3))) {
        var response = server.handle("POST","/step/reset",Json.stringify(Map.of("example",s.example())));
        check(response.status()==400,"accepted invalid training case");
      }
    }
    check(calls[0]==1,"rejected case reached setup");
    Map<String,Object> opts = Map.of("engine",new AxGEPA(),"apply",false,"numTrials",0,
        "bootstrap",Map.of("scoreThreshold",.7));
    var good = makeAgent().optimize(env,opts);
    check(good.get("demos") instanceof List<?> demos && !demos.isEmpty(), "missing passing demo");
    partial[0]=true;
    var bad = makeAgent().optimize(env,opts);
    check(bad.get("demos") instanceof List<?> demos && demos.isEmpty(), "copied failed check");
    partial[0]=false;
    fail[0]=true;
    try {
      makeAgent().optimize(env,opts);
      throw new AssertionError("lost verifier error");
    } catch (IllegalStateException expected) { check(expected.getMessage().contains("verifier"),"wrong error"); }
    check(calls[0]==calls[1],"world leaked");
  }

  static void metricHoldsCapacity() throws Exception {
    var entered = new CountDownLatch(1);
    var resume = new CountDownLatch(1);
    var options = new AxStepServer.Options(AxStepServerTest::makeAgent, (p, e) -> {
      entered.countDown();
      if (!resume.await(10, TimeUnit.SECONDS)) throw new AssertionError("grader blocked");
      return 1.0;
    }).capacity(1).support(new Support());
    try (var server = new AxStepServer(options)) {
      var body = Json.stringify(Map.of("example", EXAMPLE));
      var first = server.handle("POST", "/step/reset", body);
      var reply = Json.stringify(Map.of("episode_id",first.body().get("episode_id"), "completion", PASSING));
      var result = CompletableFuture.supplyAsync(() -> server.handle("POST","/step",reply));
      try {
        check(entered.await(5, TimeUnit.SECONDS), "metric never entered");
        check(server.handle("POST","/step/reset",body).status() == 503, "admitted during grading");
        check(!server.shutdown(Duration.ofMillis(50)), "shutdown before grading ended");
      } finally { resume.countDown(); }
      result.get(5, TimeUnit.SECONDS);
      check(server.shutdown(Duration.ofSeconds(5)), "grader did not drain");
    }
  }

  static void compareEnvironment() {
    int[] opened = {0}, closed = {0}, ran = {0};
    boolean[] drift = {false};
    var order = new ArrayList<String>();
    class ComparisonWorld implements AxEnvironment.World {
      List<String> reference;
      public AxEnvironment.Task generateTask(AxEnvironment.Scenario scenario) {
        var input = Map.<String,Object>of("question", scenario.seed());
        reference = new ArrayList<>(drift[0] && opened[0] > 2 ? List.of("b", "a") : List.of("a", "b"));
        return new AxEnvironment.Task(input, reference);
      }
      public AxAgent program() { throw new AssertionError("the comparison policy supplies its own prediction"); }
      public AxEnvironment.Verdict verify(AxEnvironment.Task task, Map<String,Object> prediction, List<Map<String,Object>> turns) {
        check(task.expected().equals(List.of("a", "b")), "policy mutated the verifier reference");
        String name = prediction.containsKey("rename") ? "other" : "required";
        return new AxEnvironment.Verdict(Map.of(name, Boolean.TRUE.equals(prediction.get("pass"))), Map.of());
      }
      public void close() { closed[0]++; }
    }
    var env = new AxEnvironment<>(0, 2, 1, s -> { opened[0]++; return new ComparisonWorld(); });
    var policies = new LinkedHashMap<String,AxEnvironment.ComparisonPolicy<ComparisonWorld>>();
    policies.put("base", (w,s,input,opts) -> {
      order.add("base:" + opts.get("trial"));
      ran[0]++;
      w.reference.clear();
      return Map.of("pass", s.seed() == 4);
    });
    policies.put("candidate", (w,s,input,opts) -> {
      order.add("candidate:" + opts.get("trial"));
      ran[0]++;
      return Map.of("pass", s.seed() == 1);
    });
    var options = new AxEnvironment.ComparisonOptions("validation", true);
    var rows = env.compare(policies, options);
    check(rows.get(1).get("checkChanges").equals(Map.of("required", Map.of("improvements", List.of(1L), "regressions", List.of(4L))))
        && closed[0] == 4, "expected paired validation changes and four closed worlds");
    order.clear();
    var report = env.compareReport(policies, new AxEnvironment.ComparisonOptions("validation", true, 2, true));
    check(order.equals(List.of("base:1", "base:1", "candidate:1", "candidate:1",
        "candidate:2", "candidate:2", "base:2", "base:2"))
        && report.rows().size() == 4 && report.rows().get(2).get("name").equals("base")
        && closed[0] == 12, "trial order and fresh worlds");
    var summary = report.summary();
    var candidate = ((List<?>)summary.get("policies")).get(1);
    var policySummary = (Map<?,?>)candidate;
    var diagnostics = (Map<?,?>)policySummary.get("diagnostics");
    check(((Number)summary.get("distinctCases")).intValue() == 2
        && ((Number)policySummary.get("improvements")).intValue() == 2
        && ((Number)policySummary.get("attempts")).intValue() == 4
        && diagnostics.containsKey("modelCalls") && diagnostics.get("modelCalls") == null
        && !summary.toString().contains("prediction") && !summary.toString().contains("runId")
        && !summary.toString().contains("question"), "shareable comparison summary");
    opened[0] = closed[0] = ran[0] = 0;
    drift[0] = true;
    try {
      env.compare(policies, options);
      throw new AssertionError("accepted a different reference");
    } catch (RuntimeException error) {
      check(error.getMessage().equals("Scenario did not reproduce its input and reference for validation seed 1")
          && ran[0] == 2 && closed[0] == 3, "reference verification and cleanup");
    }
    drift[0] = false;
    policies.put("candidate", (w,s,input,opts) -> Map.of("rename", true));
    try {
      env.compare(policies, new AxEnvironment.ComparisonOptions("test", true));
      throw new AssertionError("accepted a different set of checks");
    } catch (RuntimeException error) {
      check(error.getMessage().equals("Required checks changed for test seed 2"), "check name verification");
    }
  }

  public static void main(String[] args) throws Exception {
    var env = new AxEnvironment<AxEnvironment.World>(0, 8, 1, s -> null, Map.of("train", 2));
    check(env.examples("train").size() == 2 && env.examples("validation").size() == 8
        && env.examples("test").size() == 8, "independent split sizes");
    var checks = new HashMap<>(Map.of("valid", true));
    var result = new AxEnvironment.Verdict(checks, Map.of()).grade(Map.of());
    checks.clear();
    check(result.info().get("checks").equals(Map.of("valid", true)), "mutable grade");
    metricHoldsCapacity();
    environment();
    compareEnvironment();
    infoCarriesTheReplyContracts();
    aRunIsParkedAnsweredAndScored();
    withoutSupportTheTrainerAnswersEveryStage();
    aSummarizerCallIsAStagedTurnPairedWithItsFinishReason();
    aCutOffCompletionIsAskedForAgain();
    aRunFunctionGradesTheRunAndItsInfoJoinsTheResult();
    aRunGradedAtResetIsAResultWithNoTurns();
    routesSendAStageToTheTrainerAndAreChecked();
    supportOutageStopsTraining();
    statusCodes();
    idleEpisodesAreReclaimedAndStuckOnesTimeOut();
    aTimeoutDoesNotWaitForAStuckAgent();
    aStepWaitingWhenItsEpisodeIsAbandonedGets410();
    System.out.println("java-step-server-ok");
  }
}
