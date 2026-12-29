#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cmath>
#include <condition_variable>
#include <thread>
#include <condition_variable>
#include <deque>
#include <cctype>
#include <cstdlib>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <exception>
#include <iomanip>
#include <initializer_list>
#include <map>
#include <limits>
#include <memory>
#include <optional>
#include <mutex>
#include <regex>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <variant>
#include <vector>

namespace axllm {
double novel_f1_score(const std::string& history, const std::string& prediction, const std::string& ground_truth, bool return_recall = false);
double f1_score(const std::string& prediction, const std::string& ground_truth);

struct Value;
using Array = std::vector<Value>;
using Object = std::map<std::string, Value>;
class AIClient;
class Transport;
class Tool;
class AxMemory;
class AxProgram;
class AxGen;
class AxAgent;
class AxExecutionContext;
struct AxToolContext;
class AxFlow;
class AxCodeRuntime;
class AxCodeSession;
class RuntimeProtocolClient;
class RuntimeProtocolSession;
class RuntimeTransport;
class AxAIService;
class OpenAICompatibleClient;
class OpenAIResponsesClient;
class GoogleGeminiClient;
class AnthropicClient;
class AxBootstrapFewShot;
class AxGEPA;
class AxChatSession;
class AxRunControl;
class ResponsesChatSession;
class SessionRun;
class OptimizerEngine;
class OptimizerEvaluator;

struct Value {
  std::variant<std::nullptr_t, bool, double, std::string, std::shared_ptr<Array>, std::shared_ptr<Object>> data;
  Value();
  Value(std::nullptr_t);
  Value(bool value);
  Value(int value);
  Value(long value);
  Value(double value);
  Value(const char* value);
  Value(std::string value);
  Value(Array value);
  Value(Object value);
  static Value array();
  static Value object();
  bool is_null() const;
  bool is_bool() const;
  bool is_number() const;
  bool is_string() const;
  bool is_array() const;
  bool is_object() const;
};

using AxUsageContext = Value;
using AxUsageEvent = Value;
using AxUsageObserver = std::function<void(AxUsageEvent)>;
using AxBeforeExecutionEvent = Value;
using AxBeforeExecution = std::function<bool(const AxBeforeExecutionEvent&)>;
using AxStreamHandler = std::function<bool(const Value&)>;
using AxTransportStreamHandler = std::function<bool(Value)>;

struct AxRateLimitInfo {
  std::string operation;
  std::string provider;
  std::string model;
  bool streaming = false;
  Value previous_model_usage;
};

using AxRequestExecutor = std::function<Value()>;
using AxRateLimiter = std::function<Value(AxRequestExecutor, const AxRateLimitInfo&)>;

class AxSpan {
 public:
  virtual ~AxSpan() = default;
  virtual void set_attributes(Value attributes) = 0;
  virtual void add_event(std::string name, Value attributes = Value::object()) = 0;
  virtual void record_exception(std::string error) = 0;
  virtual void set_status(std::string status, std::string description = "") = 0;
  virtual void end() = 0;
};

struct AxSpanStart {
  std::string name;
  std::string kind;
  Value attributes;
  std::shared_ptr<AxSpan> parent;
};

class AxTracer {
 public:
  virtual ~AxTracer() = default;
  virtual std::shared_ptr<AxSpan> start_span(const AxSpanStart& start) = 0;
};

struct AxMetricInstrumentOptions {
  std::string description;
  std::string unit;
};

class AxCounter {
 public:
  virtual ~AxCounter() = default;
  virtual void add(double value, Value attributes = Value::object()) = 0;
};
class AxHistogram {
 public:
  virtual ~AxHistogram() = default;
  virtual void record(double value, Value attributes = Value::object()) = 0;
};
class AxGauge {
 public:
  virtual ~AxGauge() = default;
  virtual void record(double value, Value attributes = Value::object()) = 0;
};
class AxMeter {
 public:
  virtual ~AxMeter() = default;
  virtual std::shared_ptr<AxCounter> create_counter(std::string name, AxMetricInstrumentOptions options = {}) = 0;
  virtual std::shared_ptr<AxHistogram> create_histogram(std::string name, AxMetricInstrumentOptions options = {}) = 0;
  virtual std::shared_ptr<AxGauge> create_gauge(std::string name, AxMetricInstrumentOptions options = {}) = 0;
};

struct AxRuntimeHooks {
  AxRateLimiter rate_limiter;
  std::shared_ptr<AxTracer> tracer;
  std::shared_ptr<AxMeter> meter;
};

struct AxCredentialRequest {
  std::string profile;
  std::string operation;
  std::string method;
  std::string url;
};
using AxCredentialProvider = std::function<std::map<std::string, std::string>(const AxCredentialRequest&)>;

// TypeScript's cachingFunction for AxGen outputs. fn(key, nullptr) returns
// the stored output, or std::nullopt for a miss; fn(key, &output) stores an
// output, and what it returns is ignored. key is the lowercase hex SHA-256 of
// the signature and the input values.
using AxCachingFunction = std::function<std::optional<Value>(const std::string& key, const Value* value)>;

// A caching function for a forward or streaming_forward call, passed as a run
// control is: value() goes in the call options (or in the AxGen options) under
// "caching_function". The function stays registered while a copy of the
// handle lives; a value() used after that fails as expired.
class AxCachingFunctionHandle {
 public:
  struct State;
  explicit AxCachingFunctionHandle(AxCachingFunction fn);
  Value value() const;

 private:
  std::shared_ptr<State> state_;
};
AxCachingFunctionHandle caching_function(AxCachingFunction fn);

// TypeScript's functionResultFormatter: writes a tool result for the model.
// Without one, a string result goes as it is, a null one as "done", and any
// other value as pretty JSON (JSON.stringify(result, null, 2)); an empty text
// goes as "done". A formatter that throws fails the forward ("Generate
// failed: ..."), as in TypeScript.
using AxFunctionResultFormatter = std::function<std::string(const Value& result)>;

// A function result formatter for one forward or streaming_forward call,
// passed as a caching function is: value() goes in the call options under
// "functionResultFormatter", and it comes before the AxGen's own
// (set_function_result_formatter). The formatter stays registered while a
// copy of the handle lives; a value() used after that fails as expired.
class AxFunctionResultFormatterHandle {
 public:
  struct State;
  explicit AxFunctionResultFormatterHandle(AxFunctionResultFormatter fn);
  Value value() const;

 private:
  std::shared_ptr<State> state_;
};
AxFunctionResultFormatterHandle function_result_formatter(AxFunctionResultFormatter fn);
// The process-wide tool result formatter, as TypeScript's
// axGlobals.functionResultFormatter: AxGen uses it when neither the call nor
// the AxGen sets one. An empty function restores the default.
void set_function_result_formatter(AxFunctionResultFormatter fn);

// An empty function clears the process-wide execution guard.
void set_before_execution(AxBeforeExecution guard);
void set_decision_model(std::string key);
bool is_decision_model_compatible(const Value& signature);
bool is_decision_model_field(const Value& field);
void set_usage_observer(AxUsageObserver observer);
void set_rate_limiter(AxRateLimiter limiter);
void set_tracer(std::shared_ptr<AxTracer> tracer);
void set_meter(std::shared_ptr<AxMeter> meter);
// Where verbose blocks go: std::cout, as TypeScript's apiCall uses
// console.log, unless a sink is set (the conformance runner sets one).
std::function<void(const std::string&)>& verbose_log_sink();
// Conformance hooks for the request-layer retry: a sleep that records the
// delay instead of waiting, and fixed random and clock sources. Empty
// functions restore the defaults.
void set_request_retry_hooks(std::function<void(double)> sleep, std::function<double()> random, std::function<double()> now_ms);
// The process-wide caching function, which AxGen uses when neither the call
// nor the AxGen sets one; an empty function clears it.
void set_caching_function(AxCachingFunction fn);

class AxError : public std::runtime_error {
 public:
  std::string category;
  std::string type;
  int status;
  std::string code;
  bool retryable;
  Value response_body;
  // A provider error's request URL and body, as TypeScript's AxAIServiceError
  // keeps them. The body is null when includeRequestBodyInErrors is false, and
  // request headers are never kept.
  std::string url;
  Value request_body;
  AxError(std::string category, std::string message);
  AxError(std::string category, std::string message, std::string type, int status = 0,
          std::string code = "", bool retryable = false, Value response_body = Value());
  // The error this one wraps, as TypeScript's Error.cause, or nullptr. A
  // "Generate failed: ..." error keeps the failure it reports here.
  const AxError* cause() const { return cause_.get(); }
  void set_cause(std::shared_ptr<const AxError> cause) { cause_ = std::move(cause); }

 private:
  std::shared_ptr<const AxError> cause_;
};

class AxDecisionRefusalError : public AxError {
 public:
  std::string field_path;
  Value provenance;
  AxDecisionRefusalError(std::string path, Value source) : AxError("decision", "Decision refused: " + path, "AxDecisionRefusalError"), field_path(std::move(path)), provenance(std::move(source)) {}
};
class AxExecutionDeniedError : public AxError {
 public:
  explicit AxExecutionDeniedError(const AxError& error) : AxError(error) {}
};

class AxGenerateError : public AxError {
 public:
  explicit AxGenerateError(const AxError& error) : AxError(error) {}
};

class AxAIServiceAbortedError : public AxError {
 public:
  explicit AxAIServiceAbortedError(std::string reason = "")
      : AxError("aborted", reason.empty() || reason == "cancelled" ? "Request aborted" : "Request aborted: " + reason,
                "AxAIServiceAbortedError", 0, "", false) {}
};

// An agent run that asked for clarification. clarification is the
// askClarification payload as given, or TypeScript's {question, ...} form with
// clarificationShape: 'structured'; state is the agent's runtime state.
class AxAgentClarificationError : public AxError {
 public:
  AxAgentClarificationError(std::string message, Value clarification, Value state)
      : AxError("AxAgentClarificationError", std::move(message)),
        clarification(std::move(clarification)),
        state(std::move(state)) {}
  Value clarification;
  Value state;
};

class AxCancellationToken {
 private:
  struct State {
    mutable std::mutex mutex;
    std::condition_variable changed;
    bool cancelled = false;
    std::string reason;
    std::size_t next_subscription = 0;
    std::map<std::size_t, std::function<void()>> subscriptions;
  };

 public:
  class Subscription {
   public:
    Subscription() = default;
    Subscription(std::weak_ptr<State> state, std::size_t id) : state_(std::move(state)), id_(id) {}
    Subscription(const Subscription&) = delete;
    Subscription& operator=(const Subscription&) = delete;
    Subscription(Subscription&& other) noexcept : state_(std::move(other.state_)), id_(other.id_) { other.id_ = 0; }
    Subscription& operator=(Subscription&& other) noexcept { if (this != &other) { reset(); state_ = std::move(other.state_); id_ = other.id_; other.id_ = 0; } return *this; }
    ~Subscription() { reset(); }
    void reset() { if (id_ == 0) return; if (auto state = state_.lock()) { std::lock_guard<std::mutex> lock(state->mutex); state->subscriptions.erase(id_); } id_ = 0; }
   private:
    std::weak_ptr<State> state_;
    std::size_t id_ = 0;
  };

  AxCancellationToken() : state_(std::make_shared<State>()) {}
  bool cancel(std::string reason = "cancelled") {
    std::vector<std::function<void()>> callbacks;
    {
      std::lock_guard<std::mutex> lock(state_->mutex);
      if (state_->cancelled) return false;
      state_->cancelled = true;
      state_->reason = std::move(reason);
      for (auto& entry : state_->subscriptions) callbacks.push_back(entry.second);
      state_->subscriptions.clear();
    }
    state_->changed.notify_all();
    for (auto& callback : callbacks) callback();
    return true;
  }
  bool is_cancelled() const { std::lock_guard<std::mutex> lock(state_->mutex); return state_->cancelled; }
  std::string reason() const { std::lock_guard<std::mutex> lock(state_->mutex); return state_->reason; }
  Subscription subscribe(std::function<void()> callback) const {
    std::size_t id = 0;
    bool immediate = false;
    {
      std::lock_guard<std::mutex> lock(state_->mutex);
      immediate = state_->cancelled;
      if (!immediate) { id = ++state_->next_subscription; state_->subscriptions.emplace(id, callback); }
    }
    if (immediate) callback();
    return Subscription(state_, id);
  }
  bool wait_for(std::chrono::milliseconds duration) const {
    std::unique_lock<std::mutex> lock(state_->mutex);
    return state_->changed.wait_for(lock, duration, [&] { return state_->cancelled; });
  }
  std::size_t subscription_count() const { std::lock_guard<std::mutex> lock(state_->mutex); return state_->subscriptions.size(); }
  void throw_if_cancelled() const { if (is_cancelled()) throw AxAIServiceAbortedError(reason()); }

 private:
  std::shared_ptr<State> state_;
};

const AxCancellationToken* current_cancellation_token();

class AxCancellationScope {
 public:
  explicit AxCancellationScope(const AxCancellationToken* token);
  ~AxCancellationScope();
 private:
  const AxCancellationToken* previous_;
};

struct Core {
  static Value environment_diagnostic(Value options, Value metric, Value usage);
  static std::string environment_start_diagnostics();
  static Value environment_take_diagnostics(const std::string& id);
  static bool truthy(const Value& value);
  static Value truthy_value(Value value);
  static Value not_(Value value);
  static Value and_(Value left, Value right);
  static Value or_(Value left, Value right);
  static Value eq(Value left, Value right);
  static Value ne(Value left, Value right);
  static Value lt(Value left, Value right);
  static Value lte(Value left, Value right);
  static Value gt(Value left, Value right);
  static Value gte(Value left, Value right);
  static Value add(Value left, Value right);
  static Value mul(Value left, Value right);
  static Value div(Value left, Value right);
  static Value math_abs(Value value);
  static Value string_codepoint_length(Value value);
  static Value string_utf16_units(Value value);
  static Value string_utf8_length(Value value);
  static Value date_zone_offset(Value name, Value epoch_ms);
  static Value math_is_finite(Value value);
  static Value math_is_negative_zero(Value value);
  static Value math_floor(Value value);
  static Value math_log(Value value);
  static Value math_exp(Value value);
  static Value math_sqrt(Value value);
  static Value math_cos(Value value);
  static Value math_pow(Value left, Value right);
  static Value math_random();
  static void set_math_random_values(std::vector<double> values);
  static double number(Value value);
  static Value contains(Value container, Value item);
  static Value len(Value value);
  static Value is_none(Value value);
  static Value is_not_none(Value value);
  static Value none();
  static Value coalesce(Value value, Value fallback);
  static Value map_merge(Value left, Value right);
  static Value get(Value target, Value key, Value default_value = Value());
  static void set(Value& target, Value key, Value value);
  static void append(Value& target, Value value);
  static Array iter(Value value);
  static Value map_contains(Value values, Value key);
  static Value map_get(Value values, Value key);
  static Value map_delete(Value values, Value key);
  static Value map_update(Value target, Value values);
  static Value map_keys(Value values);
  static Value map_values(Value values);
  static Value list_get(Value values, Value index, Value default_value = Value());
  static Value type_is(Value value, Value type_name);
  static Value regex_match(Value pattern, Value value);
  static Value string_trim(Value value);
  static Value string_join(Value sep, Value values);
  static Value string_lower(Value value);
  static Value string_lower_camel(Value values);
  static Value string_title_from_camel(Value value);
  static Value string_ends_with(Value value, Value suffix);
  static Value string_starts_with(Value value, Value prefix);
  // Streamed text: appending a chunk, which joins a surrogate pair split
  // across stream events into one code point, and dropping a trailing high
  // surrogate (half of such a pair) from a delta. parse_json keeps a lone
  // surrogate escape as 3 WTF-8 bytes (see the definitions).
  static Value string_concat_stream_text(Value left, Value right);
  static Value string_drop_trailing_high_surrogate(Value value);
  static Value string_replace(Value value, Value old_value, Value new_value);
  static Value string_slice(Value value, Value start, Value end = Value());
  static Value string_remove_suffix(Value value, Value suffix);
  static Value string_words(Value value);
  static Value string_default_if_empty(Value value, Value fallback);
  // intrinsic.string.format: each {} takes the next argument, in order.
  template <typename... Args>
  static Value string_format(Value templ, Args&&... args) {
    return string_format_values(std::move(templ), std::vector<Value>{Value(std::forward<Args>(args))...});
  }
  static Value string_format_values(Value templ, const std::vector<Value>& args);
  static Value string_split(Value value, Value sep);
  static Value string_split_once(Value value, Value sep);
  static Value string_split_trim_nonempty(Value value, Value sep);
  static Value string_find_outside_quotes(Value text, Value needle);
  static Value string_split_outside_quotes(Value text, Value sep);
  static Value string_split_top_level(Value text, Value sep);
  static Value string_extract_leading_group(Value text, Value open, Value close);
  static Value string_consume_optional_quoted_prefix(Value text);
  static Value string_extract_quoted_suffix(Value text);
  static Value string_str(Value value);
  static Value regex_replace(Value pattern, Value repl, Value value);
  static Value sorted_strings(Value values);
  static Value json_parse(Value value);
  static Value json_parse_constant(Value value);
  static Value json_parse_constant_get(Value value, Value key, Value fallback);
  static Value json_parse_strict(Value value);
  static Value json_stringify(Value value);
  static Value json_stable_stringify(Value value);
  static Value same_reference(Value left, Value right);
  static Value json_pretty(Value value);
  static Value signature_error(Value message);
  static Value validation_error(Value message);
  static Value runtime_error(Value message);
  static Value decision_refusal_error(Value path, Value provenance);
  static Value ai_error_response(Value message, Value response_body = Value());
  static Value ai_error_refusal(Value message, Value response_body);
  static Value ai_error_stream(Value message, Value response_body, Value retryable);
  static Value ai_error_unsupported(Value message);
  static Value ai_error_auth(Value message, Value status, Value code, Value response_body, Value request);
  static Value ai_error_timeout(Value message, Value status, Value code, Value response_body, Value request, Value retryable);
  static Value ai_error_status(Value message, Value status, Value code, Value response_body, Value request, Value retryable);
  static Value ai_error_token_limit(Value message, Value status, Value code, Value response_body);
  static Value exception_value(const std::exception& error);
  static Value exception_message(Value error);
  // The error with a new message and the original as its cause; it keeps the
  // error's category, type and fields, so it raises as the same AxError class.
  static Value exception_rewrap(Value error, Value message);
  static Value exception_generate(Value error, Value message);
  // The lowercase hex SHA-256 of the text's UTF-8 bytes.
  static Value crypto_sha256_hex(Value text);
  static Value exception_is_denied(Value error);
  static Value exception_is_aborted(Value error);
  static Value exception_is_infrastructure(Value error);
  static Value exception_is_refusal(Value error);
  static Value exception_is_validation(Value error);
  static AxError as_error(Value error);
  [[noreturn]] static void raise_error(Value error);
  static Value coerce_chat_request(Value request);
  static Value client_ref(AIClient& client);
  static Value agent_stage_ref(AxProgram& stage);
  static Value code_runtime_ref(AxCodeRuntime& runtime);
  // A prompt template's "render" takes the values and, optionally, render
  // options that win over the template's own (AxGen passes the selected
  // structured-output rung's): structured_output, structured_output_function_name
  // and extra_functions, which are listed after the template's functions.
  static Value object_call_method(Value target, Value method_name, Value arg = Value(), Value options = Value());
  static Value program_components(Value program);
  static Value program_apply_components(Value program, Value component_map);
  static Value flow_generator_options(Value program);
  static Value flow_program_revision(Value program);
  static Value flow_nested_state(Value program);
  static Value flow_agent_state(Value program);
  static Value flow_now();
  static Value flow_child_report(Value program);
  static Value flow_run_prepared_node(Value flow, Value prepared, Value client, Value state);
  static Value flow_forward_rewrite(Value owner, Value client, Value values, Value options, Value specs);
  static Value program_signature(Value program);
  static Value ai_complete_once(Value client, Value request, Value options);
  // The run control updates a run's request boundary holds for its path:
  // take_pending hands them to the forward, which applies them when a step
  // starts (each is applied then), and pending_count counts them with no side
  // effects. Another client, or a native chat session, has none.
  static Value ai_control_take_pending(Value client);
  static Value ai_control_pending_count(Value client);
  static Value ai_client_features(Value client, Value model);
  static Value retry_sleep(Value attempt, Value client, Value options);
  static Value tool_invoke(Value fn, Value params);
  static Value tool_invoke(Value fn, Value params, const AxToolContext& context);
  // extras: the run's tool_call_extras map, for a context handler.
  static Value tool_invoke(Value fn, Value params, Value extras);
  static Value legacy_response_to_chat_response(Value raw);
  static Value record_new(Value name, Value values);
  static Value field_item(Value field);
  static Value fields_from_map(Value fields);
  static Value description_append(Value base, Value hint);
  static Value url_valid(Value value);
  static Value url_encode_component(Value value);
  static Value valid_image(Value value);
  static Value valid_audio(Value value);
  static Value valid_file(Value value);
  static Value valid_url_shape(Value value);
  static Value template_parse(Value source, Value context);
  static Value template_render_tree(Value nodes, Value vars, Value source, Value context);
  static Value template_collect_vars(Value nodes);
  static Value template_validate(Value source, Value context, Value required);
  static Value prompt_structured(Value signature, Value values, Value functions, Value options);
  static Value prompt_user_content(Value signature, Value values);
  static Value axgen_render_examples(Value gen);
  static Value axgen_render_demos(Value gen);
  static Value axgen_apply_field_processors(Value gen, Value output);
  static Value axgen_run_assertions(Value gen, Value output);
  static Value axgen_record_trace(Value gen, Value input, Value output, Value status);
  static Value axgen_should_continue_steps(Value gen, Value calls);
  static Value axgen_apply_context_cache(Value gen, Value messages, Value options);
  static Value axgen_memory_add_request(Value gen, Value messages);
  static Value axgen_memory_add_response(Value gen, Value request, Value response);
  static Value axgen_memory_add_function_result(Value gen, Value call, Value result, Value ok, Value result_text = Value(), Value content = Value());
  static Value axgen_memory_add_correction(Value gen, Value response, Value error);
  static Value axgen_memory_cleanup_corrections(Value gen);
  static Value axgen_record_chat_log(Value gen, Value request, Value response);
  static Value axgen_record_function_call(Value gen, Value call, Value result, Value status);
  static Value run_control_aborted(Value control);
  static Value agent_stage_forward(Value stage, Value client, Value values, Value options);
  static Value agent_rerank(Value client, Value query, Value candidates, Value options);
  static Value agent_program_forward(Value signature, Value program_options, Value client, Value values, Value options);
  static Value agent_native_stage_forward(Value stage,Value state,Value client,Value values,Value options,Value selected);
  static Value agent_stage_streaming_forward(Value stage,Value state,Value client,Value values,Value options,Value sink);
  static Value agent_stage_chat_log(Value stage);
  static Value agent_stage_usage(Value stage);
  static Value agent_stage_traces(Value stage);
  static Value agent_clarification_error(Value payload, Value state);
  static Value agent_runtime_observation_boundaries(Value runtime);
  static Value agent_runtime_is_executable(Value runtime);
  static Value agent_runtime_create_session(Value runtime, Value globals, Value options);
  static Value agent_runtime_execute(Value session, Value code, Value options);
  static Value agent_runtime_inspect(Value session, Value options);
  static Value agent_runtime_export_state(Value session, Value options);
  static Value agent_runtime_restore_state(Value session, Value snapshot, Value options);
  static Value agent_runtime_close(Value session);
  static Value agent_runtime_language(Value runtime);
  static Value agent_runtime_usage_instructions(Value runtime);
  static Value agent_memory_search(Value state, Value searches, Value already_loaded);
  static Value agent_skill_search(Value state, Value searches);
  static Value agent_observer_notify(Value state, Value forward_options, Value kind, Value payload);
  static Value agent_turn_record_emit(Value forward_options, Value record);
  static Value agent_transcribe(Value client, Value request, Value options);
  static Value axgen_speak(Value client, Value request, Value options);
  static Value agent_callable_invoke(Value state, Value request, Value options);
  static Value agent_callable_invoke_group(Value state, Value requests, Value options);
  static Value stream_event_content_parts(Value event);
  static Value openai_normalize_chat_response(Value raw);
  static Value openai_normalize_stream_delta(Value raw, Value state);
  static Value openai_normalize_embed_response(Value raw);
  static Value flow_dispatch_group(Value flow, Value client, Value plans, Value state, Value options);
  // An AxFlow's caching function: the call's "caching_function" (a
  // caching_function() handle value), else the process-wide one, else null.
  static Value flow_caching_function(Value options);
  // JS indexOf over bytes (the units of len and string_slice): the index of
  // needle at or after start (a negative start is 0), else -1.
  static Value string_index_of(Value text, Value needle, Value start);
  // Pull handle over the client's provider stream: open starts it, next
  // returns each chat response chunk as it arrives (null at the end, provider
  // errors rethrown with their original type), close cancels it and never
  // raises. A client without streaming answers with one chat response.
  static Value ai_stream_open(Value client, Value request, Value options);
  static Value ai_stream_next(Value handle);
  static Value ai_stream_close(Value handle);
  // AxGen streaming host seams: the delta sink, TypeScript field processors
  // (value, {values, done}), streaming assertions, and one-time deprecations.
  static Value axgen_emit_delta(Value sink, Value envelope);
  static Value axgen_call_processor(Value spec, Value value, Value context);
  static Value axgen_check_streaming_assertion(Value spec, Value value, Value done);
  static Value axgen_deprecation(Value key, Value message);
  // Conformance hook: forgets the deprecations already shown and sends new
  // ones to sink (an empty sink prints them to stderr again).
  static void axgen_capture_deprecations(std::function<void(const std::string&)> sink);
  static Value ai_warn_once(Value key, Value message);
  // Conformance hook: forgets the one-time warnings already shown and sends
  // new ones to sink (an empty sink prints them to stderr again).
  static void ai_capture_warnings(std::function<void(const std::string&)> sink);
  // AxGen cachingFunction seams: the call's, else the AxGen's own, else the
  // process-wide caching function (a caching_function() handle value, or
  // null); a read, whose errors propagate (null is a miss); and a write.
  static Value axgen_caching_function(Value gen, Value options);
  // The process-wide tool result formatter's marker, or null.
  static Value axgen_function_result_formatter();
  static Value axgen_cache_read(Value fn, Value key);
  static Value axgen_cache_write(Value fn, Value key, Value value);
  // BEGIN AXIR CORE EMITTED DECLARATIONS
  static Value _box_schema_impl();
  static Value decision_field_compatible(Value field);
  static Value _signature_value_keys_impl(Value typ);
  static Value _signature_validate_value_descriptions_impl(Value typ, Value field_name);
  static Value _box_validate_impl(Value value, Value path);
  static Value decision_signature_compatible(Value signature);
  static Value _flow_extension_fields(Value fields, Value output);
  static Value _signature_parse_value_description_impl(Value raw, Value field_name, Value key);
  static Value _evidence_is_type_impl(Value typ);
  static Value flow_extended_signature(Value base, Value extensions);
  static Value _evidence_has_fields_impl(Value fields);
  static Value _signature_parse_class_descriptions_impl(Value raw, Value field_name);
  static Value _evidence_validate_type_impl(Value typ);
  static Value parse_signature(Value signature);
  static Value _signature_render_value_descriptions_impl(Value typ);
  static Value validate_signature(Value signature);
  static Value _signature_input_fields(Value signature);
  static Value _signature_describe_field_values_impl(Value field);
  static Value _signature_output_fields(Value signature);
  static Value _evidence_parse_options_impl(Value raw);
  static Value _signature_nested_value_descriptions_impl(Value fields, Value prefix);
  static Value _signature_parse_impl(Value signature);
  static Value _signature_output_value_descriptions_impl(Value fields);
  static Value _evidence_render_entries_impl(Value typ);
  static Value _signature_parse_fields_impl(Value text, Value output);
  static Value _signature_parse_field_impl(Value raw, Value output);
  static Value _signature_parse_field_common_impl(Value raw, Value output, Value nested, Value parent);
  static Value _signature_parse_description_impl(Value raw, Value fallback);
  static Value _signature_parse_base_type_impl(Value raw);
  static Value _signature_parse_type_expr_impl(Value raw, Value section, Value field_name);
  static Value _evidence_request_fields_impl(Value fields);
  static Value _evidence_placeholder_impl(Value typ);
  static Value _signature_parse_modifier_bag_impl(Value type_name, Value section, Value field_name, Value raw);
  static Value _evidence_example_values_impl(Value fields, Value values);
  static Value _signature_parse_object_fields_impl(Value raw, Value section, Value parent);
  static Value signature_to_string(Value signature);
  static Value _signature_escape_string_impl(Value value);
  static Value _signature_render_modifier_bag_impl(Value typ, Value is_cached);
  static Value _signature_render_type_impl(Value typ, Value is_cached);
  static Value _signature_render_object_fields_impl(Value fields);
  static Value _signature_render_field_impl(Value field);
  static Value _signature_validate_field_shape_impl(Value field, Value output, Value nested);
  static Value _signature_validate_impl(Value signature);
  static Value validate_fields(Value fields, Value values, Value context);
  static Value _regex_peek(Value s);
  static Value to_json_schema(Value fields, Value schema_title, Value options);
  static Value _schema_required_impl(Value field, Value options);
  static Value validate_output(Value fields, Value values);
  static Value _regex_take(Value s);
  static Value validate_value(Value field, Value value, Value path);
  static Value _schema_flexible_json_as_string_impl(Value typ, Value options);
  static Value strip_internal(Value fields, Value values);
  static Value _regex_digit(Value c);
  static Value _validate_fields_impl(Value fields, Value values, Value context);
  static Value _schema_json_type_impl(Value type_name);
  static Value _regex_hexdigit(Value c);
  static Value _schema_enhance_description_impl(Value base, Value typ);
  static Value _regex_has_property_escape(Value units);
  static Value _validate_output_impl(Value fields, Value values);
  static Value _validate_string_constraints_impl(Value value, Value field);
  static Value _regex_ascii(Value unit);
  static Value _regex_surrogate_pair(Value high, Value low);
  static Value _regex_code_points(Value units);
  static Value _regex_error(Value reason);
  static Value _validate_number_constraints_impl(Value value, Value field);
  static Value _schema_apply_constraints_impl(Value schema, Value typ);
  static Value _regex_property(Value parser, Value negative);
  static Value _validate_value_impl(Value field, Value value, Value path);
  static Value _regex_node(Value k);
  static Value _regex_literal(Value c);
  static Value _schema_nullable_optional_impl(Value schema, Value field, Value options);
  static Value _regex_scan_groups(Value u);
  static Value _evidence_schema_impl(Value typ);
  static Value _schema_object_from_fields_impl(Value fields_map, Value is_nested, Value options);
  static Value _schema_field_schema_impl(Value field, Value is_nested, Value options);
  static Value _evidence_probability_impl(Value v, Value path);
  static Value _regex_fixed_hex(Value parser, Value count);
  static Value _regex_unicode_hex(Value parser);
  static Value _strip_internal_fields_impl(Value fields, Value values);
  static Value _validate_keyed_fields_impl(Value fields_map);
  static Value _regex_escaped(Value s, Value inside);
  static Value _schema_to_json_schema_impl(Value fields, Value schema_title, Value options);
  static Value _document_nonempty_string(Value value);
  static Value _validate_document_input(Value doc);
  static Value _evidence_result_schema_impl(Value typ);
  static Value _regex_class_atom(Value s);
  static Value _regex_character_class(Value s);
  static Value _regex_atom(Value s);
  static Value _regex_quantifier(Value s, Value child);
  static Value _regex_alternative(Value s);
  static Value _regex_word(Value c);
  static Value _regex_space(Value c);
  static Value _regex_member(Value n, Value c);
  static Value _regex_state(Value pos, Value caps);
  static Value _regex_capture_ids(Value n);
  static Value _regex_push(Value stack, Value top, Value value);
  static Value _regex_task(Value n, Value next);
  static Value _regex_frame(Value todo, Value st);
  static Value _regex_search(Value n, Value u, Value initial, Value d);
  static Value _regex_compile(Value u, Value unicode);
  static Value _regex_match_tree(Value tree, Value text);
  static Value _regex_test(Value pattern, Value value);
  static Value _regex_range_contains(Value ranges, Value code);
  static Value _regex_identifier(Value c, Value first);
  static Value _regex_read_name(Value s);
  static Value _regex_validate_names(Value n, Value path, Value seen, Value counter);
  static Value _regex_id_start_ranges();
  static Value _regex_id_continue_ranges();
  static Value _regex_clear_capture(Value caps, Value key);
  static Value _regex_copy_map(Value value);
  static Value render_template_content(Value template_, Value vars, Value context);
  static Value collect_template_variable_names(Value source, Value context);
  static Value validate_prompt_template_syntax(Value source, Value context, Value required_variables);
  static Value _template_parse_impl(Value template_, Value context);
  static Value _template_render_tree_impl(Value nodes, Value vars, Value source, Value context);
  static Value _template_collect_vars_impl(Value nodes);
  static Value _template_validate_impl(Value source, Value context, Value required_variables);
  static Value render_prompt(Value signature, Value values, Value functions, Value options);
  static Value _prompt_field_group_content_impl(Value signature, Value values, Value fields);
  static Value _prompt_structured_impl(Value signature, Value values, Value functions, Value options);
  static Value _prompt_user_content_impl(Value signature, Value values);
  static Value _prompt_messages_impl(Value system, Value user);
  static Value _prompt_document_part(Value value);
  static Value _openai_realtime_speech_model(Value request);
  static Value decisions_require_object(Value value, Value context);
  static Value google_decisions_require_object(Value value, Value context);
  static Value typesafe_require_object(Value value, Value context);
  static Value _openai_chat_speech_format(Value request);
  static Value decisions_require_string(Value value, Value context, Value nonempty);
  static Value google_decisions_require_string(Value value, Value context, Value nonempty);
  static Value typesafe_require_string(Value value, Value context, Value nonempty);
  static Value openai_build_chat_request(Value request, Value options, Value prompt_caching);
  static Value _openai_realtime_speech_request(Value request, Value model);
  static Value _openai_build_chat_request_impl(Value request, Value options, Value prompt_caching, Value reasoning_content_mode, Value reasoning_details_mode, Value tool_result_images);
  static Value decisions_require_number(Value value, Value context, Value minimum, Value maximum);
  static Value google_decisions_require_number(Value value, Value context, Value minimum, Value maximum);
  static Value typesafe_require_number(Value value, Value context, Value minimum, Value maximum);
  static Value decisions_require_list(Value value, Value context, Value minimum, Value maximum);
  static Value google_decisions_require_list(Value value, Value context, Value minimum, Value maximum);
  static Value typesafe_validate_json(Value value);
  static Value _openai_realtime_speech_result(Value response, Value request);
  static Value decisions_require_count(Value value);
  static Value google_decisions_require_count(Value value);
  static Value decisions_validate_request(Value request);
  static Value google_decisions_text_content(Value value, Value context);
  static Value typesafe_validate_entry(Value value, Value context);
  static Value _openai_realtime_wav_length(Value header, Value value);
  static Value _tool_result_part_text_impl(Value part);
  static Value typesafe_utf8_size(Value text);
  static Value google_decisions_validate_input(Value value);
  static Value _openai_realtime_wav_header(Value length);
  static Value typesafe_collect_strings(Value value);
  static Value _openai_apply_cache_breakpoint_impl(Value message);
  static Value typesafe_validate_assets(Value request);
  static Value _openai_apply_model_config_impl(Value payload, Value model_config);
  static Value resolve_model_key(Value client_options, Value request, Value options, Value default_model, Value embed);
  static Value decisions_decode_response(Value raw, Value questions);
  static Value typesafe_image_headers(Value request);
  static Value google_decisions_validate_request(Value request);
  static Value _environment_append_model(Value models, Value model);
  static Value _openai_is_gpt56_family_impl(Value model);
  static Value _environment_diagnostics_new();
  static Value typesafe_validate_request(Value request);
  static Value _openai_is_gpt6_family_impl(Value model);
  static Value _environment_diagnostics_record(Value meter, Value metric, Value usage);
  static Value _openai_is_gpt6_astra_impl(Value model);
  static Value _openai_requires_reasoning_impl(Value model);
  static Value _apply_model_key_option_impl(Value options, Value entry, Value camel, Value snake);
  static Value _openai_is_bedrock_model_impl(Value model);
  static Value _environment_diagnostics_finish(Value meter, Value elapsed, Value turns);
  static Value _openai_supports_breakpoint_caching_impl(Value model);
  static Value merge_model_config(Value base, Value override, Value options);
  static Value _openai_supports_chat_sessions_impl(Value model);
  static Value google_decisions_prepare_request(Value request);
  static Value openai_reasoning_effort(Value model, Value budget);
  static Value google_decisions_truthy(Value value);
  static Value decisions_build_chat_request(Value request, Value options);
  static Value validate_chat_request(Value request);
  static Value google_decisions_build_chat_request(Value request, Value options);
  static Value typesafe_decode_response(Value raw, Value questions);
  static Value openai_chat_reasoning_effort(Value model, Value budget);
  static Value _openai_copy_config_key_impl(Value payload, Value model_config, Value source, Value target);
  static Value _openai_message_impl(Value message, Value reasoning_content_mode, Value reasoning_details_mode, Value tool_result_images);
  static Value build_chat_request(Value service, Value request, Value options);
  static Value typesafe_decode_models(Value raw);
  static Value normalize_chat_response(Value raw);
  static Value normalize_stream_delta(Value raw, Value state);
  static Value typesafe_build_chat_request(Value request, Value options);
  static Value build_embed_request(Value service, Value request, Value options);
  static Value normalize_embed_response(Value raw);
  static Value normalize_token_usage(Value usage);
  static Value google_decisions_decode_response(Value raw, Value questions);
  static Value _tool_result_content_impl(Value message);
  static Value _url_part_text_impl(Value part);
  static Value merge_usage_context(Value defaults, Value overrides);
  static Value inherit_usage_context(Value defaults, Value overrides);
  static Value _openai_content_part_impl(Value part);
  static Value decisions_response_context(Value payload, Value options, Value request);
  static Value merge_attributed_options(Value defaults, Value overrides);
  static Value decisions_normalize_chat_response(Value raw, Value context);
  static Value build_before_execution_event(Value operation, Value options, Value metadata);
  static Value build_usage_event(Value operation, Value response, Value options, Value streaming);
  static Value google_decisions_normalize_chat_response(Value raw, Value context);
  static Value _ai_model_usage_impl(Value ai_name, Value model, Value usage);
  static Value _openai_tool_call_to_provider_impl(Value call);
  static Value ai_merge_replay_metadata(Value previous, Value incoming);
  static Value typesafe_normalize_chat_response(Value raw, Value context);
  static Value _openai_tool_spec_impl(Value fn);
  static Value provider_merge_headers(Value base, Value override);
  static Value openai_build_embed_request(Value request);
  static Value openai_normalize_chat_response(Value raw, Value ai_name, Value model);
  static Value _openai_usage_with_service_tier(Value raw, Value usage);
  static Value google_decisions_response_context(Value payload, Value options, Value request);
  static Value _openai_normalize_chat_response_impl(Value raw, Value ai_name, Value model, Value reasoning_content_mode, Value reasoning_details_mode);
  static Value google_decisions_space(Value unit);
  static Value _chat_result_to_completion(Value result, Value fallback_index);
  static Value typesafe_response_context(Value payload, Value options, Value request);
  static Value google_decisions_media(Value kind, Value mime, Value data, Value uri, Value resolution);
  static Value _openai_read_chat_content_impl(Value content);
  static Value provider_validate_chat_request(Value profile, Value request, Value options);
  static Value _mistral_apply_reasoning_chunks_impl(Value result, Value content);
  static Value google_decisions_prompt(Value request);
  static Value chat_response_to_completion(Value response);
  static Value _openai_normalize_choice_impl(Value choice, Value raw, Value reasoning_content_mode, Value reasoning_details_mode);
  static Value ai_context_cache_rejection(Value status, Value body_json);
  static Value _openai_normalize_tool_calls_impl(Value calls);
  static Value ai_context_cache_expiry(Value provider_expire_time, Value now);
  static Value _openai_finish_reason_impl(Value value);
  static Value ai_context_cache_plan(Value configured, Value supported, Value explicit_name, Value existing, Value now, Value refresh_window_ms, Value create_eligible);
  static Value openai_normalize_embed_response(Value raw, Value ai_name, Value model);
  static Value _openai_stream_error_status(Value error);
  static Value ai_context_cache_recovery(Value current_entry, Value cache_name, Value external_registry);
  static Value ai_gemini_cache_ops(Value cache_name, Value ttl_seconds, Value api_key, Value model, Value create_body, Value options);
  static Value _openai_stream_error_numeric_code(Value code);
  static Value _openai_stream_error_radix_code(Value value);
  static Value _openai_stream_error_label(Value value);
  static Value fold_chat_response_stream(Value events);
  static Value _openai_stream_error_is_token_limit(Value error, Value body);
  static Value _openai_warn_stream_error(Value error);
  static Value _ai_append_thought_deltas_impl(Value existing, Value incoming);
  static Value _openai_map_stream_error(Value error);
  static Value _fold_chat_stream_chunk_impl(Value target, Value chunk);
  static Value openai_normalize_stream_delta(Value raw, Value state, Value ai_name, Value model);
  static Value _openai_normalize_stream_delta_impl(Value raw, Value state, Value ai_name, Value model, Value reasoning_content_mode, Value reasoning_details_mode);
  static Value _openai_stream_choice_impl(Value choice, Value index_ids, Value reasoning_content_mode, Value reasoning_details_mode);
  static Value ai_custom_labels(Value service_options, Value call_options, Value sanitize);
  static Value ai_redact_headers(Value headers);
  static Value openai_normalize_error(Value status, Value body, Value request, Value options);
  static Value ai_http_status_text(Value status);
  static Value ai_verbose_request_log(Value url, Value method, Value headers, Value body);
  static Value provider_normalize_profile(Value profile);
  static Value provider_profile_registry();
  static Value ai_verbose_response_log(Value status, Value body);
  static Value provider_resolve_profile(Value profile);
  static Value ai_verbose_stream_log(Value status);
  static Value provider_model_catalog_summary();
  static Value _chat_result_function_call_problems(Value result, Value result_index);
  static Value _provider_model_catalog_registry();
  static Value provider_model_catalog(Value options);
  static Value provider_estimate_cost(Value model_usage, Value model_info_overrides);
  static Value router_embed_request(Value request, Value model, Value embed_model);
  static Value router_embed_route(Value request, Value entries);
  static Value provider_route_request_requirements(Value request);
  static Value _ai_merge_citation_metadata(Value target, Value incoming);
  static Value _ai_stream_text_or_empty(Value fields, Value key);
  static Value model_options_for_service(Value parent);
  static Value _provider_features_support(Value features, Value path);
  static Value provider_route_preprocess_request(Value features, Value request, Value processing);
  static Value _provider_route_file_content(Value features, Value part, Value processing, Value slot);
  static Value provider_route_file_extractions(Value features, Value request);
  static Value _provider_route_score(Value provider, Value requirements);
  static Value provider_route_recommendation(Value providers, Value request, Value options);
  static Value _provider_route_any_supports(Value providers, Value path);
  static Value provider_route_validation(Value providers, Value request, Value processing, Value options);
  static Value provider_balancer_retry_policy(Value options);
  static Value provider_balancer_metric_score(Value metrics);
  static Value provider_balancer_candidate_allowed(Value features, Value request);
  static Value provider_balancer_adaptive_policy(Value strategy);
  static Value provider_balancer_route_stats();
  static Value provider_balancer_observe_route(Value stats, Value observation);
  static Value _provider_balancer_nonzero_random();
  static Value _provider_balancer_standard_normal();
  static Value _provider_balancer_gamma_sample(Value shape, Value scale);
  static Value _provider_balancer_normal_cdf(Value value);
  static Value provider_balancer_sample_health(Value stats, Value deadline_ms);
  static Value provider_balancer_adaptive_score(Value estimated_cost, Value bad_outcome_cost, Value failure_probability, Value deadline_miss_probability);
  static Value provider_balancer_validate_route_key(Value route_key, Value seen_keys);
  static Value provider_balancer_rank_candidates(Value candidates);
  static Value provider_routing_stats(Value providers);
  static Value provider_descriptor(Value profile);
  static Value provider_resolve_descriptor(Value profile, Value options);
  static Value resolve_vertex_ai_host(Value region);
  static Value provider_operation_descriptor(Value profile, Value operation);
  static Value provider_resolve_operation_descriptor(Value profile, Value operation, Value options);
  static Value gemini_live_session_model(Value profile, Value model, Value options);
  static Value gemini_live_interaction_request(Value model, Value config);
  static Value gemini_live_token_path(Value response);
  static Value gemini_live_credentials(Value model, Value interaction, Value token);
  static Value gemini_live_session_target(Value model, Value credentials);
  static Value gemini_live_session_state(Value model);
  static Value gemini_live_session_command(Value state, Value command);
  static Value _gemini_live_session_usage(Value state, Value usage, Value cumulative);
  static Value gemini_live_session_receive(Value state, Value event);
  static Value _provider_realtime_audio_descriptor(Value profile);
  static Value _provider_realtime_base_override(Value options);
  static Value provider_realtime_ws_url(Value profile, Value model, Value api_key, Value options);
  static Value provider_apply_realtime_credentials(Value setup, Value headers);
  static Value provider_should_use_realtime(Value profile, Value model, Value request, Value options);
  static Value provider_build_realtime_audio_setup(Value profile, Value request, Value options);
  static Value provider_build_realtime_audio_input(Value profile, Value request);
  static Value _meta_asr_realtime_build_setup(Value descriptor, Value request, Value options);
  static Value _meta_asr_realtime_build_input(Value descriptor, Value request);
  static Value _openai_realtime_compatible_build_setup(Value descriptor, Value request);
  static Value _openai_realtime_compatible_build_input(Value descriptor, Value request);
  static Value _gemini_live_bidi_build_setup(Value descriptor, Value request);
  static Value _gemini_live_bidi_build_input(Value descriptor, Value request);
  static Value _realtime_request_system_instruction_impl(Value request);
  static Value _realtime_request_user_messages_impl(Value request);
  static Value _openai_realtime_content_parts_impl(Value content);
  static Value _provider_model_matches(Value match, Value model);
  static Value _provider_resolve_model_rule(Value profile, Value model);
  static Value provider_resolve_features(Value profile, Value model, Value options);
  static Value _provider_reasoning_field(Value profile, Value model);
  static Value _provider_reasoning_details_field(Value profile, Value model);
  static Value _provider_reasoning_replay_field(Value profile, Value model);
  static Value _provider_reasoning_details_replay_field(Value profile, Value model);
  static Value _provider_tool_result_images(Value profile, Value model, Value descriptor);
  static Value provider_prompt_cache_headers(Value profile, Value operation, Value options);
  static Value _provider_apply_request_rules(Value payload, Value request, Value rules, Value options);
  static Value _provider_apply_service_tier(Value profile, Value payload, Value request, Value options, Value features, Value profile_rules, Value model_rules);
  static Value provider_build_chat_request(Value profile, Value request, Value options);
  static Value _meta_prepare_responses_request(Value payload, Value request, Value options);
  static Value _meta_prepare_messages_request(Value payload, Value request, Value options);
  static Value _meta_apply_prompt_cache_options(Value payload, Value options, Value request);
  static Value _meta_strip_cache_control(Value payload);
  static Value _provider_apply_image_url_object_shape(Value payload);
  static Value _provider_apply_search_parameters_option(Value payload, Value search);
  static Value provider_build_embed_request(Value profile, Value request, Value options);
  static Value provider_normalize_chat_response(Value profile, Value raw, Value ai_name, Value model, Value context);
  static Value provider_normalize_stream_delta(Value profile, Value raw, Value state, Value ai_name, Value model, Value context);
  static Value _provider_normalize_image_outputs(Value response, Value context, Value model);
  static Value provider_should_retry_stream_start(Value profile, Value event, Value model, Value context, Value retry, Value attempt);
  static Value is_retryable_status(Value status);
  static Value default_retry_config();
  static Value retry_opt_value(Value map, Value camel, Value snake, Value fallback);
  static Value resolve_stream_retry(Value options);
  static Value provider_normalize_embed_response(Value profile, Value raw, Value ai_name, Value model);
  static Value provider_build_transcribe_request(Value profile, Value request);
  static Value provider_build_speak_request(Value profile, Value request);
  static Value provider_resolve_speak_operation(Value profile, Value request, Value options);
  static Value _openai_build_audio_chat_speech_request(Value request);
  static Value provider_normalize_transcribe_response(Value profile, Value raw, Value request);
  static Value _meta_build_transcribe_request(Value request);
  static Value _meta_normalize_transcribe_response(Value raw, Value request);
  static Value provider_normalize_speak_response(Value profile, Value raw, Value request, Value content_type);
  static Value provider_normalize_realtime_event(Value profile, Value event, Value state, Value ai_name, Value model);
  static Value openai_responses_build_chat_request(Value request);
  static Value _openai_responses_apply_model_config_impl(Value payload, Value model_config);
  static Value _openai_responses_tool_spec_impl(Value fn);
  static Value _openai_responses_tool_choice_impl(Value function_call);
  static Value _openai_responses_input_item_impl(Value message);
  static Value _openai_responses_tool_output_impl(Value message);
  static Value _openai_responses_content_parts_impl(Value content, Value role);
  static Value _openai_responses_content_part_impl(Value part, Value role);
  static Value _openai_responses_copy_cache_control_impl(Value target, Value source);
  static Value _openai_responses_incomplete_finish_reason_impl(Value response);
  static Value openai_responses_normalize_chat_response(Value raw, Value ai_name, Value model);
  static Value _openai_responses_merge_output_item_impl(Value result, Value item);
  static Value _openai_responses_reasoning_text_impl(Value item);
  static Value _openai_responses_reasoning_summary_impl(Value item);
  static Value _openai_responses_content_to_text_impl(Value content);
  static Value _openai_responses_extract_citations_impl(Value content);
  static Value _openai_responses_function_call_impl(Value item);
  static Value openai_responses_normalize_stream_delta(Value event, Value state, Value ai_name, Value model);
  static Value openai_responses_build_transcribe_request(Value request);
  static Value openai_responses_build_speak_request(Value request);
  static Value _mistral_build_speak_request(Value request);
  static Value _speech_request_model_impl(Value request, Value fallback);
  static Value _speech_request_voice_impl(Value request);
  static Value _grok_build_transcribe_request(Value request);
  static Value _grok_build_speak_request(Value request);
  static Value _gemini_build_transcribe_request(Value request);
  static Value _gemini_build_speak_request(Value request);
  static Value _gemini_normalize_transcribe_response(Value raw);
  static Value _gemini_normalize_speak_response(Value raw, Value request);
  static Value _speech_request_text_impl(Value request);
  static Value _speech_response_impl(Value data, Value format, Value mime_type, Value transcript);
  static Value _speech_binary_response_impl(Value data, Value content_type, Value format, Value transcript);
  static Value _speech_json_response_impl(Value json, Value format, Value transcript);
  static Value _speech_json_data_impl(Value json);
  static Value _speech_json_candidate_parts_impl(Value json);
  static Value _speech_json_named_mime_type_impl(Value json);
  static Value _audio_format_from_mime_type_impl(Value mime_type);
  static Value _audio_mime_type_impl(Value format);
  static Value _audio_mime_params_impl(Value mime_type);
  static Value _meta_asr_realtime_normalize_event(Value event, Value state, Value ai_name, Value model);
  static Value provider_finalize_realtime_response(Value profile, Value state, Value fallback);
  static Value provider_realtime_terminal_response(Value response);
  static Value openai_responses_normalize_realtime_event(Value event, Value state, Value ai_name, Value model);
  static Value _gemini_live_bidi_normalize_realtime_event(Value event, Value state, Value ai_name, Value model);
  static Value _gemini_service_tier_impl(Value request, Value options, Value vertex, Value live);
  static Value _gemini_build_chat_request(Value request, Value options, Value is_vertex);
  static Value _gemini4_generation_family_impl(Value model);
  static Value _gemini_clamp_thinking_level_impl(Value model, Value level);
  static Value _gemini_apply_thinking_config_impl(Value payload, Value model, Value model_config);
  static Value _gemini_apply_model_config_impl(Value payload, Value model, Value model_config, Value server_managed_sampling, Value strict_flash_parameters, Value is_vertex, Value explicit_keys);
  static Value _gemini_message_impl(Value message, Value function_names, Value native_media);
  static Value _gemini_content_parts_impl(Value content);
  static Value _gemini_content_part_impl(Value part);
  static Value _gemini_function_declaration_impl(Value fn);
  static Value _gemini_tool_config_impl(Value request);
  static Value _gemini_build_embed_request(Value request, Value options);
  static Value _gemini_build_vertex_embed_request(Value request, Value options);
  static Value _gemini_normalize_chat_response(Value raw, Value ai_name, Value model);
  static Value _gemini_merge_response_part_impl(Value result, Value text_parts, Value function_calls, Value part);
  static Value _gemini_extract_citations_impl(Value candidate);
  static Value _gemini_usage_impl(Value usage);
  static Value _gemini_normalize_embed_response(Value raw, Value ai_name, Value model);
  static Value _anthropic_build_chat_request(Value request, Value supports_none, Value is_vertex);
  static Value _anthropic_apply_model_config_impl(Value payload, Value model_config, Value model, Value explicit_keys, Value is_vertex);
  static Value _anthropic_is_adaptive_model_impl(Value model);
  static Value _anthropic_thinking_always_on_impl(Value model);
  static Value _anthropic_thinking_on_by_default_impl(Value model);
  static Value _anthropic_keeps_mid_conversation_system_impl(Value model);
  static Value _anthropic_haiku55_model_impl(Value model);
  static Value _anthropic_between_tools_model_impl(Value model);
  static Value provider_response_context(Value payload, Value model_config, Value options);
  static Value _anthropic_apply_thought_visibility_impl(Value response, Value context);
  static Value _anthropic_thinking_config_impl(Value model, Value level, Value show_thoughts);
  static Value _anthropic_message_impl(Value message);
  static Value _anthropic_content_parts_impl(Value content);
  static Value _anthropic_content_part_impl(Value part);
  static Value _anthropic_tool_spec_impl(Value fn);
  static Value _anthropic_tool_choice_impl(Value request, Value supports_none);
  static Value _anthropic_error_type_to_status(Value type);
  static Value _anthropic_map_error_event(Value error, Value raw);
  static Value _anthropic_normalize_chat_response(Value raw, Value ai_name, Value model);
  static Value _anthropic_merge_response_block_impl(Value text_parts, Value function_calls, Value thought_parts, Value thought_blocks, Value citations, Value block);
  static Value _anthropic_map_citation_impl(Value citation);
  static Value _anthropic_append_citations_impl(Value out, Value block);
  static Value _anthropic_text_block_impl(Value index, Value text, Value citations);
  static Value _anthropic_stream_text_block_impl(Value state, Value index, Value text, Value citations, Value start);
  static Value _anthropic_finish_reason_impl(Value reason);
  static Value _anthropic_usage_impl(Value usage);
  static Value _anthropic_normalize_stream_delta(Value event, Value state, Value ai_name, Value model);
  static Value provider_session_route(Value entry, Value request, Value options);
  static Value provider_chat_profile(Value profile, Value model);
  static Value _provider_search_parameters(Value request, Value options);
  static Value _provider_chat_request_profile(Value profile, Value model, Value request, Value options);
  static Value _provider_chat_wire_profile(Value profile, Value model, Value payload);
  static Value provider_chat_base_url(Value profile, Value payload, Value base, Value options);
  static Value provider_chat_credential_context(Value profile, Value payload, Value operation);
  static Value provider_chat_operation_path(Value profile, Value model, Value operation, Value path, Value payload);
  static Value openai_responses_apply_astra_caching(Value payload, Value request, Value options);
  static Value openai_responses_transport_cursor(Value state, Value event);
  static Value openai_responses_session_event(Value event, Value state, Value model);
  static Value openai_responses_validate_session_request(Value request);
  static Value openai_responses_validate_astra_effort(Value effort);
  static Value _openai_responses_is_reasoning_effort(Value effort);
  static Value _provider_model_index();
  static Value _provider_match_model_info(Value candidates, Value model);
  static Value provider_find_model_info(Value provider, Value model, Value model_info);
  static Value provider_require_expensive_model_confirmation(Value provider, Value model, Value client_options, Value options);
  static Value _gemini_vertex_embed_content_model_impl(Value model);
  static Value provider_embed_url(Value profile, Value model, Value options);
  static Value provider_require_api_url(Value profile, Value options);
  static Value provider_missing_api_key_message(Value profile);
  static Value _provider_reads_own_key_env_impl(Value provider_id);
  static Value provider_default_model_config(Value profile);
  static Value _provider_apply_model_sampling_support_impl(Value profile, Value provider, Value transport, Value request, Value options);
  static Value _provider_sampling_snake_key_impl(Value key);
  static Value _provider_sampling_request_reasons_impl(Value transport, Value model, Value config, Value supported);
  static Value _provider_warn_dropped_sampling_impl(Value model, Value key, Value reason);
  static Value _openai_responses_apply_prompt_cache_retention(Value payload, Value request, Value options, Value model);
  static Value _openai_responses_apply_prompt_cache_key(Value payload, Value options);
  static Value provider_call_timeout_ms(Value options);
  static Value provider_call_timeout_message(Value timeout_ms);
  static Value provider_normalize_call_options(Value options);
  static Value _provider_sampling_is_one_impl(Value value);
  static Value _anthropic_sampling_impl(Value payload, Value model_config, Value model, Value explicit_keys, Value is_vertex);
  static Value _anthropic_deprecates_sampling_impl(Value model);
  static Value _gemini_apply_sampling_limits_impl(Value payload, Value model, Value model_config, Value server_managed_sampling, Value strict_flash_parameters, Value is_vertex, Value explicit_keys);
  static Value _ai_error_request(Value request, Value options);
  static Value retry_status_listed(Value config, Value status);
  static Value retry_backoff_ms(Value config, Value attempt, Value random);
  static Value _retry_digits_value(Value text);
  static Value _retry_after_seconds(Value text);
  static Value _retry_days_from_civil(Value year, Value month, Value day);
  static Value _retry_http_date_ms(Value text);
  static Value retry_after_ms(Value header, Value now_ms);
  static Value request_retry_delay(Value config, Value attempt, Value failure, Value now_ms, Value random);
  static Value provider_merge_audio_output(Value features, Value child);
  static Value provider_compatibility_report(Value providers, Value request);
  static Value _anthropic_document_input(Value part);
  static Value _provider_validate_documents(Value profile, Value request, Value options);
  static Value _anthropic_document_part(Value doc);
  static Value _provider_apply_tool_call_message_content(Value payload);
  static Value chat_session_mode_enabled(Value options);
  static Value _eval_codepoints_impl(Value text);
  static Value fold_stream(Value events);
  static Value _render_audio_outputs_impl(Value gen, Value client, Value values, Value options);
  static Value _select_structured_output_rung(Value signature, Value features, Value options);
  static Value chat_session_validate_required_arguments(Value schema, Value arguments, Value path);
  static Value _date_parse_dates_option_impl(Value base_options, Value options);
  static Value _typed_tool_result_impl(Value value);
  static Value stream_extraction_route(Value has_complex_fields);
  static Value _eval_codepoint_text_impl(Value units);
  static Value _date_is_date_type_impl(Value name);
  static Value _chat_session_argument_equal(Value left, Value right, Value depth);
  static Value stream_structured_delta(Value fields, Value parsed_values, Value previous_values, Value partial_array_incomplete);
  static Value _validate_optimization_component_value(Value component, Value value);
  static Value _is_tool_result_part_impl(Value part);
  static Value _date_parse_fields_impl(Value fields, Value base_options, Value options);
  static Value _eval_normalize_impl(Value text, Value tables);
  static Value _render_stream_result_impl(Value run, Value output);
  static Value _date_convert_field_value_impl(Value field, Value type_name, Value value, Value may_skip);
  static Value _tool_result_string_fields_impl(Value part, Value required, Value optional);
  static Value _validate_optimization_component_map(Value components, Value component_map);
  static Value _chat_session_argument_errors(Value root, Value schema, Value arguments, Value path, Value depth);
  static Value _validate_optimized_artifact_provenance(Value artifact, Value components);
  static Value _assert_no_reserved_output_functions(Value functions);
  static Value _stream_event_content_parts_impl(Value event);
  static Value _stream_substring_impl(Value text, Value start, Value end);
  static Value _find_structured_output_call(Value calls);
  static Value _execute_tool_call(Value functions, Value call, Value options);
  static Value _validate_optimized_artifact(Value artifact, Value components);
  static Value _date_error_message_impl(Value type_name, Value title, Value detail, Value provided);
  static Value _structured_output_call_args(Value call);
  static Value _stream_trim_end_impl(Value text);
  static Value _apply_model_config_option_impl(Value runtime_options, Value base_options, Value options);
  static Value _date_parse_date_impl(Value text);
  static Value _stream_trim_start_impl(Value text);
  static Value eval_novel_f1(Value history, Value prediction, Value ground_truth, Value return_recall);
  static Value _serialize_optimized_artifact(Value artifact);
  static Value _unknown_tool_call_message_impl(Value functions, Value call);
  static Value _stream_is_space_impl(Value ch);
  static Value _deserialize_optimized_artifact(Value text, Value components);
  static Value _build_gen_chat_request(Value gen, Value messages, Value options, Value selection, Value step);
  static Value _date_parse_datetime_impl(Value text);
  static Value _stream_field_labels_impl(Value field);
  static Value _optimization_changed_components(Value components, Value component_map);
  static Value tool_call_extras(Value options, Value name);
  static Value _chat_session_argument_value_errors(Value root, Value schema, Value arguments, Value path, Value next_depth);
  static Value _date_parse_offset_datetime_impl(Value units, Value start, Value end);
  static Value _stream_matches_content_impl(Value content, Value prefix, Value start);
  static Value _optimization_component_current_map(Value components);
  static Value _eval_ascii_word_impl(Value cp);
  static Value _normalize_optimization_dataset(Value dataset);
  static Value _date_parse_named_datetime_impl(Value text, Value units, Value start, Value end);
  static Value _stream_extract_block_impl(Value input);
  static Value eval_f1(Value prediction, Value ground_truth);
  static Value _normalize_optimization_metric_scores(Value raw);
  static Value _scalarize_optimization_scores(Value scores, Value options);
  static Value _stream_strip_leading_fence_impl(Value text);
  static Value _gepa_baseline_report(Value evaluation, Value options);
  static Value _date_datetime_format_error_impl();
  static Value _date_values_error_impl();
  static Value _date_datetime_parts_impl(Value prefix);
  static Value _optimization_bootstrap_demo(Value row);
  static Value _evidence_decode_one_impl(Value typ, Value raw, Value context, Value path);
  static Value _stream_strip_trailing_fence_impl(Value text);
  static Value _gepa_pareto_set_size(Value options);
  static Value _model_call_recorder_impl(Value runtime_options);
  static Value _date_abbreviation_offset_impl(Value units, Value start, Value end, Value zone);
  static Value _stream_markdown_list_impl(Value input);
  static Value _prompt_override_impl(Value runtime_options);
  static Value _gepa_helper_metric_budget(Value options, Value validation_count, Value bootstrap);
  static Value _model_call_begin_impl(Value recorder, Value request);
  static Value _optimization_action_name_matches(Value expected, Value call);
  static Value _date_zone_resolve_impl(Value units, Value start, Value end, Value zone, Value probe);
  static Value _adjust_optimization_score_for_actions(Value score, Value task, Value prediction);
  static Value _stream_js_string_impl(Value value);
  static Value chat_session_record_result(Value gen, Value state, Value call, Value result, Value ok, Value options);
  static Value _environment_tool_error(Value options, Value error);
  static Value _model_call_respond_impl(Value recorder, Value response);
  static Value _date_offset_zone_minutes_impl(Value units, Value start, Value end);
  static Value _stream_js_number_impl(Value value);
  static Value _evidence_decode_values_impl(Value fields, Value values, Value context, Value prefix);
  static Value chat_session_observe_output(Value gen, Value state, Value event);
  static Value _optimization_forward_options(Value options);
  static Value _model_call_settle_impl(Value recorder, Value accepted, Value correction);
  static Value chat_session_apply_boundary_updates(Value request, Value updates, Value level);
  static Value _build_optimization_eval_row(Value task, Value prediction, Value scores, Value scalar, Value trace, Value error);
  static Value _date_zone_offset_seconds_impl(Value zone, Value millis);
  static Value _evidence_context_impl(Value response, Value client);
  static Value _build_optimization_eval_result(Value rows, Value candidate_map, Value phase);
  static Value _date_parts_in_zone_impl(Value zone, Value millis);
  static Value _model_call_settle_retry_impl(Value recorder, Value retry_messages);
  static Value chat_session_create_state(Value model, Value path, Value max_steps);
  static Value _date_zone_offset_millis_impl(Value zone, Value millis);
  static Value _filter_optimization_components(Value components, Value target);
  static Value _model_call_take_impl(Value recorder);
  static Value _date_named_timestamp_impl(Value parts, Value zone);
  static Value chat_session_target_matches(Value target, Value path);
  static Value _stream_field_flag_impl(Value target, Value snake, Value camel);
  static Value chat_session_unresolved(Value state);
  static Value _program_turn_recording_begin(Value base_options, Value options, Value fallback_stage, Value component_prefix);
  static Value _stream_field_type_label_impl(Value field);
  static Value _date_parse_range_impl(Value value, Value kind);
  static Value chat_session_register_call(Value state, Value call, Value execution);
  static Value _build_optimizer_request(Value program_kind, Value components, Value dataset, Value options, Value trace);
  static Value chat_session_result(Value response, Value id);
  static Value _date_range_format_error_impl();
  static Value _prepare_optimizer_run(Value program_kind, Value components, Value dataset, Value options, Value trace, Value evaluator_available);
  static Value _stream_field_title_impl(Value field);
  static Value chat_session_record_response(Value gen, Value state, Value request, Value completion);
  static Value _date_range_endpoints_impl(Value value);
  static Value _stream_required_missing_error_impl(Value field);
  static Value _program_turn_recording_flush(Value recording);
  static Value _stream_url_error_impl(Value field, Value value);
  static Value chat_session_step_limit_error(Value state);
  static Value _normalize_optimizer_engine_response(Value response, Value engine_name, Value engine_version, Value components);
  static Value _gen_reply_contract(Value gen);
  static Value _stream_validate_constraints_impl(Value field, Value value, Value kind);
  static Value _date_range_string_impl(Value value);
  static Value chat_session_final_result(Value state, Value response);
  static Value chat_session_completion(Value response, Value id);
  static Value _parse_sample_outputs(Value gen, Value output_fields, Value response, Value validate_exact_json, Value thought_field, Value thought_prefix, Value text_contract, Value strict_mode, Value parse_state);
  static Value chat_session_has_continuation_work(Value state);
  static Value _date_delimiter_split_impl(Value text);
  static Value chat_session_normalize_call(Value call);
  static Value _build_optimizer_evidence_batch(Value eval_result, Value components);
  static Value chat_session_defer_final_call(Value state, Value call);
  static Value chat_session_complete_call(Value state, Value id, Value result);
  static Value _stream_convert_value_impl(Value field, Value value, Value required);
  static Value chat_session_complete_response(Value state, Value id);
  static Value _date_range_keyword_impl(Value units, Value at, Value end);
  static Value _ace_estimate_token_count(Value text);
  static Value _ace_recompute_playbook_stats(Value playbook);
  static Value _select_sample_index(Value samples, Value options);
  static Value chat_session_has_queued_updates(Value state);
  static Value _date_strip_code_fence_impl(Value value);
  static Value chat_session_native_update(Value state, Value id);
  static Value _forward_impl(Value gen, Value client, Value values, Value options);
  static Value _ace_empty_playbook(Value description, Value now);
  static Value _stream_field_value_impl(Value field, Value text);
  static Value chat_session_native_wait(Value state);
  static Value _date_string_mode_impl();
  static Value _ace_render_playbook(Value playbook);
  static Value _forward_run_impl(Value gen, Value client, Value values, Value options);
  static Value chat_session_native_event(Value state, Value event);
  static Value _date_native_offset_impl(Value units, Value index, Value mode);
  static Value _ace_update_bullet_feedback(Value playbook, Value bullet_id, Value tag, Value now);
  static Value _date_js_trim_impl(Value text);
  static Value _date_trim_bounds_impl(Value units, Value start, Value end);
  static Value _ace_dedupe_playbook(Value playbook);
  static Value _date_skip_space_impl(Value units, Value start, Value end);
  static Value chat_session_boundary_action(Value state);
  static Value _date_space_impl(Value unit);
  static Value _ace_prune_section_for_addition(Value section, Value protected_ids);
  static Value _stream_text_state_impl();
  static Value _date_is_line_terminator_impl(Value unit);
  static Value _stream_text_note_field_impl(Value xstate, Value field, Value init_streamed);
  static Value chat_session_mark_submitted(Value state, Value ids);
  static Value _date_ascii_letter_impl(Value unit);
  static Value chat_session_queue_update(Value state, Value update);
  static Value _stream_text_extract_impl(Value xstate, Value values, Value content, Value fields, Value options);
  static Value _date_ascii_matches_impl(Value units, Value at, Value end, Value word);
  static Value _ace_apply_curator_operations(Value playbook, Value operations, Value options, Value now);
  static Value chat_session_record_unresolved(Value gen, Value state);
  static Value _date_digits_impl(Value units, Value at, Value count, Value end);
  static Value chat_session_close_state(Value state);
  static Value chat_session_transition(Value state, Value event);
  static Value _date_expect_unit_impl(Value units, Value at, Value end, Value expected);
  static Value _date_scan_date_impl(Value units, Value at);
  static Value _date_scan_datetime_impl(Value units, Value start, Value end);
  static Value _stream_text_required_check_impl(Value values, Value fields);
  static Value chat_session_tool_argument_errors(Value schema, Value arguments);
  static Value _ace_is_noop_acknowledgment(Value content);
  static Value _stream_text_missed_fields_impl(Value values, Value content, Value fields);
  static Value chat_session_tool_argument_error(Value name, Value schema, Value arguments);
  static Value _date_offset_zone_matches_impl(Value units, Value start, Value end);
  static Value _set_examples(Value gen, Value examples);
  static Value _set_demos(Value gen, Value demos);
  static Value _render_examples(Value gen);
  static Value _render_demos(Value gen);
  static Value _apply_field_processors(Value gen, Value output);
  static Value _date_offset_minutes_impl(Value units, Value start, Value end);
  static Value _run_assertions(Value gen, Value output);
  static Value _stream_text_final_impl(Value xstate, Value values, Value content, Value fields, Value options);
  static Value _ace_normalize_curator_operations(Value operations);
  static Value _append_assertion_retry_messages(Value messages, Value response, Value error);
  static Value _record_trace(Value gen, Value input, Value output, Value status);
  static Value _should_continue_steps(Value gen, Value calls);
  static Value _parse_output_impl(Value content);
  static Value _date_js_json_impl(Value value);
  static Value _stream_text_extract_values_impl(Value content, Value fields, Value strict_mode);
  static Value _is_flexible_json_field(Value typ);
  static Value _stream_text_yield_delta_impl(Value content, Value field, Value start, Value end, Value xstate, Value held, Value complete);
  static Value _parse_json_string_value(Value value);
  static Value _date_js_json_string_impl(Value text);
  static Value _parse_json_string_for_field(Value field, Value value);
  static Value _ace_locate_bullet_section(Value playbook, Value bullet_id);
  static Value _ace_resolve_curator_operation_targets(Value operations, Value playbook, Value reflection, Value generator_output);
  static Value _stream_text_values_impl(Value fields, Value content, Value values, Value xstate, Value held, Value complete);
  static Value _parse_json_string_fields(Value output_fields, Value values);
  static Value _parse_json_string_for_fields(Value fields_map, Value values);
  static Value _validate_exact_output_keys(Value fields, Value values, Value context);
  static Value _date_js_hex4_impl(Value unit);
  static Value _date_floor_div_impl(Value dividend, Value divisor);
  static Value _tool_spec_impl(Value fn);
  static Value _ace_normalize_reflection_bullet_tags(Value reflection);
  static Value _date_days_from_civil_impl(Value year, Value month, Value day);
  static Value _function_call_mode_impl(Value mode);
  static Value _stream_json_context_impl(Value json_text);
  static Value _response_function_calls_impl(Value response);
  static Value _ace_dequeue_section_candidate(Value section_queues, Value section, Value used_ids, Value playbook);
  static Value _date_civil_from_days_impl(Value days);
  static Value _append_tool_call_messages_impl(Value messages, Value response, Value calls);
  static Value _completion_call_to_chat_impl(Value call);
  static Value _date_make_day_impl(Value year, Value month_index, Value date);
  static Value _stream_json_strip_dangling_key_impl(Value text, Value need_colon, Value lead);
  static Value _tool_result_message_impl(Value call, Value result_text);
  static Value _date_utc_ms_impl(Value parts);
  static Value _tool_error_message_impl(Value call, Value error);
  static Value _append_validation_retry_messages_impl(Value messages, Value response, Value error);
  static Value _date_parts_of_ms_impl(Value millis);
  static Value _parse_text_field_value_impl(Value field, Value text);
  static Value _date_same_day_impl(Value left, Value right);
  static Value _stream_json_complete_literal_impl(Value text, Value word);
  static Value _parse_text_output_fields_impl(Value content, Value fields, Value is_final);
  static Value _date_same_parts_impl(Value left, Value right);
  static Value _stream_json_repair_impl(Value json_text);
  static Value _date_pad_impl(Value value, Value width);
  static Value _date_iso_impl(Value millis);
  static Value _parse_output_fields_impl(Value content, Value fields);
  static Value _optimization_component_tunable(Value component);
  static Value _signature_has_complex_fields(Value signature, Value options);
  static Value _optimization_actor_stage_instruction(Value component);
  static Value _caller_function_call_impl(Value options);
  static Value _function_call_forces_tool_impl(Value choice);
  static Value _function_call_names_output_impl(Value choice);
  static Value _append_structured_output_retry_messages_impl(Value messages, Value response, Value call, Value error, Value stage);
  static Value _stream_json_parse_partial_impl(Value json_text);
  static Value _with_output_thought_impl(Value output, Value field, Value prefix, Value thought);
  static Value _streaming_forward_impl(Value gen, Value client, Value values, Value options, Value sink);
  static Value _stream_json_should_parse_impl(Value state, Value content);
  static Value _streaming_forward_run_impl(Value gen, Value client, Value values, Value options, Value sink);
  static Value _stream_json_validate_impl(Value fields, Value values, Value allow_missing, Value reject_unknown);
  static Value _stream_json_validate_value_impl(Value field, Value value, Value allow_missing);
  static Value _stream_json_validate_nested_impl(Value parent, Value object, Value allow_missing);
  static Value _stream_json_select_fields_impl(Value fields, Value values);
  static Value _stream_json_nested_fields_impl(Value fields_map);
  static Value _stream_json_flexible_impl(Value field);
  static Value _stream_json_string_value_impl(Value field, Value value);
  static Value _stream_json_strings_for_field_impl(Value field, Value value);
  static Value _stream_json_strings_for_fields_impl(Value fields_map, Value values);
  static Value _stream_json_strings_impl(Value fields, Value values, Value partial);
  static Value _stream_state_impl(Value index);
  static Value _stream_merge_value_impl(Value base, Value has_base, Value delta);
  static Value _stream_lists_share_prefix_impl(Value left, Value right);
  static Value _stream_commit_delta_impl(Value committed, Value current, Value delta, Value replayed);
  static Value _stream_run_state_impl(Value sink, Value buffered, Value thought_field);
  static Value _stream_run_new_version_impl(Value run, Value version);
  static Value _stream_yield_impl(Value run, Value version, Value index, Value delta);
  static Value _parse_text_contract_output_impl(Value content, Value output_fields, Value strict_mode);
  static Value _generate_failed_impl(Value error);
  static Value _unable_to_fix_impl(Value error, Value output);
  static Value _stream_marker_incomplete_impl(Value marker);
  static Value _attempt_output_impl(Value response);
  static Value _stream_apply_structured_impl(Value state, Value fields, Value parsed, Value marker, Value held);
  static Value _max_tokens_error_impl(Value response);
  static Value _stream_feedback_text_impl(Value result);
  static Value _strict_mode_option_impl(Value base_options, Value options);
  static Value _feedback_message_impl(Value text);
  static Value _stream_run_processors_impl(Value gen, Value kind, Value state, Value content, Value done);
  static Value _caching_function_option_impl(Value gen, Value options);
  static Value _gen_cache_revision(Value gen);
  static Value _cache_key_impl(Value gen, Value values, Value options);
  static Value _stream_check_assertions_impl(Value gen, Value xstate, Value content, Value done);
  static Value _cache_store_impl(Value cache_fn, Value key, Value output);
  static Value _stream_restart_retry_version_impl(Value ctx);
  static Value _cache_store_streamed_impl(Value cache_fn, Value key, Value output);
  static Value _cache_lookup_impl(Value gen, Value values, Value options, Value ignore_read_errors);
  static Value _stream_retry_covers_values_impl(Value current, Value yielded);
  static Value _cache_lookup_option_impl(Value options);
  static Value _apply_control_updates_impl(Value gen, Value messages, Value runtime_options, Value updates);
  static Value _stream_finish_retry_replay_impl(Value ctx);
  static Value _stream_emit_deltas_impl(Value ctx, Value index, Value deltas);
  static Value _structured_output_render_options_impl(Value selection);
  static Value _completion_function_call_problems(Value response);
  static Value _stream_held_fields_impl(Value gen, Value fields);
  static Value _check_completion_function_calls(Value response, Value options);
  static Value _stream_chunk_content_impl(Value gen, Value config, Value state, Value result);
  static Value _include_optional_render_option_impl(Value render_options, Value options);
  static Value _memory_cleanup_option_impl(Value options);
  static Value _settle_failed_attempts_impl(Value messages, Value failed, Value cleanup);
  static Value _function_result_text_impl(Value result, Value options);
  static Value _stream_finalize_impl(Value gen, Value config, Value ctx, Value state);
  static Value _format_tool_result_impl(Value result, Value options);
  static Value _run_tool_calls_impl(Value gen, Value functions, Value messages, Value calls, Value options);
  static Value _gen_citation_log_metadata(Value entry, Value response);
  static Value _stream_result_impl(Value run, Value options);
  static Value _parse_answer_outputs(Value gen, Value output_fields, Value response, Value validate_exact_json, Value thought_field, Value thought_prefix, Value text_contract, Value strict_mode, Value parse_state);
  static Value _stream_strip_partial_closing_fence_impl(Value text);
  static Value _stream_is_partial_opening_fence_impl(Value text);
  static Value _stream_json_type_error_impl(Value field, Value value, Value detail);
  static Value _stream_json_coerce_scalar_impl(Value field, Value value);
  static Value _stream_json_validate_output_impl(Value fields, Value values);
  static Value _stream_text_expect_required_impl(Value fields);
  static Value _stream_session_state_impl(Value fields, Value thought_field);
  static Value _stream_session_select_impl(Value ctx, Value response_id);
  static Value _stream_session_sync_version_impl(Value ctx);
  static Value _stream_session_merge_impl(Value values, Value delta);
  static Value _stream_session_failure_impl(Value info, Value error);
  static Value _stream_session_partial_impl(Value gen, Value config, Value ctx, Value item);
  static Value _stream_session_versioned_impl(Value ctx, Value delta);
  static Value _stream_session_add_turns_impl(Value messages, Value session);
  static Value _agent_advisory_shortlist(Value catalog, Value local, Value id_key);
  static Value _agent_execution_plan(Value state, Value options);
  static Value _agent_factory(Value signature, Value options);
  static Value _environment_validate_pair_data(Value value, Value ancestors);
  static Value _optimization_component(Value id, Value owner, Value kind, Value current, Value description, Value constraints, Value depends_on, Value preserve, Value format, Value validation);
  static Value _agent_can_skip_distiller(Value state);
  static Value _optimized_artifact(Value optimizer_name, Value optimizer_version, Value component_map, Value metadata);
  static Value _flow_agent_stage_config(Value state, Value stage);
  static Value _agent_advisory_candidate(Value kind, Value id, Value preview, Value hint);
  static Value _agent_skip_distiller_for_run(Value state, Value options);
  static Value _flow_agent_logical_plan(Value state, Value revision);
  static Value _agent_advisory_candidates(Value state, Value local);
  static Value _environment_verify_pair(Value snapshots, Value scenario, Value input, Value reference);
  static Value _agent_begin_stage_report(Value state, Value distiller, Value executor, Value responder, Value options);
  static Value _agent_report_stage_event(Value report, Value stage, Value status);
  static Value _environment_compare_row(Value name, Value runs, Value baseline, Value verify);
  static Value _agent_track_stage_transition(Value state, Value kind, Value payload);
  static Value _agent_advisory_apply(Value ranked, Value limit);
  static Value _agent_stage_usage_since(Value rows, Value stage, Value baseline);
  static Value _agent_finish_stage_report(Value state, Value distiller, Value executor, Value responder, Value status);
  static Value _agent_rank_decision_hints(Value state, Value values, Value options);
  static Value _environment_wilson_interval(Value rate, Value count);
  static Value _agent_stage_error_status(Value error, Value options);
  static Value _agent_reserved_runtime_names();
  static Value _agent_runtime_reserved_names_for_state(Value state);
  static Value _environment_validate_trials(Value trials);
  static Value _agent_runtime_language_tokens(Value language);
  static Value _environment_trial_rows(Value names, Value batches, Value first, Value trial, Value verify);
  static Value _agent_runtime_language_alias_key(Value tokens);
  static Value _agent_runtime_is_javascript_alias(Value alias_key);
  static Value _agent_runtime_code_field_name(Value tokens, Value is_javascript);
  static Value _agent_runtime_code_fence_language(Value tokens, Value alias_key, Value is_javascript);
  static Value _normalize_agent_runtime(Value options);
  static Value _environment_rollup_diagnostics(Value runs);
  static Value _normalize_agent_policy(Value options);
  static Value _resolve_agent_auto_upgrade(Value options);
  static Value _environment_comparison_summary(Value rows, Value split, Value trials, Value verify);
  static Value _agent_discoverable_doc_chars(Value callable_split);
  static Value _agent_has_discover_namespace(Value callable_split);
  static Value _map_optimization_judge_quality_to_score(Value quality);
  static Value _agent_policy_flags(Value options, Value callable_split, Value auto_upgrade);
  static Value _environment_invoke_callable(Value state, Value request, Value options);
  static Value _environment_tool_outcome(Value options, Value result);
  static Value _build_optimization_judge_payload(Value task, Value prediction, Value criteria);
  static Value _agent_policy_action(Value id, Value category, Value kind, Value stages, Value availability, Value effect, Value host_boundary, Value actor_visible);
  static Value _agent_policy_vocabulary_registry();
  static Value _agent_context_policy_registry();
  static Value _build_agent_eval_prediction(Value output, Value action_log, Value usage, Value trace);
  static Value _agent_context_policy_migration_error(Value key);
  static Value _agent_context_budget_profile(Value budget);
  static Value _agent_context_preset_profile(Value preset);
  static Value _agent_context_event_name(Value stable_id);
  static Value _agent_context_event_reason(Value stable_id);
  static Value _agent_policy_registry(Value policy, Value flags);
  static Value _policy_flag_enabled(Value flags, Value condition);
  static Value _select_actor_primitives(Value registry, Value stage);
  static Value _select_protocol_actions(Value registry);
  static Value _select_runtime_globals(Value registry);
  static Value _validate_policy_reserved_names(Value registry, Value name);
  static Value _render_actor_primitive_guidance(Value registry, Value stage);
  static Value _rlm_flag_enabled(Value flags, Value flag);
  static Value _rlm_any_flag_enabled(Value flags, Value flag_names);
  static Value _rlm_entry_enabled(Value entry, Value flags);
  static Value _render_runtime_primitive(Value primitive, Value flags);
  static Value _render_actor_primitives_list(Value stage, Value flags);
  static Value _build_rlm_flags(Value state, Value stage);
  static Value _rlm_context_var_list(Value context_fields);
  static Value _rlm_context_var_summary(Value context_fields);
  static Value _render_agent_inline_functions_list(Value callable_split);
  static Value _render_agent_modules_list(Value callable_split);
  static Value _flow_progress(Value flow, Value options, Value event);
  static Value _render_agent_skills_catalog_list(Value skills_catalog);
  static Value _flow_usage_rows(Value usage);
  static Value _rlm_render_template(Value template_, Value vars, Value context);
  static Value _render_rlm_executor_description(Value state, Value options);
  static Value _flow_publish_report(Value owner, Value run, Value options, Value started, Value status);
  static Value _render_rlm_responder_description(Value state, Value options);
  static Value _flow_notify_run(Value options, Value report);
  static Value _render_rlm_distiller_description(Value state, Value options);
  static Value _record_policy_event(Value state, Value action, Value payload);
  static Value _normalize_policy_action_result(Value action, Value payload);
  static Value _build_agent_actor_prompt_policy(Value state);
  static Value _resolve_agent_context_policy(Value options);
  static Value _resolve_agent_executor_model_policy(Value options);
  static Value _agent_eval_marks(Value state);
  static Value _agent_eval_function_calls(Value traces);
  static Value _select_agent_executor_model(Value policy, Value actor_model_state);
  static Value _agent_eval_run(Value state, Value marks);
  static Value _agent_compute_effective_chat_budget(Value base_budget, Value fixed_overhead_chars);
  static Value _build_agent_run_prediction(Value state, Value marks, Value completion, Value usage, Value trace);
  static Value _agent_action_log_char_count(Value entries);
  static Value _agent_compute_dynamic_runtime_chars(Value entries, Value target_prompt_chars, Value max_runtime_chars);
  static Value _agent_context_pressure(Value mutable_prompt_chars, Value effective_budget_chars, Value checkpoint_active);
  static Value _agent_render_context_pressure(Value pressure);
  static Value _agent_depth_limited_value(Value value, Value depth, Value ancestors);
  static Value _agent_smart_stringify(Value value, Value max_chars);
  static Value _agent_record_context_event(Value state, Value event);
  static Value _agent_entry_turn(Value entry, Value fallback);
  static Value _agent_entry_is_error(Value entry);
  static Value _agent_observation_preview(Value text, Value budget, Value tail_chars);
  static Value _agent_entry_summary(Value entry, Value fallback_turn);
  static Value _agent_entry_callables_text(Value entry);
  static Value _agent_distill_structured_action_output(Value output);
  static Value _agent_entry_is_paused(Value entry);
  static Value _agent_render_paused_action_entry(Value entry, Value output);
  static Value _agent_render_full_action_entry(Value state, Value entry);
  static Value _agent_render_compact_action_entry(Value entry, Value turn, Value reason);
  static Value _agent_fallback_checkpoint_summary(Value entries, Value turns);
  static Value _agent_build_deterministic_tombstone(Value error_entry, Value resolution_entry);
  static Value _agent_verified_retry(Value failed, Value next);
  static Value _agent_apply_context_management(Value state);
  static Value _agent_apply_llm_tombstone_summary(Value state, Value client, Value options);
  static Value _agent_working_code_state(Value entries, Value turns);
  static Value _agent_refresh_checkpoint_state(Value state);
  static Value _agent_build_action_log_parts(Value state, Value hygiene_mode);
  static Value _agent_render_runtime_state_summary(Value state, Value policy);
  static Value _agent_auto_promoted_fields(Value state);
  static Value _agent_prepare_actor_context(Value state);
  static Value _agent_build_action_evidence_summary(Value state);
  static Value _agent_sanitize_action_log_entries(Value entries);
  static Value _agent_context_fixture_result(Value state, Value fixture);
  static Value _normalize_agent_callable(Value raw, Value namespace_);
  static Value _normalize_agent_group(Value raw);
  static Value _normalize_agent_callable_inventory(Value options);
  static Value _split_agent_callable_inventory(Value inventory);
  static Value _render_agent_discovery_catalog(Value split);
  static Value _normalize_agent_string_list(Value value, Value label);
  static Value _normalize_agent_discover_request(Value state, Value request);
  static Value _agent_append_unique_by_field(Value items, Value item, Value field);
  static Value _agent_append_unique_string(Value items, Value item);
  static Value _agent_normalize_skill_entry(Value entry);
  static Value _agent_merge_skill_results(Value existing, Value incoming);
  static Value _agent_normalize_skill_catalog(Value catalog);
  static Value _agent_catalog_skill_search(Value catalog, Value searches);
  static Value _agent_catalog_memory_search(Value catalog, Value searches, Value already_loaded);
  static Value _agent_render_discovered_tool_docs(Value state, Value docs, Value prompt);
  static Value _agent_schema_description_lines(Value schema, Value path, Value depth, Value is_argument, Value requirement);
  static Value _agent_callable_schema_details(Value parameters, Value returns);
  static Value _agent_render_loaded_skills(Value skills);
  static Value _agent_render_loaded_memories(Value memories);
  static Value _agent_discover(Value state, Value request);
  static Value _agent_discover_callable_doc(Value callable);
  static Value _normalize_agent_recall_request(Value state, Value request);
  static Value _agent_merge_memory_results(Value existing, Value incoming);
  static Value _agent_recall(Value state, Value request);
  static Value _agent_append_unique_used_entry(Value items, Value entry);
  static Value _normalize_agent_used_request(Value request, Value default_stage);
  static Value _agent_used(Value state, Value request, Value stage);
  static Value _normalize_agent_guidance_payload(Value value, Value triggered_by);
  static Value _agent_append_guidance(Value state, Value payload);
  static Value _agent_native_callables(Value state, Value features, Value options);
  static Value _agent_callable_implementation(Value state, Value qualified);
  static Value _agent_mark_dispatch(Value state, Value request);
  static Value _agent_invalid_request(Value implementation, Value request);
  static Value _agent_execute_callable(Value state, Value request, Value options);
  static Value _agent_record_callable_result(Value state, Value request, Value result, Value options);
  static Value _normalize_agent_final_payload(Value value);
  static Value _normalize_agent_respond_payload(Value value);
  static Value _normalize_agent_clarification_payload(Value value);
  static Value _agent_optimizer_metadata(Value state);
  static Value _agent_refresh_actor_instruction(Value state);
  static Value _agent_set_instruction(Value state, Value instruction);
  static Value _agent_add_actor_instruction(Value state, Value addendum);
  static Value _agent_get_optimizable_components(Value state, Value child_components);
  static Value _agent_apply_optimized_components(Value state, Value component_map);
  static Value _agent_begin_trace(Value state, Value input);
  static Value _agent_record_trace_event(Value state, Value kind, Value payload);
  static Value _agent_normalize_host_boundary_event(Value boundary, Value request, Value result, Value status);
  static Value _agent_finalize_trace(Value state, Value status, Value output);
  static Value _agent_export_trace(Value state);
  static Value _agent_replay_trace(Value trace, Value fixtures);
  static Value _agent_export_runtime_state(Value state);
  static Value _agent_restore_runtime_state(Value state, Value snapshot);
  static Value _agent_runtime_build_globals(Value state, Value values);
  static Value _agent_runtime_sanitize_bindings(Value state, Value bindings);
  static Value _normalize_agent_runtime_snapshot(Value state, Value snapshot);
  static Value _agent_runtime_append_action_log(Value state, Value entry);
  static Value _normalize_agent_runtime_step_result(Value raw, Value code);
  static Value _agent_runtime_execution_options(Value state, Value options);
  static Value _agent_runtime_lifecycle_event(Value state, Value action, Value details);
  static Value _agent_runtime_create_session(Value state, Value runtime, Value globals, Value options);
  static Value _agent_logged_options(Value options);
  static Value _agent_logged_value(Value value);
  static Value _agent_logged_value_is_data(Value value);
  static Value _agent_clear_lost_workspace(Value state);
  static Value _agent_runtime_execute_step(Value state, Value runtime, Value session, Value code, Value options);
  static Value _agent_runtime_inspect_state(Value state, Value session, Value options);
  static Value _agent_runtime_export_session_state(Value state, Value session, Value options);
  static Value _agent_refresh_after_step(Value state, Value session, Value options, Value step);
  static Value _agent_runtime_refresh_state_summary(Value state, Value session, Value options);
  static Value _agent_runtime_restore_session_state(Value state, Value session, Value snapshot, Value options);
  static Value _agent_runtime_close_session(Value state, Value session);
  static Value _agent_reserved_auto_promotion_fields();
  static Value _agent_value_kind(Value value);
  static Value _agent_take_strings(Value items, Value limit);
  static Value _agent_object_keys_sample(Value value, Value limit);
  static Value _agent_evidence_entry_descriptor(Value key, Value value);
  static Value _agent_build_evidence_descriptor(Value evidence);
  static Value _agent_render_evidence_descriptor(Value descriptor);
  static Value _agent_identifier_tokens(Value text);
  static Value _agent_relevance_tokens(Value text);
  static Value _agent_document_term_frequency(Value fields);
  static Value _agent_rank_documents(Value query, Value docs, Value options);
  static Value _agent_relevance_has_id(Value items, Value field, Value id);
  static Value _agent_rank_relevance_modules(Value state, Value task);
  static Value _agent_rank_relevance_skills(Value state, Value task);
  static Value _agent_rank_relevance_memories(Value state, Value task);
  static Value _agent_render_relevance_hints(Value hints);
  static Value _agent_rank_task_text(Value values, Value executor_request);
  static Value _agent_build_relevance_hints(Value state, Value values, Value executor_request);
  static Value _agent_runtime_test(Value state, Value runtime, Value code, Value values, Value options);
  static Value _split_context_values(Value state, Value values);
  static Value _agent_render_context_metadata(Value state, Value context);
  static Value _build_distiller_inputs(Value state, Value values);
  static Value _build_executor_inputs(Value state, Value values, Value distiller_payload);
  static Value _build_responder_inputs(Value state, Value values, Value executor_payload);
  static Value _agent_render_field_token(Value field);
  static Value _build_responder_signature(Value sig, Value context_fields, Value citations, Value memories);
  static Value _resolve_agent_citations(Value options, Value sig);
  static Value _agent_collect_citation_ids(Value ids, Value node, Value depth);
  static Value _agent_begin_citation_checks(Value state, Value executor_payload);
  static Value _agent_end_citation_checks(Value state);
  static Value _agent_citation_assert(Value state, Value output);
  static Value _agent_finalize_citations(Value state, Value output);
  static Value _agent_playbook_config_seed(Value config);
  static Value _agent_playbook_action_log_text(Value action_log);
  static Value _agent_playbook_truncate(Value text, Value max_chars);
  static Value _agent_playbook_score_text(Value score);
  static Value _agent_playbook_miner_inputs(Value signature, Value records, Value current_playbook);
  static Value _agent_collect_covered_failure_signatures(Value snapshot);
  static Value _agent_build_failure_signals(Value state);
  static Value _normalize_agent_completion_payload(Value output);
  static Value _throw_agent_clarification(Value payload, Value state);
  static Value _merge_agent_chat_log(Value state, Value distiller, Value executor, Value responder);
  static Value _merge_agent_usage(Value state, Value distiller, Value executor, Value responder);
  static Value _agent_conversation_fields(Value state);
  static Value _agent_swap_conversation(Value state, Value replacement);
  static Value _agent_get_state(Value state);
  static Value _agent_set_state(Value state, Value runtime_state);
  static Value _agent_executor_stage_forward(Value state, Value stage, Value client, Value values, Value options);
  static Value _agent_record_native_calls(Value state, Value selected, Value traces, Value options);
  static Value _agent_controlled_stage_forward(Value stage, Value client, Value values, Value options);
  static Value _agent_run_options(Value options);
  static Value _agent_turn_recorder_new(Value turn_options, Value run_options, Value always);
  static Value _agent_reply_contract(Value state, Value stage);
  static Value _agent_reply_contract_for(Value signature, Value options, Value stage);
  static Value _agent_turn_recorder_attach(Value turn_options, Value recorder);
  static Value _agent_turn_records_flush(Value recorder, Value run_options, Value outcome);
  static Value _agent_turn_execution(Value code, Value runtime_step);
  static Value _agent_summarizer_options(Value state, Value run_options);
  static Value _agent_summarizer_record(Value summarizer_options, Value run_options, Value request, Value response);
  static Value _resolve_agent_prompt_layout(Value options);
  static Value _agent_append_prompt_new(Value state);
  static Value _agent_append_field_text(Value value);
  static Value _agent_append_prompt_note_fresh(Value append_state, Value values);
  static Value _agent_append_prompt_observation(Value append_state, Value values);
  static Value _agent_append_result_text(Value state, Value entry);
  static Value _agent_append_prompt_continue(Value state, Value append_state, Value used, Value log_start);
  static Value _agent_stage_identity_options(Value stage_options, Value stage, Value turn, Value run_options);
  static Value _agent_stage_options(Value state, Value stage, Value forward_options);
  static Value _agent_runtime_code_fence_violation(Value code);
  static Value _normalize_agent_runtime_code(Value code);
  static Value _agent_record_runtime_code_fence_violation(Value state, Value code);
  static Value _extract_agent_runtime_code(Value state, Value executor_output);
  static Value _agent_raw_reply_code(Value state, Value stage, Value parsed_code);
  static Value _agent_apply_llm_checkpoint_summary(Value state, Value client, Value options);
  static Value _context_map_sections();
  static Value _context_map_parse_items(Value text);
  static Value _context_map_update_scores(Value scores, Value tags, Value item_ids);
  static Value _context_map_apply_operations(Value text, Value operations);
  static Value _context_map_evict_to_budget(Value text, Value scores, Value max_chars);
  static Value _format_context_map_trajectory(Value state);
  static Value _agent_evolve_context_map(Value state, Value client, Value options);
  static Value _agent_transcribe_one_audio(Value client, Value audio, Value transcribe_opts, Value options);
  static Value _agent_transcribe_audio_inputs(Value state, Value client, Value values, Value options);
  static Value _agent_run_llm_query_one(Value state, Value sub_gen, Value client, Value item, Value options);
  static Value _agent_run_llm_query(Value state, Value sub_gen, Value client, Value params, Value options);
  static Value _agent_forward_impl(Value state, Value distiller, Value executor, Value responder, Value client, Value values, Value options);
  static Value _agent_apply_run_context(Value state, Value configured, Value call, Value modules);
  static Value _agent_append_runtime_modules(Value options, Value additional);
  static Value _agent_register_child(Value options, Value namespace_, Value name, Value program, Value signature);
  static Value _agent_child_options(Value state, Value qualified, Value options);
  static Value _agent_forward(Value state, Value distiller, Value executor, Value responder, Value client, Value values, Value options);
  static Value _agent_runtime_callable_names(Value state);
  static Value _agent_callable_visible(Value state, Value qualified);
  static Value _agent_runtime_invoke_callable(Value state, Value qualified, Value arguments);
  static Value _agent_runtime_invoke_observed(Value state, Value name, Value arguments, Value deadline);
  static Value _agent_dispatch_runtime_requests(Value state, Value requests, Value options);
  static Value _agent_dispatch_runtime_group(Value state, Value requests, Value options, Value results);
  static Value _agent_publish_continuation(Value state, Value session, Value options, Value stage);
  static Value _agent_context_candidate(Value kind, Value id, Value text);
  static Value _agent_context_shortlist(Value task, Value items, Value out);
  static Value _agent_context_candidates(Value state, Value task, Value host_skills, Value host_memories);
  static Value _agent_context_choose(Value service, Value task, Value items, Value options);
  static Value _agent_context_fits(Value budget, Value text);
  static Value _agent_context_matches(Value incoming, Value wanted, Value loaded, Value ids, Value budget);
  static Value _agent_context_apply(Value state, Value chosen, Value event, Value task, Value host_skills, Value host_memories);
  static Value _agent_take_subquery_slot(Value state, Value options);
  static Value _agent_select_context(Value state, Value values, Value options);
  static Value _agent_run_actor_stages(Value state, Value distiller, Value executor, Value client, Value values, Value options);
  static Value _agent_complete_run(Value state, Value distiller, Value executor, Value responder, Value client, Value options, Value output);
  static Value _agent_stream_citation_delta(Value state, Value envelope);
  static Value _agent_finalize_stream_citations(Value state, Value output);
  static Value _agent_controlled_stage_streaming_forward(Value stage, Value state, Value client, Value values, Value options, Value sink);
  static Value _agent_streaming_forward_impl(Value state, Value distiller, Value executor, Value responder, Value client, Value values, Value options, Value sink);
  static Value _agent_streaming_forward(Value state, Value distiller, Value executor, Value responder, Value client, Value values, Value options, Value sink);
  static Value _agent_stage_render_audio(Value out, Value base_options, Value stage_options, Value forward_options);
  static Value _agent_stage_parse_dates(Value out, Value base_options, Value stage_options, Value forward_options);
  static Value _agent_actor_stage_signatures(Value state, Value runtime_enabled, Value contract);
  static Value _agent_resolve_actor_mode(Value options);
  static Value _agent_resolve_run_actor_mode(Value state, Value options);
  static Value _agent_validate_run_runtime(Value state, Value options);
  static Value _agent_runtime_configured(Value state);
  static Value _agent_stage_mode_fields(Value state);
  static Value _agent_runtime_stage_fields(Value state, Value runtime);
  static Value _agent_use_stage_mode(Value state, Value options);
  static Value _agent_rlm_actor_signatures(Value state, Value contract);
  static Value _agent_render_guidance_log(Value entries);
  static Value _agent_rlm_loop_values(Value state, Value out, Value skills_key);
  static Value _agent_rlm_distiller_values(Value state, Value non_ctx, Value context);
  static Value _agent_rlm_executor_values(Value state, Value non_ctx, Value context, Value executor_request, Value distilled_context_summary);
  static Value _agent_mark_stage_action_log_start(Value state);
  static Value _agent_schema_types(Value schema);
  static Value _agent_schema_short_type(Value schema);
  static Value _agent_schema_object_type(Value schema, Value respect_required);
  static Value _agent_render_callable_block(Value callable, Value language, Value is_javascript, Value observation_boundaries, Value discovery);
  static Value _agent_render_actor_functions_list(Value callable_split, Value discovery_mode, Value language, Value is_javascript, Value contract);
  static Value _agent_render_actor_modules_list(Value callable_split);
  static Value _agent_context_input_fields(Value state);
  static Value _agent_prompt_field_type(Value typ);
  static Value _agent_js_value_type(Value value);
  static Value _agent_flat_function_namespace(Value item, Value options);
  static Value _agent_flat_function_own_namespace(Value item);
  static Value _agent_flat_function_namespace_mode(Value options);
  static Value _agent_check_flat_function_namespace(Value mode, Value namespace_);
  static Value _agent_auto_promotion_decision(Value state, Value key, Value value);
  static Value _agent_signature_input_field(Value state, Value name);
  static Value _agent_field_accepts_string_preview(Value field);
  static Value _agent_truncate_preview(Value text, Value keep);
  static Value _agent_utf16_prefix(Value text, Value keep);
  static Value _agent_truncate_responder_values(Value state, Value values);
  static Value _agent_restore_stage_actions(Value state, Value stage);
  static Value _agent_save_stage_actions(Value state, Value stage);
  static Value _context_map_initial_text();
  static Value _context_map_normalize_text(Value text);
  static Value _context_map_section_for_name(Value name);
  static Value _context_map_item_match(Value line);
  static Value _context_map_item_number(Value id);
  static Value _context_map_item_age(Value id);
  static Value _context_map_next_item_number(Value items);
  static Value _context_map_pad_number(Value number);
  static Value _context_map_flush_adds(Value out, Value pending, Value section);
  static Value _context_map_collapse_blank_lines(Value text);
  static Value _context_map_remove_items(Value text, Value item_ids);
  static Value _context_map_normalize_operations(Value input);
  static Value _context_map_summarize_value(Value value, Value depth);
  static Value _context_map_utf16_suffix(Value text, Value keep);
  static Value _context_map_stage_log_text(Value state, Value stage);
  static Value _context_map_distiller_program();
  static Value _context_map_cartographer_program();
  static Value _agent_ordered_completion_payload(Value payload);
  static Value _agent_evidence_value_type(Value value);
  static Value _agent_attach_code_analysis(Value entry, Value raw);
  static Value _agent_stage_action_entries(Value state);
  static Value _agent_runtime_state_provenance(Value state);
  static Value _agent_render_structured_runtime_state(Value state, Value state_summary, Value entries);
  static Value _agent_truncate_to_char_budget(Value text, Value max_chars);
  static Value _agent_check_inputs(Value state, Value values, Value options);
  static Value _agent_clarification_choice(Value choice);
  static Value _agent_structured_clarification(Value payload);
  static Value _agent_truncate_inline(Value text, Value max_chars);
  static Value _agent_stage_step_turn(Value state);
  static Value _agent_is_cut_off_reply_error(Value error);
  static Value _agent_actor_stage_forward(Value state, Value stage_name, Value stage, Value client, Value values, Value options);
  static Value _agent_compose_distiller_description(Value state);
  static Value _agent_refresh_stage_instructions(Value state);
  static Value _agent_stage_instruction_components(Value state);
  static Value _agent_apply_stage_instruction_components(Value state, Value component_map);
  static Value _agent_responder_stage_forward(Value stage, Value client, Value values, Value options);
  static Value _agent_responder_stage_streaming_forward(Value stage, Value state, Value client, Value values, Value options, Value sink);
  static Value _agent_stream_retry_version(Value state, Value envelope);
  static Value _agent_normalize_catalog_skill_entry(Value entry);
  static Value _agent_resolve_responder_memories(Value options, Value policy_flags, Value responder_exclude);
  static Value _agent_responder_memories_value(Value state, Value values);
  static Value _agent_option_truthy(Value value);
  static Value _agent_inspect_runtime_requested(Value options, Value context_config);
  static Value _agent_context_field_names(Value options, Value context_camel);
  static Value _agent_context_field_limit_valid(Value value);
  static Value _agent_context_field_prompt_configs(Value options);
  static Value _agent_inline_context_field_tokens(Value state, Value inputs);
  static Value _agent_estimate_value_size(Value value);
  static Value _agent_context_field_inline_value(Value value, Value config);
  static Value _agent_add_inline_context_values(Value state, Value values, Value context);
  static Value _agent_context_field_prompt_mode(Value state, Value name, Value value, Value mode);
  static Value _flow_check_decision_criteria(Value criteria, Value threshold);
  static Value _flow_execution_agent_owner(Value agent);
  static Value _flow_execution_require(Value valid, Value message);
  static Value _flow_score_status(Value row, Value base, Value field, Value limits);
  static Value _program_descriptor(Value kind, Value id, Value metadata);
  static Value _flow_execution_copy(Value value);
  static Value _flow_execution_operations(Value steps, Value parent);
  static Value _flow_decision_checks(Value primary, Value model, Value evidence, Value criteria, Value path, Value options);
  static Value _program_trace_event(Value program_id, Value kind, Value payload);
  static Value _program_child_component_prefix(Value owner, Value node);
  static Value _flow_select_execution(Value baseline, Value candidates, Value objective, Value constraints);
  static Value _program_prefix_component(Value component, Value owner, Value node);
  static Value _program_slice_component_map(Value component_map, Value prefix);
  static Value _flow_decision_policy(Value flow, Value options);
  static Value _flow_forward_agent_adapter(Value owner, Value agent, Value client, Value values, Value options);
  static Value _flow_public_decision_checks(Value client, Value evidence, Value criteria, Value options);
  static Value _flow_decision_options(Value program, Value state, Value node, Value runtime, Value policy);
  static Value _flow_rerank_insert(Value ranked, Value item, Value probability, Value limit);
  static Value _flow_logical_execution_plan(Value flow, Value revision);
  static Value _flow_rerank_batch(Value client, Value query, Value batch, Value options, Value limit, Value ranked);
  static Value _flow_execution_fresh_agent(Value factory, Value input, Value counter);
  static Value _flow_execution_specialization_limits(Value logical, Value bindings, Value limits);
  static Value _flow_public_rerank(Value client, Value query, Value items, Value options);
  static Value _flow_execution_targets(Value operations);
  static Value _flow_execution_specialist_spec(Value logical, Value bindings, Value limits, Value rewrite);
  static Value _flow_factory(Value options);
  static Value _flow_execution_decision_metadata(Value binding);
  static Value _flow_execution_merge_targets(Value paths, Value added);
  static Value _flow_execution_original();
  static Value _flow_step(Value kind, Value name, Value program, Value options);
  static Value _flow_execution_verification_hash(Value binding);
  static Value _flow_execution_teacher_candidate(Value flow, Value client, Value plan, Value options, Value teacher, Value counter, Value bounds);
  static Value _flow_execution_artifact(Value logical, Value strategy, Value objective, Value constraints, Value guarded, Value verification);
  static Value _flow_execution_number(Value value, Value max, Value name);
  static Value _flow_execution_decision_winner(Value answers, Value names);
  static Value _flow_execution_constraints(Value objective, Value limits, Value targets);
  static Value _flow_execution_verify_output(Value client, Value binding, Value row, Value options, Value verification);
  static Value _flow_execution_validate_paths(Value paths, Value targets);
  static Value _flow_add_step(Value flow, Value step);
  static Value _flow_execution_bind_routes(Value routes, Value services, Value targets, Value paths, Value deciding, Value models);
  static Value _flow_execution_select_decision(Value client, Value binding, Value values, Value options, Value prepared);
  static Value _flow_set_returns(Value flow, Value returns);
  static Value _flow_returns_node(Value flow, Value node);
  static Value _flow_execution_guard_row(Value values, Value output);
  static Value _flow_execution_prepare(Value strategy, Value bindings, Value logical, Value targets, Value limits);
  static Value _flow_public_output_types(Value fields);
  static Value _flow_plan_entry(Value step, Value step_index);
  static Value _flow_plan_can_share_group(Value group, Value candidate);
  static Value _flow_execution_reduction(Value logical, Value bindings, Value limits);
  static Value _flow_execution_path_matches(Value path, Value actual);
  static Value _flow_plan(Value flow);
  static Value _flow_execution_covered(Value report, Value path, Value expected_route);
  static Value _flow_execute_prepared_plan(Value owner, Value client, Value values, Value options, Value prepared, Value required);
  static Value _flow_step_revisions(Value steps);
  static Value _flow_run_execution_plan(Value flow, Value client, Value values, Value options, Value artifact);
  static Value _flow_cache_revision(Value flow);
  static Value _flow_cache_key(Value flow, Value values);
  static Value _flow_policy_record(Value version, Value decide, Value id, Value input);
  static Value _flow_policy_replay(Value version, Value decide, Value records);
  static Value _flow_compare_models(Value flow, Value client, Value options);
  static Value _flow_execution_route(Value router, Value fallback, Value bindings, Value logical, Value targets, Value limits, Value input);
  static Value _flow_compare_candidate(Value flow, Value client, Value options, Value name, Value candidate);
  static Value _flow_execution_candidates(Value logical, Value targets, Value bindings, Value limits, Value max, Value specialist);
  static Value _flow_comparison_exercised(Value report, Value path);
  static Value _flow_p95(Value times);
  static Value _flow_execution_combine(Value first, Value second);
  static Value _flow_execution_partitions(Value train, Value validation, Value teacher);
  static Value _flow_comparison_before(Value left, Value right);
  static Value _flow_contract(Value flow);
  static Value _flow_execution_measure(Value flow, Value client, Value plan, Value options, Value data, Value counter);
  static Value _flow_project_contract(Value flow, Value values, Value side);
  static Value _flow_project_fields(Value fields, Value values, Value side);
  static Value _flow_project_field(Value field, Value value, Value side);
  static Value _flow_execution_summarize(Value observations);
  static Value _flow_bind_fields(Value values, Value bindings);
  static Value _flow_execution_observed(Value strategy, Value row);
  static Value _flow_binding_reads(Value bindings, Value program);
  static Value _flow_optimize_execution(Value flow, Value client, Value options);
  static Value _flow_cache_lookup(Value flow, Value values, Value options);
  static Value _flow_cache_store_impl(Value cache_fn, Value key, Value output);
  static Value _flow_check_abort(Value options, Value location);
  static Value _flow_project_returns(Value state, Value returns);
  static Value _flow_project_output(Value flow, Value state, Value returns);
  static Value _flow_path_present(Value state, Value path);
  static Value _flow_execution_subset(Value rows, Value indices);
  static Value _flow_get_path(Value state, Value path);
  static Value _flow_execution_router_leaf(Value baseline, Value trials, Value indices, Value plan);
  static Value _flow_execution_fit_router(Value baseline, Value trials, Value data, Value plan, Value features, Value min_leaf);
  static Value _flow_merge_usage(Value prev, Value added);
  static Value _flow_node_progress(Value flow, Value prepared, Value status, Value started);
  static Value _flow_execution_validate_leaves(Value plan, Value base, Value measure);
  static Value _flow_record_child_chat_log(Value flow, Value node, Value program);
  static Value _flow_record_child_usage(Value flow, Value node, Value program);
  static Value _flow_execution_rewrite_specs(Value logical, Value bindings, Value limits, Value kind);
  static Value _flow_record_child_traces(Value flow, Value node, Value program);
  static Value _flow_prepare_program_node(Value flow, Value step, Value client, Value state, Value options);
  static Value _flow_execution_synthetic_spec(Value name, Value signature, Value bindings);
  static Value _flow_execution_synthetic_targets(Value specs);
  static Value _flow_execution_synthetic_forward(Value owner, Value client, Value input, Value options, Value specs);
  static Value _flow_execution_adopt_report(Value owner, Value flow);
  static Value _flow_finish_program_node(Value flow, Value prepared, Value result, Value state);
  static Value _flow_execute_program_node(Value flow, Value step, Value client, Value state, Value options);
  static Value _flow_forward_prepared_node(Value flow, Value prepared, Value client, Value state);
  static Value _flow_each_steps(Value step, Value state);
  static Value _flow_execute_each(Value flow, Value step, Value client, Value state, Value options);
  static Value _flow_each_result(Value task, Value out, Value result_key);
  static Value _flow_execute_step(Value flow, Value step, Value plan_step, Value client, Value state, Value options);
  static Value _flow_merge_parallel_results(Value state, Value result);
  static Value _flow_execute_nested_steps(Value flow, Value client, Value steps, Value state, Value options);
  static Value flow_execute_owned_worker(Value flow, Value step, Value plan_step, Value client, Value state, Value options);
  static Value _flow_absorb_worker_report(Value flow, Value report, Value options);
  static Value _flow_execute_steps(Value flow, Value client, Value state, Value options);
  static Value _flow_forward(Value flow, Value client, Value values, Value options);
  static Value _flow_forward_run(Value flow, Value client, Value values, Value options);
  static Value _flow_get_optimizable_components(Value flow);
  static Value _flow_apply_optimized_components(Value flow, Value component_map);
  static Value _flow_snapshot_components(Value flow);
  static Value _flow_restore_components(Value flow, Value snapshot);
  static Value _flow_evaluate_optimization(Value flow, Value client, Value dataset, Value candidate_map, Value options);
  static Value _flow_optimize_with(Value flow, Value dataset, Value options, Value evaluator_available);
  static Value _flow_evaluate_data_predicate(Value predicate, Value state, Value fallback);
  static Value _flow_mermaid_fail(Value message, Value line);
  static Value _flow_mermaid_register_node(Value ast, Value id, Value shape, Value label, Value line);
  static Value _flow_mermaid_parse_node_ref(Value ast, Value text, Value line);
  static Value _flow_mermaid_parse_group(Value ast, Value text, Value line);
  static Value _flow_mermaid_parse(Value text);
  static Value _flow_mermaid_reachable(Value start, Value target, Value edges);
  static Value _flow_mermaid_topological_order(Value document_order, Value edges);
  static Value _flow_mermaid_decision(Value node, Value ast, Value infos);
  static Value _flow_mermaid_guards_compatible(Value nodes, Value guards);
  static Value _flow_mermaid_carry_path(Value id, Value field, Value prior, Value infos, Value forward, Value back);
  static Value _flow_mermaid_execute_step(Value info, Value guard);
  static Value _flow_mermaid_parse_max(Value label, Value fallback);
  static Value _flow_mermaid_compile(Value ast, Value bindings);
  static Value _flow_mermaid_render_ast(Value ast, Value options);
  static Value _flow_mermaid_render_flow(Value flow, Value options);
  static Value _flow_from_mermaid(Value text, Value bindings);
  static Value _flow_to_mermaid(Value flow, Value options);
  static Value _flow_group_step_changes(Value step, Value group_start, Value result_state);
  static Value _flow_merge_group_step(Value current, Value step, Value group_start, Value result_state);
  static Value _flow_step_program_io(Value kind, Value name, Value program, Value options);
  static Value _flow_new_run(Value flow);
  static Value _flow_cache_lookup_impl(Value flow, Value values, Value options);
  static Value ucp_negotiate_profile(Value profile, Value supportedVersions, Value requestedServices);
  static Value ucp_normalize_outcome(Value operation, Value response);
  static Value _mcp_sse_data_frames(Value body);
  static Value _mcp_append_sse_data_frame(Value frames, Value data);
  static Value event_runtime_descriptor(Value routes, Value options);
  static Value event_route_commands(Value event, Value routes, Value identity_scope, Value trust);
  static Value mcp_execution_context_descriptor(Value namespaces, Value inheritance);
  static Value mcp_protocol_constants();
  static Value mcp_modern_request_headers(Value method, Value name, Value protocol_version);
  static Value event_retry_transition(Value invocation_started, Value retry_safety, Value attempt, Value max_attempts);
  static Value mcp_classify_discovery_result(Value result);
  static Value event_resolve_path(Value ingress, Value path, Value continuation);
  static Value event_map_input(Value ingress, Value plan, Value signature_fields, Value continuation);
  static Value mcp_resolve_known_era(Value configured, Value hint, Value cached, Value stored);
  static Value mcp_select_mutual_version(Value error_data, Value client_versions);
  static Value event_normalize_input(Value input, Value signature_fields);
  static Value mcp_build_request_meta(Value existing, Value protocol_version, Value client_capabilities, Value client_info, Value log_level, Value traceparent, Value tracestate);
  static Value event_continuation_match(Value continuations, Value identity_scope, Value kind, Value value, Value now);
  static Value mcp_client_capabilities(Value has_roots, Value has_sampling, Value has_elicitation, Value era, Value tasks_extension);
  static Value event_delivery_due(Value status, Value available_at, Value now);
  static Value mcp_negotiate_extensions(Value client_ext, Value server_ext);
  static Value event_strict_delivery_eligible(Value candidate, Value deliveries);
  static Value mcp_request_name(Value method, Value params);
  static Value event_capacity_transition(Value pending, Value queued_bytes, Value envelope_bytes, Value max_pending, Value max_queued_bytes, Value max_envelope_bytes);
  static Value mcp_header_value_plan(Value value);
  static Value event_debounce_transition(Value now, Value debounce_ms, Value has_queued_predecessor);
  static Value mcp_param_header_bindings(Value input_schema);
  static Value event_normalize_mcp(Value namespace_, Value method, Value params);
  static Value mcp_param_header_values(Value bindings, Value arguments);
  static Value mcp_fold_cache_info(Value pages, Value fetched_at);
  static Value mcp_cache_freshness(Value cache_info, Value now);
  static Value mcp_validate_modern_task(Value task);
  static Value mcp_server_request_plan(Value request, Value roots, Value has_elicitation);
  static Value mcp_task_terminal_outcome(Value task);
  static Value mcp_mrtr_plan_round(Value result, Value era, Value method, Value round, Value max_rounds);
  static Value mcp_mrtr_plan_fulfillment(Value input_requests, Value roots, Value has_elicitation, Value has_sampling);
  static Value mcp_mrtr_next_params(Value base_params, Value input_responses, Value request_state);
  static Value mcp_jsonrpc_request(Value id, Value method, Value params);
  static Value mcp_jsonrpc_notification(Value method, Value params);
  static Value mcp_normalize_error(Value response);
  static Value mcp_resource_subscription_selection(Value resources, Value mode, Value explicit_uris);
  static Value mcp_resource_subscription_plan(Value desired, Value current);
  static Value mcp_resource_subscription_ownership(Value owners, Value owner, Value operation);
  static Value mcp_listen_interests(Value subscribed_uris, Value filters, Value task_ids);
  static Value mcp_notification_subscription_filter(Value message, Value active_subscription_id);
  static Value mcp_oauth_parse_www_authenticate(Value www_authenticate);
  static Value mcp_oauth_discovery_endpoints(Value requested_url, Value issuer, Value resource_metadata_url);
  static Value mcp_oauth_validate_resource_coverage(Value requested_url, Value metadata);
  static Value mcp_oauth_validate_as_metadata(Value metadata, Value expected_issuer, Value require_authorization, Value client_auth_method);
  static Value mcp_oauth_authorization_request_params(Value client_id, Value redirect_uri, Value scopes, Value resource, Value state, Value code_challenge);
  static Value mcp_oauth_grant_body(Value grant_type, Value client_id, Value client_secret, Value client_auth_method, Value resource, Value scopes, Value code, Value redirect_uri, Value code_verifier, Value refresh_token);
  static Value mcp_oauth_parse_token_response(Value response, Value now_ms, Value previous_refresh_token, Value issuer);
  static Value mcp_oauth_plan_ensure_token(Value token, Value now_ms, Value force_refresh, Value grant_type, Value has_on_auth_code);
  static Value mcp_oauth_validate_issuer(Value response, Value expected_issuer, Value require_iss);
  static Value _mcp_tool_authorization_context(Value tools, Value namespace_, Value name, Value arguments);
  static Value _mcp_tool_authorization_result(Value name, Value decision);
  static Value _mcp_inheritance_plan(Value mcp, Value ucp, Value inheritance);
  static Value mcp_websocket_request_ids(Value messages, Value protocol, Value batch);
  static Value mcp_tool_call_outcome(Value result, Value tasks_negotiated);
  // END AXIR CORE EMITTED DECLARATIONS

};

class AxRunControl {
 public:
  struct State;
  AxRunControl();
  void steer(std::string text, std::string target = "root") const;
  void set_thinking_token_budget(std::string level, std::string target = "root") const;
  void abort() const;
  void on_event(std::function<void(Value)> listener) const;
  Value value() const;
 private:
  std::shared_ptr<State> state_;
  void enqueue(Value update) const;
};
AxRunControl run_control();

class AxChatSession {
 public:
  virtual ~AxChatSession() = default;
  virtual Value next(std::chrono::milliseconds timeout) = 0;
  virtual void submit(Value results) = 0;
  virtual std::string update(Value update) = 0;
  virtual void close() = 0;
};

class AIClient {
 public:
  virtual ~AIClient() = default;
  virtual std::function<std::shared_ptr<AIClient>()> owned_worker_factory() { return {}; }
  virtual Value complete(Value request) = 0;
  virtual Value features_for_run(Value model) { return {}; }
  virtual std::shared_ptr<AxChatSession> open_chat_session(Value request, Value options) { return {}; }
  virtual std::shared_ptr<AIClient> pin_chat_run(Value request, Value options) { return {}; }
  virtual Value chat(Value request);
  virtual Value chat(Value request, Value options) {
    (void)options;
    return chat(std::move(request));
  }
  virtual Value chat(Value request, Value options, const AxCancellationToken* cancellation);
  // Default so intrinsic.agent.transcribe can call transcribe through an AIClient* (the agent's
  // scripted client extends the base AIClient). AxAIService and the scripted client override it.
  virtual Value transcribe(Value request, Value options) {
    (void)request;
    (void)options;
    return Value::object();
  }
  // Synthesizes speech for intrinsic.axgen.speak (the AxGen audio output
  // renderer). AxAIService clients speak; a client without speech throws.
  virtual Value speak(Value request, Value options);
};

class AxAIService : public AIClient {
 public:
  using AIClient::chat;
  ~AxAIService() override = default;
  virtual std::string get_id();
  virtual std::string get_name();
  Value chat(Value request) override;
  Value chat(Value request, Value options) override;
  virtual Value chat(Value request, Value options, const AxRuntimeHooks& hooks);
  virtual std::vector<Value> stream(Value request);
  virtual void stream_each(Value request, AxStreamHandler handler);
  virtual void stream_each(Value request, AxStreamHandler handler, const AxCancellationToken* cancellation);
  // Streams with call options (e.g. useExpensiveModel). Services that do not
  // override the options overload stream as stream_each(request, handler).
  virtual std::vector<Value> stream(Value request, Value options);
  virtual void stream_each(Value request, AxStreamHandler handler, Value options);
  virtual Value embed(Value request, Value options);
  virtual Value embed(Value request, Value options, const AxCancellationToken* cancellation);
  virtual Value embed(Value request, Value options, const AxRuntimeHooks& hooks);
  virtual Value embed(Value request) = 0;
  virtual Value transcribe(Value request) = 0;
  Value transcribe(Value request, Value options) override;
  virtual Value transcribe(Value request, Value options, const AxCancellationToken* cancellation);
  virtual Value speak(Value request) = 0;
  virtual Value speak(Value request, Value options);
  virtual Value speak(Value request, Value options, const AxCancellationToken* cancellation);
  virtual Value get_features(Value model = Value());
  virtual void validate_chat_request(Value request) const { (void)request; }
  virtual Value get_model_list();
  virtual Value get_metrics();
  virtual std::function<void(std::string)> get_logger();
  virtual double get_estimated_cost(Value model_usage);
  virtual Value get_options();
  virtual void set_options(Value options);
  virtual Value get_last_used_chat_model();
  virtual Value get_last_used_embed_model();
  virtual Value get_last_used_model_config();
  virtual AxAIService& set_rate_limiter(AxRateLimiter limiter);
  virtual AxAIService& set_tracer(std::shared_ptr<AxTracer> tracer);
  virtual AxAIService& set_meter(std::shared_ptr<AxMeter> meter);
};

class AxBaseAI : public AxAIService {
 public:
  using AxAIService::chat;
  using AxAIService::embed;
  AxBaseAI(std::string name, std::string model, std::string embed_model,
           Value model_config = Value::object(), Value options = Value::object(),
           AxRuntimeHooks hooks = {});
  Value chat(Value request) override;
  Value chat(Value request, Value options) override;
  Value chat(Value request, Value options, const AxRuntimeHooks& hooks) override;
  Value complete(Value request) override;
  Value embed(Value request) override;
  Value embed(Value request, Value options) override;
  Value embed(Value request, Value options, const AxRuntimeHooks& hooks) override;
  Value get_model_list() override;
  Value get_features(Value model = Value()) override;
  std::string get_id() override;
  std::string get_name() override;
  Value get_metrics() override;
  Value get_options() override;
  void set_options(Value options) override;
  Value get_last_used_chat_model() override;
  Value get_last_used_embed_model() override;
  Value get_last_used_model_config() override;
  AxBaseAI& set_rate_limiter(AxRateLimiter limiter) override;
  AxBaseAI& set_tracer(std::shared_ptr<AxTracer> tracer) override;
  AxBaseAI& set_meter(std::shared_ptr<AxMeter> meter) override;

 protected:
  // A key from the client's model list stands for that entry's model and brings
  // the entry's defaults underneath the caller's options. Returns the resolved
  // "request" and "options".
  Value resolve_model_key_request(Value request, Value call_options, bool embed) const;
  std::string name_;
  std::string model_;
  std::string embed_model_;
  Value model_config_;
  Value options_;
  Value last_used_chat_model_;
  Value last_used_embed_model_;
  Value last_used_model_config_;
  Value last_model_usage_;
  std::shared_ptr<const AxRuntimeHooks> runtime_hooks_;
  // Model-catalog key for the expensive-model gate: the client name here, the
  // provider profile for provider clients.
  virtual std::string model_catalog_provider() const { return name_; }
  // Sees a chat or embed call's own options before they merge with the
  // client's; provider clients warn about options this port ignores.
  virtual void check_call_options(const Value& call_options) { (void)call_options; }
  virtual Value do_chat(Value request, Value options) = 0;
  virtual Value do_embed(Value request, Value options) = 0;
};

Value get_supported_ai_models(Value options = Value::object());

using AxBalancerStatsKey = Value;
using AxBalancerRouteStats = Value;
using AxBalancerStatsObservation = Value;
using AxBalancerRoutingEvent = Value;
using AxBalancerCandidateScore = Value;
using AxBalancerFailureReason = std::string;

class AxBalancerStatsStore {
 public:
  virtual ~AxBalancerStatsStore() = default;
  virtual AxBalancerRouteStats get(const AxBalancerStatsKey& key) = 0;
  virtual void observe(const AxBalancerStatsKey& key, const AxBalancerStatsObservation& observation) = 0;
};

AxBalancerRouteStats create_balancer_route_stats();
AxBalancerRouteStats update_balancer_route_stats(AxBalancerRouteStats current, AxBalancerStatsObservation observation);
Value sample_balancer_route_health(AxBalancerRouteStats stats, double deadline_ms);

class AxInMemoryBalancerStatsStore final : public AxBalancerStatsStore {
 public:
  AxBalancerRouteStats get(const AxBalancerStatsKey& key) override;
  void observe(const AxBalancerStatsKey& key, const AxBalancerStatsObservation& observation) override;
 private:
  std::string serialize(const AxBalancerStatsKey& key) const;
  std::map<std::string, AxBalancerRouteStats> stats_;
  std::mutex mutex_;
};

struct AxBalancerAdaptiveStrategy {
  double deadline_ms = 0;
  double bad_outcome_cost = 0;
  Value expected_tokens;
  std::function<double(const AxAIService&, Value)> estimate_cost;
  std::string name_space = "default";
  std::function<std::string(Value)> slice;
  std::function<std::string(const std::shared_ptr<AxAIService>&, size_t)> route_key;
  std::shared_ptr<AxBalancerStatsStore> stats_store;
  std::function<void(AxBalancerRoutingEvent)> on_routing_event;
};

struct AxBalancerOptions {
  bool debug = true;
  int initial_backoff_ms = 1000;
  int max_backoff_ms = 32000;
  int max_retries = 3;
  std::shared_ptr<AxBalancerAdaptiveStrategy> strategy;
};

class AxBalancer : public AxAIService {
 public:
  std::function<std::shared_ptr<AIClient>()> owned_worker_factory() override;
  using AxAIService::chat;
  using AxAIService::embed;
  using AxAIService::speak;
  using AxAIService::stream;
  using AxAIService::stream_each;
  using AxAIService::transcribe;
  AxBalancer();
  void validate_chat_request(Value request) const override;
  explicit AxBalancer(std::vector<std::shared_ptr<AxAIService>> services, Value options = Value::object());
  explicit AxBalancer(std::vector<std::shared_ptr<AxAIService>> services, AxBalancerOptions options);
  std::string get_id() override;
  std::string get_name() override;
  Value get_model_list() override;
  Value get_features(Value model = Value()) override;
  std::shared_ptr<AxChatSession> open_chat_session(Value request,Value options) override;
  std::shared_ptr<AIClient> pin_chat_run(Value request, Value options) override;
  Value chat(Value request) override;
  Value chat(Value request, Value options) override;
  std::vector<Value> stream(Value request) override;
  void stream_each(Value request, AxStreamHandler handler) override;
  void stream_each(Value request, AxStreamHandler handler, Value options) override;
  Value embed(Value request) override;
  Value embed(Value request, Value options) override;
  Value transcribe(Value request) override;
  Value transcribe(Value request, Value options) override;
  Value speak(Value request) override;
  Value speak(Value request, Value options) override;
  Value get_metrics() override;
  std::function<void(std::string)> get_logger() override;
  double get_estimated_cost(Value model_usage) override;
  Value get_options() override;
  void set_options(Value options) override;
  Value get_last_used_chat_model() override;
  Value get_last_used_embed_model() override;
  Value get_last_used_model_config() override;
  Value complete(Value request) override;

 private:
  std::vector<std::shared_ptr<AxAIService>> services_;
  std::shared_ptr<AxAIService> current_service_;
  size_t current_service_index_ = 0;
  struct FailureState { std::mutex mutex; std::map<std::string,int> counts; };
  std::shared_ptr<FailureState> service_failures_ = std::make_shared<FailureState>();
  int failure_count(const std::shared_ptr<AxAIService>& service) const;
  Value policy_ = Value::object();
  int max_retries_ = 3;
  std::shared_ptr<AxBalancerAdaptiveStrategy> adaptive_;
  std::shared_ptr<AxBalancerStatsStore> adaptive_store_;
  std::map<const AxAIService*, std::string> adaptive_route_keys_;
  std::map<const AxAIService*, size_t> adaptive_indices_;
  struct AdaptiveCandidate {
    std::shared_ptr<AxAIService> service;
    size_t order = 0;
    std::string route_key;
    Value stats_key;
    double score = 0;
    double estimated_cost = 0;
    double failure_probability = 0;
    double deadline_miss_probability = 0;
  };
  void validate_models();
  void initialize_adaptive(const std::vector<std::shared_ptr<AxAIService>>& input, std::shared_ptr<AxBalancerAdaptiveStrategy> strategy);
  std::vector<AdaptiveCandidate> rank_adaptive(Value request, Value options);
  void emit_routing_event(Value event) const;
  void observe_adaptive(const AdaptiveCandidate& candidate, Value observation, bool streaming, std::string reason = "", int status = 0);
  double adaptive_cost(const std::shared_ptr<AxAIService>& service, const std::string& route_key, Value request) const;
  bool can_retry_service(const std::shared_ptr<AxAIService>& service) const;
  void handle_failure(const std::shared_ptr<AxAIService>& service);
  void handle_success(const std::shared_ptr<AxAIService>& service);
  bool retryable(const AxError& error) const;
  std::vector<std::shared_ptr<AxAIService>> candidate_services(Value request) const;
  void reset();
};

class MultiServiceRouter : public AxAIService {
 public:
  std::function<std::shared_ptr<AIClient>()> owned_worker_factory() override;
  using AxAIService::chat;
  using AxAIService::embed;
  using AxAIService::speak;
  using AxAIService::stream;
  using AxAIService::stream_each;
  using AxAIService::transcribe;
  MultiServiceRouter();
  explicit MultiServiceRouter(std::vector<std::shared_ptr<AxAIService>> services);
  explicit MultiServiceRouter(Value entries);
  std::string get_id() override;
  std::string get_name() override;
  Value get_model_list() override;
  Value get_features(Value model = Value()) override;
  std::shared_ptr<AxChatSession> open_chat_session(Value request, Value options) override;
  Value chat(Value request) override;
  Value chat(Value request, Value options) override;
  std::vector<Value> stream(Value request) override;
  void stream_each(Value request, AxStreamHandler handler) override;
  void stream_each(Value request, AxStreamHandler handler, Value options) override;
  Value embed(Value request) override;
  Value embed(Value request, Value options) override;
  Value transcribe(Value request) override;
  Value transcribe(Value request, Value options) override;
  Value speak(Value request) override;
  Value speak(Value request, Value options) override;
  Value get_metrics() override;
  std::function<void(std::string)> get_logger() override;
  double get_estimated_cost(Value model_usage) override;
  Value get_options() override;
  void set_options(Value options) override;
  Value get_last_used_chat_model() override;
  Value get_last_used_embed_model() override;
  Value get_last_used_model_config() override;
  Value complete(Value request) override;
  void set_service_entry(std::string key, Value entry);
  void set_service_entry(std::string key, std::shared_ptr<AxAIService> service, std::string description = "", bool is_internal = false);

 private:
  struct Entry {
    std::shared_ptr<AxAIService> service;
    std::string description;
    bool is_internal = false;
    Value model;
    Value embed_model;
  };
  std::map<std::string, Entry> services_;
  std::vector<std::string> service_keys_;
  std::shared_ptr<AxAIService> last_used_service_;
  Value options_ = Value::object();
};

class ProviderRouter : public AIClient {
 public:
  std::function<std::shared_ptr<AIClient>()> owned_worker_factory() override;
  explicit ProviderRouter(Value config);
  using FileToText = std::function<std::string(const std::string&, const std::string&)>;
  ProviderRouter& file_to_text(FileToText extractor);
  ProviderRouter(std::vector<std::shared_ptr<AxAIService>> providers, Value routing = Value::object(), Value processing = Value::object());
  Value complete(Value request) override;
  Value features_for_run(Value model) override;
  std::shared_ptr<AIClient> pin_chat_run(Value request,Value options) override;
  std::shared_ptr<AxChatSession> open_chat_session(Value request,Value options) override;
  Value get_routing_recommendation(Value request);
  Value validate_request(Value request);
  Value get_routing_stats();
  Value get_compatibility_report(Value request);
  Value chat(Value request, Value options = Value::object());
  Value chat(Value request, Value options, const AxCancellationToken* cancellation);
  std::vector<Value> stream(Value request);
  void stream_each(Value request, AxStreamHandler handler);
  void stream_each(Value request, AxStreamHandler handler, const AxCancellationToken* cancellation);
  Value embed(Value request, Value options = Value::object());
  Value embed(Value request, Value options, const AxCancellationToken* cancellation);
  Value transcribe(Value request, Value options = Value::object());
  Value transcribe(Value request, Value options, const AxCancellationToken* cancellation);
  Value speak(Value request, Value options = Value::object());
  Value speak(Value request, Value options, const AxCancellationToken* cancellation);

 private:
  std::vector<std::shared_ptr<AxAIService>> providers_;
  Value routing_;
  Value processing_;
  FileToText file_to_text_;
  Value provider_records(Value model = Value(), Value request = Value()) const;
  std::shared_ptr<AxAIService> service_for_name(Value name) const;
};

class Transport {
 public:
  virtual ~Transport() = default;
  virtual std::function<std::shared_ptr<Transport>()> owned_worker_factory() { return {}; }
  virtual Value call(Value request) = 0;
  virtual Value call(Value request, const AxCancellationToken* cancellation);
  virtual void stream(Value request, AxTransportStreamHandler handler);
  virtual void stream_cancellable(Value request, AxTransportStreamHandler handler, std::shared_ptr<std::atomic<bool>> cancelled);
  virtual void stream(Value request, AxTransportStreamHandler handler, const AxCancellationToken* cancellation);
};

class HttpTransport : public Transport {
 public:
  std::function<std::shared_ptr<Transport>()> owned_worker_factory() override { return [] { return std::make_shared<HttpTransport>(); }; }
  Value call(Value request) override;
  Value call(Value request, const AxCancellationToken* cancellation) override;
  Value call_cancellable(Value request, std::function<bool()> cancelled);
  void stream(Value request, AxTransportStreamHandler handler) override;
  void stream_cancellable(Value request, AxTransportStreamHandler handler, std::shared_ptr<std::atomic<bool>> cancelled) override;
  void stream(Value request, AxTransportStreamHandler handler, const AxCancellationToken* cancellation) override;
 private:
  Value call_impl(Value request, const AxCancellationToken* cancellation, std::function<bool()> cancelled);
  void stream_impl(Value request, AxTransportStreamHandler handler, const AxCancellationToken* cancellation, std::shared_ptr<std::atomic<bool>> cancelled);

};

class AxContextCacheRegistry {
 public:
  virtual ~AxContextCacheRegistry() = default;
  virtual Value get(const std::string& tenant_namespace, const std::string& key) = 0;
  virtual void set(const std::string& tenant_namespace, const std::string& key, Value entry) = 0;
};

// Transport seam for the realtime turn driver: ScriptedRealtimeTransport for
// deterministic offline turns, plus a WebSocket-backed transport (compiled only
// when AXLLM_ENABLE_REALTIME is defined) for live turns.
class RealtimeTransport {
 public:
  virtual ~RealtimeTransport() = default;
  virtual void send(const Value& event) = 0;
  virtual bool recv(Value& out) = 0;
  virtual void close() {}
};

std::shared_ptr<RealtimeTransport> make_web_socket_transport(const std::string& url);

class ScriptedRealtimeTransport : public RealtimeTransport {
 public:
  explicit ScriptedRealtimeTransport(std::vector<Value> inbound);
  void send(const Value& event) override;
  bool recv(Value& out) override;
  void close() override;
  std::vector<Value> sent;

 private:
  std::vector<Value> inbound_;
  std::size_t index_ = 0;
  bool meta_ = false;
  bool ended_ = false;
  std::mutex mutex_;
  std::condition_variable cv_;
};

// A persistent Gemini Live interaction with a single event reader.
class GeminiLiveSession {
 public:
  ~GeminiLiveSession();
  GeminiLiveSession(const GeminiLiveSession&) = delete;
  GeminiLiveSession& operator=(const GeminiLiveSession&) = delete;
  const std::string& model() const;
  const std::string& interaction_id() const;
  std::optional<Value> next_event();
  // Accepts base64 signed little-endian 16 kHz mono PCM.
  void send_audio(const std::string& data);
  // Accepts a base64 JPEG frame, up to one per second.
  void send_video(const std::string& data);
  void send_text(const std::string& text);
  void submit_tool_result(const std::string& call_id, Value result, bool is_error = false);
  // Request graceful completion and return the remaining events.
  std::vector<Value> complete();
  void close();

 private:
  friend class OpenAICompatibleClient;
  GeminiLiveSession(std::string model, std::string id, Value connect,
                    std::shared_ptr<RealtimeTransport> transport, std::chrono::milliseconds timeout, Value options);
  struct State;
  std::unique_ptr<State> state_;
};

class OpenAICompatibleClient : public AxBaseAI {
 public:
  Value create_realtime_session_token(Value config = Value::object());
  std::unique_ptr<GeminiLiveSession> open_realtime_session(
      Value config = Value::object(), std::shared_ptr<RealtimeTransport> transport = nullptr);
  std::function<std::shared_ptr<AIClient>()> owned_worker_factory() override;
  std::shared_ptr<AxChatSession> open_chat_session(Value request, Value options) override;
  OpenAICompatibleClient& shared_transport(std::shared_ptr<Transport> transport);
  using SessionWebSocketFactory = std::function<std::shared_ptr<RealtimeTransport>(const std::string&, Value)>;
  OpenAICompatibleClient& session_web_socket_factory(SessionWebSocketFactory factory);
  using AxBaseAI::chat;
  using AxBaseAI::embed;
  using AxAIService::speak;
  using AxAIService::stream;
  using AxAIService::stream_each;
  using AxAIService::transcribe;
  explicit OpenAICompatibleClient(Value options = Value::object(), Transport* transport = nullptr, AxCredentialProvider credential_provider = {});
  OpenAICompatibleClient(std::string profile, std::string name, Value options, Transport* transport, std::string default_model, std::string default_embed_model, AxCredentialProvider credential_provider = {});
  std::vector<Value> stream(Value request) override;
  void stream_each(Value request, AxStreamHandler handler) override;
  void stream_each(Value request, AxStreamHandler handler, Value options) override;
  Value transcribe(Value request) override;
  Value transcribe(Value request, Value options) override;
  Value speak(Value request) override;
  Value speak(Value request, Value options) override;
  std::vector<Value> realtime(Value events);
  Value realtime_audio_setup(Value request);
  Value realtime_audio_input(Value request);
  Value speak_with_realtime_transport(Value request, Value options, RealtimeTransport* transport);
  Value realtime_chat(Value request, RealtimeTransport* transport = nullptr, AxStreamHandler handler = {});
  Value get_features(Value model = Value()) override;
  void validate_chat_request(Value request) const override;
  double get_estimated_cost(Value model_usage) override;
  OpenAICompatibleClient& context_cache_registry(AxContextCacheRegistry* registry);
  OpenAICompatibleClient& credential_provider(AxCredentialProvider provider);

 protected:
  std::string model_catalog_provider() const override { return profile_; }
  Value do_chat(Value request, Value options) override;
  Value do_embed(Value request, Value options) override;

 private:
  friend class ResponsesChatSession;
  friend class AxAITypesafeClient;
  friend class AxAIOpenAIDecisionsClient;
  friend class AxAIGoogleGeminiDecisionsClient;
  std::string profile_;
  Value descriptor_;
  std::string base_url_;
  std::string api_key_;
  std::string api_version_;
  double timeout_seconds_;
  std::shared_ptr<Transport> owned_transport_;
  SessionWebSocketFactory session_socket_factory_;
  Transport* transport_;
  AxContextCacheRegistry* context_cache_registry_ = nullptr;
  AxCredentialProvider credential_provider_;
  Value context_cache_entries_ = Value::object();
  Value context_cache_chat(Value request, Value options, Value payload, Value model, const std::string& endpoint);
  Value request_json(const std::string& endpoint, Value payload, bool stream);
  Value request_json(const std::string& endpoint, Value payload, bool stream, const std::string& body_key);
  Value request_json(const std::string& endpoint, Value payload, bool stream, const std::string& body_key, bool binary_response);
  Value request_json(const std::string& endpoint, Value payload, bool stream, const std::string& body_key, bool binary_response, const std::string& method);
  // error_options are the call's merged options; their includeRequestBodyInErrors
  // decides whether a provider error keeps the request body.
  Value request_json(const std::string& endpoint, Value payload, bool stream, const std::string& body_key, bool binary_response, const std::string& method, Value error_options);
  // TS apiCall's request-layer retry around request_json.
  Value request_json_retried(const std::string& endpoint, Value payload, const std::string& method, Value error_options, bool stream = false);
  Value request_json_attempt(const std::string& endpoint, Value payload, bool stream, const std::string& body_key, bool binary_response, const std::string& method, Value error_options, std::string* retry_after);
  Value build_request(const std::string& endpoint, Value payload, bool stream, const std::string& body_key, bool binary_response, const std::string& method);
  void check_call_options(const Value& call_options) override;
  std::string operation_method(const std::string& operation) const;
  std::string operation_path(const std::string& operation) const;
  std::string operation_path(const std::string& operation, Value model, Value payload = Value::object()) const;
  Value headers() const;
  Value transport_result(Value result, Value request, Value options);
  std::string transport_content_type(Value result);
  std::vector<Value> iter_sse_json(Value raw);
};

/** Native System One client, separate from AxAIService. Responses preserve native probabilities and scores. */
struct TypesafeNoul { double noul; };
struct TypesafeChoice { std::string choice; std::map<std::string,double> probabilities; double confidence; };
// Fractional, zero-based position in the caller's rubric.
struct TypesafeScore { double score; std::map<std::string,double> probabilities; double confidence; Value legend; };
struct AxBox {
  double top, bottom, left, right;
  Value to_value() const { return Value(Object{{"top",top},{"bottom",bottom},{"left",left},{"right",right}}); }
  static AxBox from_value(Value value);
};
struct TypesafeBox { AxBox box; double confidence; };
struct TypesafeImageAsset {
  std::string format, data_base64;
  Value to_value() const { return Value(Object{{"type","image"},{"format",format},{"data_base64",data_base64}}); }
};
using TypesafeAnswer = std::variant<TypesafeNoul,TypesafeChoice,TypesafeScore,TypesafeBox>;
struct TypesafeUsage { std::uint64_t input_tokens; std::uint64_t output_tokens; };
struct TypesafeResponse {
  std::string model;
  std::map<std::string,TypesafeAnswer> answers;
  TypesafeUsage usage;
  Value to_value() const;
  static TypesafeResponse from_value(Value value);
};
struct TypesafeModelCard {
  std::string name, description, release_date;
  Value to_value() const { return Value(Object{{"name",name},{"description",description},{"release_date",release_date}}); }
};
struct TypesafeQuestion {
  std::string type;
  Value instructions;
  Value criteria;
  Value to_value() const {Value value=Value(Object{{"type",type},{"instructions",instructions}});if(!criteria.is_null())Core::set(value,"criteria",criteria);return value;}
};
struct TypesafeRequest {
  Value state;
  std::map<std::string,TypesafeQuestion> questions;
  std::string model;
  std::map<std::string,TypesafeImageAsset> assets;
  Value to_value() const {Value entries=Value::object();for(const auto& entry:questions)Core::set(entries,entry.first,entry.second.to_value());Value value=Value(Object{{"state",state},{"questions",entries}});if(!model.empty())Core::set(value,"model",model);if(!assets.empty()){Value images=Value::object();for(const auto& item:assets)Core::set(images,item.first,item.second.to_value());Core::set(value,"assets",images);}return value;}
};

class AxAIOpenAIDecisionsClient {
 public:
  explicit AxAIOpenAIDecisionsClient(Value options, Transport* transport = nullptr, AxCredentialProvider credential_provider = {});
  Value create(Value request, Value options = Value::object(), const AxCancellationToken* cancellation = nullptr);
 private:
  Value options_;
  Transport* transport_;
  AxCredentialProvider credential_provider_;
};
AxAIOpenAIDecisionsClient openai_decisions(Value options, Transport* transport = nullptr, AxCredentialProvider credential_provider = {});

class AxAIGoogleGeminiDecisionsClient {
 public:
  explicit AxAIGoogleGeminiDecisionsClient(Value options, Transport* transport = nullptr, AxCredentialProvider credential_provider = {});
  Value create(Value request, Value options = Value::object(), const AxCancellationToken* cancellation = nullptr);
 private:
  Value options_;
  Transport* transport_;
  AxCredentialProvider credential_provider_;
};
AxAIGoogleGeminiDecisionsClient google_gemini_decisions(Value options, Transport* transport = nullptr, AxCredentialProvider credential_provider = {});

class AxAITypesafeClient {
 public:
  explicit AxAITypesafeClient(Value options, Transport* transport = nullptr, AxCredentialProvider credential_provider = {});
  TypesafeResponse system_one(Value request, Value options = Value::object(), const AxCancellationToken* cancellation = nullptr);
  std::vector<TypesafeModelCard> list_models(Value options = Value::object(), const AxCancellationToken* cancellation = nullptr);
  TypesafeResponse system_one(const TypesafeRequest& request, Value options = Value::object(), const AxCancellationToken* cancellation = nullptr) { return system_one(request.to_value(),options,cancellation); }
 private:
  Value call(const std::string& method, const std::string& path, Value payload, Value options, const AxCancellationToken* cancellation);
  Value options_;
  Transport* transport_;
  AxCredentialProvider credential_provider_;
};
AxAITypesafeClient typesafe(Value options, Transport* transport = nullptr, AxCredentialProvider credential_provider = {});

class OpenAIResponsesClient : public OpenAICompatibleClient {
 public:
  explicit OpenAIResponsesClient(Value options = Value::object(), Transport* transport = nullptr);
  OpenAIResponsesClient(std::string profile, Value options, Transport* transport = nullptr);
};

class GoogleGeminiClient : public OpenAICompatibleClient {
 public:
  explicit GoogleGeminiClient(Value options = Value::object(), Transport* transport = nullptr);
  GoogleGeminiClient(std::string profile, Value options, Transport* transport = nullptr);
};

class AnthropicClient : public OpenAICompatibleClient {
 public:
  explicit AnthropicClient(Value options = Value::object(), Transport* transport = nullptr);
  AnthropicClient(std::string profile, Value options, Transport* transport = nullptr);
};

struct AxToolContext {
  std::shared_ptr<std::atomic<bool>> cancelled;
  std::string call_id;
  std::function<bool()> cancellation_requested;
  // What TypeScript gives a tool besides its arguments: the run's sessionId
  // and eventContext when set (else empty and null), and under a run control
  // its executionPath (<the run's path>/<the tool's name>, else empty).
  std::string session_id;
  std::string execution_path;
  Value event_context;
  bool is_cancelled() const {return (cancelled && cancelled->load()) || (cancellation_requested && cancellation_requested());}
  // Sets the extras from a tool_call_extras map.
  void set_extras(const Value& extras);
};
class Tool {
 public:
  Tool& context_handler(std::function<Value(Value,const AxToolContext&)> handler);
  std::string execution_mode = "blocking";
  Tool& execution(const std::string& mode);
  Tool& result_policy(const std::string& policy);
  std::string result_policy_value;
  std::string id;
  std::string name;
  std::string description;
  Value parameters;
  Value args;
  Value returns;
  std::function<Value(Value)> handler;

  Tool(std::string name, std::string description, Value parameters = Value::object(),
       std::function<Value(Value)> handler = nullptr, Value args = Value::array(), Value returns = Value::array());
  Value value() const;
};

class AxMemory {
 public:
  AxMemory();
  AxMemory& add_request(Value messages);
  AxMemory& add_response(Value response);
  AxMemory& update_result(Value response);
  AxMemory& add_function_results(Value results);
  AxMemory& add_processor_output(Value output);
  AxMemory& add_correction(Value response, Value error_message);
  Value history() const;
  Value get_last() const;
  AxMemory& add_tag(const std::string& tag);
  AxMemory& rewind_to_tag(const std::string& tag);
  AxMemory& remove_by_tag(const std::string& tag);
  Value value() const;
  Value& value_ref();

 private:
  Value items_;
};

class AxProgram {
 public:
  virtual ~AxProgram() = default;
  virtual std::function<std::shared_ptr<AxProgram>()> owned_worker_factory() const { return {}; }
  virtual Value forward(AIClient& client, Value values, Value options = Value::object()) = 0;
  virtual Value forward(AIClient& client, Value values, Value options, const AxRuntimeHooks& hooks) = 0;
  virtual Value get_optimizable_components() const { return Value::array(); }
  virtual AxProgram& apply_optimized_components(Value) { return *this; }
  virtual Value get_traces() const { return Value::array(); }
  virtual Value get_chat_log() const { return Value::array(); }
  virtual Value get_usage() const { return Value::object(); }
};

// One update of AxGen::streaming_forward, as TypeScript's streamingForward
// yields it. Merge delta into the sample at index (strings and arrays append,
// other values replace), and start that sample over when version changes: a
// retry, or a step that replaces earlier output, sends it again.
struct AxGenDelta {
  int64_t version = 0;
  int64_t index = 0;
  Value delta;
};

// Handles one AxGenDelta on the thread that called streaming_forward. Return
// true to keep streaming, false to stop the run.
using AxGenDeltaHandler = std::function<bool(const AxGenDelta&)>;

// What a field processor gets besides the value: the output values so far and
// whether the value is final.
struct AxFieldProcessorContext {
  Value values;
  bool done = false;
};

// A field processor. In Feedback mode, and as a streaming field processor, a
// non-empty result goes back to the model as a user message and the forward
// takes another step, whose answer replaces the earlier one; return null to
// send nothing. In Transform mode the result replaces the field value.
using AxFieldProcessor = std::function<Value(const Value& value, const AxFieldProcessorContext& context)>;

// Feedback follows TypeScript's addFieldProcessor. Transform rewrites the
// field value, a port extension (see AxGen::add_field_transform).
enum class AxFieldProcessorMode { Transform, Feedback };

class AxGen : public AxProgram {
 public:
  std::function<std::shared_ptr<AxProgram>()> owned_worker_factory() const override;
  explicit AxGen(Value signature, Value options = Value::object(), AxRuntimeHooks hooks = {});
  // What a reply must carry for this AxGen to accept it: its output fields
  // (each name, title, isOptional), as TypeScript's getReplyContract. Under a
  // JSON or function output contract the reply is an object keyed by name;
  // under the text contract each field is written as "<title>: <value>".
  Value get_reply_contract() const;
  Value forward(AIClient& client, Value values, Value options = Value::object());
  Value forward(AIClient& client, Value values, Value options, const AxCancellationToken* cancellation);
  Value forward(AIClient& client, Value values, Value options, const AxRuntimeHooks& hooks);
  // Runs the forward as TypeScript's streamingForward does: handler gets each
  // AxGenDelta as the model streams, on the calling thread, and the merged
  // output of the picked sample is returned. Retries, steps and tools work as
  // in forward. When handler returns false the run stops (the provider stream
  // is closed and no further request is sent), nothing is thrown, and the
  // result is what was merged so far: the first sample of the current
  // version. An exception from handler stops the run and propagates as is.
  // With a run control in options, a run the handler stops either way ends
  // with an aborted event rather than failed.
  Value streaming_forward(AIClient& client, Value values, Value options, AxGenDeltaHandler handler);
  Value streaming_forward(AIClient& client, Value values, Value options, AxGenDeltaHandler handler, const AxCancellationToken* cancellation);
  AxGen& set_rate_limiter(AxRateLimiter limiter);
  AxGen& set_tracer(std::shared_ptr<AxTracer> tracer);
  AxGen& set_meter(std::shared_ptr<AxMeter> meter);
  AxGen& add_tool(const Tool& tool);
  AxGen& set_examples(Value examples);
  AxGen& set_demos(Value demos);
  AxGen& set_sample_count(int sample_count);
  AxGen& set_result_picker(std::function<int(const Value&)> result_picker);
  // Writes each tool result for the model, as TypeScript's
  // functionResultFormatter option (see AxFunctionResultFormatter). A call's
  // "functionResultFormatter" option (a function_result_formatter() handle
  // value) comes before it. An empty function clears it.
  AxGen& set_function_result_formatter(AxFunctionResultFormatter formatter);
  // TypeScript's cachingFunction option. forward reads fn(key, nullptr) first,
  // before the run's span and metrics, and returns a stored output without a
  // request or telemetry (what the read throws propagates), then stores each
  // output with fn(key, &output), ignoring what the store throws.
  // streaming_forward sends a stored output as one {version 0, index 0}
  // delta, ignores a failed read, and stores a run that yielded output. A
  // call's "caching_function" option (a caching_function() handle value)
  // comes before this function, and the process-wide
  // axllm::set_caching_function() one after it; a run control bypasses the
  // cache. An empty function clears it.
  AxGen& set_caching_function(AxCachingFunction fn);
  AxGen& add_assert(Value assertion);
  AxGen& add_assert(std::function<Value(Value)> assertion);
  AxGen& add_assert(std::function<Value(Value)> assertion, std::string message);
  AxGen& add_streaming_assert(Value assertion);
  AxGen& add_streaming_assert(std::string field, std::string not_contains, std::string message = "");
  // A streaming assertion on a string or code output field: assertion(text so
  // far, done) returns null or true to pass, a message string to fail with it,
  // or false to fail with message (or a default message). As in TypeScript, a
  // failure stops the attempt and retries it with a correction; an exception
  // the assertion throws ends the forward without a retry. Throws AxError
  // when field is not a text output field.
  AxGen& add_streaming_assert(std::string field, std::function<Value(const std::string& text, bool done)> assertion, std::string message = "");
  // Rewrites an output field's final value before the assertions run: op is
  // "uppercase", "lowercase", "trim", "prefix:<text>" or "suffix:<text>".
  // A port extension; streaming_forward holds a transformed field back and
  // sends it once, transformed.
  AxGen& add_field_transform(std::string field, std::string op);
  AxGen& add_field_transform(std::string field, std::function<Value(Value)> transform);
  // Feedback: TypeScript's addFieldProcessor. processor runs on the field's
  // final value, and a non-empty result is sent to the model as a user
  // message for another step, whose answer replaces the earlier one.
  // Transform: the result replaces the field value, as add_field_transform.
  // An exception processor throws ends the forward without a retry. Throws
  // AxError when field is not an output field.
  AxGen& add_field_processor(std::string field, AxFieldProcessor processor, AxFieldProcessorMode mode = AxFieldProcessorMode::Feedback);
  // TypeScript's addStreamingFieldProcessor: processor runs on each streamed
  // chunk of a string or code field with the field's text so far, and a
  // non-empty result goes back to the model as in Feedback mode. Throws
  // AxError when field is not a text output field.
  AxGen& add_streaming_field_processor(std::string field, AxFieldProcessor processor);
  AxGen& on_function_call(std::function<void(Value)> hook);
  AxGen& set_stop_functions(Value names);
  AxGen& set_instruction(Value instruction);
  Value get_instruction() const;
  AxGen& clear_instruction();
  Value get_optimizable_components() const;
  AxGen& apply_optimized_components(Value component_map);
  AxGen& apply_optimization(Value artifact);
  Value evaluate_optimization(AIClient& client, Value dataset, Value candidate_map = Value::object(), Value options = Value::object());
  Value optimize_with(OptimizerEngine& engine, Value dataset, Value options = Value::object());
  Value optimize_with(OptimizerEngine& engine, AIClient& client, Value dataset, Value options = Value::object());
  Value get_traces() const;
  Value get_chat_log() const;
  Value get_function_call_traces() const;
  AxMemory& get_memory();
  Value value() const;
  // Gives the program a cancellation token, as TypeScript's abortSignal in
  // the AxGen constructor: every forward and streaming forward stops once it
  // is cancelled (before its next request). A forward given its own token,
  // or run inside a scope that has one, uses that token instead, as a call's
  // abortSignal replaces the constructor's.
  AxGen& set_cancellation(AxCancellationToken token);

 private:
  friend struct Core;
  std::function<std::shared_ptr<AxProgram>()> flow_fork_factory() const;
  Value state_;
  AxMemory memory_;
  std::shared_ptr<const AxRuntimeHooks> runtime_hooks_;
  // Keeps the caching function the options name registered.
  std::optional<AxCachingFunctionHandle> caching_function_;
  // The program's own cancellation token (set_cancellation).
  std::optional<AxCancellationToken> cancellation_;
  // Keeps the function result formatter the options name registered.
  std::optional<AxFunctionResultFormatterHandle> function_result_formatter_;
  void refresh_prompt_template();
};

class AxFlow : public AxProgram {
  friend class AxAgent;
 public:
  std::function<std::shared_ptr<AxProgram>()> owned_worker_factory() const override;
  explicit AxFlow(Value options = Value::object(), AxRuntimeHooks hooks = {});
  explicit AxFlow(std::string mermaid, Value bindings = Value::object(), AxRuntimeHooks hooks = {});
  AxFlow& execute(std::string name, AxProgram& program, Value options = Value::object());
  AxFlow& execute_fields(std::string name, AxProgram& program, Value fields, Value options = Value::object());
  AxFlow& execute_each(std::string name, AxProgram& program, std::string items, std::string id_field,
                       Value fields, int concurrency = 10, Value options = Value::object());
  AxFlow& returns_node(std::string name);
  Value get_signature() const;
  Value compare_models(AIClient& client, Value options);
  Value get_logical_execution_plan(const std::string& revision) const;
  Value optimize_execution(AIClient& client, Value options);
  Value get_last_run_report() const;
  AxFlow& derive(std::string name, AxProgram& program, Value options = Value::object());
  AxFlow& map(std::string name, std::function<Value(Value)> mapper);
  AxFlow& map(std::string name, std::function<Value(Value)> mapper, Value options);
  AxFlow& branch(std::string name, std::function<Value(Value)> predicate, Value branches, Value options = Value::object());
  AxFlow& while_loop(std::string name, std::function<Value(Value)> condition, Value steps, int max_iterations = 100, Value options = Value::object());
  AxFlow& feedback(std::string name, std::function<Value(Value)> condition, Value steps, int max_iterations = 10, Value options = Value::object());
  AxFlow& node_extended(std::string name, Value base_signature, Value extensions = Value::object(), Value options = Value::object());
  AxFlow& nx(std::string name, Value base_signature, Value extensions = Value::object(), Value options = Value::object());
  AxFlow& parallel(Value steps);
  AxFlow& merge(std::string name, std::function<Value(Value)> combine);
  AxFlow& derive(std::string name, std::string input, std::function<Value(Value)> transform);
  AxFlow& returns(Value spec);
  AxFlow& set_demos(Value demos);
  Value forward(AIClient& client, Value values, Value options = Value::object());
  Value forward(AIClient& client, Value values, Value options, const AxCancellationToken* cancellation);
  Value forward(AIClient& client, Value values, Value options, const AxRuntimeHooks& hooks);
  AxFlow& set_rate_limiter(AxRateLimiter limiter);
  AxFlow& set_tracer(std::shared_ptr<AxTracer> tracer);
  AxFlow& set_meter(std::shared_ptr<AxMeter> meter);
  Value streaming_forward(AIClient& client, Value values, Value options = Value::object());
  Value streaming_forward(AIClient& client, Value values, Value options,
                          const std::function<bool(const AxGenDelta&)>& sink);
  static Value select_execution(Value baseline, Value candidates, const std::string& objective, Value constraints);
  Value get_plan() const;
  Value get_traces() const;
  Value get_chat_log() const;
  Value get_usage() const;
  Value get_optimizable_components() const;
  AxFlow& apply_optimized_components(Value component_map);
  AxFlow& apply_optimization(Value artifact);
  Value evaluate_optimization(AIClient& client, Value dataset, Value candidate_map = Value::object(), Value options = Value::object());
  Value optimize_with(OptimizerEngine& engine, Value dataset, Value options = Value::object());
  Value optimize_with(OptimizerEngine& engine, AIClient& client, Value dataset, Value options = Value::object());
  Value value() const;
  std::string str(Value options = Value::object()) const;
  AxFlow& add_raw_step(Value step);

 private:
  Value state_;
  std::vector<std::shared_ptr<AxGen>> mermaid_programs_;
  std::shared_ptr<std::vector<std::shared_ptr<AxProgram>>> owned_programs_ = std::make_shared<std::vector<std::shared_ptr<AxProgram>>>();
  std::shared_ptr<const AxRuntimeHooks> runtime_hooks_;
  AxFlow& add_step(Value kind, Value name, Value program, Value options);
  Value hydrate_mermaid_steps(Value steps, Value bindings);
};

struct AxFlowPolicy {
  std::string version;
  std::function<Value(Value)> decide;
  Value record(std::string id, Value input) const;
  Value replay(Value records) const;
};

AxFlowPolicy ax_flow_policy(std::string version, std::function<Value(Value)> decide);
Value flow_callback(std::function<Value(Value)> mapper);

class AxCodeSession {
 public:
  virtual ~AxCodeSession() = default;
  virtual Value execute(Value code, Value options = Value::object()) = 0;
  virtual Value inspect(Value options = Value::object()) {
    return Value("[runtime state inspection unavailable: runtime session does not implement inspect_globals()]");
  }
  virtual Value snapshot_globals(Value options = Value::object()) {
    throw AxError("runtime", "AxCodeSession.snapshot_globals() is required to export AxAgent state");
  }
  virtual Value patch_globals(Value snapshot, Value options = Value::object()) {
    throw AxError("runtime", "AxCodeSession.patch_globals() is required to restore AxAgent state");
  }
  virtual Value export_state(Value options = Value::object()) { return snapshot_globals(options); }
  virtual Value restore_state(Value snapshot, Value options = Value::object()) { return patch_globals(snapshot, options); }
  virtual Value close() = 0;
};

class AxCodeRuntime {
 public:
  virtual ~AxCodeRuntime() = default;
  virtual std::string language() const { return "JavaScript"; }
  virtual std::string usage_instructions() const { return ""; }
  virtual bool supports_observation_boundaries() const { return false; }
  virtual AxCodeSession* create_session(Value globals, Value options = Value::object()) = 0;
  // Register a host callable under `name`. Default no-op so runtimes that do
  // not host callables are unaffected; the embedded JS engines override it so
  // the agent wrapper can wire the built-in `llmQuery` primitive.
  virtual void register_host_callable(std::string /*name*/, std::function<Value(Value)> /*callable*/) {}
};

struct RuntimeCapabilities {
  bool inspect = true;
  bool snapshot = true;
  bool patch = true;
  bool abort = false;
  std::string language = "JavaScript";
  std::string usage_instructions = "";
  Value to_value() const;
};

struct RuntimeEnvelope {
  static Value result(Value value);
  static Value error(Value message, Value category = Value("runtime"));
  static Value session_closed(Value message = Value("session closed"));
  static Value timeout(Value message = Value("execution timed out"));
  static Value final_payload(std::initializer_list<Value> args);
  static Value final_payload(Value args);
  static Value ask_clarification(std::initializer_list<Value> args);
  static Value ask_clarification(Value args);
  static Value discover(Value request);
  static Value recall(Value request);
  static Value used(Value request, Value reason = Value(), Value stage = Value());
  static Value status(Value type, Value message = Value(""));
  static Value guide_agent(Value guidance, Value triggered_by = Value());
};

class RuntimeTransport {
 public:
  virtual ~RuntimeTransport() = default;
  virtual Value call(Value message) = 0;
};

class RuntimeProtocolClient : public AxCodeRuntime {
 public:
  explicit RuntimeProtocolClient(RuntimeTransport& transport);
  std::string language() const override { return "JavaScript"; }
  std::string usage_instructions() const override;
  AxCodeSession* create_session(Value globals, Value options = Value::object()) override;
  Value request(Value op, Value session_id = Value(), Value payload = Value::object(), bool throw_on_error = true);
  Value shutdown();

 private:
  RuntimeTransport& transport_;
  int next_id_ = 0;
  std::vector<std::unique_ptr<RuntimeProtocolSession>> sessions_;
};

class RuntimeProtocolSession : public AxCodeSession {
 public:
  RuntimeProtocolSession(RuntimeProtocolClient& client, Value session_id);
  Value execute(Value code, Value options = Value::object()) override;
  Value inspect(Value options = Value::object()) override;
  Value snapshot_globals(Value options = Value::object()) override;
  Value patch_globals(Value snapshot, Value options = Value::object()) override;
  Value close() override;

 private:
  RuntimeProtocolClient& client_;
  Value session_id_;
};

class OptimizerEvaluator {
 public:
  virtual ~OptimizerEvaluator() = default;
  virtual Value evaluate(Value candidate_map, Value options = Value::object()) = 0;
};

class OptimizerEngine {
 public:
  virtual ~OptimizerEngine() = default;
  virtual std::string name() const { return "host"; }
  virtual std::string version() const { return "host"; }
  virtual Value optimize(Value request) = 0;
  virtual Value optimize(Value request, OptimizerEvaluator* evaluator) { return optimize(std::move(request)); }
};

// Reflection calls run with options teacherOptions. When a reflection call's last
// attempt fails, GEPA keeps the current value and reports a gepa_teacher
// notification to options logger (a register_agent_observer() marker).
class AxGEPA : public OptimizerEngine {
 public:
  explicit AxGEPA(AIClient* reflection_client = nullptr, Value options = Value::object());
  std::string name() const override;
  std::string version() const override;
  Value optimize(Value request) override;
  Value optimize(Value request, OptimizerEvaluator* evaluator) override;

  // Internal cache used by optimize() to retain the pre-bootstrap evaluation.
  const Value& baseline_evaluation() const { return baseline_evaluation_; }

 private:
  AIClient* reflection_client_;
  Value options_;
  uint32_t rng_state_;
  Value selector_state_;
  Value baseline_evaluation_;
  double rand();
};

class AxBootstrapFewShot : public OptimizerEngine {
 public:
  explicit AxBootstrapFewShot(Value options = Value::object());
  std::string name() const override;
  std::string version() const override;
  Value optimize(Value request) override;
  Value optimize(Value request, OptimizerEvaluator* evaluator) override;

 private:
  Value options_;
};

// AxACE is the Agentic Context Engineering optimizer (Generator -> Reflector ->
// Curator). Deterministic playbook mutations reuse the Core-owned _ace_* ops;
// the LLM-orchestrated reflect/curate steps are delegated to injected callables
// so the loop is reproducible under conformance with scripted responses.
class AxACE {
 public:
  using AceCallable = std::function<Value(const Value&)>;

  explicit AxACE(Value options = Value::object());
  void set_callables(AceCallable reflector, AceCallable curator, AceCallable generator);
  std::string name() const;
  std::string version() const;
  void reset();
  void configure_auto(const std::string& level);
  void hydrate(const Value& state);
  Value get_playbook() const;
  Value get_artifact() const;
  Value get_config() const;
  Value compile(const std::vector<Value>& examples, const AceCallable& metric_fn, Value options = Value::object());
  Value apply_online_update(Value args);

 private:
  AceCallable reflector_;
  AceCallable curator_;
  AceCallable generator_;
  Value config_;
  Value initial_playbook_;
  // The injected clock (the `now` option); empty for the wall clock.
  std::string now_;
  Value playbook_;
  std::vector<Value> generator_history_;
  std::vector<Value> delta_history_;
  Value last_prediction_;
  bool has_generator_ = false;

  Value empty_playbook() const;
  std::string now() const;
  int int_config(const std::string& key, int fallback) const;
  std::string render_playbook() const;
  Value generator_output(const Value& prediction) const;
  Value run_reflection_rounds(const Value& example, const Value& generator_output, const Value& feedback);
  Value run_reflector(const Value& example, const Value& generator_output, const Value& feedback, const Value& previous_reflection);
  Value run_curator(const Value& example, const Value& reflection);
  std::vector<Value> normalize_and_resolve(const Value& raw_curator, const Value& generator_output, const Value& reflection);
  std::vector<Value> apply_operations(std::vector<Value>& resolved, Value& curator_result);
  void apply_bullet_tags(const Value& reflection);
};

// AxPlaybook is a live, evolving context playbook bound to a program. It mirrors
// the TypeScript AxPlaybook: grow it offline from examples (evolve), keep it
// growing online from live feedback (update), render it into the program context
// (apply_to), and persist/restore it (to_json/load). The evolution engine (ACE)
// is an implementation detail of this surface, just as optimize() hides GEPA.
class AxAgent;
class AxPlaybook {
 public:
  using MetricFn = std::function<Value(const Value&)>;

  AxPlaybook(AxGen& program, AIClient& student, AIClient* teacher = nullptr, Value options = Value::object());
  Value evolve(const std::vector<Value>& examples, const MetricFn& metric_fn, Value options = Value::object());
  Value update(Value args);
  void apply_to(AxGen* program = nullptr);
  std::string render() const;
  Value get_state() const;
  Value to_json() const;
  AxPlaybook& load(Value snapshot);
  void configure_auto(const std::string& level);
  void reset();
  void set_apply_hook(std::function<void(const std::string&)> hook);
  AxPlaybook& bind_agent(AxAgent& agent);
  Value evolve(Value dataset, Value options = Value::object());

 private:
  AxGen* program_;
  AxACE engine_;
  AIClient* student_;
  AIClient* teacher_;
  // options teacherOptions: forward options for the teacher's reflector/curator calls.
  Value teacher_options_ = Value::object();
  bool verbose_;
  std::string base_instruction_;
  bool started_ = false;
  Value last_prediction_;
  std::unique_ptr<AxGen> reflector_program_;
  std::unique_ptr<AxGen> curator_program_;
  std::function<void(const std::string&)> apply_hook_;
  AxAgent* agent_ = nullptr;
  friend class AxAgent;

  // An agent stage rebuild replaced the bound program: run and write into the
  // new one.
  void rebind_program(AxGen& program);
  Value run_generator(const Value& example);
  Value run_reflector(const Value& payload);
  Value run_curator(const Value& payload);
  void bind_callables();
  void inject();
};

namespace detail {
// The SHA-256 digest of input's bytes, for intrinsic.crypto.sha256_hex and the
// MCP PKCE challenge.
std::array<unsigned char, 32> sha256(const std::string& input);
}

namespace detail {
// Optional owned protocol context; core-only programs need no MCP implementation.
class AgentExecutionContext {
 public:
  virtual ~AgentExecutionContext() = default;
  virtual Value agent_modules() = 0;
  virtual std::shared_ptr<AgentExecutionContext> shared_derived(Value inheritance) const = 0;
};
}

namespace detail {
class MCPRunScope {
 public:
  explicit MCPRunScope(std::shared_ptr<AgentExecutionContext> context);
  ~MCPRunScope();
  MCPRunScope(const MCPRunScope&) = delete;
  MCPRunScope& operator=(const MCPRunScope&) = delete;
  static std::shared_ptr<AgentExecutionContext> current();
 private:
  std::shared_ptr<AgentExecutionContext> previous_;
};
}

namespace train { class Environment; }
class AxAgent : public AxProgram {
 public:
  explicit AxAgent(Value signature, Value options = Value::object(), AxRuntimeHooks hooks = {});
  AxFlow execution_flow() &;
  // Cancel the current run, or just the next run when idle.
  void stop();
  AxAgent& set_signature(Value signature);
  Value get_instruction() const;
  AxAgent& set_instruction(Value instruction);
  AxAgent& add_actor_instruction(Value addendum);
  Value forward(AIClient& client, Value values, Value options = Value::object());
  Value forward(AIClient& client, Value values, Value options, const AxCancellationToken* cancellation);
  Value forward(AIClient& client, Value values, Value options, const AxRuntimeHooks& hooks);
  // Runs the agent and streams the responder's output, as TypeScript's
  // streamingForward does. The distiller and the executor (or the
  // direct-respond skip) run first without streaming; then `handler` gets
  // each AxGenDelta of the responder as it streams (see
  // AxGen::streaming_forward), on the calling thread, and this returns the
  // responder's output. With citations surface "hidden" the deltas leave out
  // the citation field, and the citations observer gets the streamed
  // citations after the stream. Returning false from the handler stops the
  // run without an exception and returns what was merged so far; an exception
  // the handler throws stops the run and propagates. With a run control a run
  // the handler stops ends with an "aborted" event. Under a run control the
  // responder streams through the request boundary, as
  // AxGen::streaming_forward does.
  Value streaming_forward(AIClient& client, Value values, Value options, AxGenDeltaHandler handler);
  AxAgent& set_rate_limiter(AxRateLimiter limiter);
  AxAgent& set_tracer(std::shared_ptr<AxTracer> tracer);
  AxAgent& set_meter(std::shared_ptr<AxMeter> meter);
  AxAgent& set_citations_observer(std::function<void(Value)> observer);
  AxAgent& set_playbook_observer(std::function<void(Value)> observer);
  Value test(AxCodeRuntime& runtime, Value code, Value context_values = Value::object(), Value options = Value::object());
  Value execute_actor_step(AxCodeRuntime& runtime, Value code, Value values = Value::object(), Value options = Value::object());
  Value inspect_runtime(Value options = Value::object());
  Value export_session_state(Value options = Value::object());
  Value restore_session_state(Value snapshot, Value options = Value::object());
  Value close_runtime_session();
  Value get_state() const;
  void set_state(Value state);
  Value get_chat_log() const;
  Value get_action_log() const;
  Value get_trace() const;
  Value export_trace() const;
  Value replay_trace(Value trace, Value fixtures = Value::object()) const;
  Value get_usage() const;
  Value get_execution_plan(Value options = Value::object()) const;
  Value get_last_run_report() const;
  Value get_runtime_contract() const;
  Value get_policy() const;
  Value get_policy_registry() const;
  Value get_callable_inventory() const;
  Value get_discovery_catalog() const;
  Value discover(Value request);
  Value recall(Value request);
  Value used(Value id, Value reason = Value(""), Value stage = Value("executor"));
  Value invoke_callable(Value qualified_name, Value args = Value::object(), Value options = Value::object());
  AxAgent& add_tool_module(std::string name, const std::vector<Tool>& tools);
  AxAgent& add_child_agent(std::string namespace_name, std::string name, std::shared_ptr<AxAgent> child);
  Value export_runtime_state() const;
  // What a distiller or executor reply must carry, as data: language,
  // codeFieldName, codeFieldTitle and the stage's outputFields (each name,
  // title, isOptional), as TypeScript's getReplyContract.
  Value get_reply_contract(const std::string& stage = "executor") const;
  // A stage's reply contract from an agent's signature and options, without
  // building the agent or running it: what get_reply_contract(stage) returns
  // on AxAgent(signature, options), as TypeScript's AxAgent.replyContractFor.
  // For a trainer whose agent is built per run.
  static Value reply_contract_for(Value signature, Value options = Value::object(), const std::string& stage = "executor");
  Value restore_runtime_state(Value snapshot);
  Value get_optimizer_metadata() const;
  Value get_optimizable_components() const;
  AxAgent& apply_optimized_components(Value component_map);
  AxAgent& apply_optimization(Value artifact);
  Value evaluate_optimization_task(AIClient& client, Value task, Value options = Value::object());
  Value evaluate_optimization(AIClient& client, Value dataset, Value candidate_map = Value::object(), Value options = Value::object());
  Value optimize_with(OptimizerEngine& engine, Value dataset, Value options = Value::object());
  Value optimize_with(OptimizerEngine& engine, AIClient& client, Value dataset, Value options = Value::object());
  Value optimize(OptimizerEngine& engine, AIClient& client, const train::Environment& environment, Value options = Value::object());
  Value optimize(Value dataset = Value::array(), Value options = Value::object());
  // The playbook's reflector/curator (and the evolve weakness miner) run on
  // `teacher` when given, else on `student`; options teacherOptions go with them.
  AxPlaybook& playbook(AIClient& student, Value options = Value::object(), AIClient* teacher = nullptr);
  AxPlaybook* get_playbook() const;

 private:
  friend class AxExecutionContext;
  struct RunState {
    std::mutex mutex;
    std::shared_ptr<AxCancellationToken> active;
    bool pending = false;
  };
  std::shared_ptr<RunState> run_state_ = std::make_shared<RunState>();
  // Core::program_signature reads the agent's signature from its state.
  friend struct Core;
  std::shared_ptr<detail::AgentExecutionContext> execution_context_;
  std::vector<std::shared_ptr<AxAgent>> child_agents_;
  Value state_;
  std::unique_ptr<AxGen> distiller_;
  std::unique_ptr<AxGen> executor_;
  std::unique_ptr<AxGen> responder_;
  std::unique_ptr<AxGen> llm_query_;
  Value options_;
  Value playbook_config_;
  std::shared_ptr<const AxRuntimeHooks> runtime_hooks_;
  std::unique_ptr<AxPlaybook> playbook_handle_;
  // The stage the playbook targets and whether it writes into that stage's
  // prompt, kept to rebind the playbook when stages are rebuilt.
  std::string playbook_target_ = "actor";
  bool playbook_apply_ = true;
  std::function<void(Value)> citations_observer_;
  std::function<void(Value)> playbook_observer_;
  void refresh_observability() const;
  void attach_configured_playbook();
  AxGen* playbook_stage() const;
  void bind_playbook_stage(AxPlaybook& handle, AxGen* stage);
  void rebind_playbook();
  void set_stage_instruction(AxGen& stage, Value instruction);
  void learn_playbook_failures(Value output);
  std::unique_ptr<AxGen> make_responder(const Value& options);
  Value run(AIClient& client, Value values, Value options, const AxRuntimeHooks& hooks, Value sink, const bool* consumer_stopped);
  // Each run uses the stage set of its mode (see use_stage_mode): "runtime",
  // the RLM stages, or "plain", the runtime-less stages. The members hold the
  // set in use; the other mode's set waits in stage_sets_, and
  // optimized_components_ apply to a set when a run switches to it.
  struct StageSet {
    std::unique_ptr<AxGen> distiller;
    std::unique_ptr<AxGen> executor;
    std::unique_ptr<AxGen> responder;
  };
  std::string stage_mode_ = "plain";
  std::map<std::string, StageSet> stage_sets_;
  Value optimized_components_ = Value::object();
  void reset_stage_sets();
  void use_stage_mode(const Value& options);
};

std::string stringify(const Value& value);
Value parse_json(const std::string& source);
bool equal(const Value& left, const Value& right);
std::string display(const Value& value);
Value object(std::initializer_list<std::pair<std::string, Value>> entries);
Value array(std::initializer_list<Value> entries);
Value s(const std::string& signature);
Value signature(const std::string& source);
std::string to_string(const Value& signature);
AxGen ax(const std::string& signature, Value options = Value::object());
AxGen ax(const std::string& signature, Value options, AxRuntimeHooks hooks);
AxGen ax(const char* signature, Value options = Value::object());
AxGen ax(Value signature, Value options = Value::object());
AxAgent agent(const std::string& signature, Value options = Value::object());
AxAgent agent(const std::string& signature, Value options, AxRuntimeHooks hooks);
AxAgent agent(const char* signature, Value options = Value::object());
AxAgent agent(Value signature, Value options = Value::object());
// Register a native host search callback and return a marker to place in the agent options
// under "onMemoriesSearch"/"onSkillsSearch". The callbacks run host-side when the actor calls
// recall()/discover(); their presence auto-enables the memory/skill subsystems. Callbacks take
// and return Value: memories (searches, alreadyLoaded) -> results, skills (searches) -> results.
Value register_memories_search(std::function<Value(Value, Value)> fn);
Value register_skills_search(std::function<Value(Value)> fn);
// Register a non-fatal AxAgent observer and return a marker usable as any
// onLoadedMemories/onLoadedSkills/onUsedMemories/onUsedSkills option value. The
// marker also works as the AxGEPA options logger, where exceptions propagate.
Value register_agent_observer(std::function<void(Value)> fn);
AxFlow flow(Value options = Value::object());
AxFlow flow(Value options, AxRuntimeHooks hooks);
AxFlow flow(const std::string& mermaid, Value bindings = Value::object());
AxFlow flow(const std::string& mermaid, Value bindings, AxRuntimeHooks hooks);
Value ax_decision_checks(AIClient& client, std::string evidence, Value checks, Value options = Value::object());
Value ax_rerank(AIClient& client, std::string query, Value candidates, Value options = Value::object());

// Search for a saved execution plan using separate search and validation examples.
Value optimize_execution(AxFlow& program, AIClient& client, Value options);
Value optimize_execution(AxAgent& program, AIClient& client, Value options);

Value optimize(AxGen& program, AIClient& student, Value dataset, Value options = Value::object(), AIClient* teacher = nullptr);
Value optimize(AxFlow& program, AIClient& student, Value dataset, Value options = Value::object(), AIClient* teacher = nullptr);
Value optimize(AxAgent& program, AIClient& student, Value dataset, Value options = Value::object(), AIClient* teacher = nullptr);
AxPlaybook playbook(AxGen& program, AIClient& student, Value options = Value::object(), AIClient* teacher = nullptr);
std::shared_ptr<AxAIService> ai(const std::string& provider, Value options = Value::object());
std::shared_ptr<AxAIService> ai(const std::string& provider, Value options, AxRuntimeHooks hooks);
std::shared_ptr<AxAIService> ai(const char* provider, Value options = Value::object());
Value to_json_schema(Value fields, const std::string& title = "Schema", Value options = Value::object());
Value validate_output(Value fields, Value values);
Value strip_internal(Value fields, Value values);
Value render_prompt(Value signature, Value values, Value functions = Value::array(), Value options = Value::object());
Value fold_stream(Value events);

}  // namespace axllm
