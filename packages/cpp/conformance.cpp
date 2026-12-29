#include "axllm/axllm.hpp"
#include "axllm/mcp.hpp"
#ifdef AX_CONFORMANCE_QUICKJS
#include "axllm/runtime/quickjs/quickjs_runtime.hpp"
#endif

#include <algorithm>
#include <array>
#include <cctype>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <ctime>
#include <fstream>
#include <future>
#include <iostream>
#include <regex>
#include <typeinfo>

using namespace axllm;

static Array as_array(Value value) {
  if (auto p = std::get_if<std::shared_ptr<Array>>(&value.data)) return **p;
  return {};
}

static Object as_object(Value value) {
  if (auto p = std::get_if<std::shared_ptr<Object>>(&value.data)) return **p;
  return {};
}

static AxError fixture_ai_service_error_cpp(Value spec);

// A fixture client spec {"name"?, "model"?, "options"?} configures a scripted
// client's name, default model and client-level options (e.g. modelInfo).
static std::string scripted_client_text(Value spec, const std::string& key, const std::string& fallback) {
  Value value = Core::get(spec, key);
  return Core::truthy(value) ? display(value) : fallback;
}

static Value scripted_client_options(Value spec) {
  Value options = Core::get(spec, "options");
  return Core::truthy(options) ? parse_json(stringify(options)) : Value::object();
}

// What a run did to its fixture's native chat sessions, in order: open, steer,
// thinking, continue (with the IDs of the tool results it submitted) and close.
struct ScriptedSessionLog {
  std::mutex mutex;
  Value entries = Value::array();
  // The tool results the run submitted, in order.
  Value tool_results = Value::array();

  void add(Value entry) {
    std::lock_guard<std::mutex> lock(mutex);
    Core::append(entries, std::move(entry));
  }

  void add_result(Value result) {
    std::lock_guard<std::mutex> lock(mutex);
    Core::append(tool_results, std::move(result));
  }
};

// A native chat session playing a fixture script: its first response when it
// opens, and the next one each time the run continues it. A response is a
// list of {type: response | response.completed, response_id, results} events.
class ScriptedChatSession final : public AxChatSession {
 public:
  ScriptedChatSession(std::shared_ptr<ScriptedSessionLog> log, Value script) : log_(std::move(log)), script_(as_array(std::move(script))) { play(); }

  Value next(std::chrono::milliseconds timeout) override {
    std::unique_lock<std::mutex> lock(mutex_);
    ready_.wait_for(lock, timeout, [&] { return closed_ || !events_.empty(); });
    if (closed_ || events_.empty()) return Value();
    Value event = events_.front();
    events_.pop_front();
    return event;
  }

  // Submitting tool results, or none, continues the session.
  void submit(Value results) override {
    Value call_ids = Value::array();
    for (const auto& result : Core::iter(results)) Core::append(call_ids, Core::get(result, "function_id"));
    log_->add(object({{"op", "continue"}, {"call_ids", call_ids}}));
    for (const auto& result : Core::iter(results)) {
      log_->add_result(object({{"call_id", Core::get(result, "function_id")}, {"result", Core::get(result, "result")}, {"is_error", Value(Core::truthy(Core::get(result, "is_error", false)))}}));
    }
    play();
  }

  std::string update(Value update) override {
    if (display(Core::get(update, "type")) == "steer") log_->add(object({{"op", "steer"}, {"text", Core::get(update, "text")}}));
    else log_->add(object({{"op", "thinking"}, {"level", Core::get(update, "level")}}));
    return "next-response";
  }

  void close() override {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (closed_) return;
      closed_ = true;
    }
    log_->add(object({{"op", "close"}}));
    ready_.notify_all();
  }

 private:
  void play() {
    std::lock_guard<std::mutex> lock(mutex_);
    if (script_.empty()) throw AxError("runtime", "scripted session exhausted");
    Value response = script_.front();
    script_.erase(script_.begin());
    for (const auto& event : Core::iter(response)) {
      Value results = parse_json(stringify(Core::get(event, "results", Value::array())));
      events_.push_back(object({{"type", Core::get(event, "type")}, {"response_id", Core::get(event, "response_id")}, {"response", object({{"results", results}})}}));
    }
    ready_.notify_all();
  }

  std::shared_ptr<ScriptedSessionLog> log_;
  Array script_;
  std::deque<Value> events_;
  bool closed_ = false;
  std::mutex mutex_;
  std::condition_variable ready_;
};

struct ConformanceScriptedAI : AxBaseAI {
  Array responses;
  Array transcribe_responses;
  std::vector<Value> requests;
  std::vector<Value> chat_options;
  Value features;
  int chat_calls = 0;
  // A fixture's speak_responses script speak(); its requests are kept apart
  // from the chat requests.
  Array speak_responses;
  bool speak_scripted = false;
  std::vector<Value> speak_requests;
  // The chat_prompt message roles of each chat request as it was sent.
  Value request_roles = Value::array();
  // The last chat request's chat_prompt as it was sent.
  Value last_chat_prompt = Value::array();
  // Called with each chat request's 1-based number while it is in flight,
  // before the scripted answer (a fixture's control_steer).
  std::function<void(int)> on_request;
  // A fixture's native_session script: the client opens native chat sessions
  // (asyncTools), each playing the next session's script.
  bool native_sessions_scripted = false;
  std::deque<Value> native_sessions;
  std::shared_ptr<ScriptedSessionLog> session_log = std::make_shared<ScriptedSessionLog>();

  explicit ConformanceScriptedAI(Value values, Value feature_values = Value(), Value client_spec = Value())
      : AxBaseAI(scripted_client_text(client_spec, "name", "scripted"),
                 scripted_client_text(client_spec, "model", "scripted-chat"),
                 "scripted-embed", Value::object(), scripted_client_options(client_spec)),
        responses(as_array(values)),
        features(std::move(feature_values)) {}

  void note_request(const Value& request) {
    Value roles = Value::array();
    for (const auto& message : Core::iter(Core::get(request, "chat_prompt", Value::array()))) Core::append(roles, Core::get(message, "role"));
    Core::append(request_roles, roles);
    last_chat_prompt = parse_json(stringify(Core::get(request, "chat_prompt", Value::array())));
    if (on_request) on_request(chat_calls);
  }

  Value do_chat(Value request, Value options) override {
    ++chat_calls;
    requests.push_back(request);
    chat_options.push_back(options);
    note_request(request);
    if (responses.empty()) throw AxError("fixture", "scripted client exhausted");
    Value out = responses.front();
    responses.erase(responses.begin());
    Value error = Core::get(out, "error");
    if (!error.is_null()) throw fixture_ai_service_error_cpp(error);
    return Core::legacy_response_to_chat_response(out);
  }

  // A scripted {"stream": [...]} response streams its chunks one at a time,
  // and an {"error": ...} entry fails the stream at that point; any other
  // response streams as one chunk.
  using AxBaseAI::stream;
  using AxBaseAI::stream_each;
  void stream_each(Value request, AxStreamHandler handler, Value options) override {
    if (!responses.empty()) {
      Value chunks = Core::get(responses.front(), "stream");
      if (!chunks.is_null()) {
        ++chat_calls;
        requests.push_back(request);
        chat_options.push_back(options);
        responses.erase(responses.begin());
        note_request(request);
        for (const auto& chunk : Core::iter(chunks)) {
          Object entry = as_object(chunk);
          if (entry.count("error") && !entry.count("results")) throw fixture_ai_service_error_cpp(Core::get(chunk, "error"));
          if (!handler(Core::legacy_response_to_chat_response(chunk))) return;
        }
        return;
      }
    }
    handler(do_chat(std::move(request), std::move(options)));
  }
  std::vector<Value> stream(Value request, Value options) override {
    std::vector<Value> events;
    stream_each(std::move(request), [&](const Value& event) { events.push_back(event); return true; }, std::move(options));
    return events;
  }

  Value do_embed(Value request, Value options) override {
    requests.push_back(request);
    chat_options.push_back(options);
    if (responses.empty()) throw AxError("fixture", "scripted client exhausted");
    Value out = responses.front();
    responses.erase(responses.begin());
    return out;
  }

  Value get_features(Value model = Value()) override {
    (void)model;
    return features.is_null() ? AxBaseAI::get_features(Value()) : features;
  }

  Value transcribe(Value request, Value options) override {
    requests.push_back(request);
    (void)options;
    if (!transcribe_responses.empty()) {
      Value out = transcribe_responses.front();
      transcribe_responses.erase(transcribe_responses.begin());
      return out;
    }
    return object({{"text", std::string("")}});
  }

  Value transcribe(Value request) override { return transcribe(std::move(request), Value::object()); }
  Value speak(Value request) override { return speak(std::move(request), Value::object()); }
  Value speak(Value request, Value options) override {
    (void)options;
    speak_requests.push_back(request);
    if (!speak_scripted) return object({{"audio", std::string("")}});
    if (speak_responses.empty()) throw AxError("runtime", "scripted speak exhausted");
    Value out = speak_responses.front();
    speak_responses.erase(speak_responses.begin());
    Value error = Core::get(out, "error");
    if (!error.is_null()) throw fixture_ai_service_error_cpp(error);
    return out;
  }
  // Scripts speak() from the fixture's speak_responses.
  ConformanceScriptedAI& script_speak(const Value& fixture) {
    Value scripted = Core::get(fixture, "speak_responses");
    if (!scripted.is_null()) {
      speak_responses = as_array(scripted);
      speak_scripted = true;
    }
    return *this;
  }

  // Scripts native chat sessions from the fixture's native_session: the
  // client then reports asyncTools beside its features.
  ConformanceScriptedAI& script_native_sessions(const Value& fixture) {
    Value scripted = Core::get(fixture, "native_session");
    if (scripted.is_null()) return *this;
    native_sessions_scripted = true;
    for (const auto& session : Core::iter(scripted)) native_sessions.push_back(parse_json(stringify(session)));
    Value reported = parse_json(stringify(features.is_null() ? AxBaseAI::get_features(Value()) : features));
    Core::set(reported, "asyncTools", true);
    features = reported;
    return *this;
  }

  // Each opened session is one model request.
  std::shared_ptr<AxChatSession> open_chat_session(Value request, Value options) override {
    if (!native_sessions_scripted) return {};
    ++chat_calls;
    requests.push_back(parse_json(stringify(request)));
    chat_options.push_back(options);
    session_log->add(object({{"op", "open"}}));
    note_request(request);
    if (native_sessions.empty()) throw AxError("runtime", "scripted sessions exhausted");
    Value script = native_sessions.front();
    native_sessions.pop_front();
    return std::make_shared<ScriptedChatSession>(session_log, script);
  }
};

static void assert_equal(Value actual, Value expected, const std::string& label);

// The fixture's native session log, compared exactly.
static void assert_session_log(Value fixture, const ConformanceScriptedAI& client) {
  Value expected_results = Core::get(fixture, "expected_session_tool_results");
  if (!expected_results.is_null()) {
    std::lock_guard<std::mutex> lock(client.session_log->mutex);
    assert_equal(client.session_log->tool_results, expected_results, "native session tool results");
  }
  Value expected = Core::get(fixture, "expected_session_log");
  if (expected.is_null()) return;
  std::lock_guard<std::mutex> lock(client.session_log->mutex);
  assert_equal(client.session_log->entries, expected, "native session log");
}

static void assert_speak_requests(Value fixture, const ConformanceScriptedAI& client) {
  Value expected = Core::get(fixture, "expected_speak_requests");
  if (!expected.is_null()) assert_equal(Value(Array(client.speak_requests.begin(), client.speak_requests.end())), expected, "speak requests");
}

struct ScriptedTransport : Transport {
  Array responses;
  std::vector<Value> requests;
  std::vector<const AxCancellationToken*> cancellations;

  explicit ScriptedTransport(Value values) : responses(as_array(values)) {}

  Value call(Value request) override {
    requests.push_back(request);
    if (responses.empty()) throw AxError("fixture", "scripted transport exhausted");
    Value out = responses.front();
    responses.erase(responses.begin());
    // {"network_error": message} stands for a request that failed to connect,
    // send or read, as the HTTP client reports it.
    if (out.is_object() && !Core::get(out, "network_error").is_null()) throw AxError("network", display(Core::get(out, "network_error")));
    return out;
  }
  Value call(Value request, const AxCancellationToken* cancellation) override { cancellations.push_back(cancellation); return call(std::move(request)); }
  void stream(Value request, AxTransportStreamHandler handler, const AxCancellationToken* cancellation) override { cancellations.push_back(cancellation); Transport::stream(std::move(request), std::move(handler), cancellation); }
};

static Value router_fixture_default_features() {
  return object({
      {"functions", false},
      {"streaming", false},
      {"media", object({
          {"images", object({{"supported", false}, {"formats", Value::array()}})},
          {"audio", object({{"supported", false}, {"formats", Value::array()}, {"output", object({{"supported", false}, {"formats", Value::array()}})}})},
          {"files", object({{"supported", false}, {"formats", Value::array()}, {"uploadMethod", "none"}})},
          {"urls", object({{"supported", false}, {"webSearch", false}, {"contextFetching", false}})}
      })},
      {"caching", object({{"supported", false}, {"types", Value::array()}})},
      {"thinking", false},
      {"multiTurn", true}
  });
}

static AxError fixture_ai_service_error_cpp(Value spec) {
  std::string type = display(Core::get(spec, "type", "network"));
  std::string message = display(Core::get(spec, "message", "fixture error"));
  auto number = [](Value value, int fallback) {
    if (value.is_null()) return fallback;
    return static_cast<int>(std::stod(display(value)));
  };
  if (type == "status") return AxError("ai", message, "AxAIServiceStatusError", number(Core::get(spec, "status"), 500), "", true);
  if (type == "authentication") return AxError("ai", "Authentication failed", "AxAIServiceAuthenticationError", number(Core::get(spec, "status"), 401), "", false);
  if (type == "response") return AxError("ai", message, "AxAIServiceResponseError", 0, "", false);
  if (type == "timeout") return AxError("ai", message, "AxAIServiceTimeoutError", 0, "", true);
  if (type == "refusal") return AxError("ai", message, "AxAIRefusalError", 0, "", false);
  if (type == "plain") return AxError("runtime", message);
  return AxError("ai", "Network Error: " + message, "AxAIServiceNetworkError", 0, "", true);
}

static double conf_number(Value value);

struct RouterFixtureService : AxBaseAI {
  std::string fixture_id;
  Value model_list;
  Value features;
  Value metrics;
  double estimated_cost;
  std::vector<Value> requests;
  Value last_chat_request;
  Array responses;

  explicit RouterFixtureService(Value spec)
      : AxBaseAI(display(Core::get(spec, "name", "fixture")),
                 display(Core::get(spec, "model", "fixture-chat")),
                 display(Core::get(spec, "embedModel", Core::get(spec, "embed_model", "fixture-embed")))),
        fixture_id(display(Core::get(spec, "id", display(Core::get(spec, "name", "fixture")) + "-id"))),
        model_list(Core::get(spec, "modelList")),
        features(Core::get(spec, "features", router_fixture_default_features())),
        metrics(Core::get(spec, "metrics", object({{"service", display(Core::get(spec, "name", "fixture"))}, {"calls", 0}}))),
        estimated_cost(conf_number(Core::get(spec, "estimatedCost", Core::get(spec, "estimated_cost", 0)))),
        responses(as_array(Core::get(spec, "responses", Value::array()))) {}

  void validate_chat_request(Value request) const override { if (fixture_id=="Typesafe-id") Core::provider_validate_chat_request("typesafe",request,Value::object()); }
  std::string get_id() override { return fixture_id; }
  Value get_model_list() override { return model_list; }
  Value get_features(Value = Value()) override { return features; }
  Value get_metrics() override {
    Value out(as_object(metrics));
    if (!Core::get(out, "calls").is_null()) Core::set(out, "calls", static_cast<double>(requests.size()));
    return out;
  }
  double get_estimated_cost(Value) override { return estimated_cost; }

 protected:
  Value do_chat(Value request, Value options) override {
    last_chat_request = request;
    requests.push_back(object({{"method", "chat"}, {"opt", options}}));
    if (!responses.empty()) {
      Value out = responses.front();
      responses.erase(responses.begin());
      Value error = Core::get(out, "error");
      if (!error.is_null()) throw fixture_ai_service_error_cpp(error);
      return Core::get(out, "response", out);
    }
    return object({{"results", Value(Array{object({{"index", 0}, {"content", name_ + " chat"}})})}});
  }

  Value do_embed(Value request, Value options) override {
    requests.push_back(object({{"method", "embed"}, {"opt", options}}));
    return object({{"embeddings", Value(Array{Value(Array{1, 2})})}, {"modelUsage", object({{"ai", name_}})}});
  }

 public:
  Value transcribe(Value request) override {
    return transcribe(std::move(request), Value::object());
  }

  Value transcribe(Value request, Value options) override {
    requests.push_back(object({{"method", "transcribe"}, {"opt", options}}));
    return object({{"text", name_ + " transcript"}});
  }

  Value speak(Value request) override {
    return speak(std::move(request), Value::object());
  }

  Value speak(Value request, Value options) override {
    requests.push_back(object({{"method", "speak"}, {"opt", options}}));
    return object({{"audio", "pcm"}});
  }
};

static double conf_number(Value value) {
  if (auto p = std::get_if<double>(&value.data)) return *p;
  std::string text = display(value);
  return text.empty() ? 0.0 : std::stod(text);
}

struct ScriptedOptimizerEngine : OptimizerEngine {
  Value response;
  std::vector<Value> requests;
  std::vector<Value> evaluations;
  std::vector<Value> transcripts;

  explicit ScriptedOptimizerEngine(Value response_) : response(std::move(response_)) {}

  std::string name() const override { return "scripted"; }
  std::string version() const override { return "1"; }

  Value optimize(Value request) override {
    requests.push_back(request);
    return response;
  }

  Value optimize(Value request, OptimizerEvaluator* evaluator) override {
    requests.push_back(request);
    if (evaluator != nullptr && !Core::get(response, "referenceCandidates").is_null()) {
      Value best_map = Value::object();
      bool has_best = false;
      double best_score = 0.0;
      for (const auto& step : Core::iter(Core::get(response, "referenceCandidates", Value::array()))) {
        Value candidate_map = Core::get(step, "component_map", Core::get(step, "componentMap", Value::object()));
        Value eval_options = Core::get(step, "options", Value::object());
        Value result = evaluator->evaluate(candidate_map, eval_options);
        Value evidence = Core::_build_optimizer_evidence_batch(result, Core::get(request, "components", Value::array()));
        evaluations.push_back(result);
        transcripts.push_back(object({{"candidateMap", candidate_map}, {"options", eval_options}, {"result", result}, {"evidence", evidence}}));
        double score = conf_number(Core::get(result, "avg", Value(0)));
        if (!has_best || score > best_score) {
          has_best = true;
          best_score = score;
          best_map = candidate_map;
        }
      }
      return object({{"componentMap", best_map}, {"metadata", object({{"referenceEngine", true}, {"evaluations", Value(transcripts)}})}});
    }
    if (evaluator != nullptr && !Core::get(response, "evaluate").is_null()) {
      for (const auto& step : Core::iter(Core::get(response, "evaluate", Value::array()))) {
        Value candidate_map = Core::get(step, "component_map", Core::get(step, "componentMap", Value::object()));
        Value eval_options = Core::get(step, "options", Value::object());
        Value result = evaluator->evaluate(
            candidate_map,
            eval_options);
        Value evidence = Core::_build_optimizer_evidence_batch(result, Core::get(request, "components", Value::array()));
        evaluations.push_back(result);
        transcripts.push_back(object({{"candidateMap", candidate_map}, {"options", eval_options}, {"result", result}, {"evidence", evidence}}));
      }
    }
    return response;
  }
};

struct ScriptedGEPAEvaluator : OptimizerEvaluator {
  Value fixture;
  std::vector<Value> evaluations;
  std::vector<Value> evaluate_options;

  explicit ScriptedGEPAEvaluator(Value fixture_) : fixture(std::move(fixture_)) {}

  std::string component_id(Value candidate_map) const {
    std::string explicit_id = display(Core::get(fixture, "score_component_id", Value("")));
    if (!explicit_id.empty()) return explicit_id;
    Array keys = Core::iter(Core::map_keys(candidate_map));
    return keys.empty() ? "component" : display(keys[0]);
  }

  Value evaluate(Value candidate_map, Value options) override {
    Value recorded = Value::object();
    for (const auto& key : Core::iter(Core::map_keys(options))) {
      if (display(key) != "dataset") Core::set(recorded, key, Core::get(options, key));
    }
    evaluate_options.push_back(parse_json(stringify(recorded)));
    Value dataset_input = !Core::get(options, "dataset").is_null() ? Core::get(options, "dataset") : Core::get(fixture, "dataset", Value::array());
    Value normalized = Core::_normalize_optimization_dataset(dataset_input);
    Array examples = Core::iter(Core::get(normalized, "train", Value::array()));
    if (examples.empty()) examples.push_back(object({{"input", object({{"fixture", "gepa"}})}}));
    std::string id = component_id(candidate_map);
    Value value = Core::get(candidate_map, id, Core::get(fixture, "base_component_value", Value("")));
    bool has_score_map = !Core::get(fixture, "gepa_scores").is_null();
    Value score_map = Core::get(fixture, "gepa_scores", Value::object());
    Value raw_score = Core::get(score_map, display(value), Core::get(score_map, "*", Value(0)));
    Array score_list = as_array(raw_score);
    Value rows = Value::array();
    for (size_t i = 0; i < examples.size(); ++i) {
      Value item_score = has_score_map
                             ? (score_list.empty() ? raw_score : score_list[std::min(i, score_list.size() - 1)])
                             : Core::get(examples[i], "metric_score", Core::get(examples[i], "scores", Core::get(examples[i], "score", Value(0))));
      Value scores = Core::_normalize_optimization_metric_scores(item_score);
      Value scalar = Core::_scalarize_optimization_scores(scores, Core::get(fixture, "score_options", Value::object()));
      Value trace = object({{"componentValue", display(value)}});
      Value prediction = object({
          {"completionType", "final"},
          {"output", object({{"componentValue", display(value)}})},
          {"finalOutput", object({{"componentValue", display(value)}})},
          {"functionCalls", Value::array()},
          {"actionLog", Value::array()},
          {"usage", Value::object()},
          {"trace", trace},
      });
      Core::append(rows, Core::_build_optimization_eval_row(examples[i], prediction, scores, scalar, trace, Value()));
    }
    Value result = Core::_build_optimization_eval_result(rows, candidate_map, Core::get(options, "phase", "gepa"));
    evaluations.push_back(result);
    return result;
  }
};

static void assert_subset(Value actual, Value expected, const std::string& label);

struct ScriptedCodeRuntime;

struct ScriptedCodeSession : AxCodeSession {
  ScriptedCodeRuntime* runtime;
  Value globals;
  Value create_options;
  bool closed = false;

  ScriptedCodeSession(ScriptedCodeRuntime* runtime_, Value globals_, Value options_) : runtime(runtime_), globals(std::move(globals_)), create_options(std::move(options_)) {}

  Value execute(Value code, Value options = Value::object()) override;
  Value inspect(Value options = Value::object()) override;
  Value snapshot_globals(Value options = Value::object()) override;
  Value patch_globals(Value snapshot, Value options = Value::object()) override;
  Value export_state(Value options = Value::object()) override {
    return snapshot_globals(options);
  }
  Value restore_state(Value snapshot, Value options = Value::object()) override {
    return patch_globals(snapshot, options);
  }
  Value close() override {
    closed = true;
    return object({{"closed", true}});
  }
};

struct ScriptedCodeRuntime : AxCodeRuntime {
  Array script;
  std::vector<std::unique_ptr<ScriptedCodeSession>> sessions;
  std::vector<Value> executed;
  std::vector<Value> create_requests;
  std::vector<Value> execute_options;
  std::string runtime_language;
  std::string runtime_usage;
  Value capabilities;

  explicit ScriptedCodeRuntime(Value script_value, std::string language = "JavaScript", std::string usage = "", Value capabilities_ = Value::object())
      : script(as_array(script_value)), runtime_language(std::move(language)), runtime_usage(std::move(usage)), capabilities(object({{"inspect", true}, {"snapshot", true}, {"patch", true}})) {
    for (const auto& kv : as_object(capabilities_)) {
      if (kv.first != "__order") Core::set(capabilities, kv.first, kv.second);
    }
  }

  std::string language() const override { return runtime_language.empty() ? "JavaScript" : runtime_language; }
  std::string usage_instructions() const override { return runtime_usage; }

  AxCodeSession* create_session(Value globals, Value options = Value::object()) override {
    create_requests.push_back(object({{"globals", globals}, {"options", options}}));
    sessions.push_back(std::make_unique<ScriptedCodeSession>(this, std::move(globals), std::move(options)));
    return sessions.back().get();
  }
};

Value ScriptedCodeSession::inspect(Value) {
  if (!Core::truthy(Core::get(runtime->capabilities, "inspect", true))) {
    return Value("[runtime state inspection unavailable: runtime session does not implement inspect_globals()]");
  }
  return globals;
}

Value ScriptedCodeSession::snapshot_globals(Value) {
  if (!Core::truthy(Core::get(runtime->capabilities, "snapshot", true))) {
    throw AxError("runtime", "AxCodeSession.snapshot_globals() is required to export AxAgent state");
  }
  Array entries;
  for (const auto& kv : as_object(globals)) {
    if (kv.first == "__order") continue;
    entries.push_back(object({{"name", kv.first}, {"type", "json"}, {"preview", display(kv.second)}}));
  }
  return object({{"version", 1}, {"entries", entries}, {"bindings", globals}, {"globals", globals}, {"closed", closed}});
}

Value ScriptedCodeSession::patch_globals(Value snapshot, Value options) {
  if (!Core::truthy(Core::get(runtime->capabilities, "patch", true))) {
    throw AxError("runtime", "AxCodeSession.patch_globals() is required to restore AxAgent state");
  }
  Value raw = !Core::get(snapshot, "bindings", Value()).is_null() ? Core::get(snapshot, "bindings", Value::object()) : Core::get(snapshot, "globals", Value::object());
  if (Core::truthy(Core::get(snapshot, "merge", false))) {
    for (const auto& [key, value] : as_object(raw)) {
      if (key != "__order") Core::set(globals, key, value);
    }
  } else {
    globals = raw;
    closed = Core::truthy(Core::get(snapshot, "closed", false));
  }
  return snapshot_globals(options);
}

// Every scripted-runtime step whose expected_code differs from the code the
// agent ran, for the fixture now running. The agent may absorb the failed step
// and recover on a later reply, so the fixture fails afterwards unless it
// declares the mismatches (expected_code_mismatches).
static std::mutex code_mismatches_mutex;
static std::vector<std::string> code_mismatches;

static std::vector<std::string> take_code_mismatches() {
  std::lock_guard<std::mutex> lock(code_mismatches_mutex);
  std::vector<std::string> out;
  out.swap(code_mismatches);
  return out;
}

Value ScriptedCodeSession::execute(Value code, Value options) {
  if (closed) return object({{"is_error", true}, {"error_category", "session_closed"}, {"error", "session closed"}});
  if (runtime->script.empty()) throw AxError("fixture", "scripted runtime exhausted");
  Value step = runtime->script.front();
  runtime->script.erase(runtime->script.begin());
  Value expected = Core::get(step, "expected_code", Value());
  if (!expected.is_null() && display(expected) != display(code)) {
    {
      std::lock_guard<std::mutex> lock(code_mismatches_mutex);
      code_mismatches.push_back("expected code " + stringify(expected) + ", got " + stringify(code));
    }
    throw AxError("fixture", "expected code " + display(expected) + ", got " + display(code));
  }
  Value expected_options = Core::get(step, "expected_options_subset", Value());
  if (!expected_options.is_null()) {
    assert_subset(options, expected_options, "runtime execute options");
  }
  Value expected_bindings = Core::get(step, "expected_bindings");
  if (!expected_bindings.is_null()) assert_subset(globals, expected_bindings, "runtime execute bindings");
  runtime->executed.emplace_back(display(code));
  runtime->execute_options.push_back(options);
  Value patch = Core::get(step, "bindings_patch", Value::object());
  for (const auto& kv : as_object(patch)) {
    if (kv.first != "__order") Core::set(globals, kv.first, kv.second);
  }
  if (Core::truthy(Core::get(step, "close_before_result", false))) closed = true;
  Value default_result = object({{"kind", "result"}, {"result", globals}});
  return Core::get(step, "result", default_result);
}

static std::vector<std::pair<std::string, Value>> conf_entries(Value value) {
  Object obj = as_object(value);
  std::vector<std::pair<std::string, Value>> out;
  std::set<std::string> seen;
  auto order_it = obj.find("__order");
  if (order_it != obj.end()) {
    for (const auto& item : as_array(order_it->second)) {
      std::string key = display(item);
      auto it = obj.find(key);
      if (it != obj.end() && key != "__order") {
        out.push_back(*it);
        seen.insert(key);
      }
    }
  }
  for (const auto& kv : obj) {
    if (kv.first != "__order" && seen.count(kv.first) == 0) out.push_back(kv);
  }
  return out;
}

static std::string read_file(const std::filesystem::path& path) {
  std::ifstream in(path);
  std::ostringstream ss;
  ss << in.rdbuf();
  return ss.str();
}

static std::vector<std::filesystem::path> expand(const std::filesystem::path& path) {
  if (!std::filesystem::is_directory(path)) return {path};
  std::vector<std::filesystem::path> out;
  for (const auto& entry : std::filesystem::directory_iterator(path)) {
    if (entry.path().extension() == ".json") out.push_back(entry.path());
  }
  std::sort(out.begin(), out.end());
  return out;
}

static Value field_from_spec(Value spec);

static Value string_array(Value value) {
  Array out;
  for (const auto& item : as_array(value)) out.emplace_back(display(item));
  return Value(out);
}

static Value field_from_spec(Value spec) {
  Object s = as_object(spec);
  std::string typ = s.count("type") ? display(s["type"]) : "string";
  Object type{{"name", typ}, {"isArray", Core::truthy(Core::get(spec, "array", false))}};
  if (typ == "class") type["options"] = s.count("options") ? s["options"] : Value::array();
  if (typ == "object") {
    Object nested;
    Array order;
    for (const auto& kv : conf_entries(Core::get(spec, "fields", Value::object()))) {
      Value nested_field = field_from_spec(kv.second);
      Core::set(nested_field, "name", kv.first);
      nested[kv.first] = Core::record_new("Field", nested_field);
      order.emplace_back(kv.first);
    }
    nested["__order"] = order;
    type["fields"] = Value(nested);
  }
  if (s.count("description") && (typ != "object" || Core::truthy(Core::get(spec, "array", false)))) type["description"] = s["description"];
  if (s.count("min")) {
    if (typ == "number") type["minimum"] = s["min"];
    else type["minLength"] = s["min"];
  }
  if (s.count("max")) {
    if (typ == "number") type["maximum"] = s["max"];
    else type["maxLength"] = s["max"];
  }
  if (Core::truthy(Core::get(spec, "email", false))) type["format"] = "email";
  if (Core::truthy(Core::get(spec, "url", false)) && typ == "string") type["format"] = "uri";
  if (s.count("valueDescriptions")) type["valueDescriptions"] = s["valueDescriptions"];
  if (s.count("pattern")) {
    type["pattern"] = s["pattern"];
    type["patternDescription"] = s.count("patternDescription") ? s["patternDescription"] : s["pattern"];
  }
  Object field{{"name", ""}, {"type", Core::record_new("FieldType", Value(type))},
               {"isOptional", Core::truthy(Core::get(spec, "optional", false))},
               {"isInternal", Core::truthy(Core::get(spec, "internal", false))},
               {"isCached", Core::truthy(Core::get(spec, "cache", false))}};
  if (s.count("arrayDescription")) field["description"] = s["arrayDescription"];
  else if (s.count("description")) field["description"] = s["description"];
  return Value(field);
}

static Value signature_from_spec(Value spec) {
  Object out{{"description", Core::get(spec, "description")}};
  Array inputs, outputs;
  for (const auto& kv : conf_entries(Core::get(spec, "inputs", Value::object()))) {
    Value f = field_from_spec(kv.second);
    Core::set(f, "name", kv.first);
    f = Core::record_new("Field", f);
    inputs.push_back(f);
  }
  for (const auto& kv : conf_entries(Core::get(spec, "outputs", Value::object()))) {
    Value f = field_from_spec(kv.second);
    Core::set(f, "name", kv.first);
    f = Core::record_new("Field", f);
    outputs.push_back(f);
  }
  out["inputs"] = inputs;
  out["outputs"] = outputs;
  Value sig(out);
  Core::validate_signature(sig);
  return sig;
}

static Value build_signature(Value fixture) {
  if (!Core::get(fixture, "signature_spec").is_null()) return signature_from_spec(Core::get(fixture, "signature_spec"));
  Value sig = Core::parse_signature(Core::get(fixture, "signature"));
  Core::validate_signature(sig);
  return sig;
}

static Value field_payload(Value field);
static Value type_payload(Value typ) {
  Object out{{"name", Core::get(typ, "name")}, {"isArray", Core::get(typ, "is_array", false)}};
  for (const auto& key : {"evidence", "options", "description", "fields", "minLength", "maxLength", "minimum", "maximum", "pattern", "patternDescription", "valueDescriptions", "format", "language"}) {
    Value value = Core::get(typ, key);
    if (!value.is_null()) {
      if (std::string(key) == "fields") {
        Object nested;
        Array order;
        for (const auto& kv : conf_entries(value)) {
          Value nested_field = kv.second;
          if (Core::get(nested_field, "name").is_null() || display(Core::get(nested_field, "name")).empty()) {
            Core::set(nested_field, "name", kv.first);
            nested_field = Core::record_new("Field", nested_field);
          }
          nested[kv.first] = field_payload(nested_field);
          order.emplace_back(kv.first);
        }
        nested["__order"] = order;
        out[key] = Value(nested);
      } else out[key] = value;
    }
  }
  return Value(out);
}
static Value field_payload(Value field) {
  Object out{{"name", Core::get(field, "name")}, {"title", Core::get(field, "title")}, {"type", type_payload(Core::get(field, "type"))},
             {"isOptional", Core::get(field, "is_optional", false)}, {"isInternal", Core::get(field, "is_internal", false)}, {"isCached", Core::get(field, "is_cached", false)}};
  if (!Core::get(field, "description").is_null()) out["description"] = Core::get(field, "description");
  return Value(out);
}
static Value signature_payload(Value sig) {
  Array inputs, outputs;
  for (const auto& f : as_array(Core::get(sig, "inputs"))) inputs.push_back(field_payload(f));
  for (const auto& f : as_array(Core::get(sig, "outputs"))) outputs.push_back(field_payload(f));
  return Value(Object{{"description", Core::get(sig, "description")}, {"inputs", inputs}, {"outputs", outputs}});
}

static void assert_equal(Value actual, Value expected, const std::string& label) {
  if (!equal(actual, expected)) throw AxError("fixture", label + " mismatch actual=" + stringify(actual) + " expected=" + stringify(expected));
}

// Each value is a UTC timestamp as JavaScript's toISOString writes it, taken
// during the run: between start and end, with a second of slack for
// millisecond rounding.
static void assert_wall_clock_timestamps(std::vector<Value> values, std::chrono::system_clock::time_point start,
                                         std::chrono::system_clock::time_point end, const std::string& label) {
  static const std::regex iso_millis_utc("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$");
  for (const auto& value : values) {
    if (!value.is_string() || !std::regex_match(display(value), iso_millis_utc)) {
      throw AxError("fixture", label + " is not an ISO-8601 UTC millisecond timestamp: " + stringify(value));
    }
    std::string text = display(value);
    std::tm parts{};
    parts.tm_year = std::stoi(text.substr(0, 4)) - 1900;
    parts.tm_mon = std::stoi(text.substr(5, 2)) - 1;
    parts.tm_mday = std::stoi(text.substr(8, 2));
    parts.tm_hour = std::stoi(text.substr(11, 2));
    parts.tm_min = std::stoi(text.substr(14, 2));
    parts.tm_sec = std::stoi(text.substr(17, 2));
    auto stamp = std::chrono::system_clock::from_time_t(timegm(&parts)) + std::chrono::milliseconds(std::stoi(text.substr(20, 3)));
    if (stamp < start - std::chrono::seconds(1) || stamp > end + std::chrono::seconds(1)) {
      throw AxError("fixture", label + " " + text + " is not the wall clock during the run");
    }
  }
}

static void assert_subset(Value actual, Value expected, const std::string& label) {
  if (expected.is_object()) {
    Object act = as_object(actual);
    for (const auto& kv : conf_entries(expected)) {
      auto it = act.find(kv.first);
      if (it == act.end()) throw AxError("fixture", label + " missing key " + kv.first);
      assert_subset(it->second, kv.second, label + "." + kv.first);
    }
    return;
  }
  if (expected.is_array()) {
    assert_equal(actual, expected, label);
    return;
  }
  if (!equal(actual, expected)) throw AxError("fixture", label + " expected " + stringify(expected) + ", got " + stringify(actual));
}

static void assert_list_subset(Value actual, Value expected, const std::string& label) {
  Array act = Core::iter(actual);
  size_t start = 0;
  for (const auto& item : Core::iter(expected)) {
    bool matched = false;
    for (size_t i = start; i < act.size(); ++i) {
      try {
        assert_subset(act[i], item, label + "[" + std::to_string(i) + "]");
        start = i + 1;
        matched = true;
        break;
      } catch (const AxError&) {
      }
    }
    if (!matched) throw AxError("fixture", label + " missing expected item " + stringify(item));
  }
}

// "Generate failed: ..." keeps the failure it wraps as its direct cause, and
// every error in the chain keeps the class, category and type of the one it
// wraps.
static void assert_error_cause(Value fixture, const std::exception& error) {
  if (Core::truthy(Core::get(fixture, "expected_generate_error", false)) && dynamic_cast<const AxGenerateError*>(&error) == nullptr) throw AxError("fixture", "expected a concrete AxGenerateError");
  Value expected = Core::get(fixture, "expected_error_cause_contains");
  if (expected.is_null()) return;
  const auto* wrapped = dynamic_cast<const AxError*>(&error);
  const AxError* cause = wrapped == nullptr ? nullptr : wrapped->cause();
  if (cause == nullptr || std::string(cause->what()).find(display(expected)) == std::string::npos) {
    throw AxError("fixture", "expected an error cause containing " + display(expected) + ", got " + (cause == nullptr ? std::string("none") : std::string(cause->what())));
  }
  if (dynamic_cast<const AxGenerateError*>(wrapped) != nullptr) wrapped = cause;
  for (const AxError* link = cause; link != nullptr; link = link->cause()) {
    if (typeid(*link) != typeid(*wrapped) || link->category != wrapped->category || link->type != wrapped->type) {
      throw AxError("fixture", "error cause " + std::string(link->what()) + " (" + link->category + " " + link->type + ") does not keep the class, category and type of " + wrapped->what() + " (" + wrapped->category + " " + wrapped->type + ")");
    }
  }
}

static Value expect_maybe_error(const std::function<Value()>& fn, Value fixture, bool check_cause = false) {
  try {
    Value out = fn();
    if (!Core::get(fixture, "expected_error_contains").is_null()) throw AxError("fixture", "expected operation to fail");
    return out;
  } catch (const AxError& e) {
    if (e.category == "fixture") throw;
    Value expected = Core::get(fixture, "expected_error_contains");
    if (expected.is_null()) throw;
    Value expected_category = Core::get(fixture, "expected_error_category");
    if (!expected_category.is_null() && e.category != display(expected_category)) {
      throw AxError("fixture", std::string("expected error category ") + display(expected_category) + ", got " + e.category);
    }
    if (std::string(e.what()).find(display(expected)) == std::string::npos) throw AxError("fixture", std::string("expected error containing ") + display(expected) + ", got " + e.what());
    // A validation message reaches the model as the retry's correction, so a
    // fixture can pin TypeScript's whole message.
    Value expected_message = Core::get(fixture, "expected_error_message");
    if (!expected_message.is_null() && std::string(e.what()) != display(expected_message)) throw AxError("fixture", std::string("expected error message ") + display(expected_message) + ", got " + e.what());
    if (check_cause) assert_error_cause(fixture, e);
    return Value();
  }
}

struct ToolBuild {
  std::vector<Tool> tools;
  Value values = Value::array();
  Value calls = Value::array();
  // The extras each record_extras tool saw.
  Value extras = Value::array();
};

static ToolBuild build_tools(Value specs) {
  ToolBuild out;
  for (const auto& item : as_array(specs)) {
    Value spec = item;
    std::string name = display(Core::get(spec, "name"));
    Value args = Value::array();
    for (const auto& kv : conf_entries(Core::get(spec, "args", Value::object()))) {
      Value field = field_from_spec(kv.second);
      Core::set(field, "name", kv.first);
      Core::append(args, Core::record_new("Field", field));
    }
    Value returns = Value::array();
    for (const auto& kv : conf_entries(Core::get(spec, "returns", Value::object()))) {
      Value field = field_from_spec(kv.second);
      Core::set(field, "name", kv.first);
      Core::append(returns, Core::record_new("Field", field));
    }
    Value parameters = Core::to_json_schema(args, name + "Args", Value::object());
    Value calls = out.calls;
    Tool tool(
        name,
        display(Core::get(spec, "description", name)),
        parameters,
        [calls, spec, name](Value params) mutable {
          Value call = Value::object();
          Core::set(call, "name", name);
          Core::set(call, "args", params);
          Core::append(calls, call);
          Value error = Core::get(spec, "error");
          if (!error.is_null() && Core::truthy(error)) throw AxError("runtime", display(error));
          return Core::get(spec, "result");
        },
        args,
        returns);
    if (Core::truthy(Core::get(spec, "record_extras", false))) {
      // A context handler, recording the extras it gets.
      Value extras_log = out.extras;
      tool.context_handler([calls, extras_log, spec, name](Value params, const AxToolContext& context) mutable {
        Value seen = Value::object();
        if (!context.session_id.empty()) Core::set(seen, "sessionId", context.session_id);
        if (!context.execution_path.empty()) Core::set(seen, "executionPath", context.execution_path);
        if (!context.event_context.is_null()) Core::set(seen, "eventContext", parse_json(stringify(context.event_context)));
        Core::append(extras_log, object({{"name", name}, {"extras", seen}}));
        Value call = Value::object();
        Core::set(call, "name", name);
        Core::set(call, "args", params);
        Core::append(calls, call);
        Value error = Core::get(spec, "error");
        if (!error.is_null() && Core::truthy(error)) throw AxError("runtime", display(error));
        return Core::get(spec, "result");
      });
    }
    Core::append(out.values, tool.value());
    out.tools.push_back(std::move(tool));
  }
  return out;
}

// field_transforms use add_field_transform(); field_processors use the
// legacy field_processors entries also describe local transforms.
static void add_fixture_transforms(AxGen& gen, Value fixture) {
  for (const auto& spec : Core::iter(Core::get(fixture, "field_transforms", Value::array()))) {
    gen.add_field_transform(display(Core::get(spec, "field")), display(Core::get(spec, "processor", Core::get(spec, "op"))));
  }
  for (const auto& spec : Core::iter(Core::get(fixture, "field_processors", Core::get(fixture, "fieldProcessors", Value::array())))) {
    gen.add_field_transform(display(Core::get(spec, "field")), display(Core::get(spec, "processor", Core::get(spec, "op"))));
  }
}

// A fixture field processor records each call and returns `returns`, or the
// value itself with `echo`; `when_done` waits for the final value, `times`
// limits how many results it returns, and `throws` raises.
static AxFieldProcessor fixture_processor(Value spec, Value calls) {
  auto returned = std::make_shared<double>(0);
  return [spec, calls, returned](const Value& value, const AxFieldProcessorContext& context) mutable {
    bool done = context.done;
    Core::append(calls, object({{"field", Core::get(spec, "field")}, {"value", parse_json(stringify(value))}, {"done", done}}));
    Value throws = Core::get(spec, "throws");
    if (!throws.is_null()) throw std::runtime_error(display(throws));
    if (Core::truthy(Core::get(spec, "when_done")) && !done) return Value();
    Value times = Core::get(spec, "times");
    if (!times.is_null() && *returned >= Core::number(times)) return Value();
    Value result = parse_json(stringify(Core::truthy(Core::get(spec, "echo")) ? value : Core::get(spec, "returns")));
    if (!result.is_null()) *returned += 1;
    return result;
  };
}

// The run control events a fixture records.
struct FixtureControlEvents {
  std::mutex mutex;
  Value events = Value::array();
};

// A fixture's run control goes into run_options. Its lifecycle events are
// recorded, and with control_steer every event is, and the scripted client
// steers while that request is in flight.
static AxRunControl attach_fixture_control(Value fixture, ConformanceScriptedAI& client, Value& run_options, std::shared_ptr<FixtureControlEvents> events) {
  AxRunControl control = run_control();
  Value steer = Core::get(fixture, "control_steer");
  bool every_event = !steer.is_null();
  control.on_event([events, every_event](Value event) {
    std::string type = display(Core::get(event, "type"));
    if (!every_event && type != "started" && type != "completed" && type != "failed" && type != "aborted") return;
    std::lock_guard<std::mutex> lock(events->mutex);
    Core::append(events->events, object({{"path", Core::get(event, "path")}, {"type", type}}));
  });
  if (every_event) {
    int during = static_cast<int>(Core::number(Core::get(steer, "during_request")));
    std::string text = display(Core::get(steer, "text", ""));
    client.on_request = [control, during, text](int number) {
      if (number == during) control.steer(text);
    };
  }
  Core::set(run_options, "control", control.value());
  return control;
}

static void assert_control_events(Value fixture, const std::shared_ptr<FixtureControlEvents>& events) {
  Value expected = Core::get(fixture, "expected_control_events");
  if (expected.is_null()) return;
  std::lock_guard<std::mutex> lock(events->mutex);
  assert_equal(events->events, expected, "run control events");
}

// The message roles of every chat request, in order.
static void assert_request_roles(Value fixture, const ConformanceScriptedAI& client) {
  Value expected = Core::get(fixture, "expected_request_roles");
  if (!expected.is_null()) assert_equal(client.request_roles, expected, "request roles");
}

// The last messages of the last chat request's prompt, compared by role and
// content (a string or a list of parts).
static void assert_last_request_tail(Value fixture, const ConformanceScriptedAI& client) {
  Value expected = Core::get(fixture, "expected_last_request_tail");
  if (expected.is_null()) return;
  Array prompt = Core::iter(client.last_chat_prompt);
  std::size_t count = Core::iter(expected).size();
  Value tail = Value::array();
  for (std::size_t index = prompt.size() > count ? prompt.size() - count : 0; index < prompt.size(); ++index) {
    Object message = as_object(prompt[index]);
    Value kept = Value::object();
    for (const auto& [key, ignored] : as_object(Core::iter(expected)[Core::iter(tail).size()])) {
      auto found = message.find(key);
      Core::set(kept, key, found != message.end() ? found->second : key == "is_error" ? Value(false) : Value());
    }
    Core::append(tail, kept);
  }
  assert_equal(tail, expected, "last request tail");
}

// A fixture's constructor_cancellation or call_cancellation: a token,
// cancelled with the reason when the spec says so.
static std::optional<AxCancellationToken> fixture_cancellation(const Value& spec) {
  if (!spec.is_object()) return std::nullopt;
  AxCancellationToken token;
  if (Core::truthy(Core::get(spec, "cancelled", false))) token.cancel(display(Core::get(spec, "reason", Value("fixture-stop"))));
  return token;
}

// Ask for turn records when the fixture pins them or the callback's error.
static std::shared_ptr<Value> fixture_turn_recorder(const Value& fixture, Value& options) {
  auto records = std::make_shared<Value>(Value::array());
  if (Core::get(fixture, "expected_turn_records").is_null() && Core::get(fixture, "turn_record_error").is_null()) return records;
  options = Core::map_merge(Value::object(), options);
  Value failure = Core::get(fixture, "turn_record_error");
  Core::set(options, "onTurnRecord", register_agent_observer([records, failure](Value record) {
    if (!failure.is_null()) throw AxError("runtime", display(failure));
    Core::append(*records, record);
  }));
  return records;
}

// The stage identity on each chat call, the turn records and, for an AxGen,
// the reply contract.
static void assert_turn_fixture(const Value& fixture, const ConformanceScriptedAI& client, const Value& records, const AxGen* gen) {
  Value expected_stage_identities = Core::get(fixture, "expected_chat_stage_identities");
  if (!expected_stage_identities.is_null()) {
    Value identities = Value::array();
    for (const auto& options : client.chat_options) {
      Value identity = Core::get(options, "stageIdentity");
      if (identity.is_null()) identity = Core::get(options, "stage_identity");
      Core::append(identities, identity);
    }
    assert_equal(identities, expected_stage_identities, "chat stage identities");
  }
  Value expected_turn_records = Core::get(fixture, "expected_turn_records");
  if (!expected_turn_records.is_null()) assert_equal(records, expected_turn_records, "turn records");
  Value expected_contract = Core::get(fixture, "expected_reply_contract");
  if (!expected_contract.is_null() && gen) assert_equal(gen->get_reply_contract(), expected_contract, "reply contract");
}

static void run_forward(Value fixture) {
  Value sig = build_signature(fixture);
  ToolBuild tool_build = build_tools(Core::get(fixture, "tools", Value::array()));
  Value options = Core::map_merge(Core::get(fixture, "options", Value::object()), Value(Object{{"functions", tool_build.values}}));
  ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()), Core::get(fixture, "features"), Core::get(fixture, "client"));
  client.script_speak(fixture);
  client.script_native_sessions(fixture);
  auto control_events = std::make_shared<FixtureControlEvents>();
  // constructor_control: the run control is a constructor default, not a
  // call option.
  std::optional<AxRunControl> constructor_control;
  if (Core::truthy(Core::get(fixture, "constructor_control", false))) constructor_control = attach_fixture_control(fixture, client, options, control_events);
  AxGen gen(sig, options);
  // constructor_cancellation: the program's token (set_cancellation).
  if (auto token = fixture_cancellation(Core::get(fixture, "constructor_cancellation"))) gen.set_cancellation(*token);
  // call_cancellation: the forward call's own token.
  std::optional<AxCancellationToken> call_token = fixture_cancellation(Core::get(fixture, "call_cancellation"));
  if (!Core::get(fixture, "examples").is_null()) gen.set_examples(Core::get(fixture, "examples"));
  if (!Core::get(fixture, "demos").is_null()) gen.set_demos(Core::get(fixture, "demos"));
  for (const auto& assertion : Core::iter(Core::get(fixture, "assertions", Value::array()))) gen.add_assert(assertion);
  // A forward does not stream, so its streaming assertions do not run.
  for (const auto& assertion : Core::iter(Core::get(fixture, "streaming_assertions", Value::array()))) gen.add_streaming_assert(assertion);
  add_fixture_transforms(gen, fixture);
  Value processor_calls = Value::array();
  for (const auto& spec : Core::iter(Core::get(fixture, "feedback_processors", Value::array()))) {
    gen.add_field_processor(display(Core::get(spec, "field")), fixture_processor(spec, processor_calls));
  }
  if (!Core::get(fixture, "stop_functions", Core::get(fixture, "stopFunctions")).is_null()) {
    gen.set_stop_functions(Core::get(fixture, "stop_functions", Core::get(fixture, "stopFunctions", Value::array())));
  }
  Value picker_index = Core::get(fixture, "result_picker_index");
  if (!picker_index.is_null()) {
    gen.set_result_picker([fixture, picker_index](const Value& samples) {
      Value expected = Core::get(fixture, "expected_picker_samples");
      if (!expected.is_null()) assert_equal(samples, expected, "result picker samples");
      return std::stoi(display(picker_index));
    });
  }
  // A fixture's formatter: {text} writes that text for every tool result,
  // and {throws} fails with that message.
  auto fixture_formatter = [](const Value& spec) -> AxFunctionResultFormatter {
    std::string text = display(Core::get(spec, "text", ""));
    Value failure = Core::get(spec, "throws");
    std::string message = failure.is_null() ? "" : display(failure);
    bool fails = !failure.is_null();
    return [text, message, fails](const Value&) -> std::string {
      if (fails) throw std::runtime_error(message);
      return text;
    };
  };
  Value formatter_spec = Core::get(fixture, "function_result_formatter");
  if (!formatter_spec.is_null()) {
    // The program's formatter.
    gen.set_function_result_formatter(fixture_formatter(formatter_spec));
  }
  Value forward_options = Core::get(fixture, "forward_options", Value::object());
  // The forward call's formatter; the handle stays alive for the call.
  std::optional<AxFunctionResultFormatterHandle> call_formatter;
  Value call_formatter_spec = Core::get(fixture, "call_function_result_formatter");
  if (!call_formatter_spec.is_null()) {
    call_formatter.emplace(fixture_formatter(call_formatter_spec));
    forward_options = Core::map_merge(Value::object(), forward_options);
    Core::set(forward_options, "functionResultFormatter", call_formatter->value());
  }
  std::optional<AxRunControl> control;
  if (Core::truthy(Core::get(fixture, "control", false))) {
    forward_options = Core::map_merge(Value::object(), forward_options);
    control = attach_fixture_control(fixture, client, forward_options, control_events);
  }
  // The process-wide formatter; the guard restores the default after the
  // forward.
  struct GlobalFormatterReset {
    bool active = false;
    ~GlobalFormatterReset() {
      if (active) set_function_result_formatter(nullptr);
    }
  } global_formatter_reset;
  Value global_formatter_spec = Core::get(fixture, "global_function_result_formatter");
  if (!global_formatter_spec.is_null()) {
    set_function_result_formatter(fixture_formatter(global_formatter_spec));
    global_formatter_reset.active = true;
  }
  auto turn_records = fixture_turn_recorder(fixture, forward_options);
  Value input = Core::get(fixture, "input", Core::get(fixture, "values", Value::object()));
  Value output = expect_maybe_error([&] { return call_token ? gen.forward(client, input, forward_options, &*call_token) : gen.forward(client, input, forward_options); }, fixture, true);
  bool expected_error = !Core::get(fixture, "expected_error_contains").is_null();
  assert_speak_requests(fixture, client);
  assert_session_log(fixture, client);
  if (!expected_error && !Core::get(fixture, "expected_processor_calls").is_null()) {
    assert_equal(processor_calls, Core::get(fixture, "expected_processor_calls"), "field processor calls");
  }
  if (!expected_error && !Core::get(fixture, "expected_output").is_null()) {
    assert_equal(output, Core::get(fixture, "expected_output"), "forward output");
  }
  if (!expected_error) assert_turn_fixture(fixture, client, *turn_records, &gen);
  assert_control_events(fixture, control_events);
  assert_request_roles(fixture, client);
  assert_last_request_tail(fixture, client);
  Value expected_count = Core::get(fixture, "expected_request_count");
  if (!expected_count.is_null() && client.requests.size() != static_cast<size_t>(std::stoul(display(expected_count)))) {
    throw AxError("fixture", "expected " + display(expected_count) + " requests, got " + std::to_string(client.requests.size()));
  }
  // An expected failure may stop before the client sends anything (e.g. the
  // expensive-model gate), so only a successful forward must reach chat().
  if (!expected_error && Core::truthy(Core::get(fixture, "expect_chat_path", true)) && client.chat_calls == 0) {
    throw AxError("fixture", "expected AxGen to use AIClient.chat()");
  }
  Value expected_request = Core::get(fixture, "expected_request");
  if (!expected_request.is_null()) {
    if (client.requests.empty()) throw AxError("fixture", "fixture expected a request but none were sent");
    assert_subset(client.requests[0], expected_request, "request");
  }
  Value expected_chat_options = Core::get(fixture, "expected_chat_options_subset");
  if (!expected_chat_options.is_null()) {
    if (client.chat_options.empty()) throw AxError("fixture", "fixture expected chat options but none were recorded");
    assert_subset(client.chat_options[0], expected_chat_options, "chat options");
  }
  Value expected_contains = Core::get(fixture, "expected_request_contains");
  if (!expected_contains.is_null()) {
    std::string request_text = stringify(Value(client.requests));
    for (const auto& item : Core::iter(expected_contains)) {
      if (request_text.find(display(item)) == std::string::npos) throw AxError("fixture", "request missing " + display(item) + ": " + request_text);
    }
  }
  Value expected_not_contains = Core::get(fixture, "expected_request_not_contains");
  if (!expected_not_contains.is_null()) {
    std::string request_text = stringify(Value(client.requests));
    for (const auto& item : Core::iter(expected_not_contains)) {
      if (request_text.find(display(item)) != std::string::npos) throw AxError("fixture", "request unexpectedly contains " + display(item) + ": " + request_text);
    }
  }
  for (const auto& check : Core::iter(Core::get(fixture, "expected_step_requests", Value::array()))) {
    size_t index = static_cast<size_t>(std::stoul(display(Core::get(check, "index", 0))));
    if (index >= client.requests.size()) throw AxError("fixture", "missing request index " + std::to_string(index));
    Value request = client.requests[index];
    Value expected_step_request = Core::get(check, "request");
    if (!expected_step_request.is_null()) assert_subset(request, expected_step_request, "request " + std::to_string(index));
    Value expected_names = Core::get(check, "function_names");
    if (!expected_names.is_null()) {
      Array names;
      for (const auto& spec : Core::iter(Core::get(request, "functions", Value::array()))) names.push_back(Core::get(spec, "name"));
      assert_equal(Value(names), expected_names, "request " + std::to_string(index) + " function names");
    }
  }
  Value expected_tool_calls = Core::get(fixture, "expected_tool_calls");
  if (!expected_tool_calls.is_null()) assert_equal(tool_build.calls, expected_tool_calls, "tool calls");
  Value expected_tool_extras = Core::get(fixture, "expected_tool_extras");
  if (!expected_tool_extras.is_null()) assert_equal(tool_build.extras, expected_tool_extras, "tool extras");
  Value expected_trace = Core::get(fixture, "expected_trace");
  if (!expected_trace.is_null()) {
    Value traces = gen.get_traces();
    Array trace_items = Core::iter(traces);
    if (trace_items.empty()) throw AxError("fixture", "expected trace but none was recorded");
    assert_subset(trace_items.back(), expected_trace, "trace");
  }
  Value expected_memory_count = Core::get(fixture, "expected_memory_history_count");
  if (!expected_memory_count.is_null() && Core::iter(gen.get_memory().history()).size() != static_cast<size_t>(std::stoul(display(expected_memory_count)))) {
    throw AxError("fixture", "expected memory history count mismatch");
  }
  if (!Core::get(fixture, "expected_memory_history_subset").is_null()) assert_list_subset(gen.get_memory().history(), Core::get(fixture, "expected_memory_history_subset"), "memory history");
  // The memory's tool results, in order: result_text is the text the model
  // got, and result holds the same text.
  for (const auto& [memory_key, entry_key] : std::vector<std::pair<std::string, std::string>>{{"expected_memory_function_results", "result_text"}, {"expected_memory_function_stored_results", "result"}}) {
    Value expected_memory = Core::get(fixture, memory_key);
    if (expected_memory.is_null()) continue;
    Value memory_values = Value::array();
    for (const auto& item : Core::iter(gen.get_memory().history())) {
      if (display(Core::get(item, "role")) != "function") continue;
      for (const auto& entry : Core::iter(Core::get(item, "results", Value::array()))) Core::append(memory_values, Core::get(entry, entry_key));
    }
    assert_equal(memory_values, expected_memory, memory_key);
  }
  if (!Core::get(fixture, "expected_chat_log_subset").is_null()) assert_list_subset(gen.get_chat_log(), Core::get(fixture, "expected_chat_log_subset"), "chat log");
  if (!Core::get(fixture, "expected_function_traces_subset").is_null()) assert_list_subset(gen.get_function_call_traces(), Core::get(fixture, "expected_function_traces_subset"), "function call traces");
  if (!Core::get(fixture, "expected_chat_prompt").is_null()) {
    if (client.requests.empty()) throw AxError("fixture", "fixture expected a request but none were sent");
    assert_equal(Core::get(client.requests[0], "chat_prompt"), Core::get(fixture, "expected_chat_prompt"), "chat prompt");
  }
  if (!Core::get(fixture, "expected_chat_prompt_contains").is_null()) {
    if (client.requests.empty()) throw AxError("fixture", "fixture expected a request but none were sent");
    std::string prompt_text = stringify(Core::get(client.requests[0], "chat_prompt"));
    for (const auto& item : Core::iter(Core::get(fixture, "expected_chat_prompt_contains"))) {
      if (prompt_text.find(display(item)) == std::string::npos) throw AxError("fixture", "chat prompt missing " + display(item) + ": " + prompt_text);
    }
  }
}

// Runs the public streaming forward with a handler that records every delta
// as a {version, index, delta} envelope; deltas sent before an expected error
// are still compared.
static void run_streaming_forward(Value fixture) {
  Value sig = build_signature(fixture);
  ToolBuild tool_build = build_tools(Core::get(fixture, "tools", Value::array()));
  Value options = Core::map_merge(Core::get(fixture, "options", Value::object()), Value(Object{{"functions", tool_build.values}}));
  ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()), Core::get(fixture, "features"), Core::get(fixture, "client"));
  client.script_speak(fixture);
  client.script_native_sessions(fixture);
  auto control_events = std::make_shared<FixtureControlEvents>();
  // constructor_control: the run control is a constructor default, not a
  // call option.
  std::optional<AxRunControl> constructor_control;
  if (Core::truthy(Core::get(fixture, "constructor_control", false))) constructor_control = attach_fixture_control(fixture, client, options, control_events);
  AxGen gen(sig, options);
  // constructor_cancellation: the program's token (set_cancellation).
  if (auto token = fixture_cancellation(Core::get(fixture, "constructor_cancellation"))) gen.set_cancellation(*token);
  // call_cancellation: the forward call's own token.
  std::optional<AxCancellationToken> call_token = fixture_cancellation(Core::get(fixture, "call_cancellation"));
  for (const auto& assertion : Core::iter(Core::get(fixture, "assertions", Value::array()))) gen.add_assert(assertion);
  for (const auto& assertion : Core::iter(Core::get(fixture, "streaming_assertions", Value::array()))) gen.add_streaming_assert(assertion);
  add_fixture_transforms(gen, fixture);
  Value processor_calls = Value::array();
  for (const auto& spec : Core::iter(Core::get(fixture, "feedback_processors", Value::array()))) {
    gen.add_field_processor(display(Core::get(spec, "field")), fixture_processor(spec, processor_calls));
  }
  for (const auto& spec : Core::iter(Core::get(fixture, "streaming_processors", Value::array()))) {
    gen.add_streaming_field_processor(display(Core::get(spec, "field")), fixture_processor(spec, processor_calls));
  }
  Value picker_index = Core::get(fixture, "result_picker_index");
  if (!picker_index.is_null()) {
    int index = std::stoi(display(picker_index));
    gen.set_result_picker([index](const Value&) { return index; });
  }
  if (!Core::get(fixture, "stop_functions").is_null()) gen.set_stop_functions(Core::get(fixture, "stop_functions", Value::array()));
  Value run_options = Core::map_merge(Value::object(), Core::get(fixture, "forward_options", Value::object()));
  std::optional<AxRunControl> control;
  if (Core::truthy(Core::get(fixture, "control", false))) control = attach_fixture_control(fixture, client, run_options, control_events);
  auto turn_records = fixture_turn_recorder(fixture, run_options);
  // stop_after_deltas: the handler stops the run after that many deltas.
  Value stop_after = Core::get(fixture, "stop_after_deltas");
  Value deltas = Value::array();
  auto record = [deltas, stop_after](const AxGenDelta& delta) mutable {
    Core::append(deltas, object({{"version", Value(static_cast<double>(delta.version))}, {"index", Value(static_cast<double>(delta.index))}, {"delta", delta.delta}}));
    return stop_after.is_null() || Core::number(Core::len(deltas)) < Core::number(stop_after);
  };
  Value expected_error = Core::get(fixture, "expected_error_contains");
  Value output;
  bool failed = false;
  try {
    output = call_token ? gen.streaming_forward(client, Core::get(fixture, "input", Value::object()), run_options, record, &*call_token) : gen.streaming_forward(client, Core::get(fixture, "input", Value::object()), run_options, record);
  } catch (const std::exception& error) {
    if (const auto* ax = dynamic_cast<const AxError*>(&error); ax && ax->category == "fixture") throw;
    if (expected_error.is_null() || std::string(error.what()).find(display(expected_error)) == std::string::npos) throw;
    assert_error_cause(fixture, error);
    assert_equal(deltas, Core::get(fixture, "expected_deltas", Value::array()), "streaming deltas before the error");
    failed = true;
  }
  if (!failed) {
    if (!expected_error.is_null()) throw AxError("fixture", "expected streaming forward to fail");
    assert_equal(deltas, Core::get(fixture, "expected_deltas", Value::array()), "streaming deltas");
    if (stop_after.is_null()) assert_equal(output, Core::get(fixture, "expected_output"), "streaming output");
    assert_turn_fixture(fixture, client, *turn_records, &gen);
  }
  assert_control_events(fixture, control_events);
  assert_session_log(fixture, client);
  assert_request_roles(fixture, client);
  assert_last_request_tail(fixture, client);
  Value expected_count = Core::get(fixture, "expected_request_count");
  if (!expected_count.is_null() && client.requests.size() != static_cast<size_t>(std::stoul(display(expected_count)))) {
    throw AxError("fixture", "expected " + display(expected_count) + " requests, got " + std::to_string(client.requests.size()));
  }
  assert_speak_requests(fixture, client);
  Value expected_tool_calls = Core::get(fixture, "expected_tool_calls");
  if (!expected_tool_calls.is_null()) assert_equal(tool_build.calls, expected_tool_calls, "tool calls");
  Value expected_tool_extras = Core::get(fixture, "expected_tool_extras");
  if (!expected_tool_extras.is_null()) assert_equal(tool_build.extras, expected_tool_extras, "tool extras");
  Value expected_processor_calls = Core::get(fixture, "expected_processor_calls");
  if (!expected_processor_calls.is_null()) assert_equal(processor_calls, expected_processor_calls, "field processor calls");
  Value expected_contains = Core::get(fixture, "expected_request_contains");
  if (!expected_contains.is_null()) {
    std::string request_text = stringify(Value(client.requests));
    for (const auto& item : Core::iter(expected_contains)) {
      if (request_text.find(display(item)) == std::string::npos) throw AxError("fixture", "request missing " + display(item) + ": " + request_text);
    }
  }
  if (!Core::get(fixture, "expected_chat_prompt").is_null()) {
    if (client.requests.empty()) throw AxError("fixture", "fixture expected a request but none were sent");
    assert_equal(Core::get(client.requests[0], "chat_prompt"), Core::get(fixture, "expected_chat_prompt"), "chat prompt");
  }
}

// Several forward / streaming_forward calls on one AxGen with one in-memory
// cache: each call's output, deltas and requests, and every cache read and
// write. cache_in puts the cache on each call (the default), on the AxGen
// (its setter) or process-wide.
// A cache sequence's in-memory cache: it counts reads and records the values it
// stores. Reads and writes fail with the fixture's cache_read_error and
// cache_write_error, and a failed write stores nothing.
struct FixtureCache {
  std::map<std::string, Value> store;
  std::size_t reads = 0;
  Value writes = Value::array();
};

static AxCachingFunction fixture_caching_function(Value fixture, std::shared_ptr<FixtureCache> cache) {
  Value read_error = Core::get(fixture, "cache_read_error");
  Value write_error = Core::get(fixture, "cache_write_error");
  return [cache, read_error, write_error](const std::string& key, const Value* value) -> std::optional<Value> {
    if (value != nullptr) {
      if (Core::truthy(write_error)) throw std::runtime_error(display(write_error));
      Core::append(cache->writes, parse_json(stringify(*value)));
      cache->store[key] = parse_json(stringify(*value));
      return std::nullopt;
    }
    ++cache->reads;
    if (Core::truthy(read_error)) throw std::runtime_error(display(read_error));
    auto hit = cache->store.find(key);
    if (hit == cache->store.end()) return std::nullopt;
    return parse_json(stringify(hit->second));
  };
}

// No other fixture sets a process-wide caching function, so clearing it
// restores it, however the sequence ends.
struct FixtureGlobalCache {
  explicit FixtureGlobalCache(AxCachingFunction global) { set_caching_function(std::move(global)); }
  ~FixtureGlobalCache() { set_caching_function({}); }
  FixtureGlobalCache(const FixtureGlobalCache&) = delete;
  FixtureGlobalCache& operator=(const FixtureGlobalCache&) = delete;
};

// Each call's output, deltas (null for a forward), request count and error
// (the first line, or null).
struct CacheSequenceCalls {
  Value outputs = Value::array();
  Value deltas = Value::array();
  Value requests = Value::array();
  Value errors = Value::array();
  bool failed = false;
};

static void assert_cache_sequence(Value fixture, const std::string& label, const CacheSequenceCalls& calls, std::size_t request_count, const FixtureCache& cache) {
  if (calls.failed || as_object(fixture).count("expected_errors") > 0) assert_equal(calls.errors, Core::get(fixture, "expected_errors"), label + " errors");
  assert_equal(calls.outputs, Core::get(fixture, "expected_outputs"), label + " outputs");
  assert_equal(calls.deltas, Core::get(fixture, "expected_deltas"), label + " deltas");
  assert_equal(calls.requests, Core::get(fixture, "expected_requests"), label + " requests per call");
  if (static_cast<double>(request_count) != Core::number(Core::get(fixture, "expected_request_count"))) {
    throw AxError("fixture", "expected " + display(Core::get(fixture, "expected_request_count")) + " requests, got " + std::to_string(request_count));
  }
  if (static_cast<double>(cache.reads) != Core::number(Core::get(fixture, "expected_cache_gets"))) {
    throw AxError("fixture", "expected " + display(Core::get(fixture, "expected_cache_gets")) + " cache reads, got " + std::to_string(cache.reads));
  }
  assert_equal(cache.writes, Core::get(fixture, "expected_cache_sets"), label + " writes");
}

static std::string first_line(const std::exception& error) {
  std::string message = error.what();
  return message.substr(0, message.find('\n'));
}

// A cache sequence call's input. With reverse_input_keys its keys are
// inserted in reverse order: Values keep insertion order, and fixture JSON
// sorts its keys.
static Value fixture_call_input(const Value& call) {
  Value input = Core::get(call, "input", Value::object());
  if (!Core::truthy(Core::get(call, "reverse_input_keys", false))) return input;
  Array keys = Core::iter(input);
  Value reversed = Value::object();
  for (auto key = keys.rbegin(); key != keys.rend(); ++key) Core::set(reversed, *key, Core::get(input, *key));
  return reversed;
}

static void run_cache_sequence(Value fixture) {
  auto cache = std::make_shared<FixtureCache>();
  AxCachingFunction fn = fixture_caching_function(fixture, cache);
  std::string cache_in = Core::truthy(Core::get(fixture, "cache_in")) ? display(Core::get(fixture, "cache_in")) : "call";
  Value options = Core::map_merge(Value::object(), Core::get(fixture, "options", Value::object()));
  // constructor_control: a run control in the constructor's options, which
  // skips the cache as a call's does.
  std::optional<AxRunControl> constructor_control;
  if (Core::truthy(Core::get(fixture, "constructor_control", false))) {
    constructor_control = run_control();
    Core::set(options, "control", constructor_control->value());
  }
  AxGen gen(build_signature(fixture), options);
  if (cache_in == "constructor") gen.set_caching_function(fn);
  Value picker_index = Core::get(fixture, "result_picker_index");
  if (!picker_index.is_null()) {
    int index = std::stoi(display(picker_index));
    gen.set_result_picker([index](const Value&) { return index; });
  }
  ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()), Core::get(fixture, "features"));
  client.script_speak(fixture);
  AxCachingFunctionHandle call_cache = caching_function(fn);
  std::optional<FixtureGlobalCache> global;
  if (cache_in == "global") global.emplace(fn);
  CacheSequenceCalls calls;
  for (const auto& call : Core::iter(Core::get(fixture, "calls", Value::array()))) {
    std::size_t before = client.requests.size();
    Value call_options = Core::map_merge(Value::object(), Core::get(call, "forward_options", Value::object()));
    if (cache_in == "call") Core::set(call_options, "caching_function", call_cache.value());
    std::optional<AxRunControl> control;
    if (Core::truthy(Core::get(call, "control", false))) {
      control = run_control();
      Core::set(call_options, "control", control->value());
    }
    Value input = fixture_call_input(call);
    Value error;
    if (display(Core::get(call, "kind")) == "streaming_forward") {
      Value deltas = Value::array();
      Core::append(calls.outputs, gen.streaming_forward(client, input, call_options, [deltas](const AxGenDelta& delta) mutable {
        Core::append(deltas, object({{"version", Value(static_cast<double>(delta.version))}, {"index", Value(static_cast<double>(delta.index))}, {"delta", delta.delta}}));
        return true;
      }));
      Core::append(calls.deltas, deltas);
    } else {
      try {
        Core::append(calls.outputs, gen.forward(client, input, call_options));
      } catch (const std::exception& e) {
        if (const auto* ax = dynamic_cast<const AxError*>(&e); ax && ax->category == "fixture") throw;
        error = Value(first_line(e));
        calls.failed = true;
        Core::append(calls.outputs, Value());
      }
      Core::append(calls.deltas, Value());
    }
    Core::append(calls.errors, error);
    Core::append(calls.requests, Value(static_cast<double>(client.requests.size() - before)));
  }
  global.reset();
  assert_cache_sequence(fixture, "cache sequence", calls, client.requests.size(), *cache);
  assert_speak_requests(fixture, client);
}

static void run_stream(Value fixture) {
  if (!Core::get(fixture,"text_signature").is_null()) {
    auto fields=Core::get(Core::parse_signature(display(Core::get(fixture,"text_signature"))),"output_fields");
    std::string content;
    for(auto chunk:Core::iter(Core::get(fixture,"stream_events"))) {
      content+=display(chunk); Core::_parse_text_output_fields_impl(content,fields,false);
    }
    auto output=Core::_parse_text_output_fields_impl(content,fields,true);
    Core::validate_output(fields,output);
    assert_equal(output,Core::get(fixture,"expected_text_output"),"text streaming extraction");
  }

  Value structured_states = Core::get(fixture, "structured_states", Value::array());
  if (!Core::iter(structured_states).empty()) {
    for (const auto& route_case : Core::iter(Core::get(fixture, "route_cases", Value::array()))) {
      assert_equal(
          Core::stream_extraction_route(Core::get(route_case, "has_complex_fields", false)),
          Core::get(route_case, "expected"),
          "stream extraction route");
    }
    Value previous = Value::object();
    Value emitted_items = Value::array();
    std::string tracked_field = display(Core::get(fixture, "tracked_array_field", ""));
    for (const auto& state : Core::iter(structured_states)) {
      Value result = Core::stream_structured_delta(
          Core::get(fixture, "field_specs", Value::array()),
          Core::get(state, "parsed_values", Value::object()),
          previous,
          Core::get(state, "partial_array_incomplete", false));
      Value delta = Core::get(result, "delta", Value::object());
      Value full_values = Core::get(result, "full_values", Value::object());
      assert_equal(delta, Core::get(state, "expected_delta"), "structured delta");
      assert_equal(full_values, Core::get(state, "expected_full_values"), "structured full values");
      if (!tracked_field.empty()) {
        for (const auto& item : Core::iter(Core::get(delta, tracked_field, Value::array()))) {
          Core::append(emitted_items, item);
        }
      }
      for (const auto& entry : as_object(full_values)) Core::set(previous, entry.first, entry.second);
    }
    assert_equal(previous, Core::get(fixture, "expected_final_values"), "structured final values");
    assert_equal(emitted_items, Core::get(fixture, "expected_emitted_items", Value::array()), "structured emitted items");
  }
  Value chunks = Value::array();
  try {
    for (const auto& event : Core::iter(Core::get(fixture, "stream_events", Value::array()))) {
      Core::append(chunks, event);
      Value content = Core::fold_stream(chunks);
      for (const auto& raw : Core::iter(Core::get(fixture, "streaming_assertions", Value::array()))) {
        Value needle = Core::get(raw, "not_contains", Core::get(raw, "notContains"));
        if (needle.is_null()) continue;
        if (display(content).find(display(needle)) != std::string::npos) {
          throw AxError("runtime", display(Core::get(raw, "message", "streaming assertion failed")));
        }
      }
    }
  } catch (const std::exception& e) {
    std::string expected = display(Core::get(fixture, "expected_error_contains", ""));
    if (!expected.empty() && std::string(e.what()).find(expected) != std::string::npos) return;
    throw;
  }
  if (!Core::get(fixture, "expected_error_contains").is_null()) throw AxError("fixture", "expected stream assertion to fail");
  assert_equal(Core::fold_stream(chunks), Core::get(fixture, "expected_folded", ""), "stream");
}

static Value optimize_component_ids(Value components) {
  Value ids = Value::array();
  for (const auto& component : Core::iter(components)) Core::append(ids, Core::get(component, "id"));
  return ids;
}

// Same count; per notification, name/id equal when given and value containing
// every value_contains string.
static void assert_notifications(const Array& actual, Value expected) {
  Array expected_items = as_array(expected);
  if (actual.size() != expected_items.size()) {
    throw AxError("fixture", "expected " + std::to_string(expected_items.size()) + " notifications, got " + std::to_string(actual.size()) + ": " + stringify(Value(actual)));
  }
  for (size_t index = 0; index < actual.size(); ++index) {
    const Value& spec = expected_items[index];
    for (const std::string key : {"name", "id"}) {
      if (Core::truthy(Core::map_contains(spec, key)) && !equal(Core::get(actual[index], key), Core::get(spec, key))) {
        throw AxError("fixture", "notification " + std::to_string(index) + " " + key + ": expected " + stringify(Core::get(spec, key)) + ", got " + stringify(Core::get(actual[index], key)));
      }
    }
    std::string value = display(Core::get(actual[index], "value", Value("")));
    for (const auto& needle : Core::iter(Core::get(spec, "value_contains", Value::array()))) {
      if (value.find(display(needle)) == std::string::npos) {
        throw AxError("fixture", "notification " + std::to_string(index) + " value missing " + display(needle) + ": " + value);
      }
    }
  }
}

static AxFlow build_flow(Value fixture, std::vector<std::unique_ptr<AxGen>>& programs, std::vector<std::unique_ptr<AxFlow>>& flows, std::vector<std::unique_ptr<AxAgent>>& agents);
static Value verification_instruments_summary();

// playbook().evolve through the real reflector and curator programs: scripted
// student and teacher clients answer in call order (a string item is
// {"content": item}).
static void run_playbook_evolve(Value fixture) {
  auto scripted = [](Value items) {
    Array script;
    for (const auto& item : Core::iter(items)) script.push_back(item.is_object() ? item : object({{"content", item}}));
    return Value(script);
  };
  ConformanceScriptedAI student(scripted(Core::get(fixture, "responses", Value::array())));
  ConformanceScriptedAI teacher(scripted(Core::get(fixture, "teacher_responses", Value::array())));
  auto scores = std::make_shared<Array>(as_array(Core::get(fixture, "metric_scores", Value::array())));
  AxPlaybook::MetricFn metric = [scores](const Value&) -> Value {
    if (scores->empty()) return Value(0);
    Value score = scores->front();
    scores->erase(scores->begin());
    return score;
  };
  Value options = Core::map_merge(Value::object(), Core::get(fixture, "playbook_options", Value::object()));
  Core::set(options, "now", Core::get(fixture, "now", Value("1970-01-01T00:00:00.000Z")));
  AxGen program = ax(display(Core::get(fixture, "signature", Value("question:string -> answer:string"))));
  AxPlaybook book = playbook(program, student, options, &teacher);
  Value result = book.evolve(as_array(Core::get(fixture, "examples", Value::array())), metric);
  if (!Core::get(fixture, "expected_playbook").is_null()) assert_equal(Core::get(result, "playbook"), Core::get(fixture, "expected_playbook"), "playbook evolve playbook");
  Value expected_prompts = Core::get(fixture, "expected_teacher_system_prompts");
  if (!expected_prompts.is_null()) {
    // Each teacher request's system prompt, in call order, byte for byte.
    Array prompts;
    for (const auto& request : teacher.requests) {
      for (const auto& message : Core::iter(Core::get(request, "chat_prompt", Value::array()))) {
        if (display(Core::get(message, "role")) == "system") prompts.push_back(Core::get(message, "content"));
      }
    }
    assert_equal(Value(prompts), expected_prompts, "teacher system prompts");
  }
  Value expected_contains = Core::get(fixture, "expected_teacher_request_contains");
  if (expected_contains.is_null()) return;
  // The plain text of every teacher request message, as the model reads it.
  std::vector<std::string> contents;
  for (const auto& request : teacher.requests) {
    for (const auto& message : Core::iter(Core::get(request, "chat_prompt", Value::array()))) {
      Value content = Core::get(message, "content");
      if (content.is_string()) contents.push_back(display(content));
    }
  }
  std::string text;
  for (size_t i = 0; i < contents.size(); ++i) text += (i ? "\n" : "") + contents[i];
  for (const auto& item : Core::iter(expected_contains)) {
    if (text.find(display(item)) == std::string::npos) throw AxError("fixture", "teacher requests missing " + stringify(item));
  }
}

static void run_optimize(Value fixture) {
  std::string program_kind = display(Core::get(fixture, "program", "agent"));
  Value options = Core::get(fixture, "options", Value::object());
  ToolBuild tool_build = build_tools(Core::get(fixture, "tools", Value::array()));
  if (!as_array(tool_build.values).empty()) Core::set(options, "functions", tool_build.values);
  std::string op = display(Core::get(fixture, "operation", "components"));
  try {
    if (op == "verification") {
      assert_equal(verification_instruments_summary(), Core::get(fixture, "expected_output"), "verification instruments");
      return;
    }
    if (op == "dataset") {
      Value normalized = Core::_normalize_optimization_dataset(Core::get(fixture, "dataset", Value::array()));
      assert_equal(normalized, Core::get(fixture, "expected_dataset"), "normalized dataset");
      return;
    }
    if (op == "playbook-empty") {
      Value playbook = Core::_ace_empty_playbook(Core::get(fixture, "description"), Core::get(fixture, "now", Value("")));
      assert_equal(playbook, Core::get(fixture, "expected_playbook"), "ace empty playbook");
      return;
    }
    if (op == "playbook-render") {
      Value rendered = Core::_ace_render_playbook(Core::get(fixture, "playbook", Value::object()));
      assert_equal(rendered, Core::get(fixture, "expected_render"), "ace rendered playbook");
      return;
    }
    if (op == "playbook-stats") {
      Value playbook = Core::_ace_recompute_playbook_stats(Core::get(fixture, "playbook", Value::object()));
      assert_equal(playbook, Core::get(fixture, "expected_playbook"), "ace recomputed stats");
      return;
    }
    if (op == "playbook-dedupe") {
      Value playbook = Core::_ace_dedupe_playbook(Core::get(fixture, "playbook", Value::object()));
      assert_equal(playbook, Core::get(fixture, "expected_playbook"), "ace deduped playbook");
      return;
    }
    if (op == "playbook-feedback") {
      Value playbook = Core::_ace_update_bullet_feedback(Core::get(fixture, "playbook", Value::object()), Core::get(fixture, "bullet_id", Value("")), Core::get(fixture, "tag", Value("")), Core::get(fixture, "now", Value("")));
      assert_equal(playbook, Core::get(fixture, "expected_playbook"), "ace bullet feedback");
      return;
    }
    if (op == "playbook-apply-ops") {
      Value result = Core::_ace_apply_curator_operations(Core::get(fixture, "playbook", Value::object()), Core::get(fixture, "operations", Value::array()), Core::get(fixture, "apply_options", Value::object()), Core::get(fixture, "now", Value("")));
      assert_equal(result, Core::get(fixture, "expected_result"), "ace applied operations");
      return;
    }
    if (op == "ace-compile" || op == "ace-online-update") {
      auto reflections = std::make_shared<Array>(as_array(Core::get(fixture, "reflection_responses", Value::array())));
      auto curators = std::make_shared<Array>(as_array(Core::get(fixture, "curator_responses", Value::array())));
      auto predictions = std::make_shared<Array>(as_array(Core::get(fixture, "generator_predictions", Value::array())));
      auto scores = std::make_shared<Array>(as_array(Core::get(fixture, "metric_scores", Value::array())));
      auto ri = std::make_shared<size_t>(0);
      auto ci = std::make_shared<size_t>(0);
      auto gi = std::make_shared<size_t>(0);
      auto si = std::make_shared<size_t>(0);
      AxACE::AceCallable reflector = [reflections, ri](const Value&) -> Value {
        if (*ri >= reflections->size()) return Value();
        return (*reflections)[(*ri)++];
      };
      AxACE::AceCallable curator = [curators, ci](const Value&) -> Value {
        if (*ci >= curators->size()) return Value();
        return (*curators)[(*ci)++];
      };
      AxACE::AceCallable generator = [predictions, gi](const Value&) -> Value {
        if (*gi >= predictions->size()) return Value::object();
        return (*predictions)[(*gi)++];
      };
      AxACE::AceCallable metric = [scores, si](const Value&) -> Value {
        if (*si >= scores->size()) return Value(0);
        return (*scores)[(*si)++];
      };
      Value ace_options = Core::get(fixture, "ace_options", Value::object());
      Core::set(ace_options, "now", Core::get(fixture, "now", Value("1970-01-01T00:00:00.000Z")));
      if (!Core::get(fixture, "initial_playbook").is_null()) Core::set(ace_options, "initialPlaybook", Core::get(fixture, "initial_playbook"));
      AxACE ace(ace_options);
      ace.set_callables(reflector, curator, generator);
      if (op == "ace-compile") {
        Array examples = as_array(Core::get(fixture, "examples", Value::array()));
        Value result = ace.compile(examples, metric, Value::object());
        if (!Core::get(fixture, "expected_playbook").is_null()) assert_equal(ace.get_playbook(), Core::get(fixture, "expected_playbook"), "ace compile playbook");
        if (!Core::get(fixture, "expected_artifact").is_null()) assert_equal(ace.get_artifact(), Core::get(fixture, "expected_artifact"), "ace compile artifact");
        if (!Core::get(fixture, "expected_artifact_subset").is_null()) assert_subset(ace.get_artifact(), Core::get(fixture, "expected_artifact_subset"), "ace compile artifact");
        if (!Core::get(fixture, "expected_result_subset").is_null()) assert_subset(result, Core::get(fixture, "expected_result_subset"), "ace compile result");
        return;
      }
      Value update_args = Core::get(fixture, "update", Value::object());
      if (Core::get(update_args, "prediction").is_null()) Core::set(update_args, "prediction", generator(Core::get(update_args, "example")));
      Value curator_result = ace.apply_online_update(update_args);
      if (!Core::get(fixture, "expected_playbook").is_null()) assert_equal(ace.get_playbook(), Core::get(fixture, "expected_playbook"), "ace online playbook");
      if (!Core::get(fixture, "expected_artifact").is_null()) assert_equal(ace.get_artifact(), Core::get(fixture, "expected_artifact"), "ace online artifact");
      if (!Core::get(fixture, "expected_artifact_subset").is_null()) assert_subset(ace.get_artifact(), Core::get(fixture, "expected_artifact_subset"), "ace online artifact");
      if (!Core::get(fixture, "expected_curator").is_null()) assert_equal(curator_result, Core::get(fixture, "expected_curator"), "ace online curator");
      return;
    }
    if (op == "playbook-evolve") {
      run_playbook_evolve(fixture);
      return;
    }
    if (op == "score") {
      Value scores = Core::_normalize_optimization_metric_scores(Core::get(fixture, "metric_score"));
      Value scalar = Core::_scalarize_optimization_scores(scores, Core::get(fixture, "score_options", Value::object()));
      Value adjusted = Core::_adjust_optimization_score_for_actions(scalar, Core::get(fixture, "task", Value::object()), Core::get(fixture, "prediction", object({{"functionCalls", Value::array()}})));
      if (!Core::get(fixture, "expected_scores").is_null()) assert_equal(scores, Core::get(fixture, "expected_scores"), "metric scores");
      if (!Core::get(fixture, "expected_scalar").is_null()) assert_equal(adjusted, Core::get(fixture, "expected_scalar"), "metric scalar");
      if (!Core::get(fixture, "quality").is_null()) assert_equal(Core::_map_optimization_judge_quality_to_score(Core::get(fixture, "quality")), Core::get(fixture, "expected_quality_score"), "judge quality score");
      return;
    }
    if (op == "judge_payload") {
      Value payload = Core::_build_optimization_judge_payload(Core::get(fixture, "task", Value::object()), Core::get(fixture, "prediction", Value::object()), Core::get(fixture, "criteria", Value("")));
      if (!Core::get(fixture, "expected_judge_payload_subset").is_null()) assert_subset(payload, Core::get(fixture, "expected_judge_payload_subset"), "judge payload");
      return;
    }
    if (op == "evidence") {
      Value evidence = Core::_build_optimizer_evidence_batch(Core::get(fixture, "eval_result", Value::object()), Core::get(fixture, "components", Value::array()));
      if (!Core::get(fixture, "expected_evidence_subset").is_null()) assert_subset(evidence, Core::get(fixture, "expected_evidence_subset"), "optimizer evidence");
      return;
    }
    if (op == "gepa") {
      Value components = Core::get(fixture, "components", Value::array());
      Value request = object({
          {"contractVersion", "axir-optimize-v1"},
          {"programId", program_kind},
          {"programKind", program_kind},
          {"components", components},
          {"targetComponents", components},
          {"dataset", Core::_normalize_optimization_dataset(Core::get(fixture, "dataset", Value::array()))},
          {"options", Core::get(fixture, "optimize_options", Value::object())},
          {"evidence", object({{"source", "fixture"}})},
      });
      std::unique_ptr<ConformanceScriptedAI> reflection;
      AIClient* reflection_ptr = nullptr;
      if (!Core::get(fixture, "reflection_responses").is_null()) {
        reflection = std::make_unique<ConformanceScriptedAI>(Core::get(fixture, "reflection_responses", Value::array()), Value(), Core::get(fixture, "reflection_client"));
        reflection_ptr = reflection.get();
      }
      Value gepa_options = Core::map_merge(Value::object(), Core::get(fixture, "gepa_options", Value::object()));
      auto notifications = std::make_shared<Array>();
      bool expect_notifications = !Core::get(fixture, "expected_notifications").is_null();
      if (expect_notifications) {
        Core::set(gepa_options, "logger", register_agent_observer([notifications](Value notification) { notifications->push_back(notification); }));
      }
      AxGEPA engine(reflection_ptr, gepa_options);
      ScriptedGEPAEvaluator evaluator(fixture);
      Value artifact = engine.optimize(request, &evaluator);
      if (!Core::get(fixture, "expected_artifact_subset").is_null()) assert_subset(artifact, Core::get(fixture, "expected_artifact_subset"), "GEPA artifact");
      if (!Core::get(fixture, "expected_gepa_phases").is_null()) {
        Value phases = Value::array();
        for (const auto& evaluation : evaluator.evaluations) Core::append(phases, Core::get(evaluation, "phase"));
        assert_equal(phases, Core::get(fixture, "expected_gepa_phases"), "GEPA evaluation phases");
      }
      if (!Core::get(fixture, "expected_gepa_evaluations_subset").is_null()) assert_list_subset(Value(evaluator.evaluations), Core::get(fixture, "expected_gepa_evaluations_subset"), "GEPA evaluations");
      Value expected_reflection_requests = Core::get(fixture, "expected_reflection_request_count");
      if (!expected_reflection_requests.is_null()) {
        size_t actual_requests = reflection ? reflection->requests.size() : 0;
        if (actual_requests != static_cast<size_t>(std::stoul(display(expected_reflection_requests)))) {
          throw AxError("fixture", "expected " + display(expected_reflection_requests) + " reflection requests, got " + std::to_string(actual_requests));
        }
      }
      if (expect_notifications) assert_notifications(*notifications, Core::get(fixture, "expected_notifications"));
      return;
    }
    if (op == "bootstrap") {
      Value components = Core::get(fixture, "components", Value::array());
      Value request = object({
          {"contractVersion", "axir-optimize-v1"},
          {"programId", program_kind},
          {"programKind", program_kind},
          {"components", components},
          {"targetComponents", components},
          {"dataset", Core::_normalize_optimization_dataset(Core::get(fixture, "dataset", Value::array()))},
          {"options", Core::get(fixture, "optimize_options", Value::object())},
          {"evidence", object({{"source", "fixture"}})},
      });
      AxBootstrapFewShot engine(Core::get(fixture, "optimize_options", Value::object()));
      ScriptedGEPAEvaluator evaluator(fixture);
      Value artifact = engine.optimize(request, &evaluator);
      if (!Core::get(fixture, "expected_artifact_subset").is_null()) assert_subset(artifact, Core::get(fixture, "expected_artifact_subset"), "BootstrapFewShot artifact");
      if (!Core::get(fixture, "expected_demo_count").is_null()) {
        size_t actual_demos = Core::iter(Core::get(artifact, "demos", Value::array())).size();
        size_t expected_demos = static_cast<size_t>(std::stoul(display(Core::get(fixture, "expected_demo_count"))));
        if (actual_demos != expected_demos) throw AxError("fixture", "unexpected demo count for " + display(Core::get(fixture, "name", "fixture")) + ": got " + std::to_string(actual_demos) + ", expected " + std::to_string(expected_demos));
      }
      if (!Core::get(fixture, "expected_gepa_evaluations_subset").is_null()) assert_list_subset(Value(evaluator.evaluations), Core::get(fixture, "expected_gepa_evaluations_subset"), "BootstrapFewShot evaluations");
      if (!Core::get(fixture, "expected_evaluate_options_subset").is_null()) assert_list_subset(Value(evaluator.evaluate_options), Core::get(fixture, "expected_evaluate_options_subset"), "BootstrapFewShot evaluate options");
      return;
    }
    if (program_kind == "axgen") {
      AxGen gen(build_signature(fixture), options);
      if (op == "components") {
        Value components = gen.get_optimizable_components();
        if (!Core::get(fixture, "expected_components_subset").is_null()) assert_list_subset(components, Core::get(fixture, "expected_components_subset"), "optimizable components");
        if (!Core::get(fixture, "expected_component_ids").is_null()) assert_equal(optimize_component_ids(components), Core::get(fixture, "expected_component_ids"), "component ids");
        return;
      }
      if (op == "apply") {
        Value before = gen.get_optimizable_components();
        Value artifact = Core::_optimized_artifact("fixture", "1", Core::get(fixture, "component_map", Value::object()), Core::get(fixture, "metadata", object({{"source", "fixture"}})));
        Value validated = Core::_validate_optimized_artifact(artifact, before);
        Value payload = Core::truthy(Core::get(fixture, "serialized_artifact", false)) ? Core::_serialize_optimized_artifact(validated) : validated;
        gen.apply_optimization(payload);
        Value after = gen.get_optimizable_components();
        if (!Core::get(fixture, "expected_components_subset").is_null()) assert_list_subset(after, Core::get(fixture, "expected_components_subset"), "optimized components");
        if (!Core::get(fixture, "expected_changed_components").is_null()) assert_equal(Core::_optimization_changed_components(before, Core::get(fixture, "component_map", Value::object())), Core::get(fixture, "expected_changed_components"), "changed components");
        return;
      }
      if (op == "evaluate") {
        ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()));
        Value result = gen.evaluate_optimization(client, Core::get(fixture, "dataset", Value::array()), Core::get(fixture, "candidate_map", Value::object()), Core::get(fixture, "eval_options", Value::object()));
        if (!Core::get(fixture, "expected_evaluation_subset").is_null()) assert_subset(result, Core::get(fixture, "expected_evaluation_subset"), "optimization evaluation");
        if (!Core::get(fixture, "expected_evaluation_rows_subset").is_null()) assert_list_subset(Core::get(result, "rows", Value::array()), Core::get(fixture, "expected_evaluation_rows_subset"), "optimization evaluation rows");
        if (!Core::get(fixture, "expected_components_subset_after").is_null()) assert_list_subset(gen.get_optimizable_components(), Core::get(fixture, "expected_components_subset_after"), "post-eval components");
        return;
      }
      if (op == "engine") {
        ScriptedOptimizerEngine engine(Core::get(fixture, "engine_response", Value::object()));
        Value artifact;
        if (Core::truthy(Core::get(fixture, "engine_uses_evaluator", false))) {
          ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()));
          artifact = gen.optimize_with(engine, client, Core::get(fixture, "dataset", Value::array()), Core::get(fixture, "optimize_options", Value::object()));
        } else {
          artifact = gen.optimize_with(engine, Core::get(fixture, "dataset", Value::array()), Core::get(fixture, "optimize_options", Value::object()));
        }
        if (!Core::get(fixture, "expected_engine_request_subset").is_null()) {
          if (engine.requests.empty()) throw AxError("fixture", "optimizer engine was not called");
          assert_subset(engine.requests[0], Core::get(fixture, "expected_engine_request_subset"), "optimizer engine request");
        }
        if (!Core::get(fixture, "expected_engine_evaluations_subset").is_null()) assert_list_subset(Value(engine.evaluations), Core::get(fixture, "expected_engine_evaluations_subset"), "optimizer engine evaluations");
        if (!Core::get(fixture, "expected_engine_transcripts_subset").is_null()) assert_list_subset(Value(engine.transcripts), Core::get(fixture, "expected_engine_transcripts_subset"), "optimizer engine transcripts");
        if (!Core::get(fixture, "expected_artifact_subset").is_null()) assert_subset(artifact, Core::get(fixture, "expected_artifact_subset"), "optimizer artifact");
        if (!Core::get(fixture, "expected_components_subset").is_null()) assert_list_subset(gen.get_optimizable_components(), Core::get(fixture, "expected_components_subset"), "optimized components");
        return;
      }
      if (op == "helper") {
        ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()));
        Value artifact = optimize(gen, client, Core::get(fixture, "dataset", Value::array()), Core::get(fixture, "optimize_options", Value::object()), &client);
        if (!Core::get(fixture, "expected_artifact_subset").is_null()) assert_subset(artifact, Core::get(fixture, "expected_artifact_subset"), "optimize helper artifact");
        if (!Core::get(fixture, "expected_demo_count").is_null()) {
          size_t actual_demos = Core::iter(Core::get(artifact, "demos", Value::array())).size();
          size_t expected_demos = static_cast<size_t>(std::stoul(display(Core::get(fixture, "expected_demo_count"))));
          if (actual_demos != expected_demos) throw AxError("fixture", "unexpected demo count for " + display(Core::get(fixture, "name", "fixture")) + ": got " + std::to_string(actual_demos) + ", expected " + std::to_string(expected_demos));
        }
        if (!Core::get(fixture, "expected_components_subset").is_null()) assert_list_subset(gen.get_optimizable_components(), Core::get(fixture, "expected_components_subset"), "post-helper components");
        return;
      }
    }
    if (program_kind == "flow") {
      std::vector<std::unique_ptr<AxGen>> programs;
      std::vector<std::unique_ptr<AxFlow>> flows;
      std::vector<std::unique_ptr<AxAgent>> agents;
      AxFlow fl = build_flow(fixture, programs, flows, agents);
      if (op == "components") {
        Value components = fl.get_optimizable_components();
        if (!Core::get(fixture, "expected_components_subset").is_null()) assert_list_subset(components, Core::get(fixture, "expected_components_subset"), "optimizable components");
        if (!Core::get(fixture, "expected_component_ids").is_null()) assert_equal(optimize_component_ids(components), Core::get(fixture, "expected_component_ids"), "component ids");
        return;
      }
      if (op == "filter") {
        Value filtered = Core::_filter_optimization_components(fl.get_optimizable_components(), Core::get(fixture, "target", "all"));
        assert_equal(optimize_component_ids(filtered), Core::get(fixture, "expected_component_ids", Value::array()), "filtered component ids");
        return;
      }
      if (op == "apply") {
        Value before = fl.get_optimizable_components();
        Value artifact = Core::_optimized_artifact("fixture", "1", Core::get(fixture, "component_map", Value::object()), Core::get(fixture, "metadata", object({{"source", "fixture"}})));
        Value validated = Core::_validate_optimized_artifact(artifact, before);
        Value payload = Core::truthy(Core::get(fixture, "serialized_artifact", false)) ? Core::_serialize_optimized_artifact(validated) : validated;
        fl.apply_optimization(payload);
        Value after = fl.get_optimizable_components();
        if (!Core::get(fixture, "expected_components_subset").is_null()) assert_list_subset(after, Core::get(fixture, "expected_components_subset"), "optimized components");
        if (!Core::get(fixture, "expected_changed_components").is_null()) assert_equal(Core::_optimization_changed_components(before, Core::get(fixture, "component_map", Value::object())), Core::get(fixture, "expected_changed_components"), "changed components");
        return;
      }
      if (op == "evaluate") {
        ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()));
        Value result = fl.evaluate_optimization(client, Core::get(fixture, "dataset", Value::array()), Core::get(fixture, "candidate_map", Value::object()), Core::get(fixture, "eval_options", Value::object()));
        if (!Core::get(fixture, "expected_evaluation_subset").is_null()) assert_subset(result, Core::get(fixture, "expected_evaluation_subset"), "optimization evaluation");
        if (!Core::get(fixture, "expected_evaluation_rows_subset").is_null()) assert_list_subset(Core::get(result, "rows", Value::array()), Core::get(fixture, "expected_evaluation_rows_subset"), "optimization evaluation rows");
        if (!Core::get(fixture, "expected_components_subset_after").is_null()) assert_list_subset(fl.get_optimizable_components(), Core::get(fixture, "expected_components_subset_after"), "post-eval components");
        return;
      }
      if (op == "engine") {
        ScriptedOptimizerEngine engine(Core::get(fixture, "engine_response", Value::object()));
        Value artifact;
        if (Core::truthy(Core::get(fixture, "engine_uses_evaluator", false))) {
          ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()));
          artifact = fl.optimize_with(engine, client, Core::get(fixture, "dataset", Value::array()), Core::get(fixture, "optimize_options", Value::object()));
        } else {
          artifact = fl.optimize_with(engine, Core::get(fixture, "dataset", Value::array()), Core::get(fixture, "optimize_options", Value::object()));
        }
        if (!Core::get(fixture, "expected_engine_request_subset").is_null()) {
          if (engine.requests.empty()) throw AxError("fixture", "optimizer engine was not called");
          assert_subset(engine.requests[0], Core::get(fixture, "expected_engine_request_subset"), "optimizer engine request");
        }
        if (!Core::get(fixture, "expected_engine_evaluations_subset").is_null()) assert_list_subset(Value(engine.evaluations), Core::get(fixture, "expected_engine_evaluations_subset"), "optimizer engine evaluations");
        if (!Core::get(fixture, "expected_engine_transcripts_subset").is_null()) assert_list_subset(Value(engine.transcripts), Core::get(fixture, "expected_engine_transcripts_subset"), "optimizer engine transcripts");
        if (!Core::get(fixture, "expected_artifact_subset").is_null()) assert_subset(artifact, Core::get(fixture, "expected_artifact_subset"), "optimizer artifact");
        if (!Core::get(fixture, "expected_components_subset").is_null()) assert_list_subset(fl.get_optimizable_components(), Core::get(fixture, "expected_components_subset"), "optimized components");
        return;
      }
      if (op == "helper") {
        ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()));
        Value artifact = optimize(fl, client, Core::get(fixture, "dataset", Value::array()), Core::get(fixture, "optimize_options", Value::object()), &client);
        if (!Core::get(fixture, "expected_artifact_subset").is_null()) assert_subset(artifact, Core::get(fixture, "expected_artifact_subset"), "optimize helper artifact");
        if (!Core::get(fixture, "expected_demo_count").is_null()) {
          size_t actual_demos = Core::iter(Core::get(artifact, "demos", Value::array())).size();
          size_t expected_demos = static_cast<size_t>(std::stoul(display(Core::get(fixture, "expected_demo_count"))));
          if (actual_demos != expected_demos) throw AxError("fixture", "unexpected demo count for " + display(Core::get(fixture, "name", "fixture")) + ": got " + std::to_string(actual_demos) + ", expected " + std::to_string(expected_demos));
        }
        if (!Core::get(fixture, "expected_components_subset").is_null()) assert_list_subset(fl.get_optimizable_components(), Core::get(fixture, "expected_components_subset"), "post-helper components");
        return;
      }
    }
    // An agent's runtime_script runs its actor code, as in the agent fixtures.
    std::unique_ptr<ScriptedCodeRuntime> scripted_runtime;
    if (!Core::get(fixture, "runtime_script").is_null()) {
      scripted_runtime = std::make_unique<ScriptedCodeRuntime>(
          Core::get(fixture, "runtime_script", Value::array()),
          display(Core::get(fixture, "runtime_language", "JavaScript")),
          "");
      Core::set(options, "runtime", Core::code_runtime_ref(*scripted_runtime));
    }
    // The eval operation's scripted client; as the agent fixtures do, a
    // playbook without studentAI learns through it.
    std::unique_ptr<ConformanceScriptedAI> eval_client;
    if (op == "eval") {
      eval_client = std::make_unique<ConformanceScriptedAI>(Core::get(fixture, "responses", Value::array()));
      Value playbook_config = Core::get(options, "playbook");
      if (playbook_config.is_object() && Core::get(playbook_config, "studentAI").is_null()) {
        Value with_student = Core::map_merge(Value::object(), playbook_config);
        Core::set(with_student, "studentAI", Core::client_ref(*eval_client));
        Core::set(options, "playbook", with_student);
      }
    }
    AxAgent ag(Core::get(fixture, "signature", "question:string -> answer:string"), options);
    if (op == "components") {
      Value components = ag.get_optimizable_components();
      if (!Core::get(fixture, "expected_components_subset").is_null()) assert_list_subset(components, Core::get(fixture, "expected_components_subset"), "optimizable components");
      if (!Core::get(fixture, "expected_component_ids").is_null()) assert_equal(optimize_component_ids(components), Core::get(fixture, "expected_component_ids"), "component ids");
      return;
    }
    if (op == "filter") {
      Value filtered = Core::_filter_optimization_components(ag.get_optimizable_components(), Core::get(fixture, "target", "all"));
      assert_equal(optimize_component_ids(filtered), Core::get(fixture, "expected_component_ids", Value::array()), "filtered component ids");
      return;
    }
    if (op == "apply") {
      Value before = ag.get_optimizable_components();
      Value artifact = Core::_optimized_artifact("fixture", "1", Core::get(fixture, "component_map", Value::object()), Core::get(fixture, "metadata", object({{"source", "fixture"}})));
      Value validated = Core::_validate_optimized_artifact(artifact, before);
      Value payload = Core::truthy(Core::get(fixture, "serialized_artifact", false)) ? Core::_serialize_optimized_artifact(validated) : validated;
      ag.apply_optimization(payload);
      Value after = ag.get_optimizable_components();
      if (!Core::get(fixture, "expected_components_subset").is_null()) assert_list_subset(after, Core::get(fixture, "expected_components_subset"), "optimized components");
      if (!Core::get(fixture, "expected_changed_components").is_null()) assert_equal(Core::_optimization_changed_components(before, Core::get(fixture, "component_map", Value::object())), Core::get(fixture, "expected_changed_components"), "changed components");
      return;
    }
    if (op == "artifact") {
      Value components = ag.get_optimizable_components();
      Value artifact = Core::_optimized_artifact("fixture", "1", Core::get(fixture, "component_map", Value::object()), Core::get(fixture, "metadata", Value::object()));
      Value decoded = Core::_deserialize_optimized_artifact(Core::_serialize_optimized_artifact(Core::_validate_optimized_artifact(artifact, components)), components);
      if (!Core::get(fixture, "expected_artifact_subset").is_null()) assert_subset(decoded, Core::get(fixture, "expected_artifact_subset"), "optimized artifact");
      return;
    }
    if (op == "engine") {
      ScriptedOptimizerEngine engine(Core::get(fixture, "engine_response", Value::object()));
      Value artifact;
      if (Core::truthy(Core::get(fixture, "engine_uses_evaluator", false))) {
        ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()));
        artifact = ag.optimize_with(engine, client, Core::get(fixture, "dataset", Value::array()), Core::get(fixture, "optimize_options", Value::object()));
      } else {
        artifact = ag.optimize_with(engine, Core::get(fixture, "dataset", Value::array()), Core::get(fixture, "optimize_options", Value::object()));
      }
      if (!Core::get(fixture, "expected_engine_request_subset").is_null()) {
        if (engine.requests.empty()) throw AxError("fixture", "optimizer engine was not called");
        assert_subset(engine.requests[0], Core::get(fixture, "expected_engine_request_subset"), "optimizer engine request");
      }
      if (!Core::get(fixture, "expected_engine_evaluations_subset").is_null()) assert_list_subset(Value(engine.evaluations), Core::get(fixture, "expected_engine_evaluations_subset"), "optimizer engine evaluations");
      if (!Core::get(fixture, "expected_engine_transcripts_subset").is_null()) assert_list_subset(Value(engine.transcripts), Core::get(fixture, "expected_engine_transcripts_subset"), "optimizer engine transcripts");
      if (!Core::get(fixture, "expected_artifact_subset").is_null()) assert_subset(artifact, Core::get(fixture, "expected_artifact_subset"), "optimizer artifact");
      if (!Core::get(fixture, "expected_components_subset").is_null()) assert_list_subset(ag.get_optimizable_components(), Core::get(fixture, "expected_components_subset"), "optimized components");
      return;
    }
    if (op == "helper") {
      ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()));
      Value artifact = optimize(ag, client, Core::get(fixture, "dataset", Value::array()), Core::get(fixture, "optimize_options", Value::object()), &client);
      if (!Core::get(fixture, "expected_artifact_subset").is_null()) assert_subset(artifact, Core::get(fixture, "expected_artifact_subset"), "optimize helper artifact");
      if (!Core::get(fixture, "expected_demo_count").is_null()) {
        size_t actual_demos = Core::iter(Core::get(artifact, "demos", Value::array())).size();
        size_t expected_demos = static_cast<size_t>(std::stoul(display(Core::get(fixture, "expected_demo_count"))));
        if (actual_demos != expected_demos) throw AxError("fixture", "unexpected demo count for " + display(Core::get(fixture, "name", "fixture")) + ": got " + std::to_string(actual_demos) + ", expected " + std::to_string(expected_demos));
      }
      if (!Core::get(fixture, "expected_components_subset").is_null()) assert_list_subset(ag.get_optimizable_components(), Core::get(fixture, "expected_components_subset"), "post-helper components");
      return;
    }
    if (op == "evaluate") {
      ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()));
      Value result = ag.evaluate_optimization(client, Core::get(fixture, "dataset", Value::array()), Core::get(fixture, "candidate_map", Value::object()), Core::get(fixture, "eval_options", Value::object()));
      if (!Core::get(fixture, "expected_evaluation_subset").is_null()) assert_subset(result, Core::get(fixture, "expected_evaluation_subset"), "optimization evaluation");
      if (!Core::get(fixture, "expected_evaluation_rows_subset").is_null()) assert_list_subset(Core::get(result, "rows", Value::array()), Core::get(fixture, "expected_evaluation_rows_subset"), "optimization evaluation rows");
      if (!Core::get(fixture, "expected_components_subset_after").is_null()) assert_list_subset(ag.get_optimizable_components(), Core::get(fixture, "expected_components_subset_after"), "post-eval components");
      return;
    }
    if (op == "eval") {
      ConformanceScriptedAI& client = *eval_client;
      Value prediction = ag.evaluate_optimization_task(client, Core::get(fixture, "task", object({{"input", Core::get(fixture, "input", Value::object())}})), Core::get(fixture, "eval_options", Value::object()));
      if (!Core::get(fixture, "expected_prediction_subset").is_null()) assert_subset(prediction, Core::get(fixture, "expected_prediction_subset"), "eval prediction");
      // Fields that must match exactly: a list compares in full.
      for (const auto& kv : as_object(Core::get(fixture, "expected_prediction_fields", Value::object()))) {
        if (kv.first == "__order") continue;
        assert_equal(Core::get(prediction, kv.first), kv.second, "eval prediction " + kv.first);
      }
      Value expected_count = Core::get(fixture, "expected_request_count");
      if (!expected_count.is_null() && client.requests.size() != static_cast<size_t>(std::stoul(display(expected_count)))) {
        throw AxError("fixture", "expected " + display(expected_count) + " eval requests, got " + std::to_string(client.requests.size()));
      }
      return;
    }
  } catch (const AxError& error) {
    Value expected = Core::get(fixture, "expected_error_contains");
    if (!expected.is_null() && std::string(error.what()).find(display(expected)) != std::string::npos) return;
    throw;
  }
  throw AxError("fixture", "unknown optimize operation " + op);
}

static Value verification_instruments_summary() {
  Array prompt_var_items = Core::iter(Core::collect_template_variable_names("Hello {{name}} and {{count}}", "verification"));
  std::sort(prompt_var_items.begin(), prompt_var_items.end(), [](const Value& left, const Value& right) {
    return display(left) < display(right);
  });
  Value prompt_vars = Value(prompt_var_items);
  Value chat_request = object({{"model", "gpt-fixture"}, {"chat_prompt", Value(Array{object({{"role", "user"}, {"content", "hello"}})})}, {"model_config", Value::object()}});
  Value chat_payload = Core::build_chat_request(Value(), chat_request, Value::object());
  Value chat_response = Core::normalize_chat_response(object({
      {"id", "chat-1"},
      {"model", "gpt-fixture"},
      {"choices", Value(Array{object({{"index", 0}, {"message", object({{"content", "hello"}})}, {"finish_reason", "stop"}})})},
      {"usage", object({{"prompt_tokens", 1}, {"completion_tokens", 2}, {"total_tokens", 3}})},
  }));
  Value embed_payload = Core::build_embed_request(Value(), object({{"embedModel", "embed-fixture"}, {"texts", Value(Array{"hello"})}}), Value::object());
  Value embed_response = Core::normalize_embed_response(object({
      {"id", "embed-1"},
      {"model", "embed-fixture"},
      {"data", Value(Array{object({{"embedding", Value(Array{0.1, 0.2})}})})},
      {"usage", object({{"prompt_tokens", 1}, {"total_tokens", 1}})},
  }));
  Value stream_response = Core::normalize_stream_delta(object({
      {"id", "stream-1"},
      {"model", "gpt-fixture"},
      {"choices", Value(Array{object({{"index", 0}, {"delta", object({{"content", "delta"}})}})})},
  }), Value::object());
  Value tool_call = Core::_openai_tool_call_to_provider_impl(object({{"id", "call-1"}, {"function", object({{"name", "lookup"}, {"params", object({{"term", "ax"}})}})}}));
  Value profile = Core::provider_resolve_profile("openai");
  (void)Core::_gemini_build_transcribe_request(object({{"audio", object({{"data", "audio-bytes"}, {"mimeType", "audio/wav"}})}}));
  (void)Core::_gemini_build_speak_request(object({{"text", "speak"}, {"voice", "Kore"}, {"format", "wav"}}));
  Value gemini_transcript = Core::_gemini_normalize_transcribe_response(object({{"candidates", Value(Array{object({{"content", object({{"parts", Value(Array{object({{"text", "transcript"}})})}})}})})}}));
  Value gemini_speech = Core::_gemini_normalize_speak_response(object({{"candidates", Value(Array{object({{"content", object({{"parts", Value(Array{object({{"inlineData", object({{"data", "audio-bytes"}})}})})}})}})})}}), object({{"format", "wav"}}));
  Value grok_transcribe = Core::_grok_build_transcribe_request(object({{"audio", "audio-bytes"}, {"language", "en"}, {"prompt", "names"}}));
  Value grok_speak = Core::_grok_build_speak_request(object({{"text", "speak"}, {"voice", object({{"id", "eve"}})}, {"format", "pcm16"}, {"sampleRate", 16000}}));
  Value registry = object({
      {"flags", object({{"skillsMode", true}})},
      {"protocol_actions", Value(Array{object({{"id", "respond"}})})},
      {"runtime_globals", Value(Array{object({{"id", "runtime"}})})},
      {"actor_primitives", Value(Array{object({{"id", "speak"}, {"effect", "fixture guidance"}, {"stages", Value(Array{"actor"})}, {"availability_condition", "always"}})})},
  });
  (void)Core::_validate_policy_reserved_names(registry, "fixtureCallable");
  Value guidance = Core::_render_actor_primitive_guidance(registry, "actor");
  Value policy_state = Value::object();
  (void)Core::_record_policy_event(policy_state, "respond", object({{"ok", true}}));
  Value policy_result = Core::_normalize_policy_action_result("respond", object({{"ok", true}}));
  Value descriptor = Core::_program_descriptor("fixture", "core", object({{"source", "verification"}}));
  Value merged = Core::_flow_merge_parallel_results(object({{"base", "keep"}}), object({{"answer", "ok"}}));
  Value gen_marker = Value::object();
  (void)Core::_set_examples(gen_marker, Value(Array{object({{"input", object({{"question", "q"}})}, {"output", object({{"answer", "a"}})}})}));
  (void)Core::_set_demos(gen_marker, Value(Array{object({{"traces", Value::array()}})}));
  Value constants = Core::mcp_protocol_constants();
  Value request = Core::mcp_jsonrpc_request("1", "ping", object({{"ok", true}}));
  Value notification = Core::mcp_jsonrpc_notification("progress", object({{"pct", 1}}));
  Value mcp_error = Core::mcp_normalize_error(object({{"jsonrpc", "2.0"}, {"id", "1"}, {"error", object({{"code", -32000}, {"message", "nope"}})}}));
  return object({
      {"promptVars", prompt_vars},
      {"chatModel", Core::get(chat_payload, "model", Value())},
      {"chatContent", Core::get(Core::get(Core::get(chat_response, "results", Value::array()), 0, Value::object()), "content", Value())},
      {"embedModel", Core::get(embed_payload, "model", Value())},
      {"embedCount", static_cast<int>(Core::iter(Core::get(embed_response, "embeddings", Value::array())).size())},
      {"streamContent", Core::get(Core::get(Core::get(stream_response, "results", Value::array()), 0, Value::object()), "content", Value())},
      {"toolName", Core::get(Core::get(tool_call, "function", Value::object()), "name", Value())},
      {"profileId", Core::get(profile, "id", Value())},
      {"geminiText", Core::get(gemini_transcript, "text", Value())},
      {"geminiAudio", Core::get(gemini_speech, "data", Value())},
      {"grokCodec", Core::get(Core::get(grok_speak, "output_format", Value::object()), "codec", Value())},
      {"grokFormat", Core::get(grok_transcribe, "format", Value())},
      {"policyActions", static_cast<int>(Core::iter(Core::_select_protocol_actions(registry)).size())},
      {"runtimeGlobals", static_cast<int>(Core::iter(Core::_select_runtime_globals(registry)).size())},
      {"qualityScore", Core::_map_optimization_judge_quality_to_score("good")},
      {"policyTrace", static_cast<int>(Core::iter(Core::get(policy_state, "policy_trace", Value::array())).size())},
      {"policyEffectOnly", Core::get(policy_result, "effect_only", Value())},
      {"guidance", guidance},
      {"programKind", Core::get(descriptor, "kind", Value())},
      {"flowAnswer", Core::get(merged, "answer", Value())},
      {"mcpVersion", Core::get(constants, "protocolVersion", Value())},
      {"mcpRequest", Core::get(request, "method", Value())},
      {"mcpNotification", Core::get(notification, "method", Value())},
      {"mcpError", Core::get(mcp_error, "code", Value())},
      {"genExamples", static_cast<int>(Core::iter(Core::get(gen_marker, "examples", Value::array())).size())},
      {"genDemos", static_cast<int>(Core::iter(Core::get(gen_marker, "demos", Value::array())).size())},
  });
}

static void assert_agent_trace(AxAgent& ag, Value fixture);
static void assert_agent_turn_records(AxAgent& ag, Value fixture, Value turn_records);

// Prompt-parity gate (G3): build a real agent and assert the RLM stage instructions
// were rendered into agent state. A hollow agent has empty description keys, so this
// fails -- catching the defect that slipped a non-functional agent() past every gate.
static void run_agent_prompt(Value fixture) {
  // Read the RAW factory state (get_state() returns the curated runtime_state which omits
  // the rendered stage descriptions); the constructor builds state the same way.
  Value state = Core::_agent_factory(Core::get(fixture, "signature", "question:string -> answer:string"), Core::get(fixture, "options", Value::object()));
  Object st = as_object(state);
  Value expects = Core::get(fixture, "expected_description_contains", Value::object());
  for (const auto& kv : conf_entries(expects)) {
    if (kv.first == "__order") continue;
    auto it = st.find(kv.first);
    std::string desc = (it != st.end()) ? display(it->second) : "";
    if (desc.find_first_not_of(" \t\r\n") == std::string::npos) {
      throw AxError("fixture", "agent stage description " + kv.first + " is empty; RLM prompt was not rendered into agent state");
    }
    for (const auto& needle_val : Core::iter(kv.second)) {
      std::string needle = display(needle_val);
      if (desc.find(needle) == std::string::npos) {
        throw AxError("fixture", "agent stage description " + kv.first + " missing \"" + needle + "\": " + desc);
      }
    }
  }
}

static void run_agent_playbook_coverage(Value fixture) {
  for (const auto& test_case : Core::iter(Core::get(fixture, "cases", Value::array()))) {
    Value actual = Core::_agent_collect_covered_failure_signatures(Core::get(test_case, "snapshot", Value::object()));
    assert_equal(actual, Core::get(test_case, "expected_covered", Value::array()), "playbook coverage " + display(Core::get(test_case, "name", Value("case"))));
  }
}

// Several responses play in order for each case; a single one repeats. Each
// case gets fresh copies.
static Value evolve_script(Value responses) {
  Array source = Core::iter(responses);
  Array script;
  if (source.size() > 1) {
    for (const auto& item : source) script.push_back(parse_json(stringify(item)));
    return Value(script);
  }
  Value single = source.empty() ? Value::object() : source.front();
  for (int i = 0; i < 32; ++i) script.push_back(parse_json(stringify(single)));
  return Value(script);
}

// A top-level "<key>_json" string holds <key> as JSON text, so a fixture can
// carry an object in TS's key order (the canonical fixture sort reorders the
// keys of the fixture's own objects).
static void expand_ordered_json_fields(Value& fixture) {
  std::vector<std::pair<std::string, std::string>> texts;
  const std::string suffix = "_json";
  for (const auto& kv : conf_entries(fixture)) {
    const std::string& name = kv.first;
    if (kv.second.is_string() && name.size() > suffix.size() && name.compare(name.size() - suffix.size(), suffix.size(), suffix) == 0) {
      texts.emplace_back(name.substr(0, name.size() - suffix.size()), display(kv.second));
    }
  }
  for (const auto& [base, text] : texts) {
    if (Core::get(fixture, base).is_null()) Core::set(fixture, base, parse_json(text));
  }
}

// Each case's input text, parsed in key order, comes out of json.stringify as
// TS's JSON.stringify writes it.
static void run_json_stringify(Value fixture) {
  int index = 0;
  for (const auto& item : Core::iter(Core::get(fixture, "cases", Value::array()))) {
    assert_equal(Core::json_stringify(parse_json(display(Core::get(item, "input")))), Core::get(item, "json"), "json.stringify case " + std::to_string(index));
    index++;
  }
}

static void run_agent_playbook_evolve(Value fixture) {
  Value source_responses = Core::get(fixture, "responses", Value::array());
  Value teacher_responses = Core::get(fixture, "teacher_responses");
  if (Core::iter(teacher_responses).empty()) teacher_responses = source_responses;
  Value teacher_spec = Core::get(fixture, "teacher_client");
  for (const auto& test_case : Core::iter(Core::get(fixture, "cases", Value::array()))) {
    ConformanceScriptedAI client{evolve_script(source_responses)};
    // A configured teacher runs the playbook's reflector/curator and the evolve
    // weakness miner; otherwise the student client does.
    std::unique_ptr<ConformanceScriptedAI> teacher_client;
    if (!teacher_spec.is_null()) teacher_client = std::make_unique<ConformanceScriptedAI>(evolve_script(teacher_responses), Value(), teacher_spec);
    ConformanceScriptedAI& teacher = teacher_client ? *teacher_client : client;
    ScriptedCodeRuntime runtime(
        Core::get(fixture, "runtime_script", Value::array()),
        display(Core::get(fixture, "runtime_language", "Python")),
        "");
    Value agent_options = Core::get(fixture, "options", Value::object());
    // runtime_on_evolve: the agent gets only a runtime descriptor and the
    // runtime goes on the evolve call, as the examples pass it.
    bool runtime_on_evolve = Core::truthy(Core::get(fixture, "runtime_on_evolve", false));
    Core::set(agent_options, "runtime", runtime_on_evolve
        ? object({{"language", display(Core::get(fixture, "runtime_language", "Python"))}})
        : Core::code_runtime_ref(runtime));
    AxAgent ag(Core::get(fixture, "signature", "question:string -> answer:string"), agent_options);
    Value playbook_options = Core::map_merge(object({{"target", "responder"}, {"maxEpochs", 1}}), parse_json(stringify(Core::get(test_case, "playbook_options", Value::object()))));
    AxPlaybook& playbook = ag.playbook(client, playbook_options, &teacher);
    Value seed = Core::get(fixture, "seed");
    if (!seed.is_null()) playbook.load(seed);
    std::string before = stringify(playbook.to_json());
    // The C++ evolve runs its miner on the playbook's teacher (no evolve-level
    // teacherAI option: a Value cannot hold a client), so the teacher is only
    // passed to playbook() above.
    Value evolve_options = parse_json(stringify(Core::get(test_case, "options", Value::object())));
    if (runtime_on_evolve) Core::set(evolve_options, "runtime", Core::code_runtime_ref(runtime));
    Value actual = playbook.evolve(
        Core::get(fixture, "dataset", Value::object()),
        evolve_options);
    Array outcomes = Core::iter(Core::get(actual, "outcomes", Value::array()));
    std::string label = "playbook evolve " + display(Core::get(test_case, "name", "case"));
    Value expected = Core::get(test_case, "expected", Value::object());
    if (!Core::get(expected, "outcome_count").is_null()) assert_equal(Value(static_cast<double>(outcomes.size())), Core::get(expected, "outcome_count"), label + " outcome count");
    Value expected_teacher_requests = Core::get(test_case, "expected_teacher_request_count");
    if (!expected_teacher_requests.is_null() && teacher.requests.size() != static_cast<size_t>(std::stoul(display(expected_teacher_requests)))) {
      throw AxError("fixture", label + " expected " + display(expected_teacher_requests) + " teacher requests, got " + std::to_string(teacher.requests.size()));
    }
    Value expected_teacher_prompts = Core::get(test_case, "expected_teacher_system_prompts");
    if (!expected_teacher_prompts.is_null()) {
      // Each teacher request's system prompt, in call order, byte for byte.
      Array prompts;
      for (const auto& request : teacher.requests) {
        for (const auto& message : Core::iter(Core::get(request, "chat_prompt", Value::array()))) {
          if (display(Core::get(message, "role")) == "system") prompts.push_back(Core::get(message, "content"));
        }
      }
      assert_equal(Value(prompts), expected_teacher_prompts, label + " teacher system prompts");
    }
    Value expected_teacher_users = Core::get(test_case, "expected_teacher_user_messages");
    if (!expected_teacher_users.is_null()) {
      // Each teacher request's user message, in call order, byte for byte.
      Array messages;
      for (const auto& request : teacher.requests) {
        for (const auto& message : Core::iter(Core::get(request, "chat_prompt", Value::array()))) {
          if (display(Core::get(message, "role")) == "user") messages.push_back(Core::get(message, "content"));
        }
      }
      assert_equal(Value(messages), expected_teacher_users, label + " teacher user messages");
    }
    if (outcomes.empty()) {
      if (!Core::get(expected, "outcome_count").is_null() && Core::number(Core::get(expected, "outcome_count")) == 0) continue;
      throw AxError("fixture", label + " produced no outcome: " + stringify(actual));
    }
    Value outcome = outcomes.front();
    if (!Core::get(expected, "accepted").is_null()) assert_equal(Core::get(outcome, "accepted"), Core::get(expected, "accepted"), label + " accepted");
    if (!Core::get(expected, "metricCallsUsed").is_null()) assert_equal(Core::get(actual, "metricCallsUsed"), Core::get(expected, "metricCallsUsed"), label + " metric calls");
    if (!Core::get(expected, "heldIn").is_null()) assert_subset(Core::get(outcome, "heldIn", Value::object()), Core::get(expected, "heldIn"), label + " held-in");
    Value reason_contains = Core::get(expected, "reason_contains");
    if (!reason_contains.is_null() && display(Core::get(outcome, "reason", "")).find(display(reason_contains)) == std::string::npos) {
      throw AxError("fixture", label + " reason missing " + display(reason_contains) + ": " + stringify(outcome));
    }
    Value after_state = playbook.to_json();
    if (Core::truthy(Core::get(test_case, "expected_rollback", false))) assert_equal(stringify(after_state), before, label + " byte-exact rollback");
    if (!Core::get(test_case, "expected_exported_state_subset").is_null()) assert_subset(after_state, Core::get(test_case, "expected_exported_state_subset"), label + " exported state");
  }
}

static const std::array<std::string, 14> semantic_prompt_field_labels = {
    "Query",
    "Executor Request",
    "Distilled Context Summary",
    "Context Metadata",
    "Context Map",
    "Discovered Tool Docs",
    "Loaded Skills",
    "Memories",
    "Relevance Hints",
    "Summarized Actor Log",
    "Guidance Log",
    "Action Log",
    "Live Runtime State",
    "Context Pressure",
};

static std::string normalize_semantic_prompt_text(const std::string& text) {
  std::string unix_text;
  unix_text.reserve(text.size());
  for (char ch : text) {
    if (ch != '\r') unix_text.push_back(ch);
  }
  std::string normalized;
  size_t cursor = 0;
  while (cursor <= unix_text.size()) {
    size_t next = unix_text.find('\n', cursor);
    std::string line = unix_text.substr(cursor, next == std::string::npos ? std::string::npos : next - cursor);
    while (!line.empty() && (line.back() == ' ' || line.back() == '\t')) line.pop_back();
    if (!normalized.empty()) normalized += "\n";
    normalized += line;
    if (next == std::string::npos) break;
    cursor = next + 1;
  }
  size_t start = 0;
  while (start < normalized.size() && std::isspace(static_cast<unsigned char>(normalized[start]))) ++start;
  size_t end = normalized.size();
  while (end > start && std::isspace(static_cast<unsigned char>(normalized[end - 1]))) --end;
  return normalized.substr(start, end - start);
}

static std::string semantic_prompt_field(const std::string& user, const std::string& label) {
  std::string normalized = normalize_semantic_prompt_text(user);
  std::string marker = label + ": ";
  size_t start = normalized.find(marker);
  if (start == std::string::npos) return "";
  size_t body_start = start + marker.size();
  size_t end = normalized.size();
  for (const auto& candidate : semantic_prompt_field_labels) {
    if (candidate == label) continue;
    size_t next = normalized.find("\n\n" + candidate + ": ", body_start);
    if (next != std::string::npos && next < end) end = next;
  }
  return normalize_semantic_prompt_text(label + ": " + normalized.substr(body_start, end - body_start));
}

static std::string semantic_available_skills_index(const std::string& system) {
  std::string normalized = normalize_semantic_prompt_text(system);
  const std::string heading = "### Available Skills";
  size_t start = normalized.find(heading);
  if (start == std::string::npos) return "";
  std::vector<std::string> entries;
  size_t cursor = start + heading.size();
  while (cursor <= normalized.size()) {
    size_t next = normalized.find('\n', cursor);
    std::string line = normalized.substr(cursor, next == std::string::npos ? std::string::npos : next - cursor);
    if (line.empty() && entries.empty()) {
      // Skip the blank line between the heading and the first index item.
    } else if (line.rfind("- `", 0) == 0) {
      entries.push_back(line);
    } else {
      break;
    }
    if (next == std::string::npos) break;
    cursor = next + 1;
  }
  if (entries.empty()) return "";
  std::string out = heading + "\n\n";
  for (size_t index = 0; index < entries.size(); ++index) {
    if (index > 0) out += "\n";
    out += entries[index];
  }
  return out;
}

// Which part of an agent run sent a model request, by its system prompt.
static std::string agent_request_stage(const Value& request) {
  std::string system;
  Value prompt = Core::get(request, "chat_prompt", Core::get(request, "chatPrompt", Value::array()));
  auto messages = Core::iter(prompt);
  if (!messages.empty() && display(Core::get(messages[0], "role", "")) == "system" && Core::get(messages[0], "content").is_string()) {
    system = display(Core::get(messages[0], "content"));
  }
  if (system.find("You (`distiller`)") != std::string::npos) return "distiller";
  if (system.find("You (`executor`)") != std::string::npos) return "executor";
  if (system.find("`Generator answer`") != std::string::npos || system.find("`Question context`") != std::string::npos) return "playbook";
  // The ports' runtime-less distiller or executor (port-only).
  if (system.find("Your task is to generate new fields: `Completion`") != std::string::npos) return "runtime_less";
  if (system.find("context-map Distiller") != std::string::npos || system.find("context-map Cartographer") != std::string::npos) return "context_map";
  return "responder";
}

static void assert_agent_run_projections(const Value& fixture, AxAgent* ag, const std::vector<Value>& requests, const Value& deltas, const Value& control_events, const Value& observer_calls, const std::vector<std::pair<size_t, std::string>>& observer_marks) {
  if (display(Core::get(fixture, "kind")) == "agent_streaming_forward" || !Core::get(fixture, "expected_deltas").is_null()) {
    assert_equal(deltas, Core::get(fixture, "expected_deltas", Value::array()), "agent streaming deltas");
  }
  if (!Core::get(fixture, "expected_control_events").is_null()) assert_equal(control_events, Core::get(fixture, "expected_control_events"), "agent run control events");
  if (!Core::get(fixture, "expected_observer_calls").is_null()) assert_equal(observer_calls, Core::get(fixture, "expected_observer_calls"), "agent observer calls");
  if (!Core::get(fixture, "expected_transcript").is_null()) {
    Value transcript = Value::array();
    size_t mark = 0;
    for (size_t index = 0; index < requests.size(); ++index) {
      while (mark < observer_marks.size() && observer_marks[mark].first <= index) Core::append(transcript, observer_marks[mark++].second);
      Core::append(transcript, "request:" + agent_request_stage(requests[index]));
    }
    for (; mark < observer_marks.size(); ++mark) Core::append(transcript, observer_marks[mark].second);
    assert_equal(transcript, Core::get(fixture, "expected_transcript"), "agent run transcript");
  }
  if (!Core::get(fixture, "expected_chat_log_shape").is_null() && ag) {
    Value shape = Value::array();
    for (const auto& entry : Core::iter(ag->get_chat_log())) Core::append(shape, object({{"name", Core::get(entry, "name")}, {"stage", Core::get(entry, "stage")}}));
    assert_equal(shape, Core::get(fixture, "expected_chat_log_shape"), "agent chat log shape");
  }
}

static void run_agent_forward(Value fixture) {
  ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()), Core::get(fixture, "features"));
  client.script_speak(fixture);
  client.transcribe_responses = as_array(Core::get(fixture, "transcribe_responses", Value::array()));
  Value agent_options = Core::get(fixture, "options", Value::object());
  std::unique_ptr<ConformanceScriptedAI> decision;
  if (!Core::get(fixture, "decision_responses").is_null()) {
    const auto mode = Core::get(fixture, "decision_mode", "preload");
    auto features = Core::map_merge(Value::object(), Core::get(fixture, "features"));
    if (display(mode) == "rank") Core::set(features, "structured_outputs", true);
    decision = std::make_unique<ConformanceScriptedAI>(Core::get(fixture, "decision_responses"), features);
    Core::set(agent_options, "decisionOptions", object({{"ai", Core::client_ref(*decision)}, {"mode", mode}}));
  }
  Value semantic_observer_transcript = Value::array();
  // The turn records the run hands onTurnRecord, in call order.
  Value turn_records = Value::array();
  bool semantic_observers_enabled = !Core::get(fixture, "expected_observer_transcript").is_null();
  auto install_semantic_observer = [&](Value& target, const std::string& key, const std::string& label, bool throws_error) {
    if (!semantic_observers_enabled || Core::get(target, key).is_null()) return;
    Core::set(target, key, register_agent_observer([&, label, throws_error](Value payload) {
      Core::append(semantic_observer_transcript, object({{"callback", label}, {"payload", payload}}));
      if (throws_error) throw std::runtime_error("semantic parity observer failure");
    }));
  };
  install_semantic_observer(agent_options, "onLoadedSkills", "loaded_skills", true);
  install_semantic_observer(agent_options, "onLoadedMemories", "loaded_memories", true);
  install_semantic_observer(agent_options, "onUsedSkills", "constructor.used_skills", false);
  install_semantic_observer(agent_options, "onUsedMemories", "constructor.used_memories", false);
  // Observer calls, each marked with the number of model requests before it,
  // so the transcript can interleave them with the requests.
  Value observer_calls = Value::array();
  std::vector<std::pair<size_t, std::string>> observer_marks;
  auto recording_observer = [&](const std::string& label) {
    return [&, label](Value payload) {
      observer_marks.emplace_back(client.requests.size(), label);
      Core::append(observer_calls, object({{"callback", label}, {"payload", payload}}));
    };
  };
  Value observers = Core::get(fixture, "observers", Value::array());
  bool record_citations = false;
  bool record_playbook_update = false;
  for (const auto& raw_label : Core::iter(observers)) {
    std::string label = display(raw_label);
    if (label == "used_memories") Core::set(agent_options, "onUsedMemories", register_agent_observer(recording_observer(label)));
    else if (label == "used_skills") Core::set(agent_options, "onUsedSkills", register_agent_observer(recording_observer(label)));
    else if (label == "citations") record_citations = true;
    else if (label == "playbook_update") record_playbook_update = true;
  }
  // The run lifecycle events, in order, with their paths; with control_steer
  // every event, and the steer lands during that request.
  std::optional<AxRunControl> run_control_handle;
  auto fixture_control_events = std::make_shared<FixtureControlEvents>();
  if (Core::truthy(Core::get(fixture, "control", false))) {
    Value control_options = Value::object();
    run_control_handle.emplace(attach_fixture_control(fixture, client, control_options, fixture_control_events));
  }
  auto control_events = [&]() {
    std::lock_guard<std::mutex> lock(fixture_control_events->mutex);
    return fixture_control_events->events;
  };
  bool streaming = display(Core::get(fixture, "kind")) == "agent_streaming_forward";
  Value stream_deltas = Value::array();
  std::unique_ptr<ScriptedCodeRuntime> runtime;
  if (!Core::get(fixture, "runtime_script").is_null()) {
    Value runtime_config = Core::get(agent_options, "runtime", Value::object());
    runtime = std::make_unique<ScriptedCodeRuntime>(
        Core::get(fixture, "runtime_script", Value::array()),
        display(Core::get(runtime_config, "language", Core::get(fixture, "runtime_language", "JavaScript"))),
        display(Core::get(runtime_config, "usageInstructions", Core::get(runtime_config, "usage_instructions", ""))));
    Core::set(agent_options, "runtime", Core::code_runtime_ref(*runtime));
  }
#ifdef AX_CONFORMANCE_QUICKJS
  std::unique_ptr<axllm::runtime::quickjs::QuickJsCodeRuntime> real_runtime;
  std::vector<std::unique_ptr<axllm::runtime::quickjs::QuickJsCodeRuntime>> child_runtimes;
  if (!Core::get(fixture, "runtime_engine").is_null()) {
    real_runtime = std::make_unique<axllm::runtime::quickjs::QuickJsCodeRuntime>();
    Core::set(agent_options, "runtime", Core::code_runtime_ref(*real_runtime));
  }
#else
  if (!Core::get(fixture, "runtime_engine").is_null()) {
    throw AxError("fixture", "agent_runtime_real requires building conformance with -DAX_CONFORMANCE_QUICKJS and the quickjs runtime");
  }
#endif
  // runtime_on_forward: the runtime goes on each forward call (unless a run
  // says without_runtime) instead of the constructor.
  Value forward_runtime;
  if (Core::truthy(Core::get(fixture, "runtime_on_forward", false)) && !Core::get(agent_options, "runtime").is_null()) {
    forward_runtime = Core::get(agent_options, "runtime");
    Core::map_delete(agent_options, Value("runtime"));
  }
  std::map<std::string,std::shared_ptr<AxMCPScriptedTransport>> mcp_transports;
  std::map<std::string,std::vector<std::shared_ptr<AxMCPClient>>> context_clients;
  std::map<std::string,std::shared_ptr<AxExecutionContext>> contexts;
  std::vector<std::unique_ptr<ScriptedCodeRuntime>> child_scripts;
  for(auto spec:Core::iter(Core::get(fixture,"mcp_clients",Value::array()))){std::string owner=display(Core::get(spec,"owner","parent")),name=display(Core::get(spec,"namespace"));auto transport=std::make_shared<AxMCPScriptedTransport>(Core::get(spec,"responses"));mcp_transports[owner+"/"+name]=transport;context_clients[owner].push_back(std::make_shared<AxMCPClient>(transport,object({{"namespace",name},{"era","modern"}})));}
  for(auto& entry:context_clients)contexts[entry.first]=std::make_shared<AxExecutionContext>(entry.second);
  // As the other runners do, a playbook config gets the scripted client as
  // its student, so the agent can attach the playbook at construction.
  Value playbook_config = Core::get(agent_options, "playbook");
  Value fixture_playbook_config = parse_json(stringify(playbook_config));
  if (playbook_config.is_object()) {
    playbook_config = Core::map_merge(Value::object(), playbook_config);
    if (Core::get(playbook_config, "studentAI").is_null()) Core::set(playbook_config, "studentAI", Core::client_ref(client));
    Core::set(agent_options, "playbook", playbook_config);
  }
  std::unique_ptr<AxAgent> ag;
  bool observer_called = false;
  Value run_state_projections = Value::array();
  Value saved_runtime_state;
  Value state_roundtrip_projection = Value::object();
  auto wall_clock_start = std::chrono::system_clock::now();
  Value playbook_state_before_forward;
  try {
    ag = std::make_unique<AxAgent>(Core::get(fixture, "signature"), agent_options);
    if (Core::truthy(Core::get(fixture, "stop_before_run"))) {
      ag->stop();
      try {
        ag->forward(client, Core::get(fixture, "input"));
        throw AxError("fixture", "idle stop did not cancel the next run");
      } catch (const AxAIServiceAbortedError&) {}
    }
    if (!Core::get(fixture, "expected_playbook_state_before_forward").is_null() && ag->get_playbook() != nullptr) {
      playbook_state_before_forward = parse_json(stringify(ag->get_playbook()->get_state()));
    }
    if(contexts.count("parent"))contexts.at("parent")->attach(*ag);
    for (const auto& child : Core::iter(Core::get(fixture, "child_agents", Value::array()))) {
      Value child_options = Core::get(child, "options", Value::object());
      if(!Core::get(child,"runtime_script").is_null()){child_scripts.push_back(std::make_unique<ScriptedCodeRuntime>(Core::get(child,"runtime_script"),"JavaScript",""));Core::set(child_options,"runtime",Core::code_runtime_ref(*child_scripts.back()));}
#ifdef AX_CONFORMANCE_QUICKJS
      if (!Core::get(child, "runtime_engine").is_null()) {
        child_runtimes.push_back(std::make_unique<axllm::runtime::quickjs::QuickJsCodeRuntime>());
        Core::set(child_options, "runtime", Core::code_runtime_ref(*child_runtimes.back()));
      }
#else
      if (!Core::get(child, "runtime_engine").is_null()) throw AxError("fixture", "Child runtime requires AX_CONFORMANCE_QUICKJS");
#endif
      auto program=std::make_shared<AxAgent>(Core::get(child,"signature"),child_options);
      std::string owner=display(Core::get(child,"namespace"))+"."+display(Core::get(child,"name"));
      if(contexts.count(owner))contexts.at(owner)->attach(*program);
      ag->add_child_agent(display(Core::get(child, "namespace")), display(Core::get(child, "name")),program);
    }
    if (!Core::get(fixture, "set_instruction").is_null()) ag->set_instruction(Core::get(fixture, "set_instruction"));
    if (!Core::get(fixture, "add_actor_instruction").is_null()) ag->add_actor_instruction(Core::get(fixture, "add_actor_instruction"));
    if (record_citations) ag->set_citations_observer(recording_observer("citations"));
    if (record_playbook_update) {
      // The playbook's onUpdate after run-end learning, by its status.
      auto record = recording_observer("playbook_update");
      ag->set_playbook_observer([record](Value update) mutable { record(object({{"status", Core::get(update, "status")}})); });
    }
    if (Core::truthy(Core::get(fixture, "observer_throws", false))) {
      ag->set_citations_observer([&observer_called](Value) {
        observer_called = true;
        throw std::runtime_error("citation observer failed");
      });
    }
    if (!Core::get(fixture, "set_state").is_null()) ag->set_state(Core::get(fixture, "set_state"));
    if (!Core::get(fixture, "restore_runtime_state").is_null()) ag->restore_runtime_state(Core::get(fixture, "restore_runtime_state"));
    if (!Core::get(fixture, "apply_components").is_null()) ag->apply_optimized_components(parse_json(stringify(Core::get(fixture, "apply_components"))));
    Value output;
    Value forward_runs = Core::get(fixture, "forward_runs");
    if (!forward_runs.is_null()) {
      output = Value::array();
      for (const auto& run : Core::iter(forward_runs)) {
        Value state_action = Core::get(run, "state_action", "");
        if (display(state_action) == "reset") {
          ag->restore_runtime_state(Value::object());
        } else if (display(state_action) == "restore_saved") {
          if (saved_runtime_state.is_null()) throw AxError("fixture", "restore_saved requires an earlier save_runtime_state run");
          Value restored = ag->restore_runtime_state(saved_runtime_state);
          Core::set(state_roundtrip_projection, "restored", object({
              {"loaded_skill_docs", Core::get(restored, "loaded_skill_docs", Value::array())},
          }));
        }
        if (!Core::get(run, "set_signature").is_null()) ag->set_signature(Core::get(run, "set_signature"));
        Value forward_options = parse_json(stringify(Core::get(run, "forward_options", Value::object())));
        install_semantic_observer(forward_options, "onUsedSkills", "forward.used_skills", false);
        install_semantic_observer(forward_options, "onUsedMemories", "forward.used_memories", false);
        if (!forward_runtime.is_null() && !Core::truthy(Core::get(run, "without_runtime", false))) Core::set(forward_options, "runtime", forward_runtime);
        Core::append(output, ag->forward(client, Core::get(run, "input", Value::object()), forward_options));
        Value run_exported = ag->export_runtime_state();
        if (Core::truthy(Core::get(run, "save_runtime_state", false))) {
          saved_runtime_state = run_exported;
          Core::set(state_roundtrip_projection, "saved", object({
              {"loaded_skill_docs", Core::get(run_exported, "loaded_skill_docs", Value::array())},
          }));
        }
        Core::append(run_state_projections, object({
            {"loaded_skill_docs", Core::get(run_exported, "loaded_skill_docs", Value::array())},
            {"loaded_memories", Core::get(run_exported, "loaded_memories", Value::array())},
            {"used_skills", Core::get(run_exported, "used_skills", Value::array())},
            {"used_memories", Core::get(run_exported, "used_memories", Value::array())},
        }));
      }
    } else {
      Value forward_options = Core::get(fixture, "forward_options", Value::object());
      install_semantic_observer(forward_options, "onUsedSkills", "forward.used_skills", false);
      install_semantic_observer(forward_options, "onUsedMemories", "forward.used_memories", false);
      if (run_control_handle) Core::set(forward_options, "control", run_control_handle->value());
      if (!forward_runtime.is_null()) Core::set(forward_options, "runtime", forward_runtime);
      if (!Core::get(fixture, "expected_turn_records").is_null() || !Core::get(fixture, "turn_record_error").is_null() || !Core::get(fixture, "expected_turn_record_identities").is_null()) {
        Value failure = Core::get(fixture, "turn_record_error");
        Core::set(forward_options, "onTurnRecord", register_agent_observer([&turn_records, failure](Value record) {
          if (!failure.is_null()) throw AxError("runtime", display(failure));
          Core::append(turn_records, record);
        }));
      }
      if (streaming) {
        Value stop_after = Core::get(fixture, "stop_after_deltas");
        output = ag->streaming_forward(client, Core::get(fixture, "input", Value::object()), forward_options, [&](const AxGenDelta& delta) {
          Core::append(stream_deltas, object({{"version", Value(static_cast<double>(delta.version))}, {"index", Value(static_cast<double>(delta.index))}, {"delta", delta.delta}}));
          return stop_after.is_null() || Core::iter(stream_deltas).size() < static_cast<size_t>(std::stoul(display(stop_after)));
        });
        if (!stop_after.is_null()) output = Value();
      } else {
        output = ag->forward(client, Core::get(fixture, "input", Value::object()), forward_options);
      }
    }
    if (!Core::get(fixture, "expected_error_contains").is_null()) throw AxError("fixture", "expected agent forward to fail");
    if (!Core::get(fixture, "expected_output").is_null()) assert_equal(output, Core::get(fixture, "expected_output"), "agent output");
    assert_speak_requests(fixture, client);
    if (!Core::get(fixture, "expected_run_state_projections").is_null()) assert_equal(run_state_projections, Core::get(fixture, "expected_run_state_projections"), "agent run state projections");
    if (!Core::get(fixture, "expected_state_roundtrip_projection").is_null()) assert_equal(state_roundtrip_projection, Core::get(fixture, "expected_state_roundtrip_projection"), "agent state roundtrip projection");
    if (!Core::get(fixture, "expected_observer_transcript").is_null()) assert_equal(semantic_observer_transcript, Core::get(fixture, "expected_observer_transcript"), "agent observer transcript");
    if (Core::truthy(Core::get(fixture, "observer_throws", false)) && !observer_called) throw AxError("fixture", "citation observer was not called");
  } catch (const AxError& error) {
    Value expected = Core::get(fixture, "expected_error_contains");
    if (expected.is_null()) throw;
    if (std::string(error.what()).find(display(expected)) == std::string::npos) throw AxError("fixture", std::string("expected error containing ") + display(expected) + ", got " + error.what());
    if (!Core::get(fixture, "expected_clarification").is_null()) {
      const auto* clarification = dynamic_cast<const AxAgentClarificationError*>(&error);
      if (!clarification) throw AxError("fixture", std::string("expected a clarification error, got ") + error.what());
      assert_subset(clarification->clarification, Core::get(fixture, "expected_clarification"), "clarification");
    }
    if (!Core::get(fixture, "expected_clarification_state").is_null()) {
      const auto* clarification = dynamic_cast<const AxAgentClarificationError*>(&error);
      if (!clarification) throw AxError("fixture", std::string("expected a clarification error, got ") + error.what());
      assert_subset(clarification->state, Core::get(fixture, "expected_clarification_state"), "clarification state");
    }
    if (ag) {
      assert_agent_trace(*ag, fixture);
      // A run that fails still hands over a record for every call.
      assert_agent_turn_records(*ag, fixture, turn_records);
    }
    assert_agent_run_projections(fixture, ag.get(), client.requests, stream_deltas, control_events(), observer_calls, observer_marks);
    assert_request_roles(fixture, client);
    return;
  }
  assert_agent_run_projections(fixture, ag.get(), client.requests, stream_deltas, control_events(), observer_calls, observer_marks);
  assert_request_roles(fixture, client);
  Value expected_count = Core::get(fixture, "expected_request_count");
  if (!expected_count.is_null() && client.requests.size() != static_cast<size_t>(std::stoul(display(expected_count)))) {
    throw AxError("fixture", "expected agent request count mismatch");
  }
  // Every chat call's options carry these (a forward option each stage gets).
  Value expected_all_chat_options = Core::get(fixture, "expected_chat_options_all_subset");
  if (!expected_all_chat_options.is_null()) {
    if (client.chat_options.empty()) throw AxError("fixture", "fixture expected chat options but none were recorded");
    for (size_t index = 0; index < client.chat_options.size(); ++index) assert_subset(client.chat_options[index], expected_all_chat_options, "chat options " + std::to_string(index));
  }
  // The stage identity each chat call carried, in call order.
  Value expected_stage_identities = Core::get(fixture, "expected_chat_stage_identities");
  if (!expected_stage_identities.is_null()) {
    Value identities = Value::array();
    for (const auto& options : client.chat_options) {
      Value identity = Core::get(options, "stageIdentity");
      if (identity.is_null()) identity = Core::get(options, "stage_identity");
      Core::append(identities, identity);
    }
    assert_equal(identities, expected_stage_identities, "chat stage identities");
  }
  assert_agent_turn_records(*ag, fixture, turn_records);
  Value expected_reply_contracts = Core::get(fixture, "expected_reply_contracts", Value::object());
  for (const auto& stage : std::vector<std::string>{"executor", "distiller"}) {
    Value expected_contract = Core::get(expected_reply_contracts, stage);
    if (!expected_contract.is_null()) assert_equal(ag->get_reply_contract(stage), expected_contract, stage + " reply contract");
  }
  Value exact_projection = Core::get(fixture, "exact_observable_projection", Value::object());
  if (!Core::get(exact_projection, "stateRoundtrip").is_null()) assert_equal(state_roundtrip_projection, Core::get(exact_projection, "stateRoundtrip"), "exact agent state roundtrip projection");
  if (!Core::get(exact_projection, "ranking").is_null()) {
    std::string executor_system;
    std::string executor_user;
    for (const auto& request : client.requests) {
      Value prompt = Core::get(request, "chat_prompt", Core::get(request, "chatPrompt", Value::array()));
      std::string system_text;
      std::string user_text;
      for (const auto& raw_message : Core::iter(prompt)) {
        std::string role = display(Core::get(raw_message, "role", ""));
        std::string content = display(Core::get(raw_message, "content", ""));
        if (role == "system") system_text += content + "\n";
        if (role == "user") user_text += content + "\n";
      }
      if (system_text.find("You (`executor`)") != std::string::npos) {
        executor_system = system_text;
        executor_user = user_text;
        break;
      }
    }
    Value matches = Value::object();
    for (const auto& probe : Core::iter(Core::get(fixture, "ranking_probe", Value::array()))) {
      std::string label = display(Core::get(probe, "label", ""));
      std::string needle = display(Core::get(probe, "needle", ""));
      Core::set(matches, label, executor_user.find(needle) != std::string::npos);
    }
    Value actual_ranking = object({
        {"hasLikelyRelevant", executor_system.find("Likely Relevant") != std::string::npos},
        {"matches", matches},
    });
    assert_equal(actual_ranking, Core::get(exact_projection, "ranking"), "exact agent ranking projection");
  }
  Value expected_stage_requests = Core::get(exact_projection, "stageRequests");
  if (!expected_stage_requests.is_null()) {
    Value actual_stage_requests = Value::array();
    for (const auto& request : client.requests) {
      Value prompt = Core::get(request, "chat_prompt", Core::get(request, "chatPrompt", Value::array()));
      std::string system_text;
      std::string user_text;
      for (const auto& raw_message : Core::iter(prompt)) {
        std::string role = display(Core::get(raw_message, "role", ""));
        Value raw_content = Core::get(raw_message, "content", "");
        std::string content = raw_content.is_string() ? display(raw_content) : stringify(raw_content);
        if (role == "system") system_text += content + "\n";
        if (role == "user") user_text += content + "\n";
      }
      std::string stage = system_text.find("You (`distiller`)") != std::string::npos ? "distiller"
          : system_text.find("You (`executor`)") != std::string::npos ? "executor" : "responder";
      Core::append(actual_stage_requests, object({
          {"stage", stage},
          {"availableSkills", semantic_available_skills_index(system_text)},
          {"loadedSkills", semantic_prompt_field(user_text, "Loaded Skills")},
          {"memories", semantic_prompt_field(user_text, "Memories")},
          {"relevanceHints", semantic_prompt_field(user_text, "Relevance Hints")},
      }));
    }
    assert_equal(actual_stage_requests, expected_stage_requests, "exact agent stage request projection");
  }
  for(auto key:Core::iter(Core::map_keys(Core::get(fixture,"expected_mcp_calls",Value::object())))){Array actual;for(auto request:mcp_transports.at(display(key))->requests){if(display(Core::get(request,"method"))=="tools/call"){auto params=Core::get(request,"params");actual.push_back(object({{"name",Core::get(params,"name")},{"arguments",Core::get(params,"arguments")}}));}}auto expected=Core::get(Core::get(fixture,"expected_mcp_calls"),key);assert_subset(Value(actual),expected,"delegated MCP calls");assert_subset(expected,Value(actual),"delegated MCP call fields");}
  // Each stage's first request in full: every message's role and content.
  for (auto spec : Core::iter(Core::get(fixture, "expected_stage_first_requests", Value::array()))) {
    size_t index = static_cast<size_t>(std::stoul(display(Core::get(spec, "index"))));
    std::string stage = display(Core::get(spec, "stage"));
    if (index >= client.requests.size()) throw AxError("fixture", "no request " + std::to_string(index) + " for the " + stage + " stage");
    Array actual;
    for (auto message : Core::iter(Core::get(client.requests.at(index), "chat_prompt", Value::array()))) {
      actual.push_back(object({{"role", Core::get(message, "role")}, {"content", Core::get(message, "content")}}));
    }
    assert_equal(Value(actual), Core::get(spec, "messages"), stage + " first request");
  }
  const auto expected_report = Core::get(fixture, "expected_stage_report");
  if (!expected_report.is_null()) {
    const auto report = ag->get_last_run_report();
    assert_equal(Core::get(report, "status"), Core::get(expected_report, "status"), "agent stage report status");
    Array events;
    for (const auto& event : Core::iter(Core::get(report, "events"))) {
      events.push_back(object({{"path", Core::get(event, "path")}, {"status", Core::get(event, "status")}}));
    }
    assert_equal(Value(events), Core::get(expected_report, "events"), "agent stage report events");
  }
  const auto expected_decisions = Core::get(fixture, "expected_decision_requests");
  if (!expected_decisions.is_null()) {
    assert_equal(Value(static_cast<double>(decision->requests.size())), expected_decisions, "advisory requests");
  }
  for(auto check:Core::iter(Core::get(fixture,"expected_request_checks",Value::array()))){const auto& requests=Core::truthy(Core::get(check,"decision"))?decision->requests:client.requests;auto request=requests.at(static_cast<size_t>(std::stoul(display(Core::get(check,"index")))));auto text=stringify(request);for(auto value:Core::iter(Core::get(check,"contains",Value::array())))if(text.find(display(value))==std::string::npos)throw AxError("fixture","Child request missing "+display(value));for(auto value:Core::iter(Core::get(check,"not_contains",Value::array())))if(text.find(display(value))!=std::string::npos)throw AxError("fixture","Child request exposed "+display(value));if(Core::truthy(Core::get(check,"functions_absent"))&&Core::truthy(Core::get(request,"functions")))throw AxError("fixture","Agent runtime tools leaked into native functions");}
  Value expected_contains = Core::get(fixture, "expected_request_contains");
  if (!expected_contains.is_null()) {
    std::string request_text = stringify(Value(client.requests));
    for (const auto& item : Core::iter(expected_contains)) {
      if (request_text.find(display(item)) == std::string::npos) throw AxError("fixture", "agent request missing " + display(item) + ": " + request_text);
    }
  }
  Value expected_absent = Core::get(fixture, "expected_stage_request_not_contains");
  if (!expected_absent.is_null()) {
    for (const auto& raw : Core::iter(expected_absent)) {
      int index = static_cast<int>(std::stoul(display(Core::get(raw, "index", 0))));
      std::string text = index < static_cast<int>(client.requests.size()) ? stringify(client.requests[static_cast<size_t>(index)]) : "";
      for (const auto& item : Core::iter(Core::get(raw, "absent", Value::array()))) {
        if (text.find(display(item)) != std::string::npos) throw AxError("fixture", "agent request unexpectedly contained " + display(item));
      }
    }
  }
  Value expected_cached = Core::get(fixture, "expected_cached_request_indices");
  if (!expected_cached.is_null()) {
    for (const auto& raw_index : Core::iter(expected_cached)) {
      int index = static_cast<int>(std::stoul(display(raw_index)));
      if (index >= static_cast<int>(client.requests.size())) throw AxError("fixture", "missing cached request index " + std::to_string(index));
      bool has_cache = false;
      for (const auto& raw_message : Core::iter(Core::get(client.requests[static_cast<size_t>(index)], "chat_prompt", Value::array()))) {
        if (Core::truthy(Core::get(raw_message, "cache", false))) {
          has_cache = true;
          break;
        }
      }
      if (!has_cache) throw AxError("fixture", "agent request did not contain a cached prompt message");
    }
  }
  if (!Core::get(fixture, "expected_chat_log_subset").is_null()) assert_list_subset(ag->get_chat_log(), Core::get(fixture, "expected_chat_log_subset"), "agent chat log");
  if (!Core::get(fixture, "expected_state").is_null()) assert_subset(ag->get_state(), Core::get(fixture, "expected_state"), "agent state");
  if (!Core::get(fixture, "expected_playbook_state").is_null()) {
    AxPlaybook* handle = ag->get_playbook();
    assert_equal(handle ? handle->get_state() : Value(), Core::get(fixture, "expected_playbook_state"), "agent playbook state");
  }
  if (!Core::get(fixture, "expected_playbook_state_before_forward").is_null()) {
    assert_equal(playbook_state_before_forward, Core::get(fixture, "expected_playbook_state_before_forward"), "agent playbook state before the first forward");
  }
  if (Core::truthy(Core::get(fixture, "expected_playbook_wall_clock", false))) {
    AxPlaybook* handle = ag->get_playbook();
    Value state = handle ? handle->get_state() : Value::object();
    assert_wall_clock_timestamps(
        {Core::get(Core::get(state, "playbook"), "updatedAt"), Core::get(Core::get(Core::get(state, "artifact"), "playbook"), "updatedAt")},
        wall_clock_start, std::chrono::system_clock::now(), "agent playbook updatedAt");
  }
  if (Core::truthy(Core::get(fixture, "expected_playbook_config_unchanged", false))) {
    // The caller's playbook config, less the student client the runner added,
    // is what the fixture passed.
    Value actual = Value::object();
    for (const auto& kv : conf_entries(playbook_config)) {
      if (kv.first != "studentAI") Core::set(actual, kv.first, kv.second);
    }
    assert_equal(actual, fixture_playbook_config, "caller's playbook config");
  }
  Value exported = ag->export_runtime_state();
  if (!Core::get(fixture, "expected_runtime_contract_subset").is_null()) assert_subset(ag->get_runtime_contract(), Core::get(fixture, "expected_runtime_contract_subset"), "runtime contract");
  if (!Core::get(fixture, "expected_exported_state_subset").is_null()) assert_subset(exported, Core::get(fixture, "expected_exported_state_subset"), "runtime state");
  for (const auto& spec : std::vector<std::array<std::string, 3>>{
           {"expected_loaded_skill_docs", "loaded_skill_docs", "loaded skills exact"},
           {"expected_loaded_memories", "loaded_memories", "loaded memories exact"},
           {"expected_used_skills", "used_skills", "used skills exact"},
           {"expected_used_memories", "used_memories", "used memories exact"}}) {
    if (!Core::get(fixture, spec[0]).is_null()) assert_equal(Core::get(exported, spec[1], Value::array()), Core::get(fixture, spec[0]), spec[2]);
  }
  if (!Core::get(fixture, "expected_context_events_subset").is_null()) assert_list_subset(Core::get(exported, "context_events", Value::array()), Core::get(fixture, "expected_context_events_subset"), "agent context events");
  if (!Core::get(fixture, "expected_action_log_subset").is_null()) assert_list_subset(Core::get(exported, "action_log", Value::array()), Core::get(fixture, "expected_action_log_subset"), "action log");
  if (runtime && !Core::get(fixture, "expected_executed").is_null()) assert_equal(Value(runtime->executed), Core::get(fixture, "expected_executed"), "executed code");
  assert_agent_trace(*ag, fixture);
}

static void assert_agent_turn_records(AxAgent& ag, Value fixture, Value turn_records) {
  Value expected_turn_records = Core::get(fixture, "expected_turn_records");
  if (!expected_turn_records.is_null()) assert_equal(turn_records, expected_turn_records, "turn records");
  // The stage identity of each turn record, in order.
  Value expected_identities = Core::get(fixture, "expected_turn_record_identities");
  if (!expected_identities.is_null()) {
    Value identities = Value::array();
    for (const auto& record : Core::iter(turn_records)) Core::append(identities, Core::get(record, "identity"));
    assert_equal(identities, expected_identities, "turn record identities");
  }
  Value expected = Core::get(fixture, "expected_logged_session_options");
  if (expected.is_null()) return;
  // With onTurnRecord set, each logged create_session entry, in the action
  // log and in the trace, keeps the run's JSON options without the
  // callback's handle.
  Value trace = ag.export_trace();
  Value payloads = Value::array();
  for (const auto& event : Core::iter(Core::get(trace, "events", Value::array()))) {
    Value payload = Core::get(event, "payload");
    if (payload.is_object()) Core::append(payloads, payload);
  }
  for (const auto& [label, entries] : std::vector<std::pair<std::string, Value>>{{"action log", ag.get_action_log()}, {"trace", payloads}}) {
    size_t logged = 0;
    for (const auto& entry : Core::iter(entries)) {
      if (display(Core::get(entry, "action", "")) != "create_session") continue;
      ++logged;
      Value options = Core::get(entry, "options", Value::object());
      assert_subset(options, expected, label + " create_session options");
      for (const std::string key : {"onTurnRecord", "on_turn_record"}) {
        if (Core::truthy(Core::map_contains(options, key))) throw AxError("fixture", label + " create_session options log " + key);
      }
    }
    if (logged == 0) throw AxError("fixture", label + " has no create_session entry");
  }
}

static void assert_agent_trace(AxAgent& ag, Value fixture) {
  if (!Core::get(fixture, "expected_usage_subset").is_null()) assert_subset(ag.get_usage(), Core::get(fixture, "expected_usage_subset"), "agent usage");
  if (!Core::get(fixture, "expected_chat_log_length").is_null()) assert_equal(Value(static_cast<double>(Core::iter(ag.get_chat_log()).size())), Core::get(fixture, "expected_chat_log_length"), "agent chat log length");
  Value trace = ag.export_trace();
  if (!Core::get(fixture, "expected_trace_subset").is_null()) assert_subset(trace, Core::get(fixture, "expected_trace_subset"), "agent trace");
  if (!Core::get(fixture, "expected_trace_event_kinds").is_null()) {
    Value kinds = Value::array();
    for (const auto& event : Core::iter(Core::get(trace, "events", Value::array()))) {
      Core::append(kinds, Core::get(event, "kind", ""));
    }
    assert_equal(kinds, Core::get(fixture, "expected_trace_event_kinds"), "agent trace event kinds");
  }
  if (Core::truthy(Core::get(fixture, "replay_trace", false))) {
    Value replay_fixtures = Core::get(fixture, "replay_fixtures", Value::object());
    if (!Core::get(fixture, "expected_trace_event_kinds").is_null() && Core::get(replay_fixtures, "expected_event_kinds").is_null()) {
      Core::set(replay_fixtures, "expected_event_kinds", Core::get(fixture, "expected_trace_event_kinds"));
    }
    if (!Core::get(fixture, "expected_output").is_null() && Core::get(replay_fixtures, "expected_output").is_null()) {
      Core::set(replay_fixtures, "expected_output", Core::get(fixture, "expected_output"));
    }
    Value replayed = ag.replay_trace(trace, replay_fixtures);
    if (!Core::get(fixture, "expected_replay_result_subset").is_null()) assert_subset(replayed, Core::get(fixture, "expected_replay_result_subset"), "agent replay");
    else assert_subset(replayed, object({{"ok", true}, {"status", "replayed"}}), "agent replay");
  }
}

static void run_agent_runtime_policy(Value fixture) {
  std::unique_ptr<AxAgent> ag;
  try {
    ag = std::make_unique<AxAgent>(Core::get(fixture, "signature", "question:string -> answer:string"), Core::get(fixture, "options", Value::object()));
    if (!Core::get(fixture, "set_signature").is_null()) ag->set_signature(Core::get(fixture, "set_signature"));
    if (!Core::get(fixture, "discover").is_null()) {
      Value result = ag->discover(Core::get(fixture, "discover", Value::object()));
      if (!Core::get(fixture, "expected_discover_result").is_null()) assert_equal(result, Core::get(fixture, "expected_discover_result"), "discover result");
    }
    if(!Core::get(fixture,"native_cases").is_null()) {
      Value state=Core::_agent_factory(Core::get(fixture,"signature","question:string -> answer:string"),Core::get(fixture,"options",Value::object()));
      if(!Core::get(fixture,"discover").is_null())Core::_agent_discover(state,Core::get(fixture,"discover"));
      for(const auto& item:as_array(Core::get(fixture,"native_cases"))){Value names=Value::array();for(const auto& tool:as_array(Core::_agent_native_callables(state,Core::get(item,"features",Value::object()),Core::get(item,"options",Value::object()))))Core::append(names,Core::get(tool,"qualified_name"));assert_equal(names,Core::get(item,"expected"),"native agent selection");}
    }
    if (!Core::get(fixture, "recall").is_null()) {
      Value result = ag->recall(Core::get(fixture, "recall", Value::array()));
      if (!Core::get(fixture, "expected_recall_result").is_null()) assert_equal(result, Core::get(fixture, "expected_recall_result"), "recall result");
    }
    if (!Core::get(fixture, "used").is_null()) {
      Value used = Core::get(fixture, "used");
      Value result = ag->used(Core::get(used, "id"), Core::get(used, "reason", ""), Core::get(used, "stage", "executor"));
      if (!Core::get(fixture, "expected_used_result").is_null()) assert_equal(result, Core::get(fixture, "expected_used_result"), "used result");
    }
    if (!Core::get(fixture, "invoke_callable").is_null()) {
      Value call = Core::get(fixture, "invoke_callable");
      Value result = ag->invoke_callable(Core::get(call, "qualified_name", Core::get(call, "name", "")), Core::get(call, "args", Value::object()));
      if (!Core::get(fixture, "expected_callable_result_subset").is_null()) assert_subset(result, Core::get(fixture, "expected_callable_result_subset"), "callable result");
    }
    if (!Core::get(fixture, "replay_trace_input").is_null()) {
      Value result = ag->replay_trace(Core::get(fixture, "replay_trace_input", Value::object()), Core::get(fixture, "replay_fixtures", Value::object()));
      if (!Core::get(fixture, "expected_replay_result_subset").is_null()) assert_subset(result, Core::get(fixture, "expected_replay_result_subset"), "agent replay");
    }
    if (!Core::get(fixture, "restore_runtime_state").is_null()) ag->restore_runtime_state(Core::get(fixture, "restore_runtime_state"));
    if (!Core::get(fixture, "context_operation").is_null()) {
      Value context_state = ag->export_runtime_state();
      Value result = Core::_agent_context_fixture_result(context_state, fixture);
      if (!Core::get(fixture, "expected_context_result").is_null()) assert_equal(result, Core::get(fixture, "expected_context_result"), "agent context result");
      if (!Core::get(fixture, "expected_context_result_subset").is_null()) assert_subset(result, Core::get(fixture, "expected_context_result_subset"), "agent context result");
      if (!Core::get(fixture, "expected_context_events_subset").is_null()) {
        Value exported_context = Core::get(result, "exported", Value::object());
        assert_list_subset(Core::get(exported_context, "context_events", Value::array()), Core::get(fixture, "expected_context_events_subset"), "agent context events");
      }
    }
    if (!Core::get(fixture, "final_payload").is_null()) assert_equal(Core::_normalize_agent_final_payload(Core::get(fixture, "final_payload")), Core::get(fixture, "expected_final_payload"), "final payload");
    if (!Core::get(fixture, "clarification_payload").is_null()) assert_equal(Core::_normalize_agent_clarification_payload(Core::get(fixture, "clarification_payload")), Core::get(fixture, "expected_clarification_payload"), "clarification payload");
  } catch (const AxError& error) {
    Value expected = Core::get(fixture, "expected_error_contains");
    if (expected.is_null()) throw;
    if (std::string(error.what()).find(display(expected)) == std::string::npos) throw AxError("fixture", std::string("expected error containing ") + display(expected) + ", got " + error.what());
    return;
  }
  if (!Core::get(fixture, "expected_error_contains").is_null()) throw AxError("fixture", "expected agent runtime policy fixture to fail");
  if (!Core::get(fixture, "expected_runtime_contract_subset").is_null()) assert_subset(ag->get_runtime_contract(), Core::get(fixture, "expected_runtime_contract_subset"), "runtime contract");
  // Each stage's reply contract, from the agent and from its signature and
  // options alone (AxAgent::reply_contract_for); both are TS's.
  Value expected_static_contracts = Core::get(fixture, "expected_reply_contracts", Value::object());
  for (const std::string stage : {"executor", "distiller"}) {
    Value expected_contract = Core::get(expected_static_contracts, stage);
    if (expected_contract.is_null()) continue;
    assert_equal(ag->get_reply_contract(stage), expected_contract, stage + " reply contract");
    assert_equal(AxAgent::reply_contract_for(Core::get(fixture, "signature", "question:string -> answer:string"), Core::get(fixture, "options", Value::object()), stage), expected_contract, stage + " reply contract without an agent");
  }
  if (!Core::get(fixture, "expected_policy_subset").is_null()) assert_subset(ag->get_policy(), Core::get(fixture, "expected_policy_subset"), "agent policy");
  if (!Core::get(fixture, "expected_policy_registry_subset").is_null()) assert_subset(ag->get_policy_registry(), Core::get(fixture, "expected_policy_registry_subset"), "policy registry");
  if (!Core::get(fixture, "expected_state_subset").is_null()) assert_subset(ag->get_state(), Core::get(fixture, "expected_state_subset"), "agent state");
  Value registry = ag->get_policy_registry();
  if (!Core::get(fixture, "expected_actor_primitives_subset").is_null()) assert_list_subset(Core::get(registry, "actor_primitives", Value::array()), Core::get(fixture, "expected_actor_primitives_subset"), "actor primitives");
  if (!Core::get(fixture, "expected_protocol_actions_subset").is_null()) assert_list_subset(Core::get(registry, "protocol_actions", Value::array()), Core::get(fixture, "expected_protocol_actions_subset"), "protocol actions");
  if (!Core::get(fixture, "expected_runtime_globals_subset").is_null()) assert_list_subset(Core::get(registry, "runtime_globals", Value::array()), Core::get(fixture, "expected_runtime_globals_subset"), "runtime globals");
  if (!Core::get(fixture, "expected_host_boundaries_subset").is_null()) assert_list_subset(Core::get(registry, "host_boundaries", Value::array()), Core::get(fixture, "expected_host_boundaries_subset"), "host boundaries");
  if (!Core::get(fixture, "expected_callable_inventory_subset").is_null()) assert_list_subset(ag->get_callable_inventory(), Core::get(fixture, "expected_callable_inventory_subset"), "callable inventory");
  if (!Core::get(fixture, "expected_discovery_catalog_subset").is_null()) assert_list_subset(ag->get_discovery_catalog(), Core::get(fixture, "expected_discovery_catalog_subset"), "discovery catalog");
  Value exported = ag->export_runtime_state();
  if (!Core::get(fixture, "expected_discovered_tool_docs_subset").is_null()) assert_list_subset(Core::get(exported, "discovered_tool_docs", Value::array()), Core::get(fixture, "expected_discovered_tool_docs_subset"), "discovered tools");
  if (!Core::get(fixture, "expected_loaded_skill_docs_subset").is_null()) assert_list_subset(Core::get(exported, "loaded_skill_docs", Value::array()), Core::get(fixture, "expected_loaded_skill_docs_subset"), "loaded skills");
  if (!Core::get(fixture, "expected_loaded_memories_subset").is_null()) assert_list_subset(Core::get(exported, "loaded_memories", Value::array()), Core::get(fixture, "expected_loaded_memories_subset"), "loaded memories");
  if (!Core::get(fixture, "expected_used_memories_subset").is_null()) assert_list_subset(Core::get(exported, "used_memories", Value::array()), Core::get(fixture, "expected_used_memories_subset"), "used memories");
  if (!Core::get(fixture, "expected_used_skills_subset").is_null()) assert_list_subset(Core::get(exported, "used_skills", Value::array()), Core::get(fixture, "expected_used_skills_subset"), "used skills");
  if (!Core::get(fixture, "expected_guidance_log_subset").is_null()) assert_list_subset(Core::get(exported, "guidance_log", Value::array()), Core::get(fixture, "expected_guidance_log_subset"), "guidance log");
  if (!Core::get(fixture, "expected_function_call_traces_subset").is_null()) assert_list_subset(Core::get(exported, "function_call_traces", Value::array()), Core::get(fixture, "expected_function_call_traces_subset"), "function call traces");
  if (!Core::get(fixture, "expected_policy_trace_subset").is_null()) assert_list_subset(Core::get(exported, "policy_trace", Value::array()), Core::get(fixture, "expected_policy_trace_subset"), "policy trace");
  if (!Core::get(fixture, "expected_exported_state_subset").is_null()) assert_subset(exported, Core::get(fixture, "expected_exported_state_subset"), "exported runtime state");
  if (!Core::get(fixture, "expected_optimizer_metadata_subset").is_null()) assert_subset(ag->get_optimizer_metadata(), Core::get(fixture, "expected_optimizer_metadata_subset"), "optimizer metadata");
  assert_agent_trace(*ag, fixture);
}

static void run_agent_runtime_session(Value fixture) {
  AxAgent ag(Core::get(fixture, "signature", "question:string -> answer:string"), Core::get(fixture, "options", Value::object()));
  ScriptedCodeRuntime runtime(Core::get(fixture, "runtime_script", Value::array()), "JavaScript", "", Core::get(fixture, "runtime_capabilities", Value::object()));
  Value result;
  bool caught_expected_error = false;
  try {
    std::string operation = display(Core::get(fixture, "operation", "test"));
    if (operation == "test") {
      result = ag.test(runtime, Core::get(fixture, "code", ""), Core::get(fixture, "context_values", Core::get(fixture, "input", Value::object())), Core::get(fixture, "runtime_options", Value::object()));
    } else if (operation == "steps") {
      for (const auto& raw_step : as_array(Core::get(fixture, "steps", Value::array()))) {
        Value step = raw_step;
        if (!Core::get(step, "restore_session_state").is_null()) ag.restore_session_state(Core::get(step, "restore_session_state"));
        result = ag.execute_actor_step(runtime, Core::get(step, "code", ""), Core::get(step, "values", Core::get(fixture, "context_values", Core::get(fixture, "input", Value::object()))), Core::get(step, "options", Value::object()));
        if (Core::truthy(Core::get(step, "inspect", false))) ag.inspect_runtime();
        if (Core::truthy(Core::get(step, "export_session_state", false))) ag.export_session_state();
      }
      if (Core::truthy(Core::get(fixture, "close_runtime_session", false))) ag.close_runtime_session();
    } else if (operation == "reserved") {
      result = ag.test(runtime, Core::get(fixture, "code", ""), Core::get(fixture, "context_values", Value::object()), Value::object());
    } else {
      throw AxError("fixture", "unknown agent runtime session operation " + operation);
    }
  } catch (const AxError& error) {
    Value expected = Core::get(fixture, "expected_error_contains");
    if (expected.is_null()) throw;
    if (std::string(error.what()).find(display(expected)) == std::string::npos) throw AxError("fixture", std::string("expected error containing ") + display(expected) + ", got " + error.what());
    caught_expected_error = true;
  }
  if (!Core::get(fixture, "expected_error_contains").is_null() && !caught_expected_error) throw AxError("fixture", "expected agent runtime session fixture to fail");
  if (!Core::get(fixture, "expected_result_subset").is_null()) assert_subset(result, Core::get(fixture, "expected_result_subset"), "runtime result");
  if (!Core::get(fixture, "expected_result").is_null()) assert_equal(result, Core::get(fixture, "expected_result"), "runtime result");
  Value exported = ag.export_runtime_state();
  if (!Core::get(fixture, "expected_exported_state_subset").is_null()) assert_subset(exported, Core::get(fixture, "expected_exported_state_subset"), "runtime state");
  if (!Core::get(fixture, "expected_action_log_subset").is_null()) assert_list_subset(Core::get(exported, "action_log", Value::array()), Core::get(fixture, "expected_action_log_subset"), "action log");
  if (!Core::get(fixture, "expected_status_log_subset").is_null()) assert_list_subset(Core::get(exported, "status_log", Value::array()), Core::get(fixture, "expected_status_log_subset"), "status log");
  if (!Core::get(fixture, "expected_session_count").is_null() && runtime.sessions.size() != static_cast<size_t>(std::stoi(display(Core::get(fixture, "expected_session_count"))))) {
    throw AxError("fixture", "expected session count mismatch");
  }
  if (!Core::get(fixture, "expected_closed_session_count").is_null()) {
    size_t closed_count = 0;
    for (const auto& session : runtime.sessions) if (session->closed) closed_count++;
    if (closed_count != static_cast<size_t>(std::stoi(display(Core::get(fixture, "expected_closed_session_count"))))) {
      throw AxError("fixture", "expected closed session count mismatch");
    }
  }
  if (!Core::get(fixture, "expected_executed").is_null()) assert_equal(Value(runtime.executed), Core::get(fixture, "expected_executed"), "executed code");
  if (!Core::get(fixture, "expected_create_globals_subset").is_null()) {
    if (runtime.create_requests.empty()) throw AxError("fixture", "expected at least one runtime create_session request");
    assert_subset(Core::get(runtime.create_requests.back(), "globals", Value::object()), Core::get(fixture, "expected_create_globals_subset"), "runtime create globals");
  }
  if (!Core::get(fixture, "expected_create_options_subset").is_null()) {
    if (runtime.create_requests.empty()) throw AxError("fixture", "expected at least one runtime create_session request");
    assert_subset(Core::get(runtime.create_requests.back(), "options", Value::object()), Core::get(fixture, "expected_create_options_subset"), "runtime create options");
  }
  if (!Core::get(fixture, "expected_execute_options_subset").is_null()) {
    if (runtime.execute_options.empty()) throw AxError("fixture", "expected at least one runtime execute request");
    assert_subset(runtime.execute_options.back(), Core::get(fixture, "expected_execute_options_subset"), "runtime execute options");
  }
  if (!Core::get(fixture, "expected_absent_execute_options").is_null()) {
    if (runtime.execute_options.empty()) throw AxError("fixture", "expected at least one runtime execute request");
    for (const auto& options : runtime.execute_options) {
      for (const auto& key : as_array(Core::get(fixture, "expected_absent_execute_options", Value::array()))) {
        if (!Core::get(options, display(key), Value()).is_null()) throw AxError("fixture", "runtime execute options unexpectedly contained " + display(key));
      }
    }
  }
  if (!Core::get(fixture, "expected_runtime_inspection").is_null()) assert_equal(Core::get(exported, "runtime_inspection", Value()), Core::get(fixture, "expected_runtime_inspection"), "runtime inspection");
  if (!Core::get(fixture, "expected_runtime_inspection_contains").is_null()) {
    std::string actual_inspection = display(Core::get(exported, "runtime_inspection", Value()));
    std::string expected_fragment = display(Core::get(fixture, "expected_runtime_inspection_contains"));
    if (actual_inspection.find(expected_fragment) == std::string::npos) throw AxError("fixture", "runtime inspection expected fragment missing");
  }
  if (!Core::get(fixture, "expected_absent_runtime_session_globals").is_null()) {
    Value globals = Core::get(Core::get(exported, "runtime_session_state", Value::object()), "globals", Value::object());
    for (const auto& key : as_array(Core::get(fixture, "expected_absent_runtime_session_globals", Value::array()))) {
      if (!Core::get(globals, display(key), Value()).is_null()) throw AxError("fixture", "runtime session globals unexpectedly contained " + display(key));
    }
  }
  assert_agent_trace(ag, fixture);
}

static Value runtime_adapter_call(Value spec) {
  std::string name = display(Core::get(spec, "name", ""));
  Value args = Core::get(spec, "args", Value::array());
  Value kwargs = Core::get(spec, "kwargs", Value::object());
  if (name == "result") return RuntimeEnvelope::result(Core::get(args, 0));
  if (name == "error") return RuntimeEnvelope::error(Core::get(args, 0, ""), Core::get(args, 1, Core::get(kwargs, "category", "runtime")));
  if (name == "session_closed") return RuntimeEnvelope::session_closed(Core::get(args, 0, "session closed"));
  if (name == "timeout") return RuntimeEnvelope::timeout(Core::get(args, 0, "execution timed out"));
  if (name == "final") return RuntimeEnvelope::final_payload(args);
  if (name == "ask_clarification") return RuntimeEnvelope::ask_clarification(args);
  if (name == "discover") return RuntimeEnvelope::discover(Core::get(args, 0, Value::object()));
  if (name == "recall") return RuntimeEnvelope::recall(Core::get(args, 0, Value::array()));
  if (name == "used") return RuntimeEnvelope::used(Core::get(args, 0, Value::object()), Core::get(kwargs, "reason"), Core::get(kwargs, "stage"));
  if (name == "status") return RuntimeEnvelope::status(Core::get(args, 0, "success"), Core::get(args, 1, ""));
  if (name == "guide_agent") return RuntimeEnvelope::guide_agent(Core::get(args, 0, ""), Core::get(args, 1));
  throw AxError("fixture", "unknown runtime adapter helper " + name);
}

static void run_agent_runtime_adapter(Value fixture) {
  if (!Core::get(fixture, "capabilities").is_null()) {
    Value raw = Core::get(fixture, "capabilities", Value::object());
    RuntimeCapabilities capabilities;
    capabilities.inspect = Core::truthy(Core::get(raw, "inspect", true));
    capabilities.snapshot = Core::truthy(Core::get(raw, "snapshot", true));
    capabilities.patch = Core::truthy(Core::get(raw, "patch", true));
    capabilities.abort = Core::truthy(Core::get(raw, "abort", false));
    capabilities.language = display(Core::get(raw, "language", "JavaScript"));
    capabilities.usage_instructions = display(Core::get(raw, "usage_instructions", ""));
    if (!Core::get(fixture, "expected_capabilities").is_null()) assert_subset(capabilities.to_value(), Core::get(fixture, "expected_capabilities"), "runtime capabilities");
  }
  for (const auto& raw_spec : Core::iter(Core::get(fixture, "helper_calls", Value::array()))) {
    Value spec = raw_spec;
    Value actual = runtime_adapter_call(spec);
    if (!Core::get(spec, "expected").is_null()) assert_equal(actual, Core::get(spec, "expected"), "runtime helper");
    if (!Core::get(spec, "expected_subset").is_null()) assert_subset(actual, Core::get(spec, "expected_subset"), "runtime helper");
    if (Core::truthy(Core::get(spec, "normalize", false))) {
      Value normalized = Core::_normalize_agent_runtime_step_result(actual, Core::get(spec, "code", "<adapter>"));
      if (!Core::get(spec, "expected_normalized_subset").is_null()) assert_subset(normalized, Core::get(spec, "expected_normalized_subset"), "normalized runtime helper");
    }
  }
  if (!Core::get(fixture, "run_session").is_null()) {
    Value session_fixture = Value::object();
    Core::set(session_fixture, "signature", Core::get(fixture, "signature", "question:string -> answer:string"));
    Core::set(session_fixture, "operation", "test");
    Core::set(session_fixture, "code", "adapter()");
    Core::set(session_fixture, "context_values", Core::get(fixture, "context_values", object({{"question", "adapter"}})));
    Core::set(session_fixture, "runtime_script", array({object({{"expected_code", "adapter()"}, {"result", runtime_adapter_call(Core::get(fixture, "run_session"))}})}));
    if (!Core::get(fixture, "expected_result_subset").is_null()) Core::set(session_fixture, "expected_result_subset", Core::get(fixture, "expected_result_subset"));
    if (!Core::get(fixture, "expected_action_log_subset").is_null()) Core::set(session_fixture, "expected_action_log_subset", Core::get(fixture, "expected_action_log_subset"));
    if (!Core::get(fixture, "expected_trace_event_kinds").is_null()) Core::set(session_fixture, "expected_trace_event_kinds", Core::get(fixture, "expected_trace_event_kinds"));
    if (!Core::get(fixture, "expected_closed_session_count").is_null()) Core::set(session_fixture, "expected_closed_session_count", Core::get(fixture, "expected_closed_session_count"));
    run_agent_runtime_session(session_fixture);
  }
}

struct ProtocolFixtureTransport : RuntimeTransport {
  std::string mode;
  int next_session = 0;
  Object sessions;

  explicit ProtocolFixtureTransport(Value fixture_mode) : mode(display(fixture_mode.is_null() ? Value("normal") : fixture_mode)) {}

  Value fail(Value id, const std::string& category, const std::string& message) {
    return object({{"id", std::move(id)}, {"ok", false}, {"error", object({{"category", category}, {"message", message}})}});
  }

  Value ok(Value id, Value result, Value session_id = Value()) {
    Value out = object({{"id", std::move(id)}, {"ok", true}, {"result", std::move(result)}});
    if (!session_id.is_null()) Core::set(out, "session_id", std::move(session_id));
    return out;
  }

  Value snapshot(Value session) {
    Value bindings = Core::get(session, "globals", Value::object());
    Value entry_list = Value::array();
    for (const auto& key : Core::iter(Core::map_keys(bindings))) {
      Core::append(entry_list, object({{"name", key}, {"type", "json"}, {"preview", display(Core::get(bindings, key))}}));
    }
    return object({{"version", 1}, {"entries", entry_list}, {"bindings", bindings}, {"globals", bindings}, {"closed", Core::get(session, "closed", false)}});
  }

  Value call(Value message) override {
    if (mode == "eof") throw AxError("runtime", "runtime protocol process closed without a response (exit code 0)");
    if (mode == "nonzero") throw AxError("runtime", "runtime protocol process closed without a response (exit code 7): fixture stderr before nonzero exit");
    if (mode == "malformed_json") return Value("not an object");
    Value id = mode == "id_mismatch" ? Value("mismatch") : Core::get(message, "id");
    std::string op = display(Core::get(message, "op"));
    if (op == "capabilities") {
      return ok(id, object({
        {"language", "JavaScript"},
        {"usage_instructions", "fixture protocol runtime"},
        {"inspect", mode != "unavailable"},
        {"snapshot", mode != "unavailable"},
        {"patch", mode != "unavailable"},
        {"abort", true}
      }));
    }
    if (op == "create_session") {
      std::string session_id = "s" + std::to_string(++next_session);
      Value payload = Core::get(message, "payload", Value::object());
      Value globals = Core::get(payload, "globals", Value::object());
      Core::set(globals, "__create_options", Core::get(payload, "options", Value::object()));
      sessions[session_id] = object({{"globals", globals}, {"closed", false}});
      return ok(id, object({{"session_id", session_id}}), session_id);
    }
    if (op == "execute") {
      std::string session_id = display(Core::get(message, "session_id"));
      Value session = sessions.count(session_id) ? sessions[session_id] : Value();
      if (session.is_null() || Core::truthy(Core::get(session, "closed", false))) return fail(Core::get(message, "id"), "session_closed", "session closed or unknown");
      Value payload = Core::get(message, "payload", Value::object());
      Value globals = Core::get(session, "globals", Value::object());
      Core::set(globals, "__last_execute_options", Core::get(payload, "options", Value::object()));
      Core::set(session, "globals", globals);
      sessions[session_id] = session;
      std::string code = display(Core::get(payload, "code", ""));
      if (code == "timeout()") return fail(Core::get(message, "id"), "timeout", "fixture timeout");
      if (code == "sessionClosed()") return fail(Core::get(message, "id"), "session_closed", "fixture session closed");
      if (code == "abort()") return fail(Core::get(message, "id"), "abort", "fixture abort");
      if (code == "userError()") return fail(Core::get(message, "id"), "user_error", "fixture user error");
      Core::set(globals, "answer", "fixture");
      Core::set(session, "globals", globals);
      sessions[session_id] = session;
      Value response = ok(id, object({{"type", "final"}, {"args", array({object({{"answer", "fixture"}})})}}), session_id);
      if (mode == "session_mismatch") Core::set(response, "session_id", "wrong-session");
      return response;
    }
    if (op == "inspect_globals") {
      if (mode == "unavailable") return fail(Core::get(message, "id"), "unavailable", "inspectGlobals unavailable");
      Value session_id = Core::get(message, "session_id");
      Value session = sessions.count(display(session_id)) ? sessions[display(session_id)] : Value::object();
      return ok(id, Core::get(session, "globals", Value::object()), session_id);
    }
    if (op == "snapshot_globals") {
      if (mode == "unavailable") return fail(Core::get(message, "id"), "unavailable", "snapshotGlobals unavailable");
      Value session_id = Core::get(message, "session_id");
      Value session = sessions.count(display(session_id)) ? sessions[display(session_id)] : Value::object();
      return ok(id, snapshot(session), session_id);
    }
    if (op == "patch_globals") {
      if (mode == "unavailable") return fail(Core::get(message, "id"), "unavailable", "patchGlobals unavailable");
      std::string session_id = display(Core::get(message, "session_id"));
      Value session = sessions.count(session_id) ? sessions[session_id] : Value::object();
      Value raw = Core::get(Core::get(message, "payload", Value::object()), "globals", Value::object());
      Value bindings = Core::get(raw, "bindings", raw);
      Core::set(session, "globals", bindings);
      sessions[session_id] = session;
      return ok(id, snapshot(session), Value(session_id));
    }
    if (op == "close") {
      std::string session_id = display(Core::get(message, "session_id"));
      Value session = sessions.count(session_id) ? sessions[session_id] : Value::object();
      Core::set(session, "closed", true);
      sessions[session_id] = session;
      return ok(id, object({{"closed", true}}), Value(session_id));
    }
    if (op == "shutdown") return ok(id, object({{"shutdown", true}}));
    return fail(Core::get(message, "id"), "protocol", "unknown runtime protocol op: " + op);
  }
};

static void run_agent_runtime_protocol(Value fixture) {
  ProtocolFixtureTransport transport(Core::get(fixture, "mode", "normal"));
  RuntimeProtocolClient runtime(transport);
  AxCodeSession* session = nullptr;
  try {
    std::string operation = display(Core::get(fixture, "operation", "roundtrip"));
    if (operation == "roundtrip") {
      Value capabilities = Core::get(runtime.request("capabilities", Value(), Value::object(), true), "result");
      if (!Core::get(fixture, "expected_capabilities_subset").is_null()) assert_subset(capabilities, Core::get(fixture, "expected_capabilities_subset"), "protocol capabilities");
      session = runtime.create_session(Core::get(fixture, "create_globals", Value::object()), Core::get(fixture, "create_options", Value::object()));
      Value result = session->execute(Core::get(fixture, "execute_code", "final()"), Core::get(fixture, "execute_options", Value::object()));
      if (!Core::get(fixture, "expected_execute_subset").is_null()) assert_subset(result, Core::get(fixture, "expected_execute_subset"), "protocol execute");
      Value inspected = session->inspect(Value::object());
      if (!Core::get(fixture, "expected_inspect_subset").is_null()) assert_subset(inspected, Core::get(fixture, "expected_inspect_subset"), "protocol inspect");
      Value snapshot = session->snapshot_globals(Value::object());
      if (!Core::get(fixture, "expected_snapshot_subset").is_null()) assert_subset(snapshot, Core::get(fixture, "expected_snapshot_subset"), "protocol snapshot");
      Value patched = session->patch_globals(Core::get(fixture, "patch_globals", Value::object()), Value::object());
      if (!Core::get(fixture, "expected_patch_subset").is_null()) assert_subset(patched, Core::get(fixture, "expected_patch_subset"), "protocol patch");
      Value closed = session->close();
      if (!Core::get(fixture, "expected_close_subset").is_null()) assert_subset(closed, Core::get(fixture, "expected_close_subset"), "protocol close");
      return;
    }
    if (operation == "execute_error") {
      session = runtime.create_session(Core::get(fixture, "create_globals", Value::object()), Core::get(fixture, "create_options", Value::object()));
      Value result = session->execute(Core::get(fixture, "execute_code", "timeout()"), Core::get(fixture, "execute_options", Value::object()));
      if (!Core::get(fixture, "expected_execute_subset").is_null()) assert_subset(result, Core::get(fixture, "expected_execute_subset"), "protocol execute error");
      return;
    }
    if (operation == "unknown_op") {
      runtime.request("unknown_op", Value(), Value::object(), true);
      throw AxError("fixture", "expected unknown protocol op to fail");
    }
    if (operation == "capabilities_error") {
      runtime.request("capabilities", Value(), Value::object(), true);
      throw AxError("fixture", "expected protocol capabilities request to fail");
    }
    if (operation == "unavailable") {
      session = runtime.create_session(Core::get(fixture, "create_globals", Value::object()), Core::get(fixture, "create_options", Value::object()));
      std::string method = display(Core::get(fixture, "method", "inspect_globals"));
      if (method == "snapshot_globals") session->snapshot_globals(Value::object());
      else if (method == "patch_globals") session->patch_globals(Value::object(), Value::object());
      else session->inspect(Value::object());
      throw AxError("fixture", "expected unavailable protocol method to fail");
    }
    if (operation == "session_mismatch") {
      session = runtime.create_session(Core::get(fixture, "create_globals", Value::object()), Core::get(fixture, "create_options", Value::object()));
      runtime.request("execute", "s1", object({{"code", Core::get(fixture, "execute_code", "final()")}, {"options", Value::object()}}), true);
      throw AxError("fixture", "expected protocol session mismatch to fail");
    }
    throw AxError("fixture", "unknown runtime protocol operation " + operation);
  } catch (const AxError& error) {
    Value expected = Core::get(fixture, "expected_error_contains");
    if (!expected.is_null() && std::string(error.what()).find(display(expected)) != std::string::npos) return;
    throw;
  }
}

struct ClientFixture {
  ScriptedTransport transport;
  std::shared_ptr<Value> credential_requests;
  std::unique_ptr<OpenAICompatibleClient> client;

  explicit ClientFixture(Value fixture)
      : transport(Core::get(fixture, "transport_responses", Core::get(fixture, "responses", Value::array()))),
        credential_requests(std::make_shared<Value>(Value::array())),
        client(make_client(fixture, &transport, credential_requests)) {}

  static std::unique_ptr<OpenAICompatibleClient> make_client(Value fixture, Transport* transport, std::shared_ptr<Value> credential_requests) {
    std::string provider = display(Core::provider_normalize_profile(Core::get(fixture, "provider", "openai")));
    Value descriptor = Core::provider_descriptor(provider);
    std::string provider_transport = display(Core::get(descriptor, "transport"));
    std::unique_ptr<OpenAICompatibleClient> client;
    // client_class builds the generic client by its own public constructor.
    if (display(Core::get(fixture, "client_class", "")) == "OpenAICompatibleClient") client = std::make_unique<OpenAICompatibleClient>(options(fixture), transport);
    else if (provider_transport == "gemini-generate-content") client = std::make_unique<GoogleGeminiClient>(provider, options(fixture), transport);
    else if (provider_transport == "anthropic-messages") client = std::make_unique<AnthropicClient>(provider, options(fixture), transport);
    else if (provider_transport == "openai-responses") client = std::make_unique<OpenAIResponsesClient>(provider, options(fixture), transport);
    else client = std::make_unique<OpenAICompatibleClient>(provider,
          provider, options(fixture), transport,
          display(Core::get(descriptor, "defaultModel", "")),
          display(Core::get(descriptor, "defaultEmbedModel", "")));
    Value credential_fixture = Core::get(fixture, "credential_provider_fixture");
    if (!credential_fixture.is_null()) {
      auto calls = std::make_shared<std::size_t>(0);
      Value header_sets = Core::get(credential_fixture, "headers", Value::array());
      client->credential_provider([credential_fixture, header_sets, calls, credential_requests](const AxCredentialRequest& request) {
        Core::append(*credential_requests, object({
            {"profile", request.profile}, {"operation", request.operation},
            {"method", request.method}, {"url", request.url}}));
        Value error = Core::get(credential_fixture, "error");
        if (!error.is_null()) throw AxError("authentication", display(error));
        std::map<std::string, std::string> headers;
        auto sets = as_array(header_sets);
        if (!sets.empty()) {
          std::size_t index = std::min(*calls, sets.size() - 1);
          *calls += 1;
          for (const auto& key : Core::iter(Core::map_keys(sets[index]))) headers[display(key)] = display(Core::get(sets[index], key));
        }
        return headers;
      });
    }
    return client;
  }

  static Value options(Value fixture) {
    Value out = Value::object();
    std::string provider = display(Core::provider_normalize_profile(Core::get(fixture, "provider", "openai")));
    Value descriptor = Core::provider_descriptor(provider);
    std::string default_model = display(Core::get(descriptor, "defaultModel", ""));
    std::string default_embed_model = display(Core::get(descriptor, "defaultEmbedModel", ""));
    Core::set(out, "model", Core::get(fixture, "model", default_model));
    Core::set(out, "embed_model", Core::get(fixture, "embed_model", default_embed_model));
    // no_api_key: the client gets no key argument (the env fixtures).
    if (!Core::truthy(Core::get(fixture, "no_api_key", false))) Core::set(out, "api_key", Core::get(fixture, "api_key", "test-key"));
    Core::set(out, "model_config", Core::get(fixture, "model_config", Value::object()));
    Core::set(out, "options", Core::get(fixture, "service_options", Core::get(fixture, "options", Value::object())));
    for (const std::string& key : {"base_url", "baseUrl", "resource_name", "resourceName", "deployment_name", "deploymentName", "api_version", "apiVersion", "version"}) {
      Value value = Core::get(fixture, key);
      if (!value.is_null()) Core::set(out, key, value);
    }
    return out;
  }
};

static bool json_path_exists(Value value, const std::string& path) {
  std::size_t start = 0;
  while (start <= path.size()) {
    const std::size_t dot = path.find('.', start);
    const std::string segment = path.substr(start, dot == std::string::npos ? std::string::npos : dot - start);
    if (!Core::truthy(Core::map_contains(value, Value(segment)))) return false;
    value = Core::get(value, segment);
    if (dot == std::string::npos) return true;
    start = dot + 1;
  }
  return true;
}

// The HTTP transport sends stringify(payload). Check those bytes: RFC 8259 strings
// (no raw U+0000-U+001F, only JSON escapes), a lossless round trip, and each
// expected fragment.
static void assert_wire_json(Value payload, Value fragments) {
  std::string body = stringify(payload);
  bool in_string = false;
  for (std::size_t i = 0; i < body.size(); ++i) {
    unsigned char c = static_cast<unsigned char>(body[i]);
    if (in_string && c == '\\') {
      char next = i + 1 < body.size() ? body[i + 1] : '\0';
      if (next != '\0' && std::string("\"\\/bfnrt").find(next) != std::string::npos) { ++i; continue; }
      auto hex = [&](std::size_t at) { return at < body.size() && std::isxdigit(static_cast<unsigned char>(body[at])) != 0; };
      if (next == 'u' && hex(i + 2) && hex(i + 3) && hex(i + 4) && hex(i + 5)) { i += 5; continue; }
      throw AxError("fixture", "wire JSON has an invalid escape: " + body);
    }
    if (c == '"') in_string = !in_string;
    else if (c < 0x20 && (in_string || std::string(" \t\n\r").find(static_cast<char>(c)) == std::string::npos)) throw AxError("fixture", "wire JSON has a raw control character: " + body);
  }
  if (in_string) throw AxError("fixture", "wire JSON has an unterminated string: " + body);
  if (display(Core::json_stable_stringify(parse_json(body))) != display(Core::json_stable_stringify(payload))) throw AxError("fixture", "wire JSON does not round-trip: " + body);
  for (const auto& fragment : Core::iter(fragments)) {
    if (body.find(display(fragment)) == std::string::npos) throw AxError("fixture", "wire JSON missing " + display(fragment) + ": " + body);
  }
}

static void assert_transport(Value fixture, const ScriptedTransport& transport, Value credential_requests = Value::array()) {
  Value expected_count = Core::get(fixture, "expected_transport_request_count");
  if (!expected_count.is_null() && transport.requests.size() != static_cast<std::size_t>(std::stoul(display(expected_count)))) throw AxError("fixture", "provider transport request count mismatch");
  Value expected_credentials = Core::get(fixture, "expected_credential_requests");
  if (!expected_credentials.is_null()) assert_equal(credential_requests, expected_credentials, "credential requests");
  Value expected_requests = Core::get(fixture, "expected_transport_requests", Value::array());
  std::size_t request_index = 0;
  for (const auto& expected_request : Core::iter(expected_requests)) {
    if (request_index >= transport.requests.size()) throw AxError("fixture", "missing provider transport request");
    assert_subset(transport.requests[request_index], expected_request, "provider request " + std::to_string(request_index));
    request_index += 1;
  }
  Value expected = Core::get(fixture, "expected_transport_request");
  Value expected_absent = Core::get(fixture, "expected_transport_json_absent");
  Value expected_wire = Core::get(fixture, "expected_transport_wire_json_contains");
  if (expected.is_null() && expected_absent.is_null() && expected_wire.is_null()) return;
  if (transport.requests.empty()) throw AxError("fixture", "expected provider transport request but none were sent");
  if (!expected.is_null()) assert_subset(transport.requests[0], expected, "provider request");
  Value request_json = Core::get(transport.requests[0], "json", Value::object());
  for (const auto& raw_key : Core::iter(expected_absent)) {
    std::string key = display(raw_key);
    if (json_path_exists(request_json, key)) throw AxError("fixture", "provider request json unexpectedly contained " + key);
  }
  if (!expected_wire.is_null()) assert_wire_json(request_json, expected_wire);
}

// An AI error's message, type, status, the strings it must never carry, and the
// request it keeps (TypeScript's url and body, AxError::url and request_body).
static void assert_ai_error_attributes(const AxError& error, Value fixture) {
  Value expected_body = Core::get(fixture, "expected_error_response_body");
  if (!expected_body.is_null()) assert_equal(error.response_body, expected_body, "error response body");
  Value expected = Core::get(fixture, "expected_error_contains");
  if (!expected.is_null() && std::string(error.what()).find(display(expected)) == std::string::npos) {
    throw AxError("fixture", "expected error containing " + display(expected) + ", got " + error.what());
  }
  Value expected_type = Core::get(fixture, "expected_error_type");
  if (!expected_type.is_null() && error.type != display(expected_type)) {
    throw AxError("fixture", "expected error type " + display(expected_type) + ", got " + error.type);
  }
  Value expected_status = Core::get(fixture, "expected_status");
  if (!expected_status.is_null() && error.status != static_cast<int>(std::stoul(display(expected_status)))) {
    throw AxError("fixture", "expected status " + display(expected_status) + ", got " + std::to_string(error.status));
  }
  // Everything a logger or JSON dump could read off the error and its causes.
  std::string text = std::string(error.what()) + "\n" + error.category + "\n" + error.type + "\n" + error.code + "\n" +
                     stringify(error.response_body) + "\n" + error.url + "\n" + stringify(error.request_body) + "\n" +
                     stringify(Core::exception_value(error));
  for (const auto& needle : Core::iter(Core::get(fixture, "expected_error_excludes", Value::array()))) {
    if (text.find(display(needle)) != std::string::npos) throw AxError("fixture", "error unexpectedly carries " + display(needle) + ": " + text);
  }
  Value expected_request = Core::get(fixture, "expected_error_request");
  if (!expected_request.is_null()) {
    std::string url = display(Core::get(expected_request, "url", Value("")));
    if (error.url != url) throw AxError("fixture", "expected error request url " + url + ", got " + error.url);
    Value body = Core::get(expected_request, "json", Core::get(expected_request, "data"));
    if (body.is_null() && !error.request_body.is_null()) throw AxError("fixture", "error unexpectedly keeps the request body: " + stringify(error.request_body));
    if (!body.is_null()) {
      if (error.request_body.is_null()) throw AxError("fixture", "error dropped the request body");
      assert_subset(error.request_body, body, "error request body");
    }
  }
}

static void assert_ai_error(const AxError& error, Value fixture, const ScriptedTransport& transport) {
  assert_ai_error_attributes(error, fixture);
  assert_transport(fixture, transport);
}

// Core's error-request view called directly ("view"), and the provider error
// normalizer given a raw call ("normalize").
static void run_ai_error_request(Value fixture) {
  std::string operation = display(Core::get(fixture, "operation", "view"));
  auto cases = Core::iter(Core::get(fixture, "cases", Value::array()));
  for (std::size_t index = 0; index < cases.size(); ++index) {
    Value item = cases[index];
    if (operation == "view") {
      assert_equal(Core::_ai_error_request(Core::get(item, "call"), Core::get(item, "options")), Core::get(item, "expected"), "error request view case " + std::to_string(index));
    } else if (operation == "normalize") {
      AxError error = Core::as_error(Core::openai_normalize_error(Core::get(item, "status"), Core::get(item, "body"), Core::get(item, "call"), Core::get(item, "options")));
      assert_ai_error_attributes(error, item);
    } else {
      throw AxError("fixture", "unsupported error-request operation " + operation);
    }
  }
}

struct SavedEnvVar {
  std::string name;
  bool present;
  std::string value;
};

// Sets (or, for null, unsets) the fixture's environment variables.
static std::vector<SavedEnvVar> apply_fixture_env(Value fixture) {
  std::vector<SavedEnvVar> saved;
  Value env = Core::get(fixture, "env", Value::object());
  for (const auto& key_value : Core::iter(Core::map_keys(env))) {
    std::string name = display(key_value);
    const char* previous = std::getenv(name.c_str());
    saved.push_back({name, previous != nullptr, previous == nullptr ? std::string() : std::string(previous)});
    Value value = Core::get(env, name);
    if (value.is_null()) unsetenv(name.c_str());
    else setenv(name.c_str(), display(value).c_str(), 1);
  }
  return saved;
}

static void restore_fixture_env(const std::vector<SavedEnvVar>& saved) {
  for (const auto& entry : saved) {
    if (entry.present) setenv(entry.name.c_str(), entry.value.c_str(), 1);
    else unsetenv(entry.name.c_str());
  }
}

static void run_ai_chat_request(Value fixture);

// A chat fixture can set environment variables, and pins the one-time
// warnings the request logs with expected_warnings.
static void run_ai_chat(Value fixture) {
  std::vector<SavedEnvVar> saved = apply_fixture_env(fixture);
  Value captured = Value::array();
  Core::ai_capture_warnings([&captured](const std::string& message) { Core::append(captured, Value(message)); });
  try {
    run_ai_chat_request(fixture);
  } catch (...) {
    Core::ai_capture_warnings({});
    restore_fixture_env(saved);
    throw;
  }
  Core::ai_capture_warnings({});
  restore_fixture_env(saved);
  Value expected_warnings = Core::get(fixture, "expected_warnings");
  if (!expected_warnings.is_null()) assert_equal(captured, expected_warnings, "ai chat warnings");
  // Each fragment appears in a warning the call logged (a port's wording may differ).
  for (const auto& fragment : as_array(Core::get(fixture, "expected_warnings_containing", Value::array()))) {
    bool found = false;
    for (const auto& message : as_array(captured)) {
      if (display(message).find(display(fragment)) != std::string::npos) { found = true; break; }
    }
    if (!found) throw AxError("fixture", "no ai chat warning contains " + display(fragment) + ": " + stringify(captured));
  }
}

static void run_ai_chat_request(Value fixture) {
  std::unique_ptr<ClientFixture> built;
  // Fixture "options" are the call options (service_options configure the client).
  Value call_options = Core::get(fixture, "options");
  Value result = expect_maybe_error([&] {
    built = std::make_unique<ClientFixture>(fixture);
    Value request = Core::get(fixture, "request", Value::object());
    return call_options.is_null() ? built->client->chat(request) : built->client->chat(request, call_options);
  }, fixture);
  // A client that fails to build has sent nothing.
  if (!built) return;
  ClientFixture& cf = *built;
  if (!Core::get(fixture, "expected_error_contains").is_null()) { assert_transport(fixture, cf.transport, *cf.credential_requests); return; }
  Value expected = Core::get(fixture, "expected_output");
  if (!expected.is_null()) assert_equal(result, expected, "ai chat output");
  Value expected_request = Core::get(fixture, "expected_request_after");
  if (!expected_request.is_null()) assert_equal(Core::get(fixture, "request"), expected_request, "ai chat input mutation");
  Value expected_cost = Core::get(fixture, "expected_estimated_cost");
  if (!expected_cost.is_null()) {
    double actual_cost = cf.client->get_estimated_cost(Core::get(result, "model_usage", Value::object()));
    if (std::abs(actual_cost - Core::number(expected_cost)) > 1e-12) throw AxError("fixture", "estimated cost mismatch");
  }
  assert_transport(fixture, cf.transport, *cf.credential_requests);
}

static void run_ai_credential_wrapper(Value fixture) {
  ClientFixture cf(fixture);
  std::shared_ptr<AxAIService> service(cf.client.release());
  MultiServiceRouter router;
  router.set_service_entry("wrapped", service);
  router.chat(Core::get(fixture, "request", Value::object()));
  assert_transport(fixture, cf.transport, *cf.credential_requests);
}

static void run_ai_embed(Value fixture) {
  ClientFixture cf(fixture);
  Value call_options = Core::get(fixture, "options");
  Value request = Core::get(fixture, "request", Value::object());
  Value result = call_options.is_null() ? cf.client->embed(request) : cf.client->embed(request, call_options);
  Value expected = Core::get(fixture, "expected_output");
  if (!expected.is_null()) assert_equal(result, expected, "ai embed output");
  assert_transport(fixture, cf.transport, *cf.credential_requests);
}

static void run_ai_stream(Value fixture) {
  ClientFixture cf(fixture);
  // Fixture "options" are the stream call options (service_options configure the client).
  Value call_options = Core::get(fixture, "options");
  Value request = Core::get(fixture, "request", Value::object());
  Value expected_error = Core::get(fixture, "expected_error_contains");
  Value out = Value::array();
  try {
    auto calls = static_cast<int>(Core::number(Core::get(fixture, "stream_calls", 1)));
    for (int call = 0; call < calls; ++call) {
      for (const auto& item : call_options.is_null() ? cf.client->stream(request) : cf.client->stream(request, call_options)) Core::append(out, item);
    }
  } catch (const std::exception& error) {
    if (!expected_error.is_null() && std::string(error.what()).find(display(expected_error)) != std::string::npos) {
      assert_transport(fixture, cf.transport, *cf.credential_requests);
      return;
    }
    throw;
  }
  if (!expected_error.is_null()) throw AxError("fixture", "expected AI stream request to fail");
  Value expected = Core::get(fixture, "expected_output");
  if (!expected.is_null()) assert_equal(out, expected, "ai stream output");
  assert_transport(fixture, cf.transport, *cf.credential_requests);
}

static void run_ai_cancellation(Value fixture) {
  {
    // A scope given a cancelled token throws without becoming the thread's
    // current token, which would dangle once the token is gone.
    AxCancellationToken stopped;stopped.cancel("fixture-stop");
    try{AxCancellationScope scope(&stopped);throw AxError("fixture","a cancellation scope took a cancelled token");}catch(const AxError& error){if(error.category=="fixture")throw;}
    if(current_cancellation_token()!=nullptr)throw AxError("fixture","a cancelled token's scope stayed the thread's current token");
  }
  auto reason=display(Core::get(fixture,"reason","fixture-stop"));auto request=Core::get(fixture,"request",Value::object());auto max_elapsed=static_cast<long>(Core::number(Core::get(fixture,"max_elapsed_ms",1000)));auto program_max_elapsed=static_cast<long>(Core::number(Core::get(fixture,"program_max_elapsed_ms",100)));
  Value preflight_fixture=fixture;Core::set(preflight_fixture,"transport_responses",array({Core::get(fixture,"success_response")}));ClientFixture preflight(preflight_fixture);AxCancellationToken token;token.cancel(reason);try{preflight.client->chat(request,Value::object(),&token);throw AxError("fixture","pre-cancelled provider request unexpectedly reached transport");}catch(const AxError& error){if(error.type!="AxAIServiceAbortedError"||error.retryable||std::string(error.what()).find(reason)==std::string::npos)throw;}if(!preflight.transport.requests.empty())throw AxError("fixture","pre-cancelled provider request reached transport");

  AxGen cancellation_gen(Core::parse_signature(Value("question:string -> answer:string")));
  AxAgent cancellation_agent(Value("question:string -> answer:string"), object({{"actorMode","completion"}}));
  AxGen cancellation_flow_gen(Core::parse_signature(Value("question:string -> answer:string")));
  AxFlow cancellation_flow(Value(Object{{"id","cancellation-flow"}}));
  cancellation_flow.execute("answer",cancellation_flow_gen);
  std::vector<std::pair<std::string,std::function<Value()>>> program_calls{
    {"AxGen",[&]{return cancellation_gen.forward(*preflight.client,Value(Object{{"question","cancel"}}),Value(Object{{"infraRetries",2}}),&token);}},
    {"AxAgent",[&]{return cancellation_agent.forward(*preflight.client,Value(Object{{"question","cancel"}}),Value(Object{{"infraRetries",2}}),&token);}},
    {"AxFlow",[&]{return cancellation_flow.forward(*preflight.client,Value(Object{{"question","cancel"}}),Value(Object{{"infraRetries",2}}),&token);}}
  };
  for(auto& program_call:program_calls){auto program_started=std::chrono::steady_clock::now();try{program_call.second();throw AxError("fixture",program_call.first+" ignored pre-cancelled forwarding");}catch(const AxAIServiceAbortedError& error){if(error.retryable||std::string(error.what()).find(reason)==std::string::npos)throw;}catch(const AxError&){throw AxError("fixture",program_call.first+" did not preserve AxAIServiceAbortedError");}if(std::chrono::steady_clock::now()-program_started>std::chrono::milliseconds(program_max_elapsed))throw AxError("fixture",program_call.first+" cancellation was retried instead of returning promptly");if(!preflight.transport.requests.empty())throw AxError("fixture",program_call.first+" cancellation reached transport");}

  struct BackoffTransport final:ScriptedTransport{AxCancellationToken* cancel_token;std::string reason;BackoffTransport(Value responses,AxCancellationToken* token,std::string value):ScriptedTransport(std::move(responses)),cancel_token(token),reason(std::move(value)){}void stream(Value next_request,AxTransportStreamHandler handler,const AxCancellationToken* cancellation)override{cancellations.push_back(cancellation);std::thread([token=cancel_token,reason=reason]{std::this_thread::sleep_for(std::chrono::milliseconds(10));token->cancel(reason);}).detach();Transport::stream(std::move(next_request),std::move(handler),cancellation);}};
  AxCancellationToken backoff_token;BackoffTransport backoff_transport(array({Core::get(fixture,"retry_response")}),&backoff_token,reason);Value backoff_fixture=fixture;Core::set(backoff_fixture,"service_options",Core::get(fixture,"retry_options",Value::object()));AnthropicClient backoff_client("anthropic",ClientFixture::options(backoff_fixture),&backoff_transport);auto started=std::chrono::steady_clock::now();try{backoff_client.stream_each(request,[](const Value&){return true;},&backoff_token);throw AxError("fixture","provider retry backoff ignored cancellation");}catch(const AxError& error){if(error.type!="AxAIServiceAbortedError"||error.retryable||std::string(error.what()).find(reason)==std::string::npos)throw;}auto elapsed=std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now()-started).count();if(backoff_transport.requests.size()!=1||backoff_transport.cancellations.size()!=1||backoff_transport.cancellations.front()!=&backoff_token||elapsed>max_elapsed)throw AxError("fixture","provider retry cancellation attempted another request, skipped the custom token, or was not prompt");

  ScriptedTransport stream_transport(array({Core::get(fixture,"stream_response")}));AnthropicClient stream_client("anthropic",ClientFixture::options(fixture),&stream_transport);AxCancellationToken stream_token;int yielded=0;try{stream_client.stream_each(request,[&](const Value&){if(++yielded==1)stream_token.cancel(reason);return true;},&stream_token);throw AxError("fixture","provider stream yielded after cancellation");}catch(const AxError& error){if(error.type!="AxAIServiceAbortedError"||error.retryable||std::string(error.what()).find(reason)==std::string::npos)throw;}if(yielded!=1||stream_transport.requests.size()!=1||stream_transport.cancellations.size()!=1||stream_transport.cancellations.front()!=&stream_token)throw AxError("fixture","provider stream cancellation custom transport mismatch");
}

static void run_ai_before_execution(Value fixture) {
  ClientFixture cf(fixture);
  Value request = Core::get(fixture, "request");
  Value options = Core::get(fixture, "call_options");
  Value expected = Core::get(fixture, "expected_event");
  Value context = Core::get(expected, "context");
  Value values = object({{"question", "Say hello."}});
  const std::string spec = "question -> answer";
  std::vector<Value> seen, usage;
  std::string phase = "deny";
  std::string cause = display(Core::get(fixture, "callback_error"));
  set_before_execution([&](const AxBeforeExecutionEvent& event) {
    seen.push_back(event);
    std::string operation = display(Core::get(event, "operation"));
    if (operation == "embed") throw std::runtime_error(cause);
    return phase == "allow" || (phase == "nested" && operation != "chat");
  });
  set_usage_observer([&](Value event) { usage.push_back(event); });
  auto deny = [&](const std::string& operation, auto call) {
    auto start = seen.size();
    try {
      call();
      throw AxError("fixture", operation + " ignored execution guard");
    } catch (const AxExecutionDeniedError& error) {
      if (error.type != display(Core::get(fixture, "expected_denial"))) throw;
      if (operation == "embed" && (!error.cause() || cause != error.cause()->what())) throw;
    }
    assert_subset(seen.at(start), object({{"operation", operation}, {"context", context}}), "guard metadata");
    if (!cf.transport.requests.empty()) throw AxError("fixture", "denied call reached transport");
  };
  try {
    deny("chat", [&] { cf.client->chat(request, options); });
    auto provider = display(Core::get(seen.front(), "provider"));
    auto expected_provider = display(Core::get(expected, "provider"));
    std::transform(provider.begin(), provider.end(), provider.begin(), [](unsigned char ch) { return std::tolower(ch); });
    std::transform(expected_provider.begin(), expected_provider.end(), expected_provider.begin(), [](unsigned char ch) { return std::tolower(ch); });
    if (provider != expected_provider) throw AxError("fixture", "incorrect provider in guard event");
    assert_subset(seen.front(), object({{"model", Core::get(expected, "model")}, {"streaming", false}}), "direct guard metadata");
    deny("embed", [&] { cf.client->embed(object({{"texts", array({"hello"})}}), options); });
    deny("chat", [&] { cf.client->stream_each(request, [](const Value&) { return true; }, options); });
    assert_subset(seen.back(), object({{"streaming", true}}), "streaming guard metadata");
    deny("speak", [&] { cf.client->speak(object({{"text", "hello"}}), options); });
    deny("transcribe", [&] { cf.client->transcribe(Value::object(), options); });
    auto gen = ax(spec);
    auto assistant = agent(spec);
    AxFlow workflow;
    deny("gen", [&] { gen.forward(*cf.client, values, options); });
    deny("agent", [&] { assistant.forward(*cf.client, values, options); });
    deny("flow", [&] { workflow.forward(*cf.client, values, options); });
    phase = "nested";
    workflow.execute("qa", gen);
    deny("flow", [&] { workflow.forward(*cf.client, values, options); });
    auto count = seen.size();
    assert_subset(seen.at(count - 3), object({{"operation", "flow"}}), "nested flow");
    assert_subset(seen.at(count - 2), object({{"operation", "gen"}}), "nested generator");
    assert_subset(seen.back(), object({{"operation", "chat"}, {"executionPath", "root/qa"}, {"context", context}}), "nested model call");
    phase = "allow";
    cf.client->chat(request, options);
    if (cf.transport.requests.size() != 1 || usage.size() != 1) throw AxError("fixture", "allowed call or usage count differs");
    assert_subset(usage.front(), object({{"context", context}}), "allowed usage attribution");
  } catch (...) {
    set_before_execution({});
    set_usage_observer({});
    throw;
  }
  set_before_execution({});
  set_usage_observer({});
}

static void run_ai_usage_observer(Value fixture) {
  ClientFixture cf(fixture);
  Value request = Core::get(fixture, "request", Value::object());
  Value options = Core::get(fixture, "call_options", Value::object());
  int failed_calls = 0;
  set_usage_observer([&failed_calls](AxUsageEvent) {
    failed_calls += 1;
    throw AxError("fixture", "observer failure");
  });
  try {
    cf.client->chat(request, options);
    if (failed_calls != 1) throw AxError("fixture", "usage observer failure callback count mismatch");
    std::vector<AxUsageEvent> events;
    set_usage_observer([&events](AxUsageEvent event) { events.push_back(std::move(event)); });
    cf.client->chat(request, options);
    if (events.size() != 1) throw AxError("fixture", "usage observer callback count mismatch");
    assert_subset(events[0], Core::get(fixture, "expected_event_subset", Value::object()), "usage event");
    set_usage_observer({});
    cf.client->chat(request, options);
    if (events.size() != 1) throw AxError("fixture", "cleared usage observer received an event");
  } catch (...) {
    set_usage_observer({});
    throw;
  }
  set_usage_observer({});
}

// A recording meter sees a chat (the service's and the call's custom labels)
// and an AxGen forward on the same client (its constructor's labels with the
// call's over them). Each expected metric's first record must carry the
// expected labels besides the runtime's own "ax.*" attributes.
static void run_ai_custom_labels(Value fixture) {
  struct Records {
    std::mutex mutex;
    std::vector<std::pair<std::string, Value>> items;
  };
  auto records = std::make_shared<Records>();
  struct Instrument final : AxCounter, AxHistogram, AxGauge {
    std::shared_ptr<Records> records;
    std::string name;
    Instrument(std::shared_ptr<Records> records, std::string name) : records(std::move(records)), name(std::move(name)) {}
    void add(double, Value attributes) override {
      std::lock_guard<std::mutex> lock(records->mutex);
      records->items.emplace_back(name, Core::map_merge(Value::object(), attributes));
    }
    void record(double value, Value attributes) override { add(value, attributes); }
  };
  struct RecordingMeter final : AxMeter {
    std::shared_ptr<Records> records;
    explicit RecordingMeter(std::shared_ptr<Records> records) : records(std::move(records)) {}
    std::shared_ptr<AxCounter> create_counter(std::string name, AxMetricInstrumentOptions) override { return std::make_shared<Instrument>(records, name); }
    std::shared_ptr<AxHistogram> create_histogram(std::string name, AxMetricInstrumentOptions) override { return std::make_shared<Instrument>(records, name); }
    std::shared_ptr<AxGauge> create_gauge(std::string name, AxMetricInstrumentOptions) override { return std::make_shared<Instrument>(records, name); }
  };
  auto custom_part = [records](const std::string& metric) {
    std::lock_guard<std::mutex> lock(records->mutex);
    for (const auto& [name, attributes] : records->items) {
      if (name != metric) continue;
      Value out = Value::object();
      for (const auto& key : Core::iter(Core::map_keys(attributes))) {
        if (display(key).rfind("ax.", 0) != 0) Core::set(out, key, Core::get(attributes, key));
      }
      return out;
    }
    throw AxError("fixture", "no " + metric + " metric was recorded");
  };
  ClientFixture cf(fixture);
  set_meter(std::make_shared<RecordingMeter>(records));
  try {
    Value chat = Core::get(fixture, "chat", Value::object());
    cf.client->chat(Core::get(chat, "request", Value::object()), object({{"customLabels", Core::get(chat, "custom_labels", Value::object())}}));
    Value expected_chat = Core::get(fixture, "expected_chat_custom_labels", Value::object());
    for (const auto& name : Core::iter(Core::map_keys(expected_chat))) assert_equal(custom_part(display(name)), Core::get(expected_chat, name), "chat " + display(name) + " custom labels");
    {
      std::lock_guard<std::mutex> lock(records->mutex);
      records->items.clear();
    }
    Value spec = Core::get(fixture, "forward", Value::object());
    AxGen gen(Core::parse_signature(Core::get(spec, "signature", Value("question:string -> answer:string"))), object({{"customLabels", Core::get(spec, "constructor_custom_labels", Value::object())}}));
    gen.forward(*cf.client, Core::get(spec, "input", Value::object()), object({{"stream", false}, {"customLabels", Core::get(spec, "call_custom_labels", Value::object())}}));
    Value expected_forward = Core::get(fixture, "expected_forward_custom_labels", Value::object());
    for (const auto& name : Core::iter(Core::map_keys(expected_forward))) assert_equal(custom_part(display(name)), Core::get(expected_forward, name), "forward " + display(name) + " custom labels");
  } catch (...) {
    set_meter(nullptr);
    throw;
  }
  set_meter(nullptr);
}

// Each call's verbose blocks, with the headers' JSON as {{HEADERS}}; the
// headers must mask the API key.
static void run_ai_verbose(Value fixture) {
  ClientFixture cf(fixture);
  std::string api_key = display(Core::get(fixture, "api_key", Value("test-key")));
  const std::regex headers_json(" Headers: \\{[\\s\\S]*?\\n\\} \\nBody:");
  Value logs = Value::array();
  auto entries = std::make_shared<std::vector<std::string>>();
  verbose_log_sink() = [entries](const std::string& text) { entries->push_back(text); };
  try {
    for (const auto& call : Core::iter(Core::get(fixture, "calls", Value::array()))) {
      entries->clear();
      Value request = parse_json(stringify(Core::get(call, "request", Value::object())));
      Value options = Core::map_merge(Value::object(), Core::get(call, "options", Value::object()));
      if (Core::truthy(Core::get(Core::get(request, "model_config", Value::object()), "stream", false))) {
        cf.client->stream(request, options);
      } else {
        cf.client->chat(request, options);
      }
      Value out = Value::array();
      for (const auto& entry : *entries) {
        if (!api_key.empty() && entry.find(api_key) != std::string::npos) throw AxError("fixture", "a verbose block shows the API key: " + entry);
        Core::append(out, std::regex_replace(entry, headers_json, " Headers: {{HEADERS}} \nBody:"));
      }
      Core::append(logs, out);
    }
  } catch (...) {
    verbose_log_sink() = nullptr;
    throw;
  }
  verbose_log_sink() = nullptr;
  assert_equal(logs, Core::get(fixture, "expected_verbose_logs"), "verbose logs");
}

static void run_ai_runtime_hooks(Value fixture) {
  struct FailingTracer final : AxTracer {
    std::shared_ptr<AxSpan> start_span(const AxSpanStart&) override { throw std::runtime_error("tracer failure"); }
  };
  struct FailingMeter final : AxMeter {
    std::shared_ptr<AxCounter> create_counter(std::string, AxMetricInstrumentOptions) override { throw std::runtime_error("meter failure"); }
    std::shared_ptr<AxHistogram> create_histogram(std::string, AxMetricInstrumentOptions) override { throw std::runtime_error("meter failure"); }
    std::shared_ptr<AxGauge> create_gauge(std::string, AxMetricInstrumentOptions) override { throw std::runtime_error("meter failure"); }
  };
  ClientFixture cf(fixture);
  Value request = Core::get(fixture, "request", Value::object());
  std::vector<std::string> calls;
  auto limiter = [&calls](std::string label) -> AxRateLimiter {
    return [&calls, label = std::move(label)](AxRequestExecutor next, const AxRateLimitInfo& info) {
      if (info.operation != "chat" || info.provider.empty() || info.model.empty() || info.streaming) throw AxError("fixture", "invalid rate limit info");
      calls.push_back(label);
      return next();
    };
  };
  set_rate_limiter(limiter("global"));
  try {
    cf.client->chat(request);
    cf.client->set_rate_limiter(limiter("service"));
    cf.client->chat(request);
    cf.client->chat(request, Value::object(), AxRuntimeHooks{limiter("call"), {}, {}});
    cf.client->set_rate_limiter({});
    set_tracer(std::make_shared<FailingTracer>());
    set_meter(std::make_shared<FailingMeter>());
    cf.client->chat(request);
    try {
      cf.client->chat(request, Value::object(), AxRuntimeHooks{
        [](AxRequestExecutor, const AxRateLimitInfo&) -> Value { throw std::runtime_error("limited"); }, {}, {}});
      throw AxError("fixture", "limiter rejection did not propagate");
    } catch (const std::runtime_error& error) {
      if (std::string(error.what()).find("limited") == std::string::npos) throw;
    }
    set_rate_limiter({}); set_tracer({}); set_meter({});
    cf.client->chat(request);
  } catch (...) {
    cf.client->set_rate_limiter({});
    set_rate_limiter({}); set_tracer({}); set_meter({});
    throw;
  }
  cf.client->set_rate_limiter({});
  set_rate_limiter({}); set_tracer({}); set_meter({});

  std::mutex isolation_mutex;
  std::condition_variable isolation_ready;
  int active_limiters = 0;
  bool overlap_observed = false;
  auto isolated = [&isolation_mutex, &isolation_ready, &active_limiters,
                   &overlap_observed](std::string label) {
    ConformanceScriptedAI client(Value(Array{
        object({{"content", "{\"answer\":\"first\"}"}}),
        object({{"content", "{\"answer\":\"second\"}"}}),
    }));
    AxGen gen(Core::parse_signature(Value("question:string -> answer:string")));
    int limiter_calls = 0;
    AxRateLimiter local = [&isolation_mutex, &isolation_ready, &active_limiters,
                           &overlap_observed, &limiter_calls,
                           label = std::move(label)](
                              AxRequestExecutor next, const AxRateLimitInfo&) {
      (void)label;
      ++limiter_calls;
      bool overlapped = false;
      {
        std::unique_lock<std::mutex> lock(isolation_mutex);
        ++active_limiters;
        if (active_limiters == 2) overlap_observed = true;
        isolation_ready.notify_all();
        overlapped = isolation_ready.wait_for(
            lock, std::chrono::seconds(5), [&overlap_observed] {
              return overlap_observed;
            });
        --active_limiters;
      }
      if (!overlapped) throw AxError("fixture", "runtime hook forwards did not overlap");
      return next();
    };
    gen.forward(client, object({{"question", "first"}}), Value::object(), AxRuntimeHooks{local, {}, {}});
    gen.forward(client, object({{"question", "second"}}));
    return limiter_calls == 1;
  };
  auto first = std::async(std::launch::async, isolated, "thread-a");
  auto second = std::async(std::launch::async, isolated, "thread-b");
  if (!first.get() || !second.get()) throw AxError("fixture", "runtime hook thread isolation failed");

  Value actual = Value::array();
  for (const auto& call : calls) Core::append(actual, call);
  assert_equal(actual, Core::get(fixture, "expected_limiter_order"), "runtime hook limiter order");
  assert_equal(static_cast<double>(cf.transport.requests.size()), Core::get(fixture, "expected_transport_request_count"), "runtime hook request count");
}

static void run_ai_error(Value fixture) {
  ClientFixture cf(fixture);
  // Fixture "options" are the call options (service_options configure the client).
  Value call_options = Core::get(fixture, "options");
  try {
    std::string method = display(Core::get(fixture, "method", "chat"));
    Value request = Core::get(fixture, "request", Value::object());
    if (method == "stream") {
      for (const auto& ignored : call_options.is_null() ? cf.client->stream(request) : cf.client->stream(request, call_options)) (void)ignored;
    } else if (method == "embed") {
      if (call_options.is_null()) cf.client->embed(request); else cf.client->embed(request, call_options);
    } else if (method == "transcribe") {
      if (call_options.is_null()) cf.client->transcribe(request); else cf.client->transcribe(request, call_options);
    } else if (method == "speak") {
      if (call_options.is_null()) cf.client->speak(request); else cf.client->speak(request, call_options);
    } else if (call_options.is_null()) {
      cf.client->chat(request);
    } else {
      cf.client->chat(request, call_options);
    }
  } catch (const AxError& error) {
    assert_ai_error(error, fixture, cf.transport);
    return;
  }
  throw AxError("fixture", "expected AxAI call to fail");
}

static void run_ai_unsupported(Value fixture) {
  ClientFixture cf(fixture);
  try {
    std::string method = display(Core::get(fixture, "method", "transcribe"));
    if (method == "speak") cf.client->speak(Core::get(fixture, "request", Value::object()));
    else cf.client->transcribe(Core::get(fixture, "request", Value::object()));
  } catch (const AxError& error) {
    Value expected = Core::get(fixture, "expected_error_contains");
    if (!expected.is_null() && std::string(error.what()).find(display(expected)) == std::string::npos) {
      throw AxError("fixture", "expected error containing " + display(expected) + ", got " + error.what());
    }
    return;
  }
  throw AxError("fixture", "expected unsupported capability error");
}

static void run_ai_provider_descriptor(Value fixture) {
  Value provider = Core::get(fixture, "provider", "openai");
  Value options = Core::get(fixture, "options");
  Value descriptor = !options.is_null()
    ? Core::provider_resolve_descriptor(provider, options)
    : Core::provider_descriptor(provider);
  Value expected = Core::get(fixture, "expected_output");
  if (!expected.is_null()) assert_subset(descriptor, expected, "provider descriptor");
}

static void run_ai_provider_features(Value fixture) {
  ClientFixture cf(fixture);
  assert_subset(
      cf.client->get_features(Core::get(fixture, "model", "")),
      Core::get(fixture, "expected_output", Value::object()),
      "provider features");
}

static void run_ai_provider_registry(Value fixture) {
  Value registry = Core::provider_profile_registry();
  Value expected = Core::get(fixture, "expected_output");
  if (!expected.is_null()) assert_subset(registry, expected, "provider profile registry");
  Value aliases = Core::get(fixture, "alias_expectations", Value::object());
  for (const auto& kv : as_object(aliases)) {
    if (kv.first == "__order") continue;
    assert_equal(Core::provider_normalize_profile(kv.first), kv.second, "provider alias " + kv.first);
  }
}

static void run_ai_model_catalog_audit(Value fixture) {
  Value summary = Core::provider_model_catalog_summary();
  Value expected = Core::get(fixture, "expected_output");
  if (!expected.is_null()) assert_subset(summary, expected, "provider model catalog audit");
}

static void run_ai_model_catalog_runtime(Value fixture) {
  Value type = Core::get(fixture, "model_type");
  Value result = type.is_null() ? get_supported_ai_models(Value::object()) : get_supported_ai_models(object({{"type", type}}));
  Value expected = Core::get(fixture, "expected_output");
  if (!expected.is_null()) {
    Value provider_names = Value::array();
    std::set<std::string> openai_types;
    int model_count = 0;
    Value openai_first;
    for (const auto& raw : as_array(result)) {
      Core::append(provider_names, Core::get(raw, "name"));
      Value models = Core::get(raw, "models", Value::array());
      model_count += static_cast<int>(as_array(models).size());
      if (display(Core::get(raw, "name")) == "openai") {
        if (!as_array(models).empty()) openai_first = Core::get(as_array(models).front(), "name");
        for (const auto& model : as_array(models)) openai_types.insert(display(Core::get(model, "type")));
      }
    }
    Value type_values = Value::array();
    for (const auto& item : openai_types) Core::append(type_values, item);
    Value actual = object({{"providerCount", static_cast<double>(as_array(result).size())}, {"providerNames", provider_names}, {"modelCount", model_count}, {"openaiFirstModel", openai_first}, {"openaiModelTypes", type_values}, {"catalog", result}});
    assert_subset(actual, expected, "provider model catalog runtime");
  }
}

static std::vector<std::shared_ptr<RouterFixtureService>> router_services(Value fixture) {
  std::vector<std::shared_ptr<RouterFixtureService>> services;
  for (const auto& spec : as_array(Core::get(fixture, "services", Value::array()))) {
    services.push_back(std::make_shared<RouterFixtureService>(spec));
  }
  return services;
}

static void run_ai_multiservice_router(Value fixture) {
  auto services = router_services(fixture);
  MultiServiceRouter router;
  bool use_vector_constructor = true;
  for (const auto& raw : as_array(Core::get(fixture, "router_entries", Value::array()))) {
    if (display(Core::get(raw, "kind", "")) == "key") use_vector_constructor = false;
  }
  try {
    if (use_vector_constructor) {
      std::vector<std::shared_ptr<AxAIService>> base;
      for (const auto& raw : as_array(Core::get(fixture, "router_entries", Value::array()))) {
        int index = static_cast<int>(conf_number(Core::get(raw, "service_index", 0)));
        base.push_back(services.at(index));
      }
      router = MultiServiceRouter(base);
    } else {
      for (const auto& raw : as_array(Core::get(fixture, "router_entries", Value::array()))) {
        int index = static_cast<int>(conf_number(Core::get(raw, "service_index", 0)));
        router.set_service_entry(display(Core::get(raw, "key")), services.at(index), display(Core::get(raw, "description", "")), Core::truthy(Core::get(raw, "isInternal", Core::get(raw, "is_internal", false))));
      }
    }
    Value outputs = Value::object();
    for (const auto& raw : as_array(Core::get(fixture, "operations", Value::array()))) {
      std::string name = display(Core::get(raw, "name"));
      Value request = Core::get(raw, "request", Value::object());
      Value options = Core::get(raw, "options", Value::object());
      if (name == "chat") Core::set(outputs, name, router.chat(request, options));
      else if (name == "embed") Core::set(outputs, name, router.embed(request, options));
      else if (name == "transcribe") Core::set(outputs, name, router.transcribe(request, options));
      else if (name == "speak") Core::set(outputs, name, router.speak(request, options));
      else if (name == "set_options") router.set_options(options);
    }
    Value service_calls = Value::array();
    for (const auto& service : services) {
      Value calls = Value::array();
      for (const auto& call : service->requests) Core::append(calls, call);
      if (!as_array(calls).empty()) Core::append(service_calls, calls);
    }
    Value actual = object({{"outputs", outputs}, {"lastChat", router.get_last_used_chat_model()}, {"lastEmbed", router.get_last_used_embed_model()}, {"lastConfig", router.get_last_used_model_config()}, {"metrics", router.get_metrics()}, {"options", router.get_options()}, {"serviceCalls", service_calls}});
    if (!Core::get(fixture, "expected_error_contains").is_null()) throw AxError("fixture", "expected multi-service router to fail");
    Value expected = Core::get(fixture, "expected_output");
    if (!Core::get(expected, "modelList").is_null()) Core::set(actual, "modelList", router.get_model_list());
    if (!expected.is_null()) assert_subset(actual, expected, "multi-service router");
  } catch (const AxError& error) {
    Value expected = Core::get(fixture, "expected_error_contains");
    if (expected.is_null()) throw;
    if (std::string(error.what()).find(display(expected)) == std::string::npos) throw AxError("fixture", "expected error containing " + display(expected) + ", got " + error.what());
  }
}

static void run_ai_provider_router(Value fixture) {
  auto services = router_services(fixture);
  std::vector<std::shared_ptr<AxAIService>> providers;
  if (!services.empty()) providers.push_back(services.at(static_cast<int>(conf_number(Core::get(fixture, "primary_index", 0)))));
  for (const auto& index : as_array(Core::get(fixture, "alternative_indices", Value::array()))) providers.push_back(services.at(static_cast<int>(conf_number(index))));
  Value routing = Core::get(Core::get(fixture, "routing", object({{"capability", object({{"requireExactMatch", false}, {"allowDegradation", true}})}})), "capability", Value::object());
  ProviderRouter router(providers, routing, Core::get(fixture, "processing", Value::object()));
  Value request = Core::get(fixture, "request", Value::object());
  Value rec = router.get_routing_recommendation(request);
  Value recommendation = object({{"provider", Core::get(rec, "providerName")}, {"processingApplied", Core::get(rec, "processingApplied")}, {"degradations", Core::get(rec, "degradations")}, {"warnings", Core::get(rec, "warnings")}});
  if (!Core::get(fixture,"expected_compatibility_report").is_null()) assert_equal(router.get_compatibility_report(request),Core::get(fixture,"expected_compatibility_report"),"compatibility report");
  Value actual = object({{"recommendation", recommendation}, {"validation", router.validate_request(request)}, {"stats", router.get_routing_stats()}});
  Value expected = Core::get(fixture, "expected_output");
  if (!Core::get(expected, "forwardedContent").is_null()) {
    (void)router.chat(request, Value::object());
    Value forwarded_content;
    for (const auto& service : services) {
      if (service->requests.empty()) continue;
      Value forwarded_request = service->last_chat_request;
      Value prompt = Core::get(forwarded_request, "chatPrompt", Core::get(forwarded_request, "chat_prompt", Value::array()));
      Array messages = as_array(prompt);
      if (!messages.empty()) forwarded_content = Core::get(messages.front(), "content");
      break;
    }
    Core::set(actual, "forwardedContent", forwarded_content);
  }
  if (!expected.is_null()) assert_subset(actual, expected, "provider router");
}

class ConformanceThrowingBalancerStatsStore final : public AxBalancerStatsStore {
 public:
  int gets = 0;
  int observes = 0;
  AxBalancerRouteStats get(const AxBalancerStatsKey&) override {
    ++gets;
    throw AxError("fixture", "fixture store read failed");
  }
  void observe(const AxBalancerStatsKey&, const AxBalancerStatsObservation&) override {
    ++observes;
    throw AxError("fixture", "fixture store write failed");
  }
};

static void run_ai_balancer(Value fixture) {
  auto services = router_services(fixture);
  std::vector<std::shared_ptr<AxAIService>> base;
  for (const auto& service : services) base.push_back(service);
  auto best_effort_store = std::make_shared<ConformanceThrowingBalancerStatsStore>();
  int best_effort_events = 0;
  try {
    AxBalancer balancer = [&]() {
      if (!Core::truthy(Core::get(fixture, "adaptive_best_effort", false))) return AxBalancer(base, Core::get(fixture, "options", Value::object()));
      Value raw = Core::get(Core::get(fixture, "options", Value::object()), "strategy", Value::object());
      auto strategy = std::make_shared<AxBalancerAdaptiveStrategy>();
      strategy->deadline_ms = conf_number(Core::get(raw, "deadlineMs", 1));
      strategy->bad_outcome_cost = conf_number(Core::get(raw, "badOutcomeCost", 0));
      strategy->name_space = display(Core::get(raw, "namespace", "default"));
      strategy->route_key = [](const std::shared_ptr<AxAIService>&, size_t) { return "best-effort-route"; };
      strategy->stats_store = best_effort_store;
      strategy->on_routing_event = [&](Value) { ++best_effort_events; throw std::runtime_error("fixture event hook failed"); };
      AxBalancerOptions options; options.strategy = strategy;
      return AxBalancer(base, options);
    }();
    Value outputs = Value::object();
    for (const auto& raw : Core::iter(Core::get(fixture, "operations", Value::array()))) {
      std::string name = display(Core::get(raw, "name"));
      Value request = Core::get(raw, "request", Value::object());
      Value options = Core::get(raw, "options", Value::object());
      if (name == "chat") Core::set(outputs, name, balancer.chat(request, options));
      else if (name == "stream") {
        Value deltas = Value::array();
        for (const auto& delta : balancer.stream(request)) Core::append(deltas, delta);
        Core::set(outputs, name, deltas);
      }
      else if (name == "embed") Core::set(outputs, name, balancer.embed(request, options));
      else if (name == "transcribe") Core::set(outputs, name, balancer.transcribe(request, options));
      else if (name == "speak") Core::set(outputs, name, balancer.speak(request, options));
      else if (name == "set_options") balancer.set_options(options);
      else if (name == "adaptive_stats") {
        Value stats = create_balancer_route_stats();
        for (const auto& observation : Core::iter(Core::get(raw, "observations", Value::array()))) stats = update_balancer_route_stats(stats, observation);
        std::vector<double> random_values; for (const auto& value : Core::iter(Core::get(raw, "random_values", Value::array()))) random_values.push_back(conf_number(value)); Core::set_math_random_values(std::move(random_values));
        Value health = sample_balancer_route_health(stats, conf_number(Core::get(raw, "deadline_ms", 1)));
        double score = conf_number(Core::provider_balancer_adaptive_score(conf_number(Core::get(raw, "estimated_cost", 0)), conf_number(Core::get(raw, "bad_outcome_cost", 0)), conf_number(Core::get(health, "failureProbability")), conf_number(Core::get(health, "deadlineMissProbability"))));
        auto round9 = [](double value) { return std::round(value * 1000000000.0) / 1000000000.0; };
        Core::set(outputs, name, object({
          {"stats", object({{"version", Core::get(stats, "version")}, {"observations", Core::get(stats, "observations")}, {"successes", Core::get(stats, "successes")}, {"failureEwma", round9(conf_number(Core::get(stats, "failureEwma")))}, {"logLatencyMean", round9(conf_number(Core::get(stats, "logLatencyMean")))}, {"logLatencyM2", round9(conf_number(Core::get(stats, "logLatencyM2")))}})},
          {"health", object({{"failureProbability", round9(conf_number(Core::get(health, "failureProbability")))}, {"deadlineMissProbability", round9(conf_number(Core::get(health, "deadlineMissProbability")))}})},
          {"score", round9(score)},
        }));
      }
      else if (name == "adaptive_store") {
        AxInMemoryBalancerStatsStore store;
        for (const auto& write : Core::iter(Core::get(raw, "writes", Value::array()))) {
          store.observe(Core::get(write, "key"), Core::get(write, "observation"));
        }
        Value states = Value::array();
        for (const auto& key : Core::iter(Core::get(raw, "reads", Value::array()))) Core::append(states, store.get(key));
        Core::set(outputs, name, object({{"states", states}}));
      }
    }
    Value service_calls = Value::array();
    for (const auto& service : services) {
      Value calls = Value::array();
      for (const auto& call : service->requests) Core::append(calls, call);
      if (!Core::iter(calls).empty()) Core::append(service_calls, calls);
    }
    Value actual = object({
        {"id", balancer.get_id()},
        {"name", balancer.get_name()},
        {"outputs", outputs},
        {"lastChat", balancer.get_last_used_chat_model()},
        {"lastEmbed", balancer.get_last_used_embed_model()},
        {"lastConfig", balancer.get_last_used_model_config()},
        {"metrics", balancer.get_metrics()},
        {"options", balancer.get_options()},
        {"serviceCalls", service_calls}
    });
    if (!Core::get(fixture, "expected_error_contains").is_null()) throw AxError("fixture", "expected balancer to fail");
    Value expected = Core::get(fixture, "expected_output");
    if (!Core::get(expected, "modelList").is_null()) Core::set(actual, "modelList", balancer.get_model_list());
    if (!Core::get(expected, "features").is_null()) Core::set(actual, "features", balancer.get_features());
    if (Core::truthy(Core::get(fixture, "adaptive_best_effort", false))) Core::set(actual, "bestEffort", object({{"storeGets", best_effort_store->gets}, {"storeObserves", best_effort_store->observes}, {"eventCalls", best_effort_events}}));
    if (!expected.is_null()) assert_subset(actual, expected, "balancer");
  } catch (const AxError& error) {
    Value expected = Core::get(fixture, "expected_error_contains");
    if (expected.is_null()) throw;
    if (std::string(error.what()).find(display(expected)) == std::string::npos) throw AxError("fixture", "expected error containing " + display(expected) + ", got " + error.what());
  }
}

static void run_ai_transcribe(Value fixture) {
  ClientFixture cf(fixture);
  Value call_options = Core::get(fixture, "options");
  Value request = Core::get(fixture, "request", Value::object());
  Value result = call_options.is_null() ? cf.client->transcribe(request) : cf.client->transcribe(request, call_options);
  Value expected = Core::get(fixture, "expected_output");
  if (!expected.is_null()) assert_equal(result, expected, "ai transcribe output");
  assert_transport(fixture, cf.transport);
}

static void run_ai_speak(Value fixture) {
  ClientFixture cf(fixture);
  Value call_options = Core::get(fixture, "options");
  Value request = Core::get(fixture, "request", Value::object());
  auto inbound = Core::get(fixture, "realtime_events");
  Value result;
  try {
    if (inbound.is_null()) {
      result = cf.client->speak(request, call_options);
    } else {
      ScriptedRealtimeTransport socket(as_array(inbound));
      result = cf.client->speak_with_realtime_transport(request, call_options, &socket);
      assert_subset(socket.sent.at(0), Core::get(fixture, "expected_realtime_setup"), "Realtime speech setup");
      assert_subset(socket.sent.at(1), Core::get(fixture, "expected_realtime_input"), "Realtime speech input");
    }
  } catch (const std::exception& error) {
    auto expected_error = Core::get(fixture, "expected_error_contains");
    if (expected_error.is_null() || std::string(error.what()).find(display(expected_error)) == std::string::npos) throw;
    return;
  }
  if (!Core::get(fixture, "expected_error_contains").is_null()) throw AxError("fixture", "Expected speech request to fail");
  Value expected = Core::get(fixture, "expected_output");
  if (!expected.is_null()) assert_equal(result, expected, "ai speak output");
  assert_transport(fixture, cf.transport);
}

static void run_ai_realtime(Value fixture) {
  ClientFixture cf(fixture);
  auto live = Core::get(fixture, "live_interaction");
  if (!live.is_null()) {
    auto inbound = Core::get(live, "inbound");
    auto transport = std::make_shared<ScriptedRealtimeTransport>(as_array(inbound));
    auto session = cf.client->open_realtime_session(Core::get(live, "config"), transport);
    session->send_audio("AAAA");
    session->send_video("AQI=");
    auto error = Core::get(live, "expected_text_error");
    if (error.is_null()) {
      session->send_text("Ping");
    } else {
      try {
        session->send_text("Ping");
        throw AxError("fixture", "expected Duplex text validation failure");
      } catch (const AxError& caught) {
        if (std::string(caught.what()).find(display(error)) == std::string::npos) throw;
      }
    }
    auto first = session->next_event();
    if (!first) throw AxError("fixture", "expected a Gemini Live tool call");
    auto events = Value::array();
    Core::append(events, *first);
    session->submit_tool_result("c1", object({{"ok", true}}));
    for (const auto& item : session->complete()) Core::append(events, item);
    assert_equal(events, Core::get(live, "expected_events"), "Gemini Live events");
    assert_equal(Value(transport->sent), Core::get(live, "expected_sent"), "Gemini Live wire messages");
    assert_transport(fixture, cf.transport);
    return;
  }
  try {
    Value request = Core::get(fixture, "request", Value::object());
    Value expected_ws_url = Core::get(fixture, "expected_ws_url");
    if (!expected_ws_url.is_null()) {
      Value profile = Core::provider_normalize_profile(Core::get(fixture, "provider", "openai"));
      Value model = Core::get(fixture, "model", Core::get(request, "model", Value("")));
      Value options = Core::get(fixture, "service_options", Core::get(fixture, "options", Value::object()));
      Value target = Core::provider_realtime_ws_url(profile, model, Core::get(fixture, "api_key", "test-key"), options);
      assert_equal(Core::get(target, "url"), expected_ws_url, "realtime WebSocket URL");
    }
    Value expected_setup = Core::get(fixture, "expected_setup");
    if (!expected_setup.is_null()) assert_equal(cf.client->realtime_audio_setup(request), expected_setup, "ai realtime setup");
    Value expected_input = Core::get(fixture, "expected_input");
    if (!expected_input.is_null()) assert_equal(cf.client->realtime_audio_input(request), expected_input, "ai realtime input");
    Value out = Value::array();
    for (const auto& item : cf.client->realtime(Core::get(fixture, "events", Value::array()))) Core::append(out, item);
    if (!Core::get(fixture, "expected_error_contains").is_null()) throw AxError("fixture", "expected ai realtime fixture to fail");
    Value expected = Core::get(fixture, "expected_output");
    if (!expected.is_null()) assert_equal(out, expected, "ai realtime output");
  } catch (const AxError& error) {
    Value expected = Core::get(fixture, "expected_error_contains");
    if (expected.is_null()) throw;
    if (std::string(error.what()).find(display(expected)) == std::string::npos) throw AxError("fixture", "expected error containing " + display(expected) + ", got " + error.what());
  }
}

static Value flow_state_value(Value state, Value field, Value fallback = Value()) {
  if (field.is_null()) return fallback;
  Value cur = state;
  std::stringstream ss(display(field));
  std::string part;
  while (std::getline(ss, part, '.')) cur = Core::get(cur, part, fallback);
  return cur;
}

static Value flow_condition_from_spec(Value spec) {
  return flow_callback([spec](Value state) {
    std::string op = display(Core::get(spec, "op", Value("truthy")));
    if (op == "field") return flow_state_value(state, Core::get(spec, "field"), Core::get(spec, "default"));
    if (op == "lt") return Core::lt(flow_state_value(state, Core::get(spec, "field"), Value(0)), Core::get(spec, "value", Value(0)));
    if (op == "eq") return Core::eq(flow_state_value(state, Core::get(spec, "field")), Core::get(spec, "value"));
    if (op == "always") return Value(Core::truthy(Core::get(spec, "value", Value(true))));
    return Value(Core::truthy(flow_state_value(state, Core::get(spec, "field"))));
  });
}

static Value flow_mapper_from_spec(Value spec) {
  return flow_callback([spec](Value state) {
    Value out = Core::map_merge(Value::object(), state);
    std::string op = display(Core::get(spec, "op", Value("set")));
    if (op == "increment") {
      Value field = Core::get(spec, "field");
      Core::set(out, field, Core::add(flow_state_value(out, field, Value(0)), Core::get(spec, "by", Value(1))));
    } else if (op == "append") {
      Value field = Core::get(spec, "field");
      Value values = flow_state_value(out, field, Value::array());
      Core::append(values, Core::get(spec, "valueField").is_null() ? Core::get(spec, "value") : flow_state_value(out, Core::get(spec, "valueField")));
      Core::set(out, field, values);
    } else if (op == "copy") {
      Core::set(out, Core::get(spec, "to"), flow_state_value(out, Core::get(spec, "from")));
    } else if (op == "upper") {
      std::string s = display(flow_state_value(out, Core::get(spec, "from", Value("__item")), Value("")));
      for (auto& ch : s) { if (ch >= 'a' && ch <= 'z') ch = static_cast<char>(ch - 'a' + 'A'); }
      Core::set(out, Core::get(spec, "to", Value("__derived")), Value(s));
    } else {
      out = Core::map_update(out, Core::get(spec, "values", Value::object()));
    }
    return out;
  });
}

static Value build_flow_step(Value step, Value fixture, std::vector<std::unique_ptr<AxGen>>& programs, std::vector<std::unique_ptr<AxFlow>>& flows, std::vector<std::unique_ptr<AxAgent>>& agents) {
  std::string kind = display(Core::get(step, "kind", Value("execute")));
  std::string name = display(Core::get(step, "name"));
  Value options = Core::get(step, "options", Value::object());
  if (kind == "map" || kind == "derive") {
    Value mapper = Core::get(step, "mapper").is_null()
      ? flow_callback([output = Core::get(step, "output", Value::object())](Value) { return output; })
      : flow_mapper_from_spec(Core::get(step, "mapper"));
    return Core::_flow_step(Value(kind), Value(name), mapper, options);
  }
  if (kind == "branch") {
    Core::set(options, "predicate", flow_condition_from_spec(Core::get(step, "predicate", Core::get(options, "predicate", Value::object()))));
    Value branches = Value::array();
    for (const auto& raw_branch : Core::iter(Core::get(step, "branches", Core::get(options, "branches", Value::array())))) {
      Value branch_steps = Value::array();
      for (const auto& raw_child : Core::iter(Core::get(raw_branch, "steps", Value::array()))) {
        Core::append(branch_steps, build_flow_step(raw_child, fixture, programs, flows, agents));
      }
      Core::append(branches, object({{"when", Core::get(raw_branch, "when")}, {"steps", branch_steps}}));
    }
    Core::set(options, "branches", branches);
    return Core::_flow_step(Value("branch"), Value(name), Value(), options);
  }
  if (kind == "while" || kind == "feedback" || kind == "parallel") {
    if (kind != "parallel") Core::set(options, "condition", flow_condition_from_spec(Core::get(step, "condition", Core::get(options, "condition", Value::object()))));
    Value body_steps = Value::array();
    for (const auto& raw_child : Core::iter(Core::get(step, "steps", Core::get(options, "steps", Value::array())))) {
      Core::append(body_steps, build_flow_step(raw_child, fixture, programs, flows, agents));
    }
    Core::set(options, "steps", body_steps);
    return Core::_flow_step(Value(kind), Value(name), Value(), options);
  }
  if (kind == "parallelMerge") return Core::_flow_step(Value(kind), Value(name), Value(), options);
  Value step_options = Core::map_merge(Core::get(step, "forward_options", Value::object()), options);
  if (display(Core::get(step, "program", Value(""))) == "flow") {
    Value nested = object({
      {"flow_options", Core::get(step, "flow_options", object({{"id", Core::get(step, "program_id", Value("root." + name))}}))},
      {"steps", Core::get(step, "steps", Value::array())},
      {"returns", Core::get(step, "returns", Value::object())},
      {"signature", Core::get(step, "signature", Core::get(fixture, "signature", Value("question:string -> answer:string")))}
    });
    if (!Core::get(fixture, "_node_control").is_null()) Core::set(nested, "_node_control", Core::get(fixture, "_node_control"));
    flows.push_back(std::make_unique<AxFlow>(build_flow(nested, programs, flows, agents)));
    return Core::_flow_step(Value(kind), Value(name), Core::agent_stage_ref(*flows.back()), step_options);
  }
  if (display(Core::get(step, "program", Value(""))) == "agent") {
    agents.push_back(std::make_unique<AxAgent>(
        Core::get(step, "signature", Core::get(fixture, "signature", Value("question:string -> answer:string"))),
        Core::get(step, "options", Value::object())));
    return Core::_flow_step(Value(kind), Value(name), Core::agent_stage_ref(*agents.back()), step_options);
  }
  Value signature = Core::get(step, "extended_signature", Core::get(step, "extendedSignature", Core::get(step, "signature", Core::get(fixture, "signature", Value("question:string -> answer:string")))));
  if (!Core::get(step,"extensions").is_null()) signature=Core::flow_extended_signature(signature,Core::get(step,"extensions"));
  Value program_options = Core::map_merge(Core::get(step, "options", Value::object()),
      Core::get(step, "program_options", Value::object()));
  // The node's own run control, a constructor default.
  if (Core::truthy(Core::get(step, "constructor_control", false)) && !Core::get(fixture, "_node_control").is_null()) {
    Core::set(program_options, "control", Core::get(fixture, "_node_control"));
  }
  programs.push_back(std::make_unique<AxGen>(Core::parse_signature(signature), program_options));
  return Core::_flow_step(Value(kind), Value(name), Core::agent_stage_ref(*programs.back()), step_options);
}

static AxFlow build_flow(Value fixture, std::vector<std::unique_ptr<AxGen>>& programs, std::vector<std::unique_ptr<AxFlow>>& flows, std::vector<std::unique_ptr<AxAgent>>& agents) {
  Value flow_options = Core::get(fixture, "flow_options", object({{"id", Core::get(fixture, "program_id", Value("root.flow"))}}));
  AxFlow fl(flow_options);
  for (const auto& raw_step : Core::iter(Core::get(fixture, "steps", Value::array()))) {
    fl.add_raw_step(build_flow_step(raw_step, fixture, programs, flows, agents));
  }
  if (!Core::get(fixture, "returns").is_null()) fl.returns(Core::get(fixture, "returns", Value::object()));
  if (!Core::get(fixture, "returns_node").is_null()) fl.returns_node(display(Core::get(fixture, "returns_node")));
  if (!Core::get(fixture, "demos").is_null()) fl.set_demos(Core::get(fixture, "demos", Value::object()));
  return fl;
}

static void run_program_contract(Value fixture) {
  std::vector<std::unique_ptr<AxGen>> programs;
  std::vector<std::unique_ptr<AxFlow>> flows;
  std::vector<std::unique_ptr<AxAgent>> agents;
  Value components;
  if (display(Core::get(fixture, "program", Value("axgen"))) == "flow") {
    AxFlow fl = build_flow(fixture, programs, flows, agents);
    components = fl.get_optimizable_components();
  } else {
    AxGen gen(Core::parse_signature(Core::get(fixture, "signature", Value("question:string -> answer:string"))), Core::get(fixture, "options", Value::object()));
    components = gen.get_optimizable_components();
  }
  if (!Core::get(fixture, "expected_component_ids").is_null()) {
    Value ids = Value::array();
    for (const auto& component : Core::iter(components)) Core::append(ids, Core::get(component, "id"));
    assert_equal(ids, Core::get(fixture, "expected_component_ids"), "program component ids");
  }
  if (!Core::get(fixture, "expected_components_subset").is_null()) assert_list_subset(components, Core::get(fixture, "expected_components_subset"), "program components");
}

static void run_flow(Value fixture) {
  const auto operation = display(Core::get(fixture, "operation"));
  if (operation == "decision_checks" || operation == "rerank") {
    ConformanceScriptedAI client(Core::get(fixture, "responses"), Core::get(fixture, "client_features"));
    auto options = Core::get(fixture, "decision_options");
    Value result = operation == "decision_checks"
        ? ax_decision_checks(client, display(Core::get(fixture, "evidence")), Core::get(fixture, "checks"), options)
        : ax_rerank(client, display(Core::get(fixture, "query")), Core::get(fixture, "candidates"), options);
    if (operation == "decision_checks") {
      assert_subset(result, Core::get(fixture, "expected_output"), "decision result");
    } else {
      assert_equal(result, Core::get(fixture, "expected_output"), "rerank result");
    }
    assert_equal(Value(static_cast<double>(client.requests.size())), Core::get(fixture, "expected_request_count"), "decision requests");
    for (const auto& request : client.requests) {
      const auto serialized = stringify(request);
      for (const auto& forbidden : Core::iter(Core::get(fixture, "private_text"))) {
        if (serialized.find(display(forbidden)) != std::string::npos) {
          throw AxError("fixture", "private decision data leaked into a model request");
        }
      }
    }
    return;
  }
  if (operation == "execution_search") {
    std::vector<std::unique_ptr<AxGen>> programs;
    std::vector<std::unique_ptr<AxFlow>> flows;
    std::vector<std::unique_ptr<ScriptedCodeRuntime>> runtimes;
    std::vector<std::unique_ptr<AxAgent>> agents;
    const auto agent_spec = Core::get(fixture, "agent_execution");
    auto create_program = [&](Value) {
      Value config = Core::map_merge(Value::object(), Core::get(agent_spec, "options"));
      runtimes.push_back(std::make_unique<ScriptedCodeRuntime>(Core::get(agent_spec, "runtime_script")));
      Core::set(config, "runtime", Core::code_runtime_ref(*runtimes.back()));
      agents.push_back(std::make_unique<AxAgent>(display(Core::get(agent_spec, "signature")), config));
      return agents.back()->execution_flow();
    };
    AxFlow program = agent_spec.is_null() ? build_flow(fixture, programs, flows, agents) : create_program(Value());
    ConformanceScriptedAI client(Core::get(fixture, "responses"), Core::get(fixture, "client_features"));
    Value bindings = Core::map_merge(Value::object(), Core::get(fixture, "execution_search"));
    if (Core::truthy(Core::get(fixture, "search_features"))) {
      Core::set(bindings, "features", flow_callback([](Value input) {
        const auto question = display(Core::get(input, "question"));
        return object({{"length", question.find("short") == 0 ? 1 : question.find("long") == 0 ? 9 : 100}});
      }));
    }
    Value guard = Core::get(bindings, "escalation");
    if (!guard.is_null()) {
      Core::set(guard, "accept", flow_callback([](Value row) {
        return display(Core::get(Core::get(row, "output"), "answer")) == "correct";
      }));
      Core::set(bindings, "escalation", guard);
    }
    Value route = Core::get(bindings, "routing");
    if (!route.is_null()) {
      Core::set(route, "query", flow_callback([](Value input) { return Core::get(input, "question"); }));
      Core::set(bindings, "routing", route);
    }
    Value verification = Core::get(bindings, "verification");
    if (!verification.is_null()) {
      Core::set(verification, "evidence", flow_callback([](Value row) { return stringify(Core::get(row, "output")); }));
      Core::set(bindings, "verification", verification);
    }
    Value options = Core::map_merge(Value::object(), bindings);
    if (!agent_spec.is_null()) {
      Core::set(options, "createProgram", flow_callback([&](Value input) {
        flows.push_back(std::make_unique<AxFlow>(create_program(input)));
        return Core::agent_stage_ref(*flows.back());
      }));
    }
    Core::set(options, "metric", flow_callback([](Value row) {
      return display(Core::get(Core::get(row, "output"), "answer")) == "correct" ? 1 : 0;
    }));
    Core::set(options, "price", flow_callback([routed = !route.is_null()](Value report) {
      for (auto event : Core::iter(Core::get(report, "events"))) {
        const auto path = display(Core::get(event, "path"));
        if (display(Core::get(event, "route")) == "candidate" || path == "root/fused" || path == "root/first" || path == "root/routing/check") return 1;
      }
      return routed ? 3 : 2;
    }));
    Value result = optimize_execution(program, client, options);
    assert_subset(result, Core::get(fixture, "expected_search"), "execution search");
    const auto expected_pins = Core::get(fixture, "expected_pinned_paths");
    if (!expected_pins.is_null()) {
      auto logical = program.get_logical_execution_plan(display(Core::get(bindings, "revision")));
      Value paths = Value::array();
      for (const auto& op : Core::iter(Core::get(logical, "operations"))) {
        if (Core::truthy(Core::get(op, "pinned"))) Core::append(paths, Core::get(op, "path"));
      }
      assert_equal(paths, expected_pins, "pinned paths");
    }
    Value input = Core::get(fixture, "apply_input");
    if (!input.is_null()) {
      Value saved = Core::json_parse_strict(Core::json_stable_stringify(Core::get(result, "plan")));
      assert_equal(program.get_logical_execution_plan(display(Core::get(bindings, "revision"))),
          Core::get(saved, "logical"), "logical plan");
      if (!agent_spec.is_null()) Core::set(bindings, "demos", Core::get(result, "demos"));
      Value call = object({{"model", "scripted-chat"}, {"executionPlan", saved}, {"executionBindings", bindings}});
      Value expected_deltas = Core::get(fixture, "expected_deltas");
      if (!expected_deltas.is_null()) {
        Value deltas = Value::array();
        Value expected_error = Core::get(fixture, "expected_stream_error");
        try {
          program.streaming_forward(client, input, call, [&](const AxGenDelta& delta) {
            Core::append(deltas, object({{"version", static_cast<double>(delta.version)},
                {"index", static_cast<double>(delta.index)}, {"delta", delta.delta}}));
            return true;
          });
          if (!expected_error.is_null()) throw AxError("fixture", "expected output verification to fail");
        } catch (const AxError& error) {
          if (expected_error.is_null() || std::string(error.what()).find(display(expected_error)) == std::string::npos) throw;
        }
        assert_equal(deltas, expected_deltas, "guarded execution stream");
      } else {
        assert_equal(program.forward(client, input, call), Core::get(fixture, "expected_output"), "saved execution plan");
      }
      Core::set(bindings, "revision", "changed");
      try {
        program.forward(client, input, object({{"executionPlan", saved}, {"executionBindings", bindings}}));
        throw AxError("fixture", "execution plan accepted a stale revision");
      } catch (const AxError& error) {
        if (std::string(error.what()).find("version, revision or graph mismatch") == std::string::npos) throw;
      }
    } else if (!Core::get(result, "plan").is_null()) {
      throw AxError("fixture", "execution search returned a rejected plan");
    }
    Value models = Value::array();
    for (const auto& request : client.requests) Core::append(models, Core::get(request, "model"));
    assert_equal(models, Core::get(fixture, "expected_request_models"), "execution models");
    Value excluded = Core::get(fixture, "expected_request_excludes");
    if (!excluded.is_null()) {
      for (const auto& index : Core::iter(Core::get(excluded, "indices"))) {
        const auto& request = client.requests.at(std::stoul(display(index)));
        if (stringify(request).find(display(Core::get(excluded, "text"))) != std::string::npos) {
          throw AxError("fixture", "local data leaked into a model request");
        }
      }
    }
    const auto required = Core::get(fixture, "expected_request_includes");
    if (!required.is_null()) {
      for (const auto& index : Core::iter(Core::get(required, "indices"))) {
        const auto& request = client.requests.at(std::stoul(display(index)));
        if (stringify(request).find(display(Core::get(required, "text"))) == std::string::npos) {
          throw AxError("fixture", "private demonstrations missing from the specialist request");
        }
      }
    }
    return;
  }
  if (display(Core::get(fixture, "operation")) == "compare_models") {
    std::vector<std::unique_ptr<AxGen>> programs;
    std::vector<std::unique_ptr<AxFlow>> flows;
    std::vector<std::unique_ptr<AxAgent>> agents;
    AxFlow program = build_flow(fixture, programs, flows, agents);
    ConformanceScriptedAI client(Core::get(fixture, "responses"));
    Value options = Core::get(fixture, "comparisons");
    Core::set(options, "score", flow_callback([](Value row) {
      bool correct = display(Core::get(Core::get(row, "output"), "answer")) == display(Core::get(row, "label"));
      return object({{"correct", correct}, {"resolved", correct}});
    }));
    Core::set(options, "price", flow_callback([](Value report) {
      return display(Core::get(report, "runId")).find("quality/") == 0 ? 2 : 1;
    }));
    Core::set(options, "accept", flow_callback([](Value summary) {
      return display(Core::get(summary, "correct")) == display(Core::get(summary, "cases"));
    }));
    Value rows = program.compare_models(client, options);
    for (auto row : Core::iter(rows)) {
      if (std::stod(display(Core::get(row, "p95Ms"))) < 0) throw AxError("fixture", "expected nonnegative comparison latency");
      Core::map_delete(row, "p95Ms");
    }
    assert_equal(rows, Core::get(fixture, "expected_comparisons"), "model comparisons");
    return;
  }
  if (display(Core::get(fixture, "operation")) == "policy_replay") {
    auto previous = ax_flow_policy("before", [](Value value) { return std::stod(display(Core::get(value, "risk"))) >= 4 ? "review" : "accept"; });
    auto candidate = ax_flow_policy("after", [](Value value) { return std::stod(display(Core::get(value, "risk"))) >= 2 ? "review" : "accept"; });
    Value records = Value::array();
    for (const Value& row : Core::iter(Core::get(fixture, "policy_cases")))
      Core::append(records, previous.record(display(Core::get(row, "id")), Core::get(row, "input")));
    assert_equal(records, Core::get(fixture, "expected_policy_records"), "policy records");
    assert_equal(candidate.replay(records), Core::get(fixture, "expected_policy_replay"), "policy replay");
    return;
  }
  // A step with constructor_control gets a node run control of its own;
  // expected_node_control_events pins its lifecycle events, and
  // expected_control_events the flow control's, a failed flow's too.
  auto node_events = std::make_shared<FixtureControlEvents>();
  auto flow_events = std::make_shared<FixtureControlEvents>();
  try {
    std::vector<std::unique_ptr<AxGen>> programs;
    std::vector<std::unique_ptr<AxFlow>> flows;
    std::vector<std::unique_ptr<AxAgent>> agents;
    AxRunControl node_control = run_control();
    node_control.on_event([node_events](Value event) {
      std::string type = display(Core::get(event, "type"));
      if (type != "started" && type != "completed" && type != "failed" && type != "aborted") return;
      std::lock_guard<std::mutex> lock(node_events->mutex);
      Core::append(node_events->events, object({{"path", Core::get(event, "path")}, {"type", type}}));
    });
    Value flow_fixture = Core::map_merge(Value::object(), fixture);
    Core::set(flow_fixture, "_node_control", node_control.value());
    AxFlow fl = build_flow(flow_fixture, programs, flows, agents);
    for (const auto& row : Core::iter(Core::get(fixture, "execution_checks", Value::array()))) {
      auto selected = AxFlow::select_execution(Core::get(row, "baseline"), Core::get(row, "candidates"), display(Core::get(row, "objective")), Core::get(row, "constraints"));
      assert_equal(selected, Core::get(row, "expected"), "execution selection");
    }
    if (!Core::get(fixture, "expected_plan").is_null()) assert_equal(fl.get_plan(), Core::get(fixture, "expected_plan"), "flow plan");
    if (!Core::get(fixture, "expected_plan_subset").is_null()) assert_list_subset(fl.get_plan(), Core::get(fixture, "expected_plan_subset"), "flow plan");
    if (display(Core::get(fixture, "operation", Value(""))) == "plan") return;
    ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()));
    client.script_speak(fixture);
    Value forward_options = Core::map_merge(Value::object(), Core::get(fixture, "forward_options", Value::object()));
    std::optional<AxRunControl> flow_control;
    if (Core::truthy(Core::get(fixture, "control", false))) flow_control = attach_fixture_control(fixture, client, forward_options, flow_events);
    auto turn_records = fixture_turn_recorder(fixture, forward_options);
    Value output = display(Core::get(fixture, "operation", Value(""))) == "streaming"
      ? fl.streaming_forward(client, Core::get(fixture, "input", Value::object()), forward_options)
      : fl.forward(client, Core::get(fixture, "input", Value::object()), forward_options);
    Value report = fl.get_last_run_report();
    Value expected_progress = Core::get(fixture, "expected_progress");
    if (!expected_progress.is_null()) {
      Value events = Value::array();
      for (const Value& event : Core::iter(Core::get(report, "events")))
        Core::append(events, object({{"path", Core::get(event, "path")}, {"status", Core::get(event, "status")}}));
      assert_equal(events, expected_progress, "flow progress");
    }
    if (!Core::get(fixture, "expected_report_subset").is_null())
      assert_subset(report, Core::get(fixture, "expected_report_subset"), "flow report");
    if (!Core::get(fixture, "expected_output").is_null()) assert_equal(output, Core::get(fixture, "expected_output"), "flow output");
    assert_turn_fixture(fixture, client, *turn_records, nullptr);
    if (!Core::get(fixture, "expected_control_events").is_null()) {
      std::lock_guard<std::mutex> lock(flow_events->mutex);
      assert_equal(flow_events->events, Core::get(fixture, "expected_control_events"), "flow run control events");
    }
    if (!Core::get(fixture, "expected_node_control_events").is_null()) {
      std::lock_guard<std::mutex> lock(node_events->mutex);
      assert_equal(node_events->events, Core::get(fixture, "expected_node_control_events"), "node run control events");
    }
    if (!Core::get(fixture, "expected_streaming_output").is_null()) assert_equal(output, Core::get(fixture, "expected_streaming_output"), "flow streaming output");
    Value expected_count = Core::get(fixture, "expected_request_count");
    if (!expected_count.is_null() && client.requests.size() != static_cast<size_t>(std::stoul(display(expected_count)))) throw AxError("fixture", "expected request count mismatch");
    assert_speak_requests(fixture, client);
    if (!Core::get(fixture, "expected_request_contains").is_null()) {
      std::string text = stringify(Value(client.requests));
      for (const auto& item : Core::iter(Core::get(fixture, "expected_request_contains"))) {
        if (text.find(display(item)) == std::string::npos) throw AxError("fixture", "flow request missing " + display(item) + ": " + text);
      }
    }
    if (!Core::get(fixture, "expected_chat_log_subset").is_null()) assert_list_subset(fl.get_chat_log(), Core::get(fixture, "expected_chat_log_subset"), "flow chat log");
    if (!Core::get(fixture, "expected_trace_kinds").is_null()) {
      Value kinds = Value::array();
      for (const auto& event : Core::iter(fl.get_traces())) Core::append(kinds, Core::get(event, "kind"));
      assert_equal(kinds, Core::get(fixture, "expected_trace_kinds"), "flow trace kinds");
    }
    if (!Core::get(fixture, "expected_trace_subset").is_null()) assert_list_subset(fl.get_traces(), Core::get(fixture, "expected_trace_subset"), "flow traces");
    if (!Core::get(fixture, "expected_usage_subset").is_null()) assert_subset(fl.get_usage(), Core::get(fixture, "expected_usage_subset"), "flow usage");
    if (!Core::get(fixture, "expected_components_subset").is_null()) assert_list_subset(fl.get_optimizable_components(), Core::get(fixture, "expected_components_subset"), "flow components");
    if (!Core::get(fixture, "expected_error_contains").is_null()) throw AxError("fixture", "expected flow fixture to fail");
  } catch (const AxError& e) {
    Value expected = Core::get(fixture, "expected_error_contains");
    if (!expected.is_null() && std::string(e.what()).find(display(expected)) != std::string::npos) {
      if (!Core::get(fixture, "expected_control_events").is_null()) {
        std::lock_guard<std::mutex> lock(flow_events->mutex);
        assert_equal(flow_events->events, Core::get(fixture, "expected_control_events"), "flow run control events");
      }
      if (!Core::get(fixture, "expected_node_control_events").is_null()) {
        std::lock_guard<std::mutex> lock(node_events->mutex);
        assert_equal(node_events->events, Core::get(fixture, "expected_node_control_events"), "node run control events");
      }
      return;
    }
    throw;
  }
}

// Several forward / streaming_forward calls on one AxFlow with one in-memory
// cache: each call's output, delta and requests, and every read and write of
// the cache, the flow's own entry and its AxGen nodes'. cache_in puts the
// cache on each call (the default) or process-wide; a flow's constructor
// takes none. A streamed call's output is its last delta's.
static void run_flow_cache_sequence(Value fixture) {
  auto cache = std::make_shared<FixtureCache>();
  AxCachingFunction fn = fixture_caching_function(fixture, cache);
  std::string cache_in = Core::truthy(Core::get(fixture, "cache_in")) ? display(Core::get(fixture, "cache_in")) : "call";
  std::vector<std::unique_ptr<AxGen>> programs;
  std::vector<std::unique_ptr<AxFlow>> flows;
  std::vector<std::unique_ptr<AxAgent>> agents;
  AxFlow fl = build_flow(fixture, programs, flows, agents);
  ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()));
  AxCachingFunctionHandle call_cache = caching_function(fn);
  std::optional<FixtureGlobalCache> global;
  if (cache_in == "global") global.emplace(fn);
  CacheSequenceCalls calls;
  for (const auto& call : Core::iter(Core::get(fixture, "calls", Value::array()))) {
    auto instruction = Core::get(call, "instruction");
    auto examples = Core::get(call, "examples");
    auto demos = Core::get(call, "demos");
    if (!instruction.is_null()) programs.at(0)->set_instruction(instruction);
    if (!examples.is_null()) programs.at(0)->set_examples(examples);
    if (!demos.is_null()) programs.at(0)->set_demos(demos);
    std::size_t before = client.requests.size();
    Value call_options = Value::object();
    if (cache_in == "call") Core::set(call_options, "caching_function", call_cache.value());
    std::optional<AxRunControl> control;
    if (Core::truthy(Core::get(call, "control", false))) {
      control = run_control();
      Core::set(call_options, "control", control->value());
    }
    Value input = fixture_call_input(call);
    Value error;
    try {
      auto kind = display(Core::get(call, "kind"));
      if (kind == "evaluate") {
        auto result = fl.evaluate_optimization(client, array({object({{"input", input}})}), Value::object(),
            object({{"forward_options", call_options}, {"phase", Core::get(call, "phase")}}));
        auto row = Core::get(Core::get(result, "rows"), 0);
        Core::append(calls.outputs, Core::get(Core::get(row, "prediction"), "output"));
        Core::append(calls.deltas, Value());
      } else if (kind == "streaming_forward") {
        Value deltas = fl.streaming_forward(client, input, call_options);
        Array items = Core::iter(deltas);
        Core::append(calls.outputs, items.empty() ? Value() : Core::get(items.back(), "delta"));
        Core::append(calls.deltas, deltas);
      } else {
        Core::append(calls.outputs, fl.forward(client, input, call_options));
        Core::append(calls.deltas, Value());
      }
    } catch (const std::exception& e) {
      if (const auto* ax = dynamic_cast<const AxError*>(&e); ax && ax->category == "fixture") throw;
      error = Value(first_line(e));
      calls.failed = true;
      Core::append(calls.outputs, Value());
      Core::append(calls.deltas, Value());
    }
    Core::append(calls.errors, error);
    Core::append(calls.requests, Value(static_cast<double>(client.requests.size() - before)));
  }
  global.reset();
  assert_cache_sequence(fixture, "flow cache sequence", calls, client.requests.size(), *cache);
  auto expected = Core::get(fixture, "expected_node_chat_log");
  if (!expected.is_null()) assert_equal(programs.at(0)->get_chat_log(), expected, "retained node chat log");
}

// String(x) and JSON.stringify(x) for numbers parsed from text with strtod,
// which also reaches NaN, the infinities and -0. String(x) is string.str and
// string.format's "{}" (the streaming extractor's number text). The JSON form
// must come out of every encoder: stringify (wire bodies and json.stringify),
// the key-sorted json.stable_stringify and json.pretty (prompt values).
// TS validateAndParseFieldValue on date-typed fields with parse_dates on:
// each case's {has, value}, or its exact error message.
static void run_date_field_value(Value fixture) {
  const bool parse_dates = Core::truthy(Core::get(fixture, "parse_dates", false));
  size_t index = 0;
  for (const auto& item : Core::iter(Core::get(fixture, "cases", Value::array()))) {
    Value field = Value(as_object(Core::get(item, "field", Value::object())));
    Core::set(field, "parse_dates", Value(parse_dates));
    const std::string text = display(Core::get(item, "text", ""));
    std::string shown = text.substr(0, 80);
    const std::string label = "case " + std::to_string(index++) + " " + stringify(Value(shown));
    const Value expected_error = Core::get(item, "expected_error");
    Value parsed;
    try {
      parsed = Core::_stream_field_value_impl(field, Value(text));
    } catch (const std::exception& error) {
      if (expected_error.is_null()) throw AxError("fixture", label + ": unexpected error " + error.what());
      assert_equal(Value(std::string(error.what())), expected_error, label + " error");
      continue;
    }
    if (!expected_error.is_null()) throw AxError("fixture", label + ": expected error " + display(expected_error) + ", got " + stringify(parsed));
    const bool has = Core::truthy(Core::get(parsed, "has", false));
    Value actual = Value::object();
    Core::set(actual, "has", Value(has));
    if (has) Core::set(actual, "value", Core::get(parsed, "value"));
    assert_equal(actual, Core::get(item, "expected"), label);
  }
}

// Date inputs: range objects and strings pass input validation and render in
// the user prompt as TS renders them. axllm::Value has no date type, so the
// native: true cases (Python, Go and Java date values) do not apply here.
static void run_date_input(Value fixture) {
  Value sig = build_signature(fixture);
  size_t index = 0;
  for (const auto& item : Core::iter(Core::get(fixture, "cases", Value::array()))) {
    const std::string label = "case " + std::to_string(index++);
    if (Core::truthy(Core::get(item, "native", false))) continue;
    Value values = Core::get(item, "values", Value::object());
    Core::validate_fields(Core::get(sig, "inputs"), values, Value("input"));
    Value messages = Core::render_prompt(sig, values, Value::array(), Value::object());
    const auto& list = *std::get<std::shared_ptr<Array>>(messages.data);
    assert_equal(Core::get(list.back(), "content"), Core::get(item, "expected_user_content"), label);
  }
}

// string.format and string.str against JavaScript's text of each case.
static void run_string_format(Value fixture) {
  for (const auto& item : Core::iter(Core::get(fixture, "format_cases", Value::array()))) {
    Value templ = Core::get(item, "template", Value(""));
    std::vector<Value> args;
    for (const auto& arg : Core::iter(Core::get(item, "input", Value::array()))) args.push_back(arg);
    std::string actual = display(Core::string_format_values(templ, args));
    std::string expected = display(Core::get(item, "expected", Value("")));
    if (actual != expected) throw AxError("fixture", "string.format of " + stringify(templ) + ": expected " + stringify(Value(expected)) + ", got " + stringify(Value(actual)));
  }
  for (const auto& item : Core::iter(Core::get(fixture, "str_cases", Value::array()))) {
    Value input = Core::get(item, "input");
    std::string actual = display(Core::string_str(input));
    std::string expected = display(Core::get(item, "expected", Value("")));
    if (actual != expected) throw AxError("fixture", "string.str of " + stringify(input) + ": expected " + stringify(Value(expected)) + ", got " + stringify(Value(actual)));
  }
}

static void run_number_format(Value fixture) {
  for (const auto& item : Core::iter(Core::get(fixture, "cases", Value::array()))) {
    std::string input = display(Core::get(item, "input"));
    Value number(std::strtod(input.c_str(), nullptr));
    std::string json = display(Core::get(item, "json"));
    auto check = [&](const std::string& label, const std::string& actual, const std::string& expected) {
      if (actual != expected) throw AxError("fixture", label + " of " + input + ": expected " + expected + ", got " + actual);
    };
    check("string.str", display(Core::string_str(number)), display(Core::get(item, "string")));
    check("string.format", display(Core::string_format(Value("{}"), number)), display(Core::get(item, "string")));
    Value list = Value::array();
    Core::append(list, number);
    check("wire JSON", stringify(list), "[" + json + "]");
    check("json.stringify", display(Core::json_stringify(list)), "[" + json + "]");
    check("json.stable_stringify", display(Core::json_stable_stringify(list)), "[" + json + "]");
    check("json.pretty", display(Core::json_pretty(list)), "[\n  " + json + "\n]");
  }
}

static void run_flow_mermaid(Value fixture) {
  std::string operation = display(Core::get(fixture, "operation", ""));
  Value conditions = Value::object();
  for (const auto& raw : Core::iter(Core::get(fixture, "condition_names", Value::array()))) {
    Core::set(conditions, display(raw), flow_callback([](Value) { return Value(false); }));
  }
  Value bindings = object({{"conditions", conditions}, {"carry", Core::get(fixture, "carry", Value::object())}});
  if (operation == "error") {
    try {
      AxFlow ignored(display(Core::get(fixture, "document", "")), bindings);
    } catch (const std::exception& error) {
      std::string expected = display(Core::get(fixture, "expected_error_contains", ""));
      if (std::string(error.what()).find(expected) == std::string::npos) throw;
      return;
    }
    throw AxError("fixture", "expected mermaid compilation to fail");
  }
  if (operation == "builder_render") {
    AxFlow built;
    std::vector<std::unique_ptr<AxGen>> programs;
    for (const auto& raw : Core::iter(Core::get(fixture, "builder_steps", Value::array()))) {
      // A builder step without "reads" declares none.
      Value reads = Core::get(raw, "reads");
      Value options = reads.is_null() ? Value::object() : object({{"reads", reads}});
      auto program = std::make_unique<AxGen>(s(display(Core::get(raw, "signature"))));
      built.execute(display(Core::get(raw, "name")), *program, options);
      programs.push_back(std::move(program));
    }
    assert_equal(built.str(), Core::get(fixture, "expected_rendered"), "flow mermaid builder render");
    return;
  }
  AxFlow first(display(Core::get(fixture, "document")), bindings);
  Value expected = Core::get(fixture, "expected_rerendered", Core::get(fixture, "expected_rendered"));
  assert_equal(first.str(), expected, "flow mermaid render");
  AxFlow second(first.str(), bindings);
  assert_equal(second.str(), expected, "flow mermaid canonical roundtrip");
  if (operation == "forward") {
    ConformanceScriptedAI client(Core::get(fixture, "responses", Value::array()));
    Value output = first.forward(client, Core::get(fixture, "input", Value::object()), Value::object());
    assert_equal(output, Core::get(fixture, "expected_output"), "flow mermaid forward output");
    Value carry = Core::get(fixture, "expected_carry_request");
    if (!carry.is_null()) {
      std::size_t index = std::stoul(display(Core::get(carry, "index")));
      if (stringify(client.requests.at(index)).find(display(Core::get(carry, "text"))) == std::string::npos)
        throw AxError("fixture", "flow request is missing the loop carry value");
    }
    Value expected_count = Core::get(fixture, "expected_request_count");
    if (!expected_count.is_null() && client.requests.size() != static_cast<size_t>(std::stoul(display(expected_count)))) throw AxError("fixture", "expected request count mismatch");
  }
}

static void run_kind(Value fixture);

// expected_deprecations pins the one-time deprecation warnings the run gives
// (the ones already shown are forgotten first).
static void run_with_deprecations(Value fixture);

// The request-layer retry records its delays instead of waiting, and a
// fixture can fix its jitter (retry_random) and clock (retry_now_ms) and pin
// the delays (expected_retry_delays_ms). An ai_cancellation fixture checks
// that a cancellation ends the wait, so it waits for real.
static void run(Value fixture) {
  auto delays = std::make_shared<std::vector<double>>();
  Value random = Core::get(fixture, "retry_random");
  Value now = Core::get(fixture, "retry_now_ms");
  Value kind = Core::get(fixture, "kind");
  bool real_wait = kind.is_string() && display(kind) == "ai_cancellation";
  set_request_retry_hooks(
      real_wait ? std::function<void(double)>() : std::function<void(double)>([delays](double delay) { delays->push_back(delay); }),
      random.is_null() ? std::function<double()>() : std::function<double()>([random] { return Core::number(random); }),
      now.is_null() ? std::function<double()>() : std::function<double()>([now] { return Core::number(now); }));
  take_code_mismatches();
  try {
    run_with_deprecations(fixture);
  } catch (...) {
    set_request_retry_hooks({}, {}, {});
    throw;
  }
  set_request_retry_hooks({}, {}, {});
  std::vector<std::string> mismatches = take_code_mismatches();
  Value declared = Core::get(fixture, "expected_code_mismatches");
  std::size_t expected_mismatches = declared.is_null() ? 0 : static_cast<std::size_t>(Core::number(declared));
  if (mismatches.size() != expected_mismatches) {
    std::string got;
    for (std::size_t index = 0; index < mismatches.size(); ++index) got += (index ? "; " : "") + mismatches[index];
    throw std::runtime_error("scripted runtime code mismatches: expected " + std::to_string(expected_mismatches) + ", got " + std::to_string(mismatches.size()) + ": " + got);
  }
  Value expected = Core::get(fixture, "expected_retry_delays_ms");
  if (expected.is_null()) return;
  const Array& want = as_array(expected);
  bool matches = want.size() == delays->size();
  for (std::size_t index = 0; matches && index < want.size(); ++index) matches = std::abs(Core::number(want[index]) - (*delays)[index]) <= 1e-6;
  if (!matches) {
    std::string got = "[";
    for (std::size_t index = 0; index < delays->size(); ++index) got += (index ? "," : "") + display(Value((*delays)[index]));
    throw std::runtime_error("retry delays: expected " + stringify(expected) + ", got " + got + "]");
  }
}

static void run_with_deprecations(Value fixture) {
  Value expected = Core::get(fixture, "expected_deprecations");
  if (expected.is_null()) {
    run_kind(fixture);
    return;
  }
  auto captured = std::make_shared<Value>(Value::array());
  auto captured_mutex = std::make_shared<std::mutex>();
  Core::axgen_capture_deprecations([captured, captured_mutex](const std::string& message) {
    std::lock_guard<std::mutex> lock(*captured_mutex);
    Core::append(*captured, Value(message));
  });
  try {
    run_kind(fixture);
  } catch (...) {
    Core::axgen_capture_deprecations({});
    throw;
  }
  Core::axgen_capture_deprecations({});
  std::lock_guard<std::mutex> lock(*captured_mutex);
  assert_equal(*captured, expected, "deprecation warnings");
}

static void run_kind(Value fixture) {
  std::string kind = display(Core::get(fixture, "kind", "forward"));
  if (kind == "signature_error") {
    expect_maybe_error([&] { return build_signature(fixture); }, fixture);
  } else if (kind == "signature") {
    Value sig = build_signature(fixture);
    assert_equal(signature_payload(sig), Core::get(fixture, "expected_signature"), "signature");
    if (!Core::get(fixture, "expected_to_string").is_null()) {
      std::string rendered = axllm::to_string(sig);
      assert_equal(rendered, Core::get(fixture, "expected_to_string"), "signature toString");
      assert_equal(signature_payload(axllm::s(rendered)), Core::get(fixture, "expected_signature"), "signature round-trip");
    }
  } else if (kind == "json_schema") {
    Value sig = build_signature(fixture);
    Value fields = display(Core::get(fixture, "target", "outputs")) == "inputs" ? Core::get(sig, "inputs") : Core::get(sig, "outputs");
    assert_equal(Core::to_json_schema(fields, Core::get(fixture, "schema_title", "Schema"), Core::get(fixture, "schema_options", Value::object())), Core::get(fixture, "expected_schema"), "json schema");
  } else if (kind == "validate_value") {
    Value field = field_from_spec(Core::get(fixture, "field", Value::object()));
    Core::set(field, "name", Core::get(fixture, "field_name", "value"));
    field = Core::record_new("Field", field);
    expect_maybe_error([&] { return Core::validate_value(field, Core::get(fixture, "value"), Value()); }, fixture);
  } else if (kind == "validate_output") {
    Value sig = build_signature(fixture);
    Value result = expect_maybe_error([&] { return Core::validate_output(Core::get(sig, "outputs"), Core::get(fixture, "values", Value::object())); }, fixture);
    if (Core::get(fixture, "expected_error_contains").is_null()) assert_equal(result, Core::get(fixture, "expected_values", Core::get(fixture, "values", Value::object())), "validated output");
  } else if (kind == "strip_internal") {
    Value sig = build_signature(fixture);
    assert_equal(Core::strip_internal(Core::get(sig, "outputs"), Core::get(fixture, "values", Value::object())), Core::get(fixture, "expected_output"), "strip internal");
  } else if (kind == "json_stringify") {
    run_json_stringify(fixture);
  } else if (kind == "number_format") {
    run_number_format(fixture);
  } else if (kind == "string_format") {
    run_string_format(fixture);
  } else if (kind == "date_field_value") {
    run_date_field_value(fixture);
  } else if (kind == "date_input") {
    run_date_input(fixture);
  } else if (kind == "template") {
    assert_equal(Core::render_template_content(Core::get(fixture, "template"), Core::get(fixture, "vars", Value::object()), Core::get(fixture, "context", "fixture-template")), Core::get(fixture, "expected_output", ""), "template");
  } else if (kind == "template_error") {
    expect_maybe_error([&] {
      if (display(Core::get(fixture, "operation")) == "validate") {
        Value result = Core::validate_prompt_template_syntax(Core::get(fixture, "template"), Core::get(fixture, "context", "fixture-template"), Core::get(fixture, "required_variables", Value::array()));
        if (!result.is_bool() || !Core::truthy(result)) throw AxError("template", display(result));
        return result;
      }
      return Core::render_template_content(Core::get(fixture, "template"), Core::get(fixture, "vars", Value::object()), Core::get(fixture, "context", "fixture-template"));
    }, fixture);
  } else if (kind == "template_validate") {
    assert_equal(Core::validate_prompt_template_syntax(Core::get(fixture, "template"), Core::get(fixture, "context", "fixture-template"), Core::get(fixture, "required_variables", Value::array())), Core::get(fixture, "expected_result", true), "template validation");
  } else if (kind == "prompt") {
    Value sig = build_signature(fixture);
    Value options = Core::get(fixture, "options", Value::object());
    if (!Core::get(fixture, "instruction").is_null()) Core::set(options, "instruction", Core::get(fixture, "instruction"));
    if (!Core::get(options, "customTemplate").is_null()) Core::set(options, "custom_template", Core::get(options, "customTemplate"));
    if (!Core::get(options, "structuredOutputFunctionName").is_null()) Core::set(options, "structured_output_function_name", Core::get(options, "structuredOutputFunctionName"));
    Value messages = Core::render_prompt(sig, Core::get(fixture, "input", Core::get(fixture, "values", Value::object())), Core::get(fixture, "tools", Value::array()), options);
    if (!Core::get(fixture, "expected_messages").is_null()) assert_equal(messages, Core::get(fixture, "expected_messages"), "messages");
  } else if (kind == "eval_novel_f1") {
    for (const auto& item : Core::iter(Core::get(fixture, "cases"))) {
      assert_equal(novel_f1_score(display(Core::get(item,"history")), display(Core::get(item,"prediction")), display(Core::get(item,"ground_truth")), Core::truthy(Core::get(item,"return_recall",false))), Core::get(item,"expected"), "novel F1: " + display(Core::get(item,"name")));
    }
  } else if (kind == "eval_f1") {
    for (const auto& item : Core::iter(Core::get(fixture, "cases"))) {
      assert_equal(f1_score(display(Core::get(item,"prediction")), display(Core::get(item,"ground_truth"))), Core::get(item,"expected"), "F1: " + display(Core::get(item,"name")));
    }
  } else if (kind == "stream") {
    run_stream(fixture);
  } else if (kind == "forward") {
    run_forward(fixture);
  } else if (kind == "streaming_forward") {
    run_streaming_forward(fixture);
  } else if (kind == "cache_sequence") {
    run_cache_sequence(fixture);
  } else if (kind == "flow_cache_sequence") {
    run_flow_cache_sequence(fixture);
  } else if (kind == "agent_forward" || kind == "agent_streaming_forward") {
    run_agent_forward(fixture);
  } else if (kind == "agent_playbook_coverage") {
    run_agent_playbook_coverage(fixture);
  } else if (kind == "agent_playbook_evolve") {
    run_agent_playbook_evolve(fixture);
  } else if (kind == "agent_prompt") {
    run_agent_prompt(fixture);
  } else if (kind == "agent_runtime_real") {
    run_agent_forward(fixture);
  } else if (kind == "agent_runtime_policy") {
    run_agent_runtime_policy(fixture);
  } else if (kind == "agent_runtime_session") {
    run_agent_runtime_session(fixture);
  } else if (kind == "agent_runtime_adapter") {
    run_agent_runtime_adapter(fixture);
  } else if (kind == "agent_runtime_protocol") {
    run_agent_runtime_protocol(fixture);
  } else if (kind == "program_contract") {
    run_program_contract(fixture);
  } else if (kind == "flow") {
    run_flow(fixture);
  } else if (kind == "flow_mermaid") {
    run_flow_mermaid(fixture);
  } else if (kind == "optimize") {
    run_optimize(fixture);
  } else if (kind == "mcp") {
    run_mcp_conformance_fixture(fixture);
  } else if (kind == "event") {
    auto operation=display(Core::get(fixture,"operation",""));
    if(operation=="identity_validation") {
      for(const auto& c:Core::iter(Core::get(fixture,"cases"))) {
        auto event=Core::get(c,"event"); Value error;
        try { Core::event_route_commands(event,Value::array(),"anonymous","untrusted"); }
        catch(const std::exception& e) { error=e.what(); }
        assert_equal(error,Core::get(c,"expected_error"),"event identity validation");
        auto id=Core::get(event,"id"),source=Core::get(event,"source"),type=Core::get(event,"type");
        if(id.is_string()&&source.is_string()&&type.is_string()) {
          AxEventEnvelope envelope;envelope.id=display(id);envelope.source=display(source);envelope.type=display(type);
          AxEventRuntime runtime({});runtime.start();error=Value();
          try { runtime.publish(envelope); } catch(const std::exception& e) { error=e.what(); }
          assert_equal(error,Core::get(c,"expected_error"),"native event identity validation");runtime.close();
        }
      }
    }
    else if(operation=="routing")assert_equal(Core::event_route_commands(Core::get(fixture,"event"),Core::get(fixture,"routes"),Core::get(fixture,"identity_scope"),Core::get(fixture,"trust")),Core::get(fixture,"expected"),"event routing");
    else if(operation=="retry"){for(auto item:Core::iter(Core::get(fixture,"cases"))){assert_equal(Core::event_retry_transition(Core::get(item,"invocation_started"),Core::get(item,"retry_safety"),Core::get(item,"attempt"),Core::get(item,"max_attempts")),Core::get(item,"expected"),"event retry");}}
    else if(operation=="continuation"){auto key=Core::get(fixture,"correlation");auto actual=Core::event_continuation_match(Core::get(fixture,"continuations"),Core::get(fixture,"identity_scope"),Core::get(key,"kind"),Core::get(key,"value"),Core::get(fixture,"now"));assert_equal(Core::get(actual,"id"),Core::get(fixture,"expected_id"),"event continuation");}
    else if(operation=="mcp_normalization")assert_equal(Core::event_normalize_mcp(Core::get(fixture,"namespace"),Core::get(fixture,"method"),Core::get(fixture,"params")),Core::get(fixture,"expected"),"event MCP normalization");
    else if(operation=="mapping")assert_equal(Core::event_map_input(Core::get(fixture,"ingress"),Core::get(fixture,"plan"),Core::get(fixture,"signature_fields"),Value()),Core::get(fixture,"expected"),"event input mapping");
    else if(operation=="lifecycle"){
      auto route_value=Core::get(fixture,"route");auto event_value=Core::get(fixture,"event");
      AxEventRoute route{display(Core::get(route_value,"id")),display(Core::get(route_value,"action")),Core::get(route_value,"match"),display(Core::get(route_value,"targetId"))};
      auto source=std::make_shared<AxPushEventSource>("fixture");
      AxEventTarget target;target.id=route.targetId;target.invoke=[](Value input,const AxEventInvocationContext&){return object({{"handled",Core::get(input,"message")}});};
      AxEventRuntime runtime({route});runtime.register_target(std::move(target)).add_source(source).start();
      AxEventEnvelope event;event.id=display(Core::get(event_value,"id"));event.source=display(Core::get(event_value,"source"));event.type=display(Core::get(event_value,"type"));event.subject=display(Core::get(event_value,"subject",""));event.data=Core::get(event_value,"data");source->publish(event);
      auto receipt_event=event;receipt_event.id+="-receipt";auto receipt=runtime.publish(receipt_event,display(Core::get(fixture,"identity_scope")),display(Core::get(fixture,"trust")));
      auto run=runtime.get_run("run:"+route.id+":"+event.id+":1");if(!receipt.accepted||!run)throw AxError("fixture","event lifecycle did not dispatch");assert_equal(run->output,Core::get(fixture,"expected_output"),"event automatic dispatch");runtime.close();

      auto cancellation_spec=Core::get(fixture,"cancellation",Value::object());auto cancellation_reason=display(Core::get(cancellation_spec,"reason","fixture-stop"));auto cancellation_sleep=static_cast<long>(Core::number(Core::get(cancellation_spec,"sleep_ms",30000)));auto max_cancellation_elapsed=static_cast<long>(Core::number(Core::get(cancellation_spec,"max_elapsed_ms",1000)));AxEventCancellationToken token;int removed_calls=0;auto removed=token.subscribe([&]{++removed_calls;});removed.reset();if(!token.cancel(cancellation_reason)||token.cancel("ignored")||token.reason()!=cancellation_reason||removed_calls!=0)throw AxError("fixture","event cancellation one-shot or removable subscription mismatch");
      auto check_cancelled_clock=[&](AxEventClock& clock,bool manual){AxEventCancellationToken sleep_token;bool sleep_result=true;auto started=std::chrono::steady_clock::now();std::thread sleeper([&]{sleep_result=clock.sleep(cancellation_sleep,&sleep_token);});if(manual){auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(1);while(sleep_token.subscription_count()==0&&std::chrono::steady_clock::now()<deadline)std::this_thread::yield();}else std::this_thread::sleep_for(std::chrono::milliseconds(10));sleep_token.cancel(cancellation_reason);sleeper.join();auto elapsed=std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now()-started).count();if(sleep_result||sleep_token.subscription_count()!=0||elapsed>max_cancellation_elapsed)throw AxError("fixture","event clock cancellation or cleanup mismatch");};AxSystemEventClock system_clock;check_cancelled_clock(system_clock,false);AxManualEventClock cancellation_clock;check_cancelled_clock(cancellation_clock,true);
      AxManualEventClock successful_clock;AxEventCancellationToken successful_token;std::promise<bool> successful_promise;auto successful_future=successful_promise.get_future();std::thread successful_sleeper([&]{successful_promise.set_value(successful_clock.sleep(1,&successful_token));});auto successful_deadline=std::chrono::steady_clock::now()+std::chrono::seconds(10);while(successful_token.subscription_count()==0&&std::chrono::steady_clock::now()<successful_deadline)std::this_thread::yield();bool successful_subscribed=successful_token.subscription_count()!=0;if(successful_subscribed)successful_clock.advance(1);bool successful_released=successful_subscribed&&successful_future.wait_for(std::chrono::seconds(10))==std::future_status::ready;if(!successful_released)successful_token.cancel("fixture cleanup");successful_sleeper.join();if(!successful_subscribed)throw AxError("fixture","manual event clock sleeper never subscribed");if(!successful_released)throw AxError("fixture","manual event clock sleep was not released by advance");if(!successful_future.get()||successful_token.subscription_count()!=0)throw AxError("fixture","manual event clock successful sleep cleanup mismatch");

      auto make_event=[](std::string id,std::string type,Value data){AxEventEnvelope value;value.id=std::move(id);value.source="test://axevent";value.type=std::move(type);value.data=std::move(data);return value;};
      int retry_calls=0;auto retry_clock=std::make_shared<AxManualEventClock>(1000);AxEventTarget retry_target;retry_target.id="retry-target";retry_target.retrySafety="idempotent";retry_target.invoke=[&](Value,const AxEventInvocationContext&){if(++retry_calls==1)throw std::runtime_error("retry once");return object({{"attempt",retry_calls}});};AxEventRuntime retry_runtime({AxEventRoute{"retry-route","wake",object({{"types",array({"event.retry"})}}),"retry-target"}});retry_runtime.clock(retry_clock).register_target(std::move(retry_target)).start();retry_runtime.publish(make_event("retry-1","event.retry",Value::object()));auto retry_run=retry_runtime.get_run("run:retry-route:retry-1:1");if(!retry_run||retry_run->attempt!=1||retry_run->status!="queued"||retry_runtime.next_due_at()!=2000)throw AxError("fixture","event delayed retry mismatch");retry_clock->advance(1000);retry_runtime.run_due();retry_run=retry_runtime.get_run("run:retry-route:retry-1:1");if(!retry_run||retry_run->attempt!=2||retry_run->status!="succeeded")throw AxError("fixture","event retry dispatch mismatch");

      std::vector<std::string> strict_calls;auto strict_clock=std::make_shared<AxManualEventClock>(1000);AxEventTarget strict_target;strict_target.id="strict-target";strict_target.retrySafety="idempotent";strict_target.invoke=[&](Value value,const AxEventInvocationContext&){auto name=display(Core::get(value,"name",""));strict_calls.push_back(name);if(name=="first"&&strict_calls.size()==1)throw std::runtime_error("retry first");return value;};AxEventRuntime strict_runtime({AxEventRoute{"strict-route","wake",object({{"types",array({"event.strict"})}}),"strict-target"}});strict_runtime.clock(strict_clock).register_target(std::move(strict_target)).start();strict_runtime.publish(make_event("strict-1","event.strict",object({{"name","first"}})));strict_runtime.publish(make_event("strict-2","event.strict",object({{"name","second"}})));if(strict_calls!=std::vector<std::string>{"first"})throw AxError("fixture","event strict ordering while retry waits mismatch");strict_clock->advance(1000);strict_runtime.run_due();if(strict_calls!=std::vector<std::string>({"first","first","second"}))throw AxError("fixture","event strict retry release ordering mismatch");

      auto debounce_clock=std::make_shared<AxManualEventClock>(2000);Value debounce_values=Value::array();AxEventTarget debounce_target;debounce_target.id="debounce-target";debounce_target.invoke=[&](Value value,const AxEventInvocationContext&){Core::append(debounce_values,value);return value;};AxEventRuntime debounce_runtime({AxEventRoute{"debounce-route","wake",object({{"types",array({"event.debounce"})}}),"debounce-target",false,"strict",250}});debounce_runtime.clock(debounce_clock).register_target(std::move(debounce_target)).start();debounce_runtime.publish(make_event("debounce-1","event.debounce",object({{"revision",1}})));debounce_runtime.publish(make_event("debounce-2","event.debounce",object({{"revision",2}})));if(!Core::iter(debounce_values).empty()||debounce_runtime.next_due_at()!=2250)throw AxError("fixture","event debounce scheduling mismatch");debounce_clock->advance(250);debounce_runtime.run_due();assert_equal(debounce_values,array({object({{"revision",2}})}),"event latest-value coalescing");

      bool capacity_rejected=false;try{AxEventRuntime capacity_runtime({AxEventRoute{"capacity-route","wake",object({{"types",array({"event.capacity"})}}),"capacity-target"}});capacity_runtime.limits(10000,64L*1024*1024,16).register_target(AxEventTarget{"capacity-target",[](Value value,const AxEventInvocationContext&){return value;}}).start();capacity_runtime.publish(make_event("capacity-1","event.capacity",object({{"payload","too-large"}})));}catch(const std::exception&){capacity_rejected=true;}if(!capacity_rejected)throw AxError("fixture","event envelope backpressure mismatch");

      int state=0;AxEventTarget state_target;state_target.id="state-target";state_target.retrySafety="idempotent";state_target.invoke=[&](Value,const AxEventInvocationContext&){return object({{"state",++state}});};state_target.captureState=[&](){return Value(state);};state_target.restoreState=[&](Value value){state=std::stoi(display(value));};AxEventRuntime state_runtime({AxEventRoute{"state-route","wake",object({{"types",array({"event.state"})}}),"state-target"}});state_runtime.register_target(std::move(state_target)).start();state_runtime.publish(make_event("state-1","event.state",Value::object()));state=0;state_runtime.publish(make_event("state-2","event.state",Value::object()));auto state_run=state_runtime.get_run("run:state-route:state-2:2");if(!state_run)throw AxError("fixture","event state restore did not dispatch");assert_equal(state_run->output,object({{"state",2}}),"event state restore");

      AxEventTarget cancel_target;cancel_target.id="cancel-target";cancel_target.invoke=[](Value,const AxEventInvocationContext& context){context.cancellation->cancel("fixture");return object({{"should","not persist"}});};AxEventRuntime cancel_runtime({AxEventRoute{"cancel-route","wake",object({{"types",array({"event.cancel"})}}),"cancel-target"}});cancel_runtime.register_target(std::move(cancel_target)).start();cancel_runtime.publish(make_event("cancel-1","event.cancel",Value::object()));auto cancel_run=cancel_runtime.get_run("run:cancel-route:cancel-1:1");if(!cancel_run||cancel_run->status!="cancelled"||!cancel_run->output.is_null())throw AxError("fixture","event cancellation mismatch");

      class FixtureSink final:public AxEventSink {public:int calls=0;void write(Value output,Value context)override{++calls;if(calls==1)throw std::runtime_error("sink once");if(display(Core::get(context,"runId","")).empty()||output.is_null())throw std::runtime_error("output not persisted before sink");}};auto sink=std::make_shared<FixtureSink>();int model_calls=0;AxEventTarget sink_target;sink_target.id="sink-target";sink_target.retrySafety="idempotent";sink_target.invoke=[&](Value value,const AxEventInvocationContext&){++model_calls;return value;};sink_target.sinks.push_back({"fixture-sink",sink});AxEventRuntime sink_runtime({AxEventRoute{"sink-route","wake",object({{"types",array({"event.sink"})}}),"sink-target"}});sink_runtime.register_target(std::move(sink_target)).start();sink_runtime.publish(make_event("sink-1","event.sink",object({{"ok",true}})));auto dead=sink_runtime.list_dead_letters();if(dead.empty())throw AxError("fixture","event sink dead letter missing");sink_runtime.redrive(dead.front().id);if(model_calls!=1||sink->calls!=2||!sink_runtime.list_dead_letters().empty())throw AxError("fixture","event sink-only redrive mismatch");

      int continuation_calls=0;AxEventTarget continuation_target;continuation_target.id="continuation-target";continuation_target.invoke=[&](Value value,const AxEventInvocationContext&){++continuation_calls;return value;};continuation_target.waitFor=array({object({{"kind","job"},{"value","job"}})});AxEventRuntime continuation_runtime({AxEventRoute{"continuation-wake","wake",object({{"types",array({"event.continuation.start"})}}),"continuation-target"},AxEventRoute{"continuation-resume","resume",object({{"types",array({"event.continuation.done"})}}),""}});continuation_runtime.register_target(std::move(continuation_target)).start();continuation_runtime.publish(make_event("continuation-1","event.continuation.start",object({{"job","job-1"}})),"tenant:test","authenticated");auto terminal=make_event("continuation-2","event.continuation.done",object({{"job","job-1"}}));terminal.correlation.push_back({"job","job-1"});continuation_runtime.publish(terminal,"tenant:test","authenticated");if(continuation_calls!=2)throw AxError("fixture","event continuation resume mismatch");

      auto mcp_transport=std::make_shared<AxMCPScriptedTransport>(array({object({{"method","initialize"},{"result",object({{"protocolVersion","2025-11-25"},{"capabilities",object({{"resources",object({{"subscribe",true}})}})}})}})}));auto mcp_client=std::make_shared<AxMCPClient>(mcp_transport,object({{"namespace","inventory"}}));int lifecycle_calls=0;mcp_client->add_lifecycle_listener([&](const std::string&){++lifecycle_calls;});int mcp_calls=0;auto mcp_source=std::make_shared<AxMCPEventSource>(mcp_client,"inventory","tenant:test","authenticated",std::vector<std::string>{"demo://inventory"});AxEventTarget mcp_target;mcp_target.id="mcp-target";mcp_target.invoke=[&](Value value,const AxEventInvocationContext&){++mcp_calls;return value;};AxEventRuntime mcp_runtime({AxEventRoute{"mcp-wake","wake",object({{"types",array({"mcp.resource.updated"})}}),"mcp-target",true}});mcp_runtime.register_target(std::move(mcp_target)).add_source(mcp_source).start();mcp_transport->emit(object({{"jsonrpc","2.0"},{"method","notifications/resources/updated"},{"params",object({{"uri","demo://inventory"}})}}));mcp_client->emit_lifecycle("reconnected");mcp_runtime.close();mcp_transport->emit(object({{"jsonrpc","2.0"},{"method","notifications/resources/updated"},{"params",object({{"uri","demo://inventory"}})}}));int subscribe_calls=0;for(const auto& request:mcp_transport->requests)if(display(Core::get(request,"method",""))=="resources/subscribe")++subscribe_calls;if(mcp_calls!=1||lifecycle_calls!=1||subscribe_calls!=2)throw AxError("fixture","MCP listener composition and resubscription mismatch");
      auto ownership=Core::mcp_resource_subscription_ownership(Value::array(),"source-a","acquire");ownership=Core::mcp_resource_subscription_ownership(Core::get(ownership,"owners",Value::array()),"source-b","acquire");ownership=Core::mcp_resource_subscription_ownership(Core::get(ownership,"owners",Value::array()),"source-a","release");assert_equal(ownership,object({{"owners",array({"source-b"})},{"wireAction","none"},{"changed",true}}),"MCP subscription ownership transition");
      auto selection_resources=array({object({{"uri","demo://b"}}),object({{"uri","demo://a"}}),object({{"uri","demo://b"}}),object({{"uri",""}})});assert_equal(array({Core::mcp_resource_subscription_selection(selection_resources,"all",Value::array()),Core::mcp_resource_subscription_selection(Value::array(),"explicit",array({"demo://x","demo://y","demo://x"})),Core::mcp_resource_subscription_selection(array({Core::get(selection_resources,1)}),"selector",Value::array())}),array({array({"demo://b","demo://a"}),array({"demo://x","demo://y"}),array({"demo://a"})}),"MCP subscription selection modes");
      Value mapped_inputs=Value::array();auto mapped_target=event_target("mapped-target").signature(signature("url:string, revision:number -> ok:boolean")).invoke([&](Value value,const AxEventInvocationContext&){Core::append(mapped_inputs,value);return value;}).wake_input([](AxEventInputBuilder& input){input.field("url",AxEventPath::data(array({"uri"}))).field("revision",AxEventPath::data(array({"revision"})));}).build();auto mapped_route=event_route("mapped-route").types(array({"event.mapped"})).instance_key(AxEventPath::data(array({"uri"}))).wake(mapped_target).build();AxEventRuntime mapped_runtime({mapped_route});mapped_runtime.register_target(mapped_target).start();mapped_runtime.publish(make_event("mapped-1","event.mapped",object({{"uri","demo://one"},{"revision",2}})));mapped_runtime.publish(make_event("mapped-2","event.mapped",object({{"uri","demo://two"},{"revision","bad"}})));assert_equal(mapped_inputs,array({object({{"url","demo://one"},{"revision",2}})}),"signature-aware event mapping input");if(mapped_runtime.list_dead_letters().size()!=1)throw AxError("fixture","signature-aware event mapping dead letter mismatch");
      Value callback_inputs=Value::array();auto callback_target=event_target("callback-target").signature(signature("url:string -> ok:boolean")).map_input([](const AxEventEnvelope& event,const AxEventContinuation*){return object({{"url",Core::get(event.data,"uri","")},{"secret","drop-me"}});}).invoke([&](Value value,const AxEventInvocationContext&){Core::append(callback_inputs,value);return value;}).build();AxEventRuntime callback_runtime({AxEventRoute{"callback-route","wake",object({{"types",array({"event.callback"})}}),"callback-target"}});callback_runtime.register_target(callback_target).start();callback_runtime.publish(make_event("callback-1","event.callback",object({{"uri","demo://callback"}})));assert_equal(callback_inputs,array({object({{"url","demo://callback"}})}),"event callback signature normalization");
    }
    else throw AxError("fixture","unsupported event operation "+operation);
  } else if (kind == "ai_session_state") {
    for (auto item : Core::iter(Core::get(fixture, "validation_cases", Value::array()))) {
      bool valid = true;
      try { Core::chat_session_validate_required_arguments(Core::get(item,"schema"), Core::get(item,"arguments"), "arguments"); }
      catch (const AxError&) { valid = false; }
      assert_equal(Value(valid), Core::get(item,"valid"), "raw argument validation: " + display(item));
      if (!Core::get(item, "errors").is_null()) assert_equal(Core::chat_session_tool_argument_errors(Core::get(item,"schema"), Core::get(item,"arguments")), Core::get(item, "errors"), "raw argument errors: " + display(item));
    }
    Value state = Core::chat_session_create_state(Core::get(fixture, "model"), Core::get(fixture, "path"), Core::get(fixture, "max_steps"));
    for (auto item : Core::iter(Core::get(fixture, "cases"))) {
      assert_equal(Core::chat_session_transition(state, Core::get(item, "event")), Core::get(item, "expected_action"), "session transition");
    }
    assert_equal(Core::chat_session_unresolved(state), Core::get(fixture, "expected_pending"), "unresolved work");
    assert_equal(Core::get(state, "steps"), Core::get(fixture, "expected_steps"), "response accounting");
  } else if (kind == "ai_session_events") {
    Value state = Value::object(), cursor = Value::object();
    for (auto item : Core::iter(Core::get(fixture, "cases"))) {
      Core::openai_responses_transport_cursor(cursor,Core::get(item,"event"));
      if(Core::truthy(Core::map_contains(item,"expected_active_id")))assert_equal(Core::get(cursor,"active_id"),Core::get(item,"expected_active_id"),"transport active response");
      if(!Core::get(item,"expected_exception").is_null()) {
        bool failed=false;try{Core::openai_responses_session_event(Core::get(item,"event"),state,Core::get(fixture,"model"));}
        catch(const AxError& error){failed=true;if(std::string(error.what()).find(display(Core::get(item,"expected_exception")))==std::string::npos)throw;}
        if(!failed)throw std::runtime_error("Expected provider session failure");continue;
      }
      auto events = Core::iter(Core::openai_responses_session_event(Core::get(item, "event"), state, Core::get(fixture, "model")));
      Value types = Value::array();
      for (auto event : events) Core::append(types, Core::get(event, "type"));
      assert_equal(types, Core::get(item, "expected_types"), "session event types");
      for (std::string key : {"call", "response_id", "status", "required_call_ids", "error"}) {
        if (Core::truthy(Core::map_contains(item, Value("expected_" + key)))) assert_equal(Core::get(events.at(0), key), Core::get(item, "expected_" + key), "session " + key);
      }
    }
  } else if (kind == "ai_decisions_native") {
    Value responses=Value::array();Core::append(responses,Core::get(fixture,"response"));
    ScriptedTransport transport(responses);
    auto client=openai_decisions(object({{"api_key","test-key"}}),&transport);
    Value result=expect_maybe_error([&]{return client.create(Core::get(fixture,"request"));},fixture);
    if(Core::get(fixture,"expected_error_contains").is_null())assert_equal(result,Core::get(fixture,"expected_output"),"native Decisions output");
    assert_transport(fixture,transport);
  } else if (kind == "ai_google_decisions_native") {
    Value responses=Value::array();Core::append(responses,Core::get(fixture,"response"));
    ScriptedTransport transport(responses);
    auto client=google_gemini_decisions(object({{"api_key","test-key"}}),&transport);
    Value result=expect_maybe_error([&]{return client.create(Core::get(fixture,"request"));},fixture);
    if(Core::get(fixture,"expected_error_contains").is_null())assert_equal(result,Core::get(fixture,"expected_output"),"native Decisions output");
    assert_transport(fixture,transport);
  } else if (kind == "ai_typesafe_native") {
    Value responses=Value::array();Core::append(responses,Core::get(fixture,"response"));
    ScriptedTransport transport(responses);
    auto client=typesafe(object({{"api_key","test-key"}}),&transport);
    Value result=expect_maybe_error([&]{if(display(Core::get(fixture,"operation"))=="models"){Value cards=Value::array();for(const auto& card:client.list_models())Core::append(cards,card.to_value());return cards;}return client.system_one(Core::get(fixture,"request")).to_value();},fixture);
    if(Core::get(fixture,"expected_error_contains").is_null())assert_equal(result,Core::get(fixture,"expected_output"),"native Typesafe output");
    assert_transport(fixture,transport);
  } else if (kind == "ai_responses_validation") {
    for (const auto& item : Core::iter(Core::get(fixture, "cases"))) {
      assert_equal(Core::openai_responses_validate_session_request(Core::get(item, "request")), Core::get(item, "expected_request"), "Responses request validation");
    }
  } else if (kind == "ai_chat") {
    run_ai_chat(fixture);
  } else if (kind == "ai_embed") {
    run_ai_embed(fixture);
  } else if (kind == "ai_stream") {
    run_ai_stream(fixture);
  } else if (kind == "ai_cancellation") {
    run_ai_cancellation(fixture);
  } else if (kind == "ai_before_execution") {
    run_ai_before_execution(fixture);
  } else if (kind == "ai_usage_observer") {
    run_ai_usage_observer(fixture);
  } else if (kind == "ai_runtime_hooks") {
    run_ai_runtime_hooks(fixture);
  } else if (kind == "ai_verbose") {
    run_ai_verbose(fixture);
  } else if (kind == "ai_custom_labels") {
    run_ai_custom_labels(fixture);
  } else if (kind == "ai_credential_wrapper") {
    run_ai_credential_wrapper(fixture);
  } else if (kind == "ai_error") {
    run_ai_error(fixture);
  } else if (kind == "ai_error_request") {
    run_ai_error_request(fixture);
  } else if (kind == "ai_unsupported") {
    run_ai_unsupported(fixture);
  } else if (kind == "ai_provider_descriptor") {
    run_ai_provider_descriptor(fixture);
  } else if (kind == "ai_provider_features") {
    run_ai_provider_features(fixture);
  } else if (kind == "ai_provider_registry") {
    run_ai_provider_registry(fixture);
  } else if (kind == "ai_model_catalog_audit") {
    run_ai_model_catalog_audit(fixture);
  } else if (kind == "ai_model_catalog_runtime") {
    run_ai_model_catalog_runtime(fixture);
  } else if (kind == "ai_multiservice_router") {
    run_ai_multiservice_router(fixture);
  } else if (kind == "ai_provider_router") {
    run_ai_provider_router(fixture);
  } else if (kind == "ai_balancer") {
    run_ai_balancer(fixture);
  } else if (kind == "ai_transcribe") {
    run_ai_transcribe(fixture);
  } else if (kind == "ai_speak") {
    run_ai_speak(fixture);
  } else if (kind == "ai_realtime") {
    run_ai_realtime(fixture);
  } else if (kind == "ai_context_cache") {
    auto operation = display(Core::get(fixture, "operation", ""));
    auto cases = Core::iter(Core::get(fixture, "cases", Value::array()));
    if (cases.empty()) cases.push_back(object({{"args", Core::get(fixture, "args", Value::array())}, {"expected", Core::get(fixture, "expected")}}));
    for (size_t index = 0; index < cases.size(); ++index) {
      auto args = Core::iter(Core::get(cases[index], "args", Value::array()));
      Value actual;
      if (operation == "rejection") actual = Core::ai_context_cache_rejection(args.at(0), args.at(1));
      else if (operation == "expiry") actual = Core::ai_context_cache_expiry(args.at(0), args.at(1));
      else if (operation == "plan") actual = Core::ai_context_cache_plan(args.at(0), args.at(1), args.at(2), args.at(3), args.at(4), args.at(5), args.at(6));
      else if (operation == "recovery") actual = Core::ai_context_cache_recovery(args.at(0), args.at(1), args.at(2));
      else if (operation == "gemini_ops") actual = Core::ai_gemini_cache_ops(args.at(0), args.at(1), args.at(2), args.at(3), args.at(4), args.size() > 5 ? args.at(5) : Value::object());
      else throw AxError("fixture", "unsupported AI context-cache operation " + operation);
      assert_equal(actual, Core::get(cases[index], "expected"), "AI context-cache " + operation + " case " + std::to_string(index));
    }
  } else {
    throw AxError("fixture", "unsupported C++ alpha fixture kind " + kind);
  }
}

// C++ strings are UTF-8, but parse_json keeps a lone surrogate escape as its
// 3-byte WTF-8 form, and streamed text joins a pair split across stream events
// (Core::string_concat_stream_text), so requires_lone_surrogates fixtures run
// here. A runner without that support would skip them.
static constexpr bool kSupportsLoneSurrogates = true;

int main(int argc, char** argv) {
  if (argc < 2) {
    std::cerr << "usage: axir-cpp-conformance <fixture-or-dir>...\n";
    return 2;
  }
  try {
    for (int i = 1; i < argc; ++i) {
      for (const auto& path : expand(argv[i])) {
        Value fixture = parse_json(read_file(path));
        expand_ordered_json_fields(fixture);
        if (!kSupportsLoneSurrogates && Core::truthy(Core::get(fixture, "requires_lone_surrogates", false))) {
          std::cout << "skip " << display(Core::get(fixture, "name", path.filename().string())) << ": requires lone surrogates (utf-8 runner)\n";
          continue;
        }
        run(fixture);
        std::cout << "ok " << display(Core::get(fixture, "name", path.filename().string())) << "\n";
      }
    }
  } catch (const std::exception& e) {
    std::cerr << e.what() << "\n";
    return 1;
  }
  return 0;
}
