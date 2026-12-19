// ax-example:start
// title: Java Grok Responses
// group: generation
// description: Uses Grok 4.7 with automatic Responses routing and encrypted reasoning.
// provider: grok
// env: XAI_API_KEY
// level: beginner
// order: 62
// ax-example:end
import dev.axllm.ax.*;
import java.util.*;

public final class GrokResponsesExample {
  public static void main(String[] args) throws Exception {
    String key = System.getenv("XAI_API_KEY");
    if (key == null || key.isBlank()) throw new IllegalStateException("Set XAI_API_KEY to run this example.");
    var client = Ax.ai("grok", Map.of(
        "api_key", key,
        "model", "grok-4.7"));
    var response = client.chat(Map.of("chat_prompt", List.of(
        Map.of("role", "user", "content", "Explain how a rainbow forms."))));
    System.out.println(Json.stringify(response));
  }
}
