// ax-example:start
// title: Java Gemini Live Session
// group: audio
// description: Opens a Gemini Live 1 WebSocket, sends text, and reads the spoken transcript.
// provider: google-gemini
// env: GOOGLE_API_KEY, GEMINI_API_KEY
// level: advanced
// ax-example:end
import dev.axllm.ax.GoogleGeminiClient;
import java.util.Map;

public final class GeminiLiveSessionExample {
  public static void main(String[] args) throws Exception {
    var client = new GoogleGeminiClient(Map.of("model", "gemini-live-1"));
    try (var session = client.openRealtimeSession(Map.of())) {
      session.sendText("Say hello in one short sentence.");
      Map<String, Object> event;
      while ((event = session.nextEvent()) != null) {
        if (!"transcript".equals(event.get("type")) || !"model".equals(event.get("source"))) continue;
        System.out.print(event.getOrDefault("text", ""));
        if ("stop".equals(event.get("phase"))) {
          session.complete();
          System.out.println();
          return;
        }
      }
    }
  }
}
