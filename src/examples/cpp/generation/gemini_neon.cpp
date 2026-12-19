// ax-example:start
// title: C++ Gemini 4 Neon
// group: generation
// description: Uses the paid Gemini 4 Neon model with a thinking level and an output limit.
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
  auto client = axllm::ai("google-gemini", axllm::object({{"api_key", key}, {"model", "gemini-4-neon"}}));
  auto result = client->chat(axllm::object({
      {"chat_prompt", axllm::array({axllm::object({{"role", "user"}, {"content", "Why does batching improve throughput in model inference?"}})})},
      {"model_config", axllm::object({{"max_tokens", 4096}})},
      // Use "highest" for Neon's xhigh level. "low" keeps this example quick.
  }), axllm::object({{"thinking_token_budget", "low"}}));
  std::cout << axllm::display(axllm::Core::get(axllm::Core::get(axllm::Core::get(result, "results"), 0), "content")) << "\n";
}
