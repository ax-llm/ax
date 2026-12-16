// The scripted step server in C++ (axllm::train::StepServer from
// packages/cpp). run.sh compiles and starts it.
//
// Every server in servers.json serves the same scripted agent; see
// step-server-check.mjs for what that agent is. No model is called: a
// scripted support model answers the distiller and the responder, and the
// agent's QuickJS runtime runs the executor's JavaScript.
#include "axllm/axllm.hpp"
#include "axllm/runtime/quickjs/quickjs_runtime.hpp"
#include "axllm/train.hpp"

#include <chrono>
#include <iostream>
#include <regex>
#include <string>
#include <thread>

using namespace axllm;

namespace {

class Support : public AxBaseAI {
 public:
  Support() : AxBaseAI("support", "support", "support") {}
  Value get_features(Value) override { return object({{"functions", false}, {"streaming", false}}); }
  Value embed(Value) override { throw AxError("runtime", "no embed"); }
  Value transcribe(Value) override { throw AxError("runtime", "no transcribe"); }
  Value speak(Value) override { throw AxError("runtime", "no speak"); }

 protected:
  Value do_chat(Value request, Value options) override {
    Value stage = Core::get(Core::get(options, "stageIdentity"), "stage");
    std::string name = stage.is_string() ? std::get<std::string>(stage.data) : std::string();
    std::string content;
    if (name == "distiller") {
      content = "Javascript Code: await final(\"Answer the question\", {})";
    } else if (name == "responder") {
      std::string prompt = stringify(Core::get(request, "chat_prompt"));
      std::regex answer(R"(answer\\*":\s*\\*"?([0-9]+))");
      std::string found;
      for (std::sregex_iterator it(prompt.begin(), prompt.end(), answer), end; it != end; ++it) found = (*it)[1];
      content = "Answer: " + (found.empty() ? std::string("unknown") : found);
    } else {
      throw AxError("runtime", "support asked for the " + name + " stage");
    }
    return object({{"results", array({object({{"index", 0}, {"content", content}, {"finish_reason", "stop"}})})}});
  }
  Value do_embed(Value, Value) override { throw AxError("runtime", "no embed"); }
};

}  // namespace

AxAgent make_agent() {
  return agent("question:string -> answer:string", object({{"directResponse", "off"}, {"functionDiscovery", false}}));
}

struct Addition : train::World {
  train::Task generate_task(const train::Scenario&) override {
    return {object({{"question", "What is 2 + 3?"}}), "oracle-only"};
  }
  AxAgent program() override { return make_agent(); }
  train::Verdict verify(const train::Task&, Value prediction, const Array&) override {
    bool passed = equal(Core::get(prediction, "answer"), "5");
    return {{{"answer", passed}}, {}, passed ? .75 : .3};
  }
};

int main() {
  static runtime::quickjs::QuickJsCodeRuntime quickjs;
  train::StepOptions options;
  options.program = make_agent;
  // The run function: the agent's forward, graded here, with the grade as run
  // info beside the score. An example marked "decide" is graded at reset,
  // before any model call.
  options.run = [](AIClient& client, const Value& example, Value forward) {
    if (equal(Core::get(example, "decide"), true)) {
      train::StepResult decided;
      decided.score = 1;
      decided.info = object({{"passed", true}, {"decided_at_reset", true}});
      return decided;
    }
    AxAgent agent = make_agent();
    Value prediction = agent.forward(client, object({{"question", Core::get(example, "question")}}), forward);
    bool passed = equal(Core::get(prediction, "answer"), Core::get(example, "answer"));
    train::StepResult result;
    result.prediction = prediction;
    result.score = passed ? 1.0 : 0.0;
    result.info = object({{"passed", passed}, {"grade", object({{"exact", passed ? 1 : 0}})}});
    return result;
  };
  options.examples = [] { return array({object({{"question", "What is 2 + 3?"}, {"answer", "5"}})}); };
  options.support = std::make_shared<Support>();
  options.forward_options = object({{"runtime", Core::code_runtime_ref(quickjs)}});
  options.capacity = 2;
  options.timeout = std::chrono::minutes(1);
  train::Environment env([](const train::Scenario&) { return std::make_unique<Addition>(); }, 0, 2);
  auto artifact = Core::json_parse(Value(R"({"artifactVersion":"axir-optimized-artifact-v1","optimizerName":"GEPA",
    "optimizerVersion":"test","metadata":{},"provenance":{},"evidence":{},
    "componentMap":{"task.root::instruction":"CANDIDATE_ONLY. Compute the sum carefully."}})"));
  auto held = options;
  held.metadata = object({{"fixture", "audit-1"}});
  held.prepare = [](const Value& raw) { return std::make_pair(raw, object({{"task", "addition"}})); };
  auto test = env.with_count("train", 1).step_server(std::move(held), 1, "test", {{"gepa", artifact}});
  std::cout << "AX_STEP_ENV_URL=" << test.start("127.0.0.1", 0) << std::endl;
  train::StepServer server(std::move(options));
  std::cout << "AX_STEP_URL=" << server.start("127.0.0.1", 0) << std::endl;
  // The process ends on SIGTERM; nothing needs closing first.
  while (true) std::this_thread::sleep_for(std::chrono::hours(1));
}
