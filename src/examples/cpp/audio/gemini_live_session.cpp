// ax-example:start
// title: C++ Gemini Live Session
// group: audio
// description: Opens a Gemini Live 1 WebSocket, sends text, and reads the spoken transcript.
// provider: google-gemini
// env: GOOGLE_API_KEY, GEMINI_API_KEY
// level: advanced
// ax-example:end
#include "axllm/axllm.hpp"
#include <iostream>
#include <string>

int main() {
  axllm::GoogleGeminiClient client(axllm::object({{"model", "gemini-live-1"}}));
  auto session = client.open_realtime_session();
  session->send_text("Say hello in one short sentence.");
  while (auto event = session->next_event()) {
    if (!axllm::Core::truthy(axllm::Core::eq(axllm::Core::get(*event, "type"), "transcript")) ||
        !axllm::Core::truthy(axllm::Core::eq(axllm::Core::get(*event, "source"), "model"))) continue;
    auto text = axllm::Core::get(*event, "text");
    if (text.is_string()) std::cout << std::get<std::string>(text.data);
    if (axllm::Core::truthy(axllm::Core::eq(axllm::Core::get(*event, "phase"), "stop"))) {
      session->complete();
      std::cout << '\n';
      return 0;
    }
  }
}
