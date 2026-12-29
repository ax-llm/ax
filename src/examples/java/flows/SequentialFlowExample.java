// ax-example:start
// title: Java Sequential Flow
// group: flows
// description: Uses a public flow signature, explicit field bindings, and a run report.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: beginner
// order: 10
// story: 30
// ax-example:end
import dev.axllm.ax.*;
import java.nio.file.*;
import java.util.*;

public final class SequentialFlowExample {
  static String apiKey() {
    String apiKey = System.getenv("OPENAI_API_KEY");
    if (apiKey == null || apiKey.isBlank()) apiKey = System.getenv("OPENAI_APIKEY");
    if (apiKey == null || apiKey.isBlank()) {
      throw new IllegalStateException("Set OPENAI_API_KEY or OPENAI_APIKEY to run this example.");
    }
    return apiKey;
  }

  static AxAIService client() {
    return Ax.ai("openai",
        Map.of("api_key", apiKey(), "model", System.getenv().getOrDefault("AX_OPENAI_MODEL", "gpt-5.4-mini"), "model_config", Map.of("temperature", 0.0)));
  }

  public static void main(String[] args) throws Exception {
    AxGen step = Ax.ax("documentText:string -> summaryText:string");
    AxFlow program =
        Ax.flow(Map.of("id", "examples.sequentialFlow", "signature", "documentText:string -> summary:string, note:string"))
            .executeFields("step", step, Map.of("documentText", "documentText"))
            .map("note", state -> Map.of("note", "Mapped flow state after the provider-backed step."))
            .returns(Map.of("summary", "stepResult.summaryText", "note", "note"));
    Map<String, Object> output = program.forward(client(), Map.of("documentText", "Ax gives developers signatures, provider clients, agents, flows, tracing, and optimization."));
    for (String key : List.of("summary", "note")) {
      if (List.of("null", "\"\"", "[]").contains(Json.stringify(output.get(key)))) {
        throw new AssertionError("flow output field " + key + " is empty: " + Json.stringify(output));
      }
    }
    if (!"completed".equals(program.getLastRunReport().get("status"))) throw new AssertionError("expected a completed flow report");
    System.out.println(Json.stringify(output));
  }
}
