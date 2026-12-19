// ax-example:start
// title: Java Gemini 4 Neon
// group: generation
// description: Uses the paid Gemini 4 Neon model with a thinking level and an output limit.
// provider: google-gemini
// env: GOOGLE_API_KEY, GOOGLE_APIKEY
// level: beginner
// order: 52
// ax-example:end
import dev.axllm.ax.*;
import java.util.*;

public final class GeminiNeonExample {
  public static void main(String[] args) throws Exception {
    String apiKey = System.getenv("GOOGLE_API_KEY");
    if (apiKey == null || apiKey.isBlank()) apiKey = System.getenv("GOOGLE_APIKEY");
    if (apiKey == null || apiKey.isBlank()) {
      throw new IllegalStateException("Set GOOGLE_API_KEY or GOOGLE_APIKEY to run this example.");
    }
    var client = Ax.ai("google-gemini", Map.of("api_key", apiKey, "model", "gemini-4-neon"));
    Map<String, Object> result = client.chat(Map.of(
        "chat_prompt", List.of(Map.of("role", "user", "content", "Why does batching improve throughput in model inference?")),
        "model_config", Map.of("max_tokens", 4096)),
        // Use "highest" for Neon's xhigh level. "low" keeps this example quick.
        Map.of("thinking_token_budget", "low"));
    System.out.println(((Map<?, ?>)((List<?>)result.get("results")).get(0)).get("content"));
  }
}
