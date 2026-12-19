import dev.axllm.ax.*;
import java.util.*;

public final class AudioResponsesMappingExample {
  public static void main(String[] args) throws Exception {
    List<Map<String, Object>> transportRequests = new ArrayList<>();
    OpenAICompatibleClient.Transport transport =
        request -> {
          transportRequests.add(new LinkedHashMap<>(request));
          String url = String.valueOf(request.get("url"));
          if (url.endsWith("/chat/completions")) {
            var audio = Map.of("data", "base64-speech");
            var choice = Map.of("message", Map.of("audio", audio));
            return Map.of("status", 200, "json", Map.of("choices", List.of(choice)));
          }
          if (url.endsWith("/audio/transcriptions")) {
            return Map.of(
                "status",
                200,
                "json",
                Map.of("text", "hello world", "language", "en", "duration", 1.25));
          }
          throw new RuntimeException("unexpected request: " + request);
        };

    OpenAIResponsesClient client =
        new OpenAIResponsesClient(Map.of("api_key", "test-key", "transport", transport));
    Map<String, Object> speech =
        client.speak(Map.of("text", "hello", "voice", "alloy", "format", "mp3"));
    Map<String, Object> transcript =
        client.transcribe(
            Map.of("audio", "base64-audio", "language", "en", "format", "json"));
    if (!"base64-speech".equals(speech.get("data"))) throw new RuntimeException("bad speech: " + speech);
    if (!"hello world".equals(transcript.get("text"))) throw new RuntimeException("bad transcript: " + transcript);

    System.out.println("normalized output:");
    System.out.println(Json.stringify(Map.of("speak", speech, "transcribe", transcript)));
    System.out.println("transport requests:");
    System.out.println(Json.stringify(transportRequests));
  }
}
