// ax-example:start
// title: C++ Grok Responses
// group: generation
// description: Uses Grok 4.7 with automatic Responses routing and encrypted reasoning.
// provider: grok
// env: XAI_API_KEY
// level: beginner
// order: 62
// ax-example:end
#include "axllm/axllm.hpp"
#include <cstdlib>
#include <iostream>

int main() {
  const char* key = std::getenv("XAI_API_KEY");
  if (key == nullptr || std::string(key).empty()) {
    std::cerr << "Set XAI_API_KEY to run this example.\n";
    return 2;
  }
  auto client = axllm::ai("grok", axllm::object({
      {"api_key", key},
      {"model", "grok-4.7"}
  }));
  auto response = client->chat(axllm::object({{"chat_prompt", axllm::array({
      axllm::object({{"role", "user"}, {"content", "Explain how a rainbow forms."}})})}}));
  std::cout << axllm::stringify(response) << "\n";
}
