// ax-example:start
// title: Java Amazon Ergo via Bedrock HTTP
// group: generation
// description: Uses Amazon Ergo through the Bedrock Responses profile with a bearer token.
// provider: amazon-bedrock-responses
// env: AWS_BEARER_TOKEN_BEDROCK
// level: beginner
// order: 61
// ax-example:end
import dev.axllm.ax.*;
import java.util.*;

public final class AwsBedrockErgoExample {
  public static void main(String[] args) throws Exception {
    String key = System.getenv("AWS_BEARER_TOKEN_BEDROCK");
    if (key == null || key.isBlank()) throw new IllegalStateException("Set AWS_BEARER_TOKEN_BEDROCK to run this example.");
    String region = System.getenv().getOrDefault("AWS_REGION", "us-west-2");
    var client = Ax.ai("amazon-bedrock-responses", Map.of(
        "api_key", key,
        "model", "global.amazon.ergo-1.0",
        "base_url", "https://bedrock-runtime." + region + ".amazonaws.com/openai/v1",
        "model_config", Map.of("max_tokens", 8192)));
    var response = client.chat(Map.of("chat_prompt", List.of(
        Map.of("role", "user", "content", "Explain how a rainbow forms."))));
    System.out.println(Json.stringify(response));
  }
}
