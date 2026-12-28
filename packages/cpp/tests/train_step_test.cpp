// The step server over real HTTP, with a real agent behind it: a scripted
// support model answers the distiller and the responder, and the trainer's
// replies are parsed and refused exactly as in a normal run. The code runtime
// runs only final("task", {...json...}) calls, which is all these runs write.
#include "axllm/axllm.hpp"
#include "axllm/train.hpp"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <atomic>
#include <chrono>
#include <future>
#include <iostream>
#include <regex>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

using namespace axllm;
using train::StepOptions;
using train::StepServer;

namespace {

const std::string PASSING = "Javascript Code: await final(\"answer\", {\"answer\": \"5\"})";
const std::string REFUSED = "```js\nconsole.log(1)\n```\n```js\nconsole.log(2)\n```";

Value example() { return object({{"question", "What is 2 + 3?"}, {"answer", "5"}}); }

void check(bool ok, const std::string& message) {
  if (!ok) throw std::runtime_error(message);
}

std::string text(const Value& value) { return value.is_string() ? std::get<std::string>(value.data) : stringify(value); }

const Array& items(const Value& value) {
  static const Array empty;
  return value.is_array() ? *std::get<std::shared_ptr<Array>>(value.data) : empty;
}

// FinalSession runs final("task", {...}) and nothing else.
class FinalSession : public AxCodeSession {
  bool retried = false;
 public:
  Value execute(Value code, Value) override {
    std::string call = text(code);
    auto start = call.find_first_not_of(" \t\r\n");
    call = start == std::string::npos ? "" : call.substr(start);
    if (call.rfind("await ", 0) == 0) call = call.substr(6);
    while (!call.empty() && (call.back() == ' ' || call.back() == '\n' || call.back() == ';')) call.pop_back();
    if (call.rfind("final(\"retry\"", 0) == 0 && !retried) {
      retried = true;
      return RuntimeEnvelope::error("temporary failure");
    }
    if (call.rfind("final(", 0) == 0 && call.back() == ')') {
      try {
        return RuntimeEnvelope::final_payload(parse_json("[" + call.substr(6, call.size() - 7) + "]"));
      } catch (...) {
      }
    }
    return RuntimeEnvelope::error("cannot run " + text(code));
  }
  Value snapshot_globals(Value) override {
    return object({{"version", 1}, {"entries", Value::array()}, {"bindings", Value::object()}, {"globals", Value::object()}});
  }
  Value patch_globals(Value, Value options) override { return snapshot_globals(options); }
  Value close() override { return object({{"closed", true}}); }
};

class FinalRuntime : public AxCodeRuntime {
 public:
  AxCodeSession* create_session(Value, Value) override { return new FinalSession(); }
};

FinalRuntime& final_runtime() {
  static FinalRuntime runtime;
  return runtime;
}

AxAgent make_agent() {
  return agent("question:string -> answer:string", object({{"directResponse", "off"}, {"functionDiscovery", false}}));
}

double exact(const Value& prediction, const Value& example) {
  return text(Core::get(prediction, "answer")) == text(Core::get(example, "answer")) ? 1 : 0;
}

// Support answers the distiller and the responder; it refuses any other stage.
class Support : public AxBaseAI {
 public:
  std::string fail;
  int slow_ms = 0;
  int deaf_ms = 0;
  bool blocking = false;

  Support() : AxBaseAI("support", "support", "support") {}

  Value get_features(Value) override { return object({{"functions", false}, {"streaming", false}}); }
  Value embed(Value) override { throw AxError("runtime", "no embed"); }
  Value transcribe(Value) override { throw AxError("runtime", "no transcribe"); }
  Value speak(Value) override { throw AxError("runtime", "no speak"); }

 protected:
  Value do_chat(Value request, Value options) override {
    std::string stage = text(Core::get(Core::get(options, "stageIdentity"), "stage"));
    if (deaf_ms > 0) {
      std::this_thread::sleep_for(std::chrono::milliseconds(deaf_ms));
      throw AxError("runtime", "too late");
    }
    if (blocking || (stage == "responder" && slow_ms > 0)) {
      const AxCancellationToken* token = current_cancellation_token();
      auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(slow_ms > 0 ? slow_ms : 30000);
      while (std::chrono::steady_clock::now() < until) {
        if (token != nullptr && token->is_cancelled()) throw AxError("runtime", "cancelled");
        std::this_thread::sleep_for(std::chrono::milliseconds(10));
      }
    }
    if (stage == fail) throw AxError("runtime", "the " + stage + " model is down");
    std::string content;
    if (stage == "distiller") {
      content = "Javascript Code: await final(\"Answer the question\", {})";
    } else if (stage == "responder") {
      std::string prompt = stringify(Core::get(request, "chat_prompt"));
      std::regex answer(R"(answer\\*":\s*\\*"?([0-9]+))");
      std::string found;
      for (std::sregex_iterator it(prompt.begin(), prompt.end(), answer), end; it != end; ++it) found = (*it)[1];
      content = "Answer: " + (found.empty() ? std::string("unknown") : found);
    } else {
      throw AxError("runtime", "support asked for the " + stage + " stage");
    }
    return object({{"results", array({object({{"index", 0}, {"content", content}, {"finish_reason", "stop"}})})}});
  }
  Value do_embed(Value, Value) override { throw AxError("runtime", "no embed"); }
};

StepOptions options(std::shared_ptr<Support> support = std::make_shared<Support>()) {
  StepOptions out;
  out.program = make_agent;
  out.metric = exact;
  out.support = support;
  out.forward_options = object({{"runtime", Core::code_runtime_ref(final_runtime())}});
  return out;
}

struct Reply {
  int status = 0;
  Value body;
};

int port_of(const std::string& url) { return std::stoi(url.substr(url.rfind(':') + 1)); }

Reply call(const std::string& method, const std::string& url, const std::string& path, const Value& body = Value()) {
  int fd = ::socket(AF_INET, SOCK_STREAM, 0);
  sockaddr_in address{};
  address.sin_family = AF_INET;
  address.sin_port = htons(static_cast<uint16_t>(port_of(url)));
  ::inet_pton(AF_INET, "127.0.0.1", &address.sin_addr);
  if (::connect(fd, reinterpret_cast<sockaddr*>(&address), sizeof(address)) != 0) {
    ::close(fd);
    throw std::runtime_error("cannot connect to " + url);
  }
  std::string data = body.is_null() ? "" : (body.is_string() ? text(body) : stringify(body));
  std::string request = method + " " + path + " HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: " +
                        std::to_string(data.size()) + "\r\nConnection: close\r\n\r\n" + data;
  ::send(fd, request.data(), request.size(), 0);
  std::string response;
  char buffer[8192];
  ssize_t n;
  while ((n = ::recv(fd, buffer, sizeof(buffer), 0)) > 0) response.append(buffer, static_cast<std::size_t>(n));
  ::close(fd);
  Reply reply;
  auto space = response.find(' ');
  check(space != std::string::npos, "no status line in " + response);
  reply.status = std::stoi(response.substr(space + 1, 3));
  auto head_end = response.find("\r\n\r\n");
  std::string payload = head_end == std::string::npos ? "" : response.substr(head_end + 4);
  reply.body = payload.empty() ? Value::object() : parse_json(payload);
  return reply;
}

Value step(const std::string& url, const Value& id, const std::string& completion) {
  return call("POST", url, "/step", object({{"episode_id", id}, {"completion", completion}})).body;
}

void info_carries_the_reply_contracts() {
  StepServer server(options());
  std::string url = server.start("127.0.0.1", 0);
  Reply reply = call("GET", url, "/step/info");
  check(reply.status == 200 && text(Core::get(reply.body, "protocol")) == train::PROTOCOL, "info: " + stringify(reply.body));
  Value executor = Core::get(Core::get(reply.body, "reply_contracts"), "executor");
  check(stringify(executor) == stringify(make_agent().get_reply_contract("executor")), "executor contract " + stringify(executor));
  check(text(Core::get(executor, "language")) == "JavaScript", "language " + stringify(executor));
  check(equal(Core::get(reply.body, "revision"), 3), "revision " + stringify(reply.body));
  check(stringify(Core::get(reply.body, "stages")) == "[\"executor\"]", "stages " + stringify(reply.body));
}

void a_run_is_parked_answered_and_scored() {
  StepServer server(options());
  std::string url = server.start("127.0.0.1", 0);
  Reply first = call("POST", url, "/step/reset", object({{"example", example()}, {"run_id", "run-9"}}));
  check(first.status == 200 && equal(Core::get(first.body, "done"), false), "reset: " + stringify(first.body));
  Value identity = Core::get(Core::get(first.body, "observation"), "identity");
  check(text(Core::get(identity, "stage")) == "executor" && text(Core::get(identity, "runId")) == "run-9", "identity " + stringify(identity));
  check(!items(Core::get(Core::get(first.body, "observation"), "messages")).empty(), "no messages");
  Value id = Core::get(first.body, "episode_id");
  Value second = step(url, id, REFUSED);
  check(equal(Core::get(second, "done"), false), "a refused reply comes back as the next observation: " + stringify(second));
  Reply last = call("POST", url, "/step", object({{"episode_id", id}, {"completion", PASSING}, {"prompt_tokens", 100}, {"completion_tokens", 9}}));
  check(last.status == 200 && equal(Core::get(last.body, "done"), true) && text(Core::get(last.body, "status")) == "completed", "result: " + stringify(last.body));
  check(equal(Core::get(last.body, "score"), 1), "score " + stringify(last.body));
  std::vector<std::string> got;
  std::vector<std::string> from_trainer;
  for (const auto& turn : items(Core::get(last.body, "turns"))) {
    Value record = Core::get(turn, "record");
    got.push_back(text(Core::get(Core::get(record, "identity"), "stage")) + "/" + stringify(Core::get(turn, "trained")) + "/" + stringify(Core::get(record, "accepted")));
    if (equal(Core::get(turn, "from_trainer"), true)) from_trainer.push_back(text(Core::get(record, "reply")));
  }
  std::vector<std::string> want = {"distiller/false/true", "executor/true/false", "executor/true/true", "responder/false/true"};
  check(got == want, "turns " + stringify(Core::get(last.body, "turns")));
  check(from_trainer == std::vector<std::string>({REFUSED, PASSING}), "trainer replies");
  check(call("POST", url, "/step", object({{"episode_id", id}, {"completion", PASSING}})).status == 410, "a finished episode is gone");
}

void without_support_the_trainer_answers_every_stage() {
  StepOptions given = options();
  given.support = nullptr;
  StepServer server(std::move(given));
  std::string url = server.start("127.0.0.1", 0);
  Value body = call("POST", url, "/step/reset", object({{"example", example()}})).body;
  std::vector<std::pair<std::string, std::string>> replies = {
    {"distiller", "Javascript Code: await final(\"Answer the question\", {})"},
    {"executor", PASSING},
    {"responder", "Answer: 5"},
  };
  for (const auto& reply : replies) {
    check(text(Core::get(Core::get(Core::get(body, "observation"), "identity"), "stage")) == reply.first, "stage " + stringify(body));
    body = step(url, Core::get(body, "episode_id"), reply.second);
  }
  check(equal(Core::get(body, "score"), 1), "score " + stringify(body));
  std::vector<std::string> marks;
  for (const auto& turn : items(Core::get(body, "turns"))) marks.push_back(stringify(Core::get(turn, "trained")) + "/" + stringify(Core::get(turn, "from_trainer")));
  check(marks == std::vector<std::string>({"false/true", "true/true", "false/true"}), "marks " + stringify(Core::get(body, "turns")));
  std::vector<std::string> reasons;
  for (const auto& turn : items(Core::get(body, "turns"))) reasons.push_back(stringify(Core::get(turn, "finish_reason")));
  check(reasons == std::vector<std::string>({"\"stop\"", "\"stop\"", "\"stop\""}), "finish reasons " + stringify(Core::get(body, "turns")));
}

void a_summarizer_call_is_a_staged_turn_paired_with_its_finish_reason() {
  // A tombstoning agent summarizes a resolved error with a call of stage
  // "summarizer". Untrained, and with no support model it goes to the
  // trainer; its turn must take the finish reason sent for it.
  StepOptions given = options();
  given.support = nullptr;
  given.program = [] {
    return agent("question:string -> answer:string", object({{"directResponse", "off"}, {"functionDiscovery", false}, {"tombstoning", true}}));
  };
  StepServer server(std::move(given));
  std::string url = server.start("127.0.0.1", 0);
  Value body = call("POST", url, "/step/reset", object({{"example", example()}})).body;
  struct Answer { std::string stage, reply, reason; };
  std::vector<Answer> replies = {
    {"distiller", "Javascript Code: await final(\"Answer the question\", {})", "stop"},
    {"executor", "Javascript Code: await final(\"retry\", {\"answer\": \"5\"})", "stop"},
    {"executor", "Javascript Code: await final(\"retry\", {\"answer\": \"5\"})", "stop"},
    {"summarizer", "[TOMBSTONE]: The identical retry succeeded after a temporary failure.", "length"},
    {"responder", "Answer: 5", "stop"},
  };
  for (const auto& reply : replies) {
    check(text(Core::get(Core::get(Core::get(body, "observation"), "identity"), "stage")) == reply.stage, "stage " + stringify(body));
    body = call("POST", url, "/step", object({{"episode_id", Core::get(body, "episode_id")}, {"completion", reply.reply}, {"finish_reason", reply.reason}})).body;
  }
  check(equal(Core::get(body, "score"), 1), "score " + stringify(body));
  std::vector<std::string> marks;
  for (const auto& turn : items(Core::get(body, "turns"))) {
    marks.push_back(text(Core::get(Core::get(Core::get(turn, "record"), "identity"), "stage")) + "/" + stringify(Core::get(turn, "trained")) + "/" +
                    stringify(Core::get(turn, "from_trainer")) + "/" + stringify(Core::get(turn, "finish_reason")));
  }
  std::vector<std::string> want = {"distiller/false/true/\"stop\"", "executor/true/true/\"stop\"", "executor/true/true/\"stop\"",
                                   "summarizer/false/true/\"length\"", "responder/false/true/\"stop\""};
  check(marks == want, "turns " + stringify(Core::get(body, "turns")));
}

void a_cut_off_completion_is_asked_for_again() {
  StepServer server(options());
  std::string url = server.start("127.0.0.1", 0);
  Value first = call("POST", url, "/step/reset", object({{"example", example()}})).body;
  Value id = Core::get(first, "episode_id");
  Reply refused = call("POST", url, "/step", object({{"episode_id", id}, {"completion", PASSING}, {"finish_reason", "truncated"}}));
  check(refused.status == 400 && text(Core::get(refused.body, "error")) == "invalid_body", "a bad finish_reason: " + stringify(refused.body));
  Value second = call("POST", url, "/step", object({{"episode_id", id}, {"completion", PASSING}, {"finish_reason", "length"}})).body;
  check(equal(Core::get(second, "done"), false), "a cut-off reply is asked for again: " + stringify(second));
  check(stringify(Core::get(Core::get(second, "observation"), "messages")) == stringify(Core::get(Core::get(first, "observation"), "messages")), "the same prompt again");
  Value last = call("POST", url, "/step", object({{"episode_id", id}, {"completion", PASSING}, {"finish_reason", Value()}})).body;
  check(equal(Core::get(last, "score"), 1), "score " + stringify(last));
  std::vector<std::string> got;
  for (const auto& turn : items(Core::get(last, "turns"))) {
    Value record = Core::get(turn, "record");
    got.push_back(text(Core::get(Core::get(record, "identity"), "stage")) + "/" + stringify(Core::get(turn, "from_trainer")) + "/" +
                  stringify(Core::get(turn, "finish_reason")) + "/" + stringify(Core::get(record, "accepted")));
  }
  std::vector<std::string> want = {"distiller/false/null/true", "executor/true/\"length\"/false", "executor/true/\"stop\"/true", "responder/false/null/true"};
  check(got == want, "turns " + stringify(Core::get(last, "turns")));
  Value cut = Core::get(items(Core::get(last, "turns"))[1], "record");
  Value correction = Core::get(cut, "correction");
  check((correction.is_null() || text(correction).empty()) && Core::get(cut, "execution").is_null(), "the cut-off turn " + stringify(cut));
}

void a_run_function_grades_the_run_and_its_info_joins_the_result() {
  StepOptions given = options();
  given.metric = nullptr;
  given.run = [](AIClient& client, const Value& example, Value forward) {
    AxAgent agent = make_agent();
    Value prediction = agent.forward(client, object({{"question", Core::get(example, "question")}}), forward);
    bool passed = text(Core::get(prediction, "answer")) == text(Core::get(example, "answer"));
    train::StepResult result;
    result.prediction = prediction;
    result.score = passed ? 1 : 0;
    result.info = object({{"passed", passed}, {"grade", object({{"exact", passed ? 1 : 0}})}, {"score", 99}, {"turns", "mine"}});
    return result;
  };
  given.examples = [] { return array({example()}); };
  StepServer server(std::move(given));
  std::string url = server.start("127.0.0.1", 0);
  Reply examples = call("GET", url, "/step/examples");
  check(examples.status == 200 && stringify(examples.body) == stringify(object({{"examples", array({example()})}})), "examples " + stringify(examples.body));
  Value first = call("POST", url, "/step/reset", object({{"example", example()}, {"run_id", "graded"}})).body;
  check(text(Core::get(Core::get(Core::get(first, "observation"), "identity"), "runId")) == "graded", "run id " + stringify(first));
  Value last = step(url, Core::get(first, "episode_id"), PASSING);
  check(equal(Core::get(last, "score"), 1) && equal(Core::get(last, "passed"), true), "result " + stringify(last));
  check(stringify(Core::get(last, "grade")) == "{\"exact\":1}", "grade " + stringify(last));
  check(items(Core::get(last, "turns")).size() == 3, "run info cannot replace the turns: " + stringify(last));
  StepServer plain_server(options());
  std::string plain_url = plain_server.start("127.0.0.1", 0);
  Reply none = call("GET", plain_url, "/step/examples");
  check(none.status == 404 && text(Core::get(none.body, "error")) == "not_found", "no examples " + stringify(none.body));
}

void a_run_graded_at_reset_is_a_result_with_no_turns() {
  StepOptions given = options();
  given.metric = nullptr;
  given.capacity = 1;
  given.error_score = -1;
  given.run = [](AIClient&, const Value& example, Value) {
    if (Core::truthy(Core::map_contains(example, Value("fail")))) throw std::runtime_error("verifier unavailable at reset");
    train::StepResult result;
    result.score = 1;
    result.info = object({{"passed", true}});
    return result;
  };
  StepServer server(std::move(given));
  std::string url = server.start("127.0.0.1", 0);
  Reply reset = call("POST", url, "/step/reset", object({{"example", example()}}));
  const Value& body = reset.body;
  check(reset.status == 200 && !Core::truthy(Core::map_contains(body, Value("observation"))), "reset " + stringify(body));
  check(equal(Core::get(body, "done"), true) && text(Core::get(body, "status")) == "completed" && equal(Core::get(body, "score"), 1) &&
            Core::truthy(Core::map_contains(body, Value("error"))) && Core::get(body, "error").is_null() &&
            stringify(Core::get(body, "turns")) == "[]" && equal(Core::get(body, "passed"), true),
        "result " + stringify(body));
  // The episode is over and its slot is free.
  Value id = Core::get(body, "episode_id");
  check(call("POST", url, "/step", object({{"episode_id", id}, {"completion", PASSING}})).status == 410, "step after a result at reset");
  check(call("DELETE", url, "/step/" + text(id)).status == 410, "delete after a result at reset");
  Value failing = example();
  Core::set(failing, Value("fail"), Value(true));
  Reply failed = call("POST", url, "/step/reset", object({{"example", failing}}));
  check(failed.status == 500 && !Core::truthy(Core::map_contains(failed.body, Value("score"))),
        "failed " + stringify(failed.body));
  check(call("POST", url, "/step/reset", object({{"example", example()}})).status == 200, "the slot is free");
}

void routes_send_a_stage_to_the_trainer_and_are_checked() {
  {
    StepOptions given = options();
    given.routes = {{"distiller", "policy"}};
    StepServer server(std::move(given));
    std::string url = server.start("127.0.0.1", 0);
    Value first = call("POST", url, "/step/reset", object({{"example", example()}})).body;
    check(text(Core::get(Core::get(Core::get(first, "observation"), "identity"), "stage")) == "distiller", "first stage " + stringify(first));
    Value second = step(url, Core::get(first, "episode_id"), "Javascript Code: await final(\"Answer the question\", {})");
    Value last = step(url, Core::get(second, "episode_id"), PASSING);
    std::vector<std::string> marks;
    for (const auto& turn : items(Core::get(last, "turns"))) {
      marks.push_back(text(Core::get(Core::get(Core::get(turn, "record"), "identity"), "stage")) + "/" + stringify(Core::get(turn, "trained")) + "/" +
                      stringify(Core::get(turn, "from_trainer")));
    }
    check(marks == std::vector<std::string>({"distiller/false/true", "executor/true/true", "responder/false/false"}), "marks " + stringify(Core::get(last, "turns")));
  }
  struct Bad { std::string stage, route; bool support; };
  for (const auto& bad : {Bad{"distiller", "elsewhere", true}, Bad{"executor", "support", true}, Bad{"distiller", "support", false}}) {
    StepOptions given = options();
    if (!bad.support) given.support = nullptr;
    given.routes = {{bad.stage, bad.route}};
    bool refused = false;
    try {
      StepServer server(std::move(given));
    } catch (const std::invalid_argument&) {
      refused = true;
    }
    check(refused, "route " + bad.stage + " -> " + bad.route);
  }
}

void support_outage_stops_training() {
  auto support = std::make_shared<Support>();
  support->fail = "responder";
  StepServer server(options(support));
  auto first = server.handle("POST", "/step/reset", stringify(object({{"example", example()}})));
  auto last = server.handle("POST", "/step", stringify(object({{"episode_id", Core::get(first.body, "episode_id")}, {"completion", PASSING}})));
  check(last.status == 500 && text(Core::get(last.body, "error")) == "episode_failed", "result " + stringify(last.body));
}

void status_codes() {
  StepOptions given = options();
  given.capacity = 1;
  StepServer server(std::move(given));
  std::string url = server.start("127.0.0.1", 0);
  Value first = call("POST", url, "/step/reset", object({{"example", example()}})).body;
  check(call("POST", url, "/step/reset", object({{"example", example()}})).status == 503, "over capacity");
  std::promise<void> go;
  std::shared_future<void> ready = go.get_future().share();
  Value id = Core::get(first, "episode_id");
  auto answer = [&] {
    ready.wait();
    return call("POST", url, "/step", object({{"episode_id", id}, {"completion", PASSING}})).status;
  };
  auto a = std::async(std::launch::async, answer);
  auto b = std::async(std::launch::async, answer);
  go.set_value();
  int one = a.get();
  int two = b.get();
  if (one > two) std::swap(one, two);
  check(one == 200 && (two == 409 || two == 410), "two answers to one call: " + std::to_string(one) + ", " + std::to_string(two));
  check(call("DELETE", url, "/step/" + text(id)).status == 410, "delete after finish");
  check(call("POST", url, "/step/reset", object({{"example", 3}})).status == 400, "bad example");
  check(call("POST", url, "/step", object({{"episode_id", "x"}})).status == 400, "no completion");
  check(call("GET", url, "/nope").status == 404, "unknown path");
  check(call("POST", url, "/step", object({{"episode_id", "x"}, {"completion", "y"}})).status == 410, "unknown episode");
  check(server.handle("POST", "/step", "not json").status == 400, "not json");
}

void idle_episodes_are_reclaimed_and_stuck_ones_time_out() {
  {
    StepOptions given = options();
    // Room for an unoptimized build on a busy machine to make its first call.
    given.timeout = std::chrono::seconds(2);
    StepServer server(std::move(given));
    std::string url = server.start("127.0.0.1", 0);
    Value first = call("POST", url, "/step/reset", object({{"example", example()}})).body;
    check(equal(Core::get(first, "done"), false), "reset " + stringify(first));
    std::this_thread::sleep_for(std::chrono::milliseconds(2100));
    // The server's own reaper may have run first.
    check(server.reap() <= 1, "reaped too many");
    check(call("POST", url, "/step", object({{"episode_id", Core::get(first, "episode_id")}, {"completion", PASSING}})).status == 410, "a reclaimed episode is gone");
  }
  auto support = std::make_shared<Support>();
  support->blocking = true;
  StepOptions given = options(support);
  given.timeout = std::chrono::milliseconds(100);
  StepServer server(std::move(given));
  std::string url = server.start("127.0.0.1", 0);
  check(call("POST", url, "/step/reset", object({{"example", example()}})).status == 504, "stuck agent");
}

void a_timeout_does_not_wait_for_a_stuck_agent() {
  auto support = std::make_shared<Support>();
  support->deaf_ms = 2000;
  StepOptions given = options(support);
  given.timeout = std::chrono::milliseconds(100);
  StepServer server(std::move(given));
  std::string url = server.start("127.0.0.1", 0);
  auto started = std::chrono::steady_clock::now();
  check(call("POST", url, "/step/reset", object({{"example", example()}})).status == 504, "stuck agent");
  check(std::chrono::steady_clock::now() - started < std::chrono::seconds(1), "the 504 took too long");
  started = std::chrono::steady_clock::now();
  server.stop();
  check(std::chrono::steady_clock::now() - started < std::chrono::milliseconds(500), "stop took too long");
  // Let the deaf agent finish before the next test needs the agent lock.
  std::this_thread::sleep_for(std::chrono::milliseconds(2100));
}

void a_step_waiting_when_its_episode_is_abandoned_gets_410() {
  auto support = std::make_shared<Support>();
  support->slow_ms = 500;
  StepServer server(options(support));
  std::string url = server.start("127.0.0.1", 0);
  Value id = Core::get(call("POST", url, "/step/reset", object({{"example", example()}})).body, "episode_id");
  auto stepping = std::async(std::launch::async, [&] {
    return call("POST", url, "/step", object({{"episode_id", id}, {"completion", PASSING}})).status;
  });
  std::this_thread::sleep_for(std::chrono::milliseconds(100));
  check(call("DELETE", url, "/step/" + text(id)).status == 200, "delete");
  check(stepping.wait_for(std::chrono::seconds(5)) == std::future_status::ready && stepping.get() == 410, "the waiting step's status");
}

void environment_test() {
  for (double reward : {0., -1., .3, .75}) {
    auto result = train::Verdict{{{"exact",false}}, {}, reward}.grade(Value());
    check(result.score==reward && equal(Core::get(result.info,"passed"), false),"custom reward");
  }
  try {
    train::Verdict{{{"exact",true}}, {}, std::numeric_limits<double>::infinity()}.grade(Value());
    check(false,"accepted infinite reward");
  } catch (const std::invalid_argument&) {}
  int opened=0, closed=0;
  bool fail=false, partial=false;
  struct TestWorld : train::World {
    int& closed;
    bool& fail;
    bool& partial;
    TestWorld(int& c, bool& f, bool& p) : closed(c), fail(f), partial(p) {}
    ~TestWorld() override { ++closed; }
    train::Task generate_task(const train::Scenario& s) override { return {object({{"question",double(s.seed)}}),42}; }
    AxAgent program() override { return make_agent(); }
    Value policy(AxAgent&, AIClient&, Value input, Value options) override {
      check(Core::get(input,"expected").is_null() && !Core::get(options,"onTurnRecord").is_null(),"private label or recorder");
      Core::set(input,"question",Value(-1));
      return partial ? 41 : 42;
    }
    train::Verdict verify(const train::Task& t, Value p, const Array&) override {
      check(!equal(Core::get(t.input,"question"),-1),"policy mutated verifier input");
      if (partial) return {{{"exact",false}},{},.95};
      if (fail && equal(Core::get(t.input,"question"),21)) throw std::runtime_error("verifier unavailable");
      return {{{"exact",equal(t.expected,p)}},{{"tokens",train::minimize(5,5)}}};
    }
  };
  train::Environment env([&](const train::Scenario&){ ++opened; return std::make_unique<TestWorld>(closed,fail,partial); },7,1);
  auto example=env.examples().at(0);
  Support client;
  check(equal(Core::get(example,"seed"),21) && env.run(client,example).score==0.75,"environment grade");
  train::StepOptions options;
  options.program=make_agent;
  auto server=env.step_server(options,2);
  for (auto s : {train::Scenario{"test",23,1},train::Scenario{"train",24,1},train::Scenario{"train",21,3}}) {
    auto response=server.handle("POST","/step/reset",stringify(object({{"example",s.example()}})));
    check(response.status==400,"accepted invalid training case");
  }
  check(opened==1,"reached setup for rejected request");
  auto opts=object({{"numTrials",0},{"apply",false},{"bootstrap",object({{"scoreThreshold",.7}})}});
  AxGEPA engine;
  auto good = make_agent().optimize(engine,client,env,opts);
  check(!Core::iter(Core::get(good,"demos")).empty(),"missing passing demo");
  partial=true;
  auto bad = make_agent().optimize(engine,client,env,opts);
  check(Core::iter(Core::get(bad,"demos")).empty(),"copied failed check");
  partial=false;
  fail=true;
  try {
    make_agent().optimize(engine,client,env,opts);
    throw std::runtime_error("lost error");
  } catch (const std::exception& e) {
    check(std::string(e.what()).find("verifier unavailable")!=std::string::npos,e.what());
  }
  check(opened==closed,"world leaked");
}

void metric_holds_capacity() {
  train::Environment env([](const train::Scenario&){ return std::unique_ptr<train::World>{}; },0,8);
  auto sized = env.with_count("train",2);
  check(sized.examples("train").size()==2 && sized.examples("validation").size()==8 &&
        sized.examples("test").size()==8, "independent split sizes");
  auto opts = options();
  opts.capacity = 1;
  std::promise<void> entered, resume;
  opts.metric = [&](const Value&, const Value&) {
    entered.set_value();
    resume.get_future().wait_for(std::chrono::seconds(10));
    return 1.0;
  };
  StepServer server(std::move(opts));
  auto body = stringify(object({{"example",example()}}));
  auto init = server.handle("POST","/step/reset",body);
  auto reply = stringify(object({{"episode_id",Core::get(init.body,"episode_id")},{"completion",PASSING}}));
  auto pending = std::async(std::launch::async,[&]{return server.handle("POST","/step",reply);});
  check(entered.get_future().wait_for(std::chrono::seconds(5)) == std::future_status::ready, "metric never entered");
  auto status = server.handle("POST","/step/reset",body).status;
  bool drained = server.shutdown(std::chrono::milliseconds(50));
  resume.set_value();
  pending.get();
  check(status == 503 && !drained, "admission must include grading");
  check(server.shutdown(std::chrono::seconds(5)), "grader did not drain");
}

}  // namespace

void verified_environment_comparison() {
  int opened = 0, closed = 0, ran = 0;
  bool drift = false;
  Array order;
  struct ComparisonWorld : train::World {
    int& closed;
    bool drift;
    Value reference;
    ComparisonWorld(int& closed, bool drift) : closed(closed), drift(drift) {}
    ~ComparisonWorld() override { ++closed; }
    train::Task generate_task(const train::Scenario& scenario) override {
      reference = drift ? array({"b","a"}) : array({"a","b"});
      return {object({{"question",double(scenario.seed)}}), reference};
    }
    AxAgent program() override { throw std::logic_error("comparison policy supplies its own prediction"); }
    train::Verdict verify(const train::Task& task, Value prediction, const Array&) override {
      check(equal(task.expected,array({"a","b"})),"policy mutated the verifier reference");
      if (equal(prediction, "rename")) return {{{"other",true}}, {}};
      return {{{"required",equal(prediction,true)}}, {}};
    }
  };
  train::Environment env([&](const train::Scenario&) {
    return std::make_unique<ComparisonWorld>(closed, ++opened > 2 && drift);
  },0,2);
  auto policy = [&](uint32_t seed) -> train::ComparisonPolicy {
    return [&, seed](train::World& world, const train::Scenario& scenario, Value, Value options) {
      check(!Core::get(options,"onTurnRecord").is_null(),"missing comparison recorder");
      order.push_back(array({seed == 4 ? "base" : "candidate", Core::get(options, "trial")}));
      ++ran;
      Core::append(static_cast<ComparisonWorld&>(world).reference, "policy changed its world");
      return Value(scenario.seed == seed);
    };
  };
  std::vector<std::pair<std::string,train::ComparisonPolicy>> policies{{"base",policy(4)},{"candidate",policy(1)}};
  const auto rows = env.compare(policies,"validation",true);
  check(equal(Core::get(rows.at(1),"checkChanges"),object({
    {"required",object({{"improvements",array({1})},{"regressions",array({4})}})},
  })) && closed == 4, "paired validation changes and cleanup");
  order.clear();
  auto report = env.compare_report(policies, {"validation", true, 2, true});
  check(equal(order, array({array({"base",1}),array({"base",1}),array({"candidate",1}),array({"candidate",1}),
                           array({"candidate",2}),array({"candidate",2}),array({"base",2}),array({"base",2})}))
        && report.rows.size() == 4 && equal(Core::get(report.rows.at(2), "name"), "base")
        && closed == 12, "trial order and fresh worlds");
  const auto summary = stringify(report.summary);
  const auto candidate = Core::get(Core::get(report.summary, "policies"), 1);
  check(equal(Core::get(report.summary, "distinctCases"), 2)
        && equal(Core::get(candidate, "improvements"), 2)
        && equal(Core::get(candidate, "attempts"), 4)
        && summary.find("\"modelCalls\":null") != std::string::npos
        && summary.find("prediction") == std::string::npos
        && summary.find("runId") == std::string::npos
        && summary.find("question") == std::string::npos, "shareable comparison summary");
  opened = closed = ran = 0;
  drift = true;
  try {
    (void)env.compare(policies,"validation",true);
    check(false,"accepted a different reference");
  } catch (const std::exception& error) {
    check(std::string(error.what()) == "Scenario did not reproduce its input and reference for validation seed 1"
          && ran == 2 && closed == 3, "reference verification and cleanup");
  }
  drift = false;
  policies[1].second = [](train::World&,const train::Scenario&,Value,Value){return Value("rename");};
  try {
    (void)env.compare(policies,"test",true);
    check(false,"accepted changed checks");
  } catch (const std::exception& error) {
    check(std::string(error.what()) == "Required checks changed for test seed 2", "check name verification");
  }
}

int main() {
  try {
    metric_holds_capacity();
    environment_test();
    verified_environment_comparison();
    info_carries_the_reply_contracts();
    a_run_is_parked_answered_and_scored();
    without_support_the_trainer_answers_every_stage();
    a_summarizer_call_is_a_staged_turn_paired_with_its_finish_reason();
    a_cut_off_completion_is_asked_for_again();
    a_run_function_grades_the_run_and_its_info_joins_the_result();
    a_run_graded_at_reset_is_a_result_with_no_turns();
    routes_send_a_stage_to_the_trainer_and_are_checked();
    support_outage_stops_training();
    status_codes();
    idle_episodes_are_reclaimed_and_stuck_ones_time_out();
    a_timeout_does_not_wait_for_a_stuck_agent();
    a_step_waiting_when_its_episode_is_abandoned_gets_410();
  } catch (const std::exception& error) {
    std::cerr << "train step test failed: " << error.what() << "\n";
    return 1;
  }
  std::cout << "cpp-step-server-ok\n";
  return 0;
}
