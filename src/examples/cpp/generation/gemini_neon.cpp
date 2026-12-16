// ax-example:start
// title: C++ Gemini 4 Neon
// group: generation
// description: Try Gemini 4 Neon or set AX_GEMINI_MODEL to gemini-4-carbon to compare the same prompt.
// provider: google-gemini
// env: GOOGLE_API_KEY, GOOGLE_APIKEY
// level: beginner
// order: 52
// ax-example:end
#include "axllm/axllm.hpp"

#include <cstdlib>
#include <iostream>
#include <string>

int main() {
  const char* key = std::getenv("GOOGLE_API_KEY");
  if (key == nullptr || std::string(key).empty()) key = std::getenv("GOOGLE_APIKEY");
  if (key == nullptr || std::string(key).empty()) {
    std::cerr << "Set GOOGLE_API_KEY or GOOGLE_APIKEY to run this example.\n";
    return 2;
  }
  const char* model = std::getenv("AX_GEMINI_MODEL");
  if (model == nullptr || *model == '\0') model = "gemini-4-neon";
  auto client = axllm::ai("google-gemini", axllm::object({{"api_key", key}, {"model", model}}));
  auto result = client->chat(axllm::object({
      {"chat_prompt", axllm::array({axllm::object({{"role", "user"}, {"content", "Why does batching improve throughput in model inference?"}})})},
      {"model_config", axllm::object({{"max_tokens", 4096}})},
    }), axllm::object({{"thinking_token_budget", "low"}}));
  std::cout << axllm::display(axllm::Core::get(axllm::Core::get(axllm::Core::get(result, "results"), 0), "content")) << "\n";
}
