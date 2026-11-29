// ax-example:start
// title: C++ Multimodal Tool Result
// group: generation
// description: Returns a PNG from a plain Ax tool and asks Gemini to describe its color.
// provider: google-gemini
// env: GOOGLE_API_KEY, GOOGLE_APIKEY
// level: intermediate
// ax-example:end
#include "axllm/axllm.hpp"

#include <cstdlib>
#include <iostream>

int main() {
  const char* key = std::getenv("GOOGLE_API_KEY");
  if (!key || !*key) key = std::getenv("GOOGLE_APIKEY");
  if (!key || !*key) throw std::runtime_error("Set GOOGLE_API_KEY or GOOGLE_APIKEY.");
  auto client = axllm::ai("google-gemini", axllm::object({{"api_key", key}, {"model", "gemini-4-hydrogen"}}));
  auto schema = axllm::object({{"type", "object"}, {"properties", axllm::Value::object()}});
  axllm::Tool photo("getPhoto", "Return a sample PNG for visual inspection", schema, [](axllm::Value) {
    const char* image = "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGN4bmhCU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULALAZMEy50MtOAAAAAElFTkSuQmCC";
    return axllm::array({axllm::object({{"type", "image"}, {"mimeType", "image/png"}, {"image", image}})});
  });
  auto program = axllm::ax("question -> answer");
  program.add_tool(photo);
  auto result = program.forward(*client,
      axllm::object({{"question", "Call getPhoto and describe the dominant color."}}));
  std::cout << axllm::display(axllm::Core::get(result, "answer")) << "\n";
}
