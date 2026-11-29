// ax-example:start
// title: Java Multimodal Tool Result
// group: generation
// description: Returns a PNG from a plain Ax tool and asks Gemini to describe its color.
// provider: google-gemini
// env: GOOGLE_API_KEY, GOOGLE_APIKEY
// level: intermediate
// ax-example:end
import dev.axllm.ax.Ax;
import java.util.List;
import java.util.Map;

public final class MultimodalToolResultExample {
  public static void main(String[] args) {
    String key = System.getenv("GOOGLE_API_KEY");
    if (key == null || key.isBlank()) key = System.getenv("GOOGLE_APIKEY");
    if (key == null || key.isBlank()) throw new IllegalStateException("Set GOOGLE_API_KEY or GOOGLE_APIKEY.");
    String image = "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGN4bmhCU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULALAZMEy50MtOAAAAAElFTkSuQmCC";
    var client = Ax.ai("google-gemini", Map.of("api_key", key, "model", "gemini-4-hydrogen"));
    var photo = Ax.fn("getPhoto").description("Return a sample PNG for visual inspection")
        .handler(values -> List.of(Map.of("type", "image", "mimeType", "image/png", "image", image)))
        .build();
    var program = Ax.ax("question -> answer").addTool(photo);
    var result = program.forward(client, Map.of("question", "Call getPhoto and describe the dominant color."));
    System.out.println(result.get("answer"));
  }
}
