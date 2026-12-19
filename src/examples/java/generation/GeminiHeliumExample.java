// ax-example:start
// title: Java Gemini Helium
// group: generation
// description: Uses Gemini Helium with its minimal thinking level and an explicit output limit.
// provider: google-gemini
// env: GOOGLE_API_KEY, GOOGLE_APIKEY
// level: beginner
// order: 53
// ax-example:end
import dev.axllm.ax.*;
import java.util.*;

public final class GeminiHeliumExample {
  public static void main(String[] args) throws Exception {
    String apiKey = System.getenv("GOOGLE_API_KEY");
    if (apiKey == null || apiKey.isBlank()) apiKey = System.getenv("GOOGLE_APIKEY");
    if (apiKey == null || apiKey.isBlank()) {
      throw new IllegalStateException("Set GOOGLE_API_KEY or GOOGLE_APIKEY to run this example.");
    }
    var client = Ax.ai("google-gemini", Map.of("api_key", apiKey, "model", "gemini-helium"));
    Map<String, Object> result = client.chat(Map.of(
        "chat_prompt", List.of(Map.of("role", "user", "content", "Why does a hash table usually provide fast lookups?")),
        "model_config", Map.of("max_tokens", 4096)),
        Map.of("thinking_token_budget", "minimal"));
    System.out.println(((Map<?, ?>)((List<?>)result.get("results")).get(0)).get("content"));
  }
}
