// ax-example:start
// title: C++ Amazon Ergo via Bedrock HTTP
// group: generation
// description: Uses Amazon Ergo through the Bedrock Responses profile with a bearer token.
// provider: amazon-bedrock-responses
// env: AWS_BEARER_TOKEN_BEDROCK
// level: beginner
// order: 61
// ax-example:end
#include "axllm/axllm.hpp"
#include <cstdlib>
#include <iostream>

int main() {
  const char* key = std::getenv("AWS_BEARER_TOKEN_BEDROCK");
  if (key == nullptr || std::string(key).empty()) {
    std::cerr << "Set AWS_BEARER_TOKEN_BEDROCK to run this example.\n";
    return 2;
  }
  const char* selected = std::getenv("AWS_REGION");
  std::string region = selected == nullptr ? "us-west-2" : selected;
  auto client = axllm::ai("amazon-bedrock-responses", axllm::object({
      {"api_key", key},
      {"model", "global.amazon.ergo-1.0"},
      {"base_url", "https://bedrock-runtime." + region + ".amazonaws.com/openai/v1"},
      {"model_config", axllm::object({{"max_tokens", 8192}})}
  }));
  auto response = client->chat(axllm::object({{"chat_prompt", axllm::array({
      axllm::object({{"role", "user"}, {"content", "Explain how a rainbow forms."}})})}}));
  std::cout << axllm::stringify(response) << "\n";
}
