// ax-example:start
// title: Java Branching Flow
// group: flows
// description: Binds the classifier’s route to the reply step and validates the public result.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: intermediate
// order: 20
// ax-example:end
import dev.axllm.ax.*;
import java.nio.file.*;
import java.util.*;

public final class BranchFlowExample {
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
        Map.of("api_key", apiKey(), "model", System.getenv().getOrDefault("AX_OPENAI_MODEL", "gpt-6-sol"), "model_config", Map.of("temperature", 0.0)));
  }

  public static void main(String[] args) throws Exception {
    AxGen classifier = Ax.ax("request:string -> route:class \"support, sales, engineering\"");
    AxGen responder = Ax.ax("request:string, route:string -> response:string");
    AxFlow program =
        Ax.flow(Map.of(
                "id", "examples.branchFlow",
                "signature", "request:string -> route:string, response:string",
                "decisionModel", "gpt-6-luna"))
            .executeFields("classifier", classifier, Map.of("request", "request"))
            .executeFields("responder", responder, Map.of("request", "request", "route", "classifierResult.route"))
            .returns(Map.of("route", "classifierResult.route", "response", "responderResult.response"));
    Map<String, Object> output = program.forward(client(), Map.of("request", "A customer says checkout is down for their enterprise account."));
    for (String key : List.of("route", "response")) {
      if (List.of("null", "\"\"", "[]").contains(Json.stringify(output.get(key)))) {
        throw new AssertionError("flow output field " + key + " is empty: " + Json.stringify(output));
      }
    }
    System.out.println(Json.stringify(output));
  }
}
