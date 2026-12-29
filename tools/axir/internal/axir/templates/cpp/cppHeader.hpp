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
  // AXIR_CORE_CPP_DECLARATIONS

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
