// The scripted step server in Java (dev.axllm.ax.AxStepServer from
// packages/java). run.sh compiles and starts it.
//
// Every server in servers.json serves the same scripted agent; see
// step-server-check.mjs for what that agent is. No model is called: a
// scripted support model answers the distiller and the responder, and the
// agent's QuickJS runtime (quickjs4j on Chicory) runs the executor's
// JavaScript.

import dev.axllm.ax.*;
import dev.axllm.ax.runtime.quickjs.AxQuickJsCodeRuntime;
import java.time.Duration;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class JavaStepServer {
  static final Pattern ANSWER = Pattern.compile("answer\\\\*\":\\s*\\\\*\"?([0-9]+)");

  static final class Support extends AxBaseAI {
    Support() { super("support", "support", "support", Map.of(), Map.of()); }

    @Override public Map<String, Object> getFeatures(String model) { return Map.of("functions", false, "streaming", false); }

    @Override
    protected Map<String, Object> doChat(Map<String, Object> request, Map<String, Object> options) {
      Object identity = options.get("stageIdentity");
      Object stage = identity instanceof Map<?, ?> map ? map.get("stage") : null;
      String content;
      if ("distiller".equals(stage)) {
        content = "Javascript Code: await final(\"Answer the question\", {})";
      } else if ("responder".equals(stage)) {
        Matcher matcher = ANSWER.matcher(Json.stringify(request.get("chat_prompt")));
        String found = null;
        while (matcher.find()) found = matcher.group(1);
        content = "Answer: " + (found == null ? "unknown" : found);
      } else {
        throw new IllegalStateException("support asked for the " + stage + " stage");
      }
      Map<String, Object> result = new LinkedHashMap<>(Map.of("index", 0, "content", content, "finish_reason", "stop"));
      return new LinkedHashMap<>(Map.of("results", List.of(result)));
    }

    @Override protected Map<String, Object> doEmbed(Map<String, Object> request, Map<String, Object> options) { throw new UnsupportedOperationException(); }
    @Override public Map<String, Object> transcribe(Map<String, Object> request) { throw new UnsupportedOperationException(); }
    @Override public Map<String, Object> speak(Map<String, Object> request) { throw new UnsupportedOperationException(); }
  }

  static AxAgent makeAgent() {
    return Ax.agent("question:string -> answer:string", new LinkedHashMap<>(Map.of(
      "runtime", new AxQuickJsCodeRuntime(), "directResponse", "off", "functionDiscovery", false)));
  }

  static class Addition implements AxEnvironment.World {
    final Map<String, Boolean> checks = new LinkedHashMap<>();
    public AxEnvironment.Task generateTask(AxEnvironment.Scenario s) {
      return new AxEnvironment.Task(Map.of("question", "What is 2 + 3?"), "oracle-only");
    }
    public AxAgent program() { return makeAgent(); }
    public AxEnvironment.Verdict verify(AxEnvironment.Task t, Map<String,Object> p, List<Map<String,Object>> turns) {
      boolean passed = "5".equals(p.get("answer"));
      checks.put("answer", passed);
      return new AxEnvironment.Verdict(checks, Map.of(), passed ? .75 : .3);
    }
    public void close() { checks.clear(); }
  }

  static AxStepServer environmentServer() {
    var env = new AxEnvironment<>(0, 2, 1, s -> new Addition(), Map.of("train", 1));
    Map<String,Object> artifact = Map.of("artifactVersion","axir-optimized-artifact-v1","optimizerName","GEPA",
        "optimizerVersion","test","metadata",Map.of(),"provenance",Map.of(),"evidence",Map.of(),
        "componentMap",Map.of("task.root::instruction","CANDIDATE_ONLY. Compute the sum carefully."));
    return new AxStepServer(env.stepOptions(JavaStepServer::makeAgent, 1, "test", Map.of("gepa", artifact))
        .metadata(Map.of("fixture", "audit-1"))
        .prepare(raw -> new AxStepServer.Prepared(raw, Map.of("task", "addition")))
        .capacity(2).support(new Support()));
  }

  public static void main(String[] args) throws Exception {
    // The run function: the agent's forward, graded here, with the grade as
    // run info beside the score. An example marked "decide" is graded at
    // reset, before any model call.
    AxStepServer.Run run = (client, example, options) -> {
      if (Boolean.TRUE.equals(example.get("decide"))) {
        return new AxStepServer.Result(null, 1, Map.of("passed", true, "decided_at_reset", true));
      }
      Map<String, Object> prediction = makeAgent().forward(client, Map.of("question", example.get("question")), options);
      boolean passed = String.valueOf(prediction.get("answer")).equals(String.valueOf(example.get("answer")));
      Map<String, Object> info = new LinkedHashMap<>();
      info.put("passed", passed);
      info.put("grade", Map.of("exact", passed ? 1 : 0));
      return new AxStepServer.Result(prediction, passed ? 1 : 0, info);
    };
    AxStepServer server = new AxStepServer(new AxStepServer.Options(JavaStepServer::makeAgent, run)
      .examples(() -> List.of(Map.of("question", "What is 2 + 3?", "answer", "5")))
      .support(new Support())
      .capacity(2)
      .timeout(Duration.ofMinutes(1)));
    System.out.println("AX_STEP_ENV_URL=" + environmentServer().start("127.0.0.1", 0));
    String url = server.start("127.0.0.1", 0);
    System.out.println("AX_STEP_URL=" + url);
    System.out.flush();
    // The JVM ends on SIGTERM; nothing needs closing first.
    Thread.currentThread().join();
  }
}
