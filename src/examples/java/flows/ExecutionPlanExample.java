// ax-example:start
// title: Save an AxFlow execution plan
// group: flows
// description: Compare two models on examples, check the winner on a separate example, and use the saved plan.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: intermediate
// ax-example:end
import dev.axllm.ax.*;
import java.util.List;
import java.util.Map;

public final class ExecutionPlanExample {
  public static void main(String[] args) {
    String key = System.getenv("OPENAI_API_KEY");
    if (key == null || key.isBlank()) key = System.getenv("OPENAI_APIKEY");
    if (key == null || key.isBlank()) throw new IllegalStateException("Set OPENAI_API_KEY or OPENAI_APIKEY.");
    var client = Ax.ai("openai", Map.of("api_key", key, "model", "gpt-5.4-mini"));
    String signature = "invoiceText:string -> currency:string \"Return only the three-letter currency code\"";
    var program = Ax.flow(Map.of("signature", signature))
        .executeFields("readCurrency", Ax.ax(signature), Map.of("invoiceText", "invoiceText"))
        .returnsNode("readCurrency");
    var bindings = Map.of(
        "revision", "invoice-v1",
        "models", Map.of("small", "gpt-5.4-nano"),
        "decisionModel", "gpt-5.4-mini",
        "verification", Map.of(
            "checks", Map.of("currencyMatches", "Does the answer match the currency in the invoice?"),
            "evidence", (AxFlow.Mapper) Json::stringify,
            "onFailure", "reject"));
    AxFlow.Mapper metric = row -> {
      var output = (Map<?, ?>) row.get("output");
      var example = (Map<?, ?>) row.get("example");
      return example.get("expected").equals(output.get("currency")) ? 1 : 0;
    };
    var search = Ax.optimize(program, Map.of(
        "ai", client,
        "bindings", bindings,
        "replaySafe", true,
        "examples", List.of(Map.of("input", Map.of("invoiceText", "Total: USD 12.00"), "expected", "USD")),
        "validationExamples", List.of(Map.of("input", Map.of("invoiceText", "Amount due: EUR 18.00"), "expected", "EUR")),
        "metric", metric,
        "objective", "tokens",
        "constraints", Map.of("minQuality", 1),
        "budget", Map.of("maxEvaluations", 4)));
    Map<String, Object> options = Map.of();
    if (search.containsKey("plan")) {
      String saved = Json.stringify(search.get("plan"));
      options = Map.of("executionPlan", Json.parse(saved), "executionBindings", bindings);
    }
    var answer = program.forward(client, Map.of("invoiceText", "Subtotal: GBP 23.00"), options);
    System.out.println(Json.stringify(Map.of("search", search.get("status"), "answer", answer)));
  }
}
