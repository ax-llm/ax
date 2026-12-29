// ax-example:start
// title: C++ Sequential Flow
// group: flows
// description: Uses a public flow signature, explicit field bindings, and a run report.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: beginner
// order: 10
// story: 30
// ax-example:end
#include "axllm/axllm.hpp"
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <sstream>


int main() {
  const char* key = std::getenv("OPENAI_API_KEY");
  if (key == nullptr || std::string(key).empty()) key = std::getenv("OPENAI_APIKEY");
  if (key == nullptr || std::string(key).empty()) {
    std::cerr << "Set OPENAI_API_KEY or OPENAI_APIKEY to run this example.\n";
    return 2;
  }
  const char* model = std::getenv("AX_OPENAI_MODEL");
  auto client = axllm::ai("openai", axllm::object({
      {"api_key", key},
      {"model", model == nullptr || std::string(model).empty() ? "gpt-5.4-mini" : model},
      {"model_config", axllm::object({{"temperature", 0}})},
  }));
  axllm::AxGen step = axllm::ax("documentText:string -> summaryText:string");
  axllm::AxFlow program = axllm::flow(axllm::object({{"id", "examples.sequentialFlow"},
      {"signature", "documentText:string -> summary:string, note:string"}}))
      .execute_fields("step", step, axllm::object({{"documentText", "documentText"}}))
      .map("note", [](axllm::Value) { return axllm::object({{"note", "Mapped flow state after the provider-backed step."}}); })
      .returns(axllm::object({{"summary", "stepResult.summaryText"}, {"note", "note"}}));
  axllm::Value output = program.forward(*client, axllm::object({{"documentText", "Ax gives developers signatures, provider clients, agents, flows, tracing, and optimization."}}));
  for (const char* key : {"summary", "note"}) {
    std::string text = axllm::stringify(axllm::Core::get(output, key));
    if (text == "null" || text == "\"\"" || text == "[]") throw std::runtime_error(std::string("flow output field ") + key + " is empty: " + axllm::stringify(output));
  }
  if (axllm::stringify(axllm::Core::get(program.get_last_run_report(), "status")) != "\"completed\"")
    throw std::runtime_error("expected a completed flow report");
  std::cout << axllm::stringify(output) << "\n";
}
