// ax-example:start
// title: Java Gemini 4 Neon
// group: generation
// description: Try Gemini 4 Neon or set AX_GEMINI_MODEL to gemini-4-carbon to compare the same prompt.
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
    String model = System.getenv("AX_GEMINI_MODEL");
    if (model == null || model.isBlank()) model = "gemini-4-neon";
    var client = Ax.ai("google-gemini", Map.of("api_key", apiKey, "model", model));
    Map<String, Object> result = client.chat(Map.of(
        "chat_prompt", List.of(Map.of("role", "user", "content", "Why does batching improve throughput in model inference?")),
        "model_config", Map.of("max_tokens", 4096)),
        Map.of("thinking_token_budget", "low"));
    System.out.println(((Map<?, ?>)((List<?>)result.get("results")).get(0)).get("content"));
  }
}
