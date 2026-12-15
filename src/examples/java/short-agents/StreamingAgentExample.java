// ax-example:start
// title: Java Streaming Agent
// group: short-agents
// description: Streams an agent's answer as field deltas while its evidence citations are checked against what the agent read from a handbook kept out of the prompt.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: intermediate
// order: 15
// ax-example:end
import dev.axllm.ax.*;
import dev.axllm.ax.runtime.quickjs.*;
import java.util.*;
import java.util.function.Consumer;

public final class StreamingAgentExample {
  static AiClient client() {
    String apiKey = System.getenv("OPENAI_API_KEY");
    if (apiKey == null || apiKey.isBlank()) apiKey = System.getenv("OPENAI_APIKEY");
    if (apiKey == null || apiKey.isBlank()) {
      throw new IllegalStateException("Set OPENAI_API_KEY or OPENAI_APIKEY to run this example.");
    }
    return Ax.ai("openai", Map.of(
        "api_key", apiKey,
        "model", System.getenv().getOrDefault("AX_OPENAI_MODEL", "gpt-5.4-mini"),
        "model_config", Map.of("temperature", 0.0)));
  }

  static final String HANDBOOK = String.join("\n",
      "# Acme Cloud -- Support Handbook",
      "",
      "## Billing",
      "- Plan downgrades take effect at the END of the current billing cycle, not immediately.",
      "- Refunds are issued to the original payment method within 5 business days.",
      "",
      "## Data",
      "- Deleted workspaces are recoverable for 30 days, then permanently purged.");

  public static void main(String[] args) throws Exception {
    // The handbook stays in the agent's runtime, out of the prompt. With
    // citations on, the answer cites the evidence it used, and ids the run
    // never gathered are sent back to the model for a correction.
    Consumer<List<Object>> onCitations = ids -> System.out.println("\ncited: " + ids);
    AxAgent assistant = Ax.agent(
        "question:string, handbook:string -> answer:string",
        Map.of(
            "contextFields", List.of("handbook"),
            "runtime", Map.of("language", "JavaScript"),
            "citations", Map.of("onCitations", onCitations)));

    // To cancel this run, call assistant.stop() from your cancellation handler.
    // Calling it while idle cancels the next request.
    // The distiller and the executor run first; then the responder's answer
    // streams. Merge each delta and start over when the version changes (a retry).
    try (AxQuickJsCodeRuntime runtime = new AxQuickJsCodeRuntime();
        AxGenDeltaStream stream = assistant.streamingForward(
            client(),
            Map.of(
                "question", "I downgraded today. When does it take effect, and is my data safe if I delete the workspace?",
                "handbook", HANDBOOK),
            Map.of("runtime", runtime, "max_actor_steps", 12))) {
      long version = 0;
      for (AxGenDelta delta : stream) {
        if (delta.version() != version) {
          version = delta.version();
          System.out.println("\n[retry: starting over]");
        }
        if (delta.delta().get("answer") instanceof String text) System.out.print(text);
      }
      System.out.println();
    }
  }
}
