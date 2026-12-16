#include "axllm/train.hpp"

#include <atomic>
#include <algorithm>
#include <cctype>
#include <cerrno>
#include <cmath>
#include <condition_variable>
#include <cstring>
#include <map>
#include <mutex>
#include <set>
#include <stdexcept>
#include <thread>

#ifndef _WIN32
#include <arpa/inet.h>
#include <netdb.h>
#include <netinet/in.h>
#include <poll.h>
#include <pthread.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <unistd.h>
#endif

namespace axllm::train {

namespace {

constexpr std::size_t MAX_BODY = 4u << 20;
using Clock = std::chrono::steady_clock;

// The agent library's registries (code runtimes, sessions, observers) are
// process-wide and not locked, so agents run one at a time: a run holds this
// lock while its agent works and lets go of it while it waits for the trainer.
std::mutex& agent_lock() {
  static std::mutex lock;
  return lock;
}
thread_local std::unique_lock<std::mutex>* agent_hold = nullptr;

// Lets other agents run while this one waits for the trainer, and takes the
// lock back before the agent goes on (or unwinds).
struct AgentPause {
  std::unique_lock<std::mutex>* hold;
  AgentPause() : hold(agent_hold) {
    if (hold != nullptr && hold->owns_lock()) hold->unlock();
  }
  ~AgentPause() {
    if (hold != nullptr && !hold->owns_lock()) hold->lock();
  }
  AgentPause(const AgentPause&) = delete;
  AgentPause& operator=(const AgentPause&) = delete;
};

struct Answer {
  std::string text;
  std::string finish_reason = "stop";
  double prompt_tokens = 0;
  double completion_tokens = 0;
};

struct Episode {
  decltype(StepOptions::run) run;
  Value metadata;
  std::string id;
  Value example;
  AxCancellationToken cancellation;
  std::mutex mutex;
  std::condition_variable changed;
  std::vector<Value> records;
  // How each trainer completion for a stage call ended, in call order.
  std::vector<std::string> finish_reasons;
  // Set by a run function: its score and info.
  bool graded = false;
  double score = 0;
  Value info;
  // A call the agent made that no request has handed out yet.
  bool has_pending = false;
  Value pending;
  // A call handed to the trainer and waiting for its completion.
  bool parked = false;
  bool has_reply = false;
  Answer reply;
  bool busy = true;
  bool closed = false;
  bool done = false;
  Clock::time_point deadline;
  Value prediction;
  bool failed = false;
  std::string run_error;
  std::exception_ptr support_error;
};

// The run whose turn records this thread's agent emits.
thread_local Episode* current_episode = nullptr;

// One observer, registered once, takes every run's turn records: the agent
// emits them on the thread that runs it.
Value turn_record_observer() {
  static Value marker = register_agent_observer([](Value record) {
    Episode* episode = current_episode;
    if (episode == nullptr) return;
    std::lock_guard<std::mutex> lock(episode->mutex);
    episode->records.push_back(std::move(record));
  });
  return marker;
}

// plain copies a value as plain JSON data at the time of the call: the agent
// goes on changing the conversation it built a request from.
Value plain(const Value& value) {
  if (value.is_null()) return Value();
  return parse_json(stringify(value));
}

std::string stage_of(const Value& identity) {
  Value stage = Core::get(identity, "stage");
  return stage.is_string() ? std::get<std::string>(stage.data) : std::string();
}

Value identity_of(const Value& options) {
  Value identity = Core::get(options, "stageIdentity");
  return identity.is_null() ? Core::get(options, "stage_identity") : identity;
}

// messages renders the prompt as sent: an assistant message's finishReason
// is Ax's bookkeeping, which no provider sends to the model.
Value messages(const Value& prompt) {
  Value out = Value::array();
  Value copied = plain(prompt);
  if (!copied.is_array()) return out;
  for (const auto& item : *std::get<std::shared_ptr<Array>>(copied.data)) {
    Value role = Core::get(item, "role");
    if (item.is_object() && role.is_string() && std::get<std::string>(role.data) == "assistant") {
      Object message = *std::get<std::shared_ptr<Object>>(item.data);
      message.erase("finishReason");
      message.erase("finish_reason");
      Core::append(out, Value(std::move(message)));
    } else {
      Core::append(out, item);
    }
  }
  return out;
}

double number(const Value& value) {
  return value.is_number() ? std::get<double>(value.data) : 0;
}

StepResponse failure(int status, const std::string& code, const std::string& message) {
  return StepResponse{status, object({{"error", code}, {"message", message}})};
}

bool is_result_field(const std::string& key) {
  static const std::set<std::string> fields = {"episode_id", "done", "status", "score", "error", "prediction", "turns"};
  return fields.count(key) > 0;
}

StepResponse gone() {
  return failure(410, "episode_gone", "That episode has ended or was reclaimed.");
}

std::string error_text(std::exception_ptr error) {
  try {
    std::rethrow_exception(error);
  } catch (const std::exception& caught) {
    return caught.what();
  } catch (...) {
    return "the agent failed";
  }
}

AxAIServiceAbortedError abandoned() {
  return AxAIServiceAbortedError("the episode was abandoned");
}

// Runs `work` on a detached thread with room for the agent and its code
// runtime: a secondary thread's default stack is small on some systems.
void spawn(std::function<void()> work) {
#ifndef _WIN32
  auto* task = new std::function<void()>(std::move(work));
  pthread_attr_t attributes;
  pthread_attr_init(&attributes);
  pthread_attr_setstacksize(&attributes, 16u << 20);
  pthread_attr_setdetachstate(&attributes, PTHREAD_CREATE_DETACHED);
  pthread_t thread;
  int status = pthread_create(&thread, &attributes, [](void* raw) -> void* {
    std::unique_ptr<std::function<void()>> owned(static_cast<std::function<void()>*>(raw));
    (*owned)();
    return nullptr;
  }, task);
  pthread_attr_destroy(&attributes);
  if (status != 0) {
    delete task;
    throw std::runtime_error("could not start an episode thread");
  }
#else
  std::thread(std::move(work)).detach();
#endif
}

}  // namespace

struct StepServer::Shared : std::enable_shared_from_this<StepServer::Shared> {
  StepOptions options;
  std::set<std::string> stages;
  std::mutex mutex;
  std::map<std::string, std::shared_ptr<Episode>> open;
  std::uint64_t next = 0;
  int active = 0;
  bool closed = false;
  std::condition_variable available;
  std::vector<const Episode*> waiting;
  void release() {
    std::lock_guard<std::mutex> lock(mutex);
    --active;
    available.notify_all();
  }
  Value contracts;
  // Serving: the listening socket, the loops and their stop signal.
  std::mutex serving_mutex;
  std::condition_variable serving_changed;
  bool serving = false;
  bool stopping = false;
  int listener = -1;
  std::thread accept_loop;
  std::thread reaper;

  StepResponse handle(const std::string& method, std::string path, const std::string& body);
  StepResponse info();
  StepResponse examples();
  std::string route_of(const std::string& stage) const;
  StepResponse reset(const Value& request);
  StepResponse step(const Value& request);
  StepResponse abandon(const std::string& id);
  int reap();
  void close();
  std::shared_ptr<Episode> lookup(const std::string& id);
  void finish(const std::shared_ptr<Episode>& episode);
  StepResponse advance(const std::shared_ptr<Episode>& episode);
  StepResponse completed(const std::shared_ptr<Episode>& episode);
  void play(std::shared_ptr<Episode> episode, std::string run_id);
};

namespace {

// StepClient is the model the agent sees: support for the stages nobody
// trains, the trainer for the rest.
class StepClient : public AxBaseAI {
 public:
  StepClient(std::shared_ptr<StepServer::Shared> shared, std::shared_ptr<Episode> episode)
      : AxBaseAI("ax-step", "ax-step", "ax-step"), shared_(std::move(shared)), episode_(std::move(episode)) {}

  // The prompts are rendered for no native functions and no streaming, as in
  // the other Ax step servers.
  Value get_features(Value) override {
    if (!shared_->options.features.is_null()) return shared_->options.features;
    return object({{"functions", false}, {"streaming", false}});
  }
  Value embed(Value) override { throw AxError("runtime", "a step-driven agent does not embed"); }
  Value transcribe(Value) override { throw AxError("runtime", "a step-driven agent does not transcribe"); }
  Value speak(Value) override { throw AxError("runtime", "a step-driven agent does not speak"); }

 protected:
  Value do_chat(Value request, Value options) override {
    Value identity = identity_of(options);
    std::string stage = stage_of(identity);
    if (shared_->route_of(stage) == "support" && shared_->options.support) {
      try {
        return shared_->options.support->chat(request, options);
      } catch (...) {
        std::lock_guard<std::mutex> lock(episode_->mutex);
        episode_->support_error = std::current_exception();
        throw;
      }
    }
    Value observation = Value::object();
    Core::set(observation, "identity", identity.is_null() ? Value::object() : plain(identity));
    Value prompt = Core::get(request, "chat_prompt");
    Core::set(observation, "messages", messages(prompt.is_null() ? Core::get(request, "chatPrompt") : prompt));
    Core::set(observation, "functions", plain(Core::get(request, "functions")));
    Value format = Core::get(request, "response_format");
    Core::set(observation, "response_format", plain(format.is_null() ? Core::get(request, "responseFormat") : format));
    Answer answer;
    {
      AgentPause pause;
      std::unique_lock<std::mutex> lock(episode_->mutex);
      if (episode_->closed) throw abandoned();
      episode_->pending = observation;
      episode_->has_pending = true;
      episode_->changed.notify_all();
      episode_->changed.wait(lock, [&] { return episode_->closed || episode_->has_reply; });
      if (episode_->closed) throw abandoned();
      answer = episode_->reply;
      episode_->has_reply = false;
      if (!stage.empty()) episode_->finish_reasons.push_back(answer.finish_reason);
    }
    Value result = object({{"index", 0}, {"content", answer.text}, {"finish_reason", answer.finish_reason}});
    Value tokens = object({
      {"promptTokens", answer.prompt_tokens},
      {"completionTokens", answer.completion_tokens},
      {"totalTokens", answer.prompt_tokens + answer.completion_tokens},
    });
    return object({
      {"results", array({result})},
      {"model_usage", object({{"ai", "ax-step"}, {"model", "ax-step"}, {"tokens", tokens}})},
    });
  }
  Value do_embed(Value, Value) override { throw AxError("runtime", "a step-driven agent does not embed"); }

 private:
  std::shared_ptr<StepServer::Shared> shared_;
  std::shared_ptr<Episode> episode_;
};

// The names of the input fields of an agent's signature.
std::vector<std::string> input_names(AxAgent& agent) {
  std::vector<std::string> names;
  Value text = Core::program_signature(Core::agent_stage_ref(agent));
  if (text.is_null()) return names;
  Value fields = Core::_signature_input_fields(Core::parse_signature(text));
  if (!fields.is_array()) return names;
  for (const auto& field : *std::get<std::shared_ptr<Array>>(fields.data)) {
    Value name = Core::get(field, "name");
    if (name.is_string()) names.push_back(std::get<std::string>(name.data));
  }
  return names;
}

}  // namespace

StepResponse StepServer::Shared::handle(const std::string& method, std::string path, const std::string& body) {
  auto query = path.find('?');
  if (query != std::string::npos) path = path.substr(0, query);
  if (method == "GET" && path == "/step/info") return info();
  if (method == "GET" && path == "/step/examples") return examples();
  if (method == "POST" && (path == "/step/reset" || path == "/step")) {
    Value request;
    if (body.size() <= MAX_BODY) {
      try {
        request = parse_json(body);
      } catch (...) {
        request = Value();
      }
    }
    if (!request.is_object()) return failure(400, "invalid_body", "the body must be a JSON object");
    return path == "/step/reset" ? reset(request) : step(request);
  }
  const std::string prefix = "/step/";
  if (method == "DELETE" && path.rfind(prefix, 0) == 0) {
    std::string id = path.substr(prefix.size());
    if (!id.empty() && id.find('/') == std::string::npos) return abandon(id);
  }
  return failure(404, "not_found", path);
}

StepResponse StepServer::Shared::examples() {
  if (!options.examples) return failure(404, "not_found", "this server offers no examples");
  try {
    Value examples = options.examples();
    return StepResponse{200, object({{"examples", examples.is_array() ? plain(examples) : Value::array()}})};
  } catch (...) {
    return failure(500, "episode_failed", "episode could not be graded");
  }
}

// route_of says who answers a model call from stage ("" for a helper call).
std::string StepServer::Shared::route_of(const std::string& stage) const {
  if (stages.count(stage) > 0) return "policy";
  auto found = options.routes.find(stage.empty() ? "helper" : stage);
  if (found != options.routes.end()) return found->second;
  return options.support ? "support" : "policy";
}

StepResponse StepServer::Shared::info() {
  Value cached;
  {
    std::lock_guard<std::mutex> lock(mutex);
    cached = contracts;
  }
  if (cached.is_null()) {
    try {
      std::lock_guard<std::mutex> hold(agent_lock());
      AxAgent agent = options.program();
      cached = object({{"executor", plain(agent.get_reply_contract("executor"))}, {"distiller", plain(agent.get_reply_contract("distiller"))}});
    } catch (...) {
      return failure(500, "episode_failed", "episode could not be graded");
    }
    std::lock_guard<std::mutex> lock(mutex);
    contracts = cached;
  }
  Value candidates = Value::array();
  for (const auto& item : options.candidates) Core::append(candidates,Value(item.first));
  Value stage_list = Value::array();
  for (const auto& stage : options.stages) Core::append(stage_list, Value(stage));
  return StepResponse{200, object({
    {"protocol", PROTOCOL},
    {"revision", REVISION},
    {"stages", stage_list},
    {"capacity", std::max(options.capacity,options.physical_capacity)},
    {"support",static_cast<bool>(options.support)},
    {"features",options.features.is_null()?object({{"functions",false},{"streaming",false}}):options.features},
    {"metadata",options.metadata},
    {"candidates",candidates},
    {"reply_contracts", cached},
  })};
}

StepResponse StepServer::Shared::reset(const Value& request) {
  Value example = Core::get(request, "example");
  if (!example.is_object()) return failure(400, "invalid_body", "reset takes {\"example\": {...}}");
  auto episode = std::make_shared<Episode>();
  episode->run=options.run;
  if (Core::truthy(Core::map_contains(request,Value("candidate")))) {
    auto key=Core::get(request,"candidate");
    if (!key.is_string() || !options.candidates.count(std::get<std::string>(key.data)))
      return failure(400,"invalid_candidate","unknown candidate");
    episode->run=options.candidates.at(std::get<std::string>(key.data));
  }
  if (options.prepare) {
    try {
      auto prepared=options.prepare(example);
      example=prepared.first;
      episode->metadata=prepared.second;
      if (!example.is_object() || !episode->metadata.is_object()) throw std::invalid_argument("invalid example");
    } catch (...) { return failure(400,"invalid_example","example rejected"); }
  }
  {
    std::unique_lock<std::mutex> lock(mutex);
    if (!closed && options.capacity>0 && (active>=options.capacity || !waiting.empty())) {
      if (waiting.size()>=options.queue_size) return failure(503,"no_capacity","queue full");
      waiting.push_back(episode.get());
      bool ok=available.wait_for(lock,options.queue_timeout,[&]{
        return closed || (waiting.front()==episode.get() && active<options.capacity);
      });
      waiting.erase(std::find(waiting.begin(),waiting.end(),episode.get()));
      available.notify_all();
      if (!ok) return failure(503,"no_capacity","queue timed out");
    }
    if (closed) return failure(503,"server_closed","server shutting down");
    ++active;
    episode->id = "step-" + std::to_string(++next);
    episode->example = plain(example);
    episode->deadline = Clock::now() + options.timeout;
    open[episode->id] = episode;
  }
  Value run_id = Core::get(request, "run_id");
  std::string run = run_id.is_string() ? std::get<std::string>(run_id.data) : std::string();
  auto self = shared_from_this();
  try {
    spawn([self, episode, run] { self->play(episode, run); });
  } catch (...) {
    release();
    finish(episode);
    return failure(500, "episode_failed", "episode could not be graded");
  }
  StepResponse response = advance(episode);
  std::lock_guard<std::mutex> lock(episode->mutex);
  episode->busy = false;
  return response;
}

StepResponse StepServer::Shared::step(const Value& request) {
  Value id = Core::get(request, "episode_id");
  Value completion = Core::get(request, "completion");
  if (!completion.is_string()) return failure(400, "invalid_body", "step takes {\"episode_id\", \"completion\"}");
  Value reason = Core::get(request, "finish_reason");
  std::string finish_reason = "stop";
  if (!reason.is_null()) {
    if (!reason.is_string() || (std::get<std::string>(reason.data) != "stop" && std::get<std::string>(reason.data) != "length")) {
      return failure(400, "invalid_body", "finish_reason is \"stop\" or \"length\"");
    }
    finish_reason = std::get<std::string>(reason.data);
  }
  auto episode = lookup(id.is_string() ? std::get<std::string>(id.data) : std::string());
  if (!episode) return gone();
  {
    std::lock_guard<std::mutex> lock(episode->mutex);
    if (episode->closed) return gone();
    if (episode->busy || !episode->parked) return failure(409, "nothing_awaiting", "This episode is not waiting for a completion.");
    episode->busy = true;
    episode->parked = false;
    episode->reply = Answer{std::get<std::string>(completion.data), finish_reason, number(Core::get(request, "prompt_tokens")), number(Core::get(request, "completion_tokens"))};
    episode->has_reply = true;
    episode->changed.notify_all();
  }
  StepResponse response = advance(episode);
  std::lock_guard<std::mutex> lock(episode->mutex);
  episode->busy = false;
  return response;
}

StepResponse StepServer::Shared::abandon(const std::string& id) {
  auto episode = lookup(id);
  if (!episode) return gone();
  finish(episode);
  return StepResponse{200, object({{"episode_id", id}, {"done", true}, {"status", "abandoned"}})};
}

int StepServer::Shared::reap() {
  auto now = Clock::now();
  std::vector<std::shared_ptr<Episode>> stale;
  {
    std::lock_guard<std::mutex> lock(mutex);
    for (const auto& entry : open) {
      std::lock_guard<std::mutex> episode_lock(entry.second->mutex);
      if (entry.second->deadline < now && !entry.second->busy) stale.push_back(entry.second);
    }
  }
  for (const auto& episode : stale) finish(episode);
  return static_cast<int>(stale.size());
}

void StepServer::Shared::close() {
  std::vector<std::shared_ptr<Episode>> episodes;
  {
    std::lock_guard<std::mutex> lock(mutex);
    closed=true;available.notify_all();
    for (const auto& entry : open) episodes.push_back(entry.second);
  }
  for (const auto& episode : episodes) finish(episode);
}

std::shared_ptr<Episode> StepServer::Shared::lookup(const std::string& id) {
  std::lock_guard<std::mutex> lock(mutex);
  auto found = open.find(id);
  return found == open.end() ? nullptr : found->second;
}

// finish ends an episode once: it wakes a parked call and cancels the run.
// It does not wait for the run to stop: an agent stuck in a tool keeps its
// thread until that returns, but no request, reap or close waits on it.
void StepServer::Shared::finish(const std::shared_ptr<Episode>& episode) {
  {
    std::lock_guard<std::mutex> lock(mutex);
    open.erase(episode->id);
  }
  {
    std::lock_guard<std::mutex> lock(episode->mutex);
    if (episode->closed) return;
    episode->closed = true;
    episode->parked = false;
    episode->changed.notify_all();
  }
  episode->cancellation.cancel("the episode was abandoned");
}

// advance waits for the agent's next call or the end of the run.
StepResponse StepServer::Shared::advance(const std::shared_ptr<Episode>& episode) {
  auto until = Clock::now() + options.timeout;
  {
    std::unique_lock<std::mutex> lock(episode->mutex);
    while (true) {
      // Abandoned (DELETE, reap or close) while this request was in flight.
      if (episode->closed) return gone();
      if (episode->has_pending) {
        Value observation = episode->pending;
        if (!episode->metadata.is_null()) Core::set(observation,"metadata",episode->metadata);
        episode->pending = Value();
        episode->has_pending = false;
        episode->parked = true;
        episode->deadline = Clock::now() + options.timeout;
        return StepResponse{200, object({{"episode_id", episode->id}, {"done", false}, {"observation", observation}})};
      }
      if (episode->done) break;
      if (episode->changed.wait_until(lock, until) == std::cv_status::timeout &&
          !episode->closed && !episode->has_pending && !episode->done) {
        lock.unlock();
        finish(episode);
        return failure(504, "episode_timeout", "The agent neither asked for a completion nor finished in time.");
      }
    }
  }
  return completed(episode);
}

StepResponse StepServer::Shared::completed(const std::shared_ptr<Episode>& episode) {
  Value prediction;
  bool failed = false;
  std::string run_error;
  std::exception_ptr support_error;
  std::vector<Value> records;
  std::vector<std::string> finish_reasons;
  bool graded = false;
  double graded_score = 0;
  Value info;
  {
    std::lock_guard<std::mutex> lock(episode->mutex);
    if (episode->closed) return gone();
    prediction = episode->prediction;
    failed = episode->failed;
    run_error = episode->run_error;
    support_error = episode->support_error;
    records = episode->records;
    finish_reasons = episode->finish_reasons;
    graded = episode->graded;
    graded_score = episode->score;
    info = episode->info;
  }
  finish(episode);
  if (support_error) return failure(500, "episode_failed", "episode could not be graded");
  if (failed && episode->run) return failure(500, "episode_failed", "episode could not be graded");
  if (!failed && !graded) return failure(500, "episode_failed", "episode could not be graded");
  double score = failed ? options.error_score : graded_score;
  if (!std::isfinite(score)) return failure(500, "episode_failed", "episode could not be graded");
  Value turns = Value::array();
  std::size_t answered = 0;
  for (const auto& record : records) {
    std::string stage = stage_of(Core::get(record, "identity"));
    bool trained = stages.count(stage) > 0;
    bool from_trainer = route_of(stage) == "policy";
    Value finish_reason;
    if (from_trainer && answered < finish_reasons.size()) finish_reason = Value(finish_reasons[answered++]);
    Core::append(turns, object({{"trained", trained}, {"from_trainer", from_trainer}, {"finish_reason", finish_reason}, {"record", plain(record)}}));
  }
  Value body = Value::object();
  if (!failed && graded && info.is_object()) {
    for (const auto& entry : *std::get<std::shared_ptr<Object>>(info.data)) {
      if (!is_result_field(entry.first)) Core::set(body, Value(entry.first), plain(entry.second));
    }
  }
  Core::set(body, "episode_id", Value(episode->id));
  Core::set(body, "done", Value(true));
  if (!episode->metadata.is_null()) Core::set(body,"metadata",episode->metadata);
  Core::set(body, "status", Value(failed ? "failed" : "completed"));
  Core::set(body, "score", Value(score));
  Core::set(body, "error", failed ? Value(run_error) : Value());
  Core::set(body, "prediction", plain(prediction));
  Core::set(body, "turns", turns);
  return StepResponse{200, body};
}

// play runs the agent; trained-stage calls are parked for the trainer.
void StepServer::Shared::play(std::shared_ptr<Episode> episode, std::string run_id) {
  Value prediction;
  bool failed = false;
  bool graded = false;
  StepResult result;
  std::string run_error;
  {
    std::unique_lock<std::mutex> hold(agent_lock());
    agent_hold = &hold;
    current_episode = episode.get();
    try {
      Value forward = Value::object();
      if (options.forward_options.is_object()) {
        for (const auto& entry : *std::get<std::shared_ptr<Object>>(options.forward_options.data)) Core::set(forward, Value(entry.first), entry.second);
      }
      if (!run_id.empty()) {
        Value usage = Value::object();
        Value given = Core::get(forward, "usageContext");
        if (given.is_object()) {
          for (const auto& entry : *std::get<std::shared_ptr<Object>>(given.data)) Core::set(usage, Value(entry.first), entry.second);
        }
        Core::set(usage, "runId", Value(run_id));
        Core::set(forward, "usageContext", usage);
      }
      Core::set(forward, "onTurnRecord", turn_record_observer());
      StepClient client(shared_from_this(), episode);
      if (episode->run) {
        episode->cancellation.throw_if_cancelled();
        AxCancellationScope scope(&episode->cancellation);
        result = episode->run(client, episode->example, forward);
        prediction = result.prediction;
        graded = true;
      } else {
        AxAgent agent = options.program();
        Value values = Value::object();
        for (const auto& name : input_names(agent)) {
          if (Core::truthy(Core::map_contains(episode->example, Value(name)))) Core::set(values, Value(name), Core::get(episode->example, Value(name)));
        }
        prediction = agent.forward(client, values, forward, &episode->cancellation);
      }
    } catch (...) {
      graded = false;
      failed = true;
      run_error = error_text(std::current_exception());
    }
    current_episode = nullptr;
    agent_hold = nullptr;
  }
  // Keep admission through grading, outside both the agent and episode locks.
  bool grade;
  {
    std::lock_guard<std::mutex> lock(episode->mutex);
    grade = !episode->closed && !episode->support_error && !failed && !episode->run;
  }
  if (grade) {
    try {
      result.score = options.metric(prediction, episode->example);
      graded = true;
    } catch (...) {
      graded = false;
    }
  }
  release();
  std::lock_guard<std::mutex> lock(episode->mutex);
  episode->prediction = prediction;
  episode->graded = graded;
  episode->score = result.score;
  episode->info = result.info;
  if (failed && !episode->closed) {
    episode->failed = true;
    episode->run_error = run_error;
  }
  episode->done = true;
  episode->changed.notify_all();
}

StepServer::StepServer(StepOptions options) : shared_(std::make_shared<Shared>()) {
  if (options.physical_capacity<0 || options.capacity<0 || (options.physical_capacity && options.capacity)
      || (options.queue_size && !options.capacity)) throw std::invalid_argument("invalid capacity");
  if (options.queue_timeout.count()<=0) options.queue_timeout=options.timeout;
  for (const auto& item : options.candidates) if (item.first.empty() || !item.second) throw std::invalid_argument("invalid candidate");
  if (!options.program || (!options.metric && !options.run)) {
    throw std::invalid_argument("a step server needs a program, and a metric or a run function");
  }
  if (options.timeout.count() <= 0) options.timeout = std::chrono::minutes(5);
  if (options.stages.empty()) options.stages = {"executor"};
  shared_->stages = std::set<std::string>(options.stages.begin(), options.stages.end());
  for (const auto& entry : options.routes) {
    const std::string& stage = entry.first;
    const std::string& route = entry.second;
    if (route != "policy" && route != "support") {
      throw std::invalid_argument("route " + stage + " to policy or support, not " + route);
    }
    if (route == "support" && shared_->stages.count(stage) > 0) {
      throw std::invalid_argument(stage + " is trained, so it cannot go to support");
    }
    if (route == "support" && !options.support) {
      throw std::invalid_argument(stage + " goes to support, but there is no support model");
    }
  }
  shared_->options = std::move(options);
}

StepServer::~StepServer() { stop(); }

StepResponse StepServer::handle(const std::string& method, const std::string& path, const std::string& body) {
  return shared_->handle(method, path, body);
}

int StepServer::reap() { return shared_->reap(); }

void StepServer::close() { shared_->close(); }
bool StepServer::shutdown(std::chrono::milliseconds timeout) {
  close();
  std::unique_lock<std::mutex> lock(shared_->mutex);
  return shared_->available.wait_for(lock,timeout,[&] { return shared_->active==0; });
}

std::string StepServer::start(const std::string& host, int port) {
  std::weak_ptr<Shared> weak = shared_;
  return start(host, port, [weak](const std::string& method, const std::string& path, const std::string& body) {
    auto shared = weak.lock();
    if (!shared) return failure(410, "episode_gone", "the step server has stopped");
    return shared->handle(method, path, body);
  });
}

#ifndef _WIN32

namespace {

const char* reason(int status) {
  switch (status) {
    case 200: return "OK";
    case 400: return "Bad Request";
    case 404: return "Not Found";
    case 409: return "Conflict";
    case 410: return "Gone";
    case 500: return "Internal Server Error";
    case 503: return "Service Unavailable";
    case 504: return "Gateway Timeout";
    default: return "Status";
  }
}

bool send_all(int fd, const std::string& data) {
  std::size_t sent = 0;
  while (sent < data.size()) {
    ssize_t n = ::send(fd, data.data() + sent, data.size() - sent, 0);
    if (n <= 0) return false;
    sent += static_cast<std::size_t>(n);
  }
  return true;
}

std::string lower(std::string text) {
  for (auto& c : text) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  return text;
}

std::string trim(const std::string& text) {
  auto start = text.find_first_not_of(" \t\r\n");
  if (start == std::string::npos) return "";
  auto end = text.find_last_not_of(" \t\r\n");
  return text.substr(start, end - start + 1);
}

// read_request reads one HTTP/1.1 request: its method, path and body. Bodies
// need a Content-Length; the step client always sends one.
bool read_request(int fd, std::string& method, std::string& path, std::string& body, std::string& problem) {
  std::string data;
  char buffer[8192];
  std::size_t head_end = std::string::npos;
  while (head_end == std::string::npos) {
    ssize_t n = ::recv(fd, buffer, sizeof(buffer), 0);
    if (n <= 0) {
      problem = "the request ended early";
      return false;
    }
    data.append(buffer, static_cast<std::size_t>(n));
    head_end = data.find("\r\n\r\n");
    if (head_end == std::string::npos && data.size() > 64 * 1024) {
      problem = "the request headers are too large";
      return false;
    }
  }
  std::string head = data.substr(0, head_end);
  body = data.substr(head_end + 4);
  std::size_t line_end = head.find("\r\n");
  std::string line = head.substr(0, line_end);
  std::size_t first = line.find(' ');
  std::size_t second = first == std::string::npos ? std::string::npos : line.find(' ', first + 1);
  if (first == std::string::npos) {
    problem = "a request line must name a method and a path";
    return false;
  }
  method = line.substr(0, first);
  path = line.substr(first + 1, second == std::string::npos ? std::string::npos : second - first - 1);
  if (method.empty() || path.empty()) {
    problem = "a request line must name a method and a path";
    return false;
  }
  std::size_t length = 0;
  std::size_t at = line_end == std::string::npos ? head.size() : line_end + 2;
  while (at < head.size()) {
    std::size_t end = head.find("\r\n", at);
    if (end == std::string::npos) end = head.size();
    std::string header = head.substr(at, end - at);
    at = end + 2;
    std::size_t colon = header.find(':');
    if (colon == std::string::npos) continue;
    std::string name = lower(trim(header.substr(0, colon)));
    std::string value = trim(header.substr(colon + 1));
    if (name == "content-length") {
      try {
        length = static_cast<std::size_t>(std::stoull(value));
      } catch (...) {
        problem = "a bad Content-Length";
        return false;
      }
    } else if (name == "transfer-encoding" && lower(value) != "identity") {
      problem = "send the body with a Content-Length";
      return false;
    }
  }
  if (length > MAX_BODY) {
    problem = "the body is too large";
    return false;
  }
  while (body.size() < length) {
    ssize_t n = ::recv(fd, buffer, sizeof(buffer), 0);
    if (n <= 0) {
      problem = "the request ended early";
      return false;
    }
    body.append(buffer, static_cast<std::size_t>(n));
  }
  body.resize(length);
  return true;
}

void serve_connection(int fd, const StepHandler& handler) {
  timeval timeout{60, 0};
  ::setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout));
#ifdef SO_NOSIGPIPE
  int one = 1;
  ::setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof(one));
#endif
  std::string method, path, body, problem;
  StepResponse response;
  if (read_request(fd, method, path, body, problem)) {
    try {
      response = handler(method, path, body);
    } catch (...) {
      response = failure(500, "episode_failed", "episode could not be graded");
    }
  } else {
    response = failure(400, "invalid_body", problem);
  }
  std::string data;
  try {
    data = stringify(response.body);
  } catch (...) {
    response.status = 500;
    data = "{\"error\":\"episode_failed\",\"message\":\"unencodable response\"}";
  }
  std::string head = "HTTP/1.1 " + std::to_string(response.status) + " " + reason(response.status) +
                     "\r\nContent-Type: application/json\r\nContent-Length: " + std::to_string(data.size()) +
                     "\r\nConnection: close\r\n\r\n";
  if (send_all(fd, head)) send_all(fd, data);
  ::shutdown(fd, SHUT_WR);
  ::close(fd);
}

}  // namespace

std::string StepServer::start(const std::string& host, int port, StepHandler handler) {
  auto shared = shared_;
  std::lock_guard<std::mutex> lock(shared->serving_mutex);
  if (shared->serving) throw std::logic_error("the step server is already serving");
  addrinfo hints{};
  hints.ai_family = AF_UNSPEC;
  hints.ai_socktype = SOCK_STREAM;
  hints.ai_flags = AI_PASSIVE;
  addrinfo* found = nullptr;
  std::string service = std::to_string(port);
  if (::getaddrinfo(host.empty() ? nullptr : host.c_str(), service.c_str(), &hints, &found) != 0 || found == nullptr) {
    throw std::runtime_error("cannot resolve " + host);
  }
  int fd = ::socket(found->ai_family, found->ai_socktype, found->ai_protocol);
  if (fd < 0) {
    ::freeaddrinfo(found);
    throw std::runtime_error("cannot open a socket");
  }
  int one = 1;
  ::setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
  if (::bind(fd, found->ai_addr, found->ai_addrlen) != 0 || ::listen(fd, 128) != 0) {
    std::string message = std::strerror(errno);
    ::freeaddrinfo(found);
    ::close(fd);
    throw std::runtime_error("cannot listen on " + host + ":" + service + ": " + message);
  }
  ::freeaddrinfo(found);
  sockaddr_storage bound{};
  socklen_t bound_size = sizeof(bound);
  ::getsockname(fd, reinterpret_cast<sockaddr*>(&bound), &bound_size);
  int bound_port = bound.ss_family == AF_INET6 ? ntohs(reinterpret_cast<sockaddr_in6*>(&bound)->sin6_port)
                                               : ntohs(reinterpret_cast<sockaddr_in*>(&bound)->sin_port);
  shared->listener = fd;
  shared->serving = true;
  shared->stopping = false;
  auto shared_handler = std::make_shared<StepHandler>(std::move(handler));
  shared->accept_loop = std::thread([shared, fd, shared_handler] {
    while (true) {
      {
        std::lock_guard<std::mutex> serving_lock(shared->serving_mutex);
        if (shared->stopping) break;
      }
      pollfd waiting{fd, POLLIN, 0};
      int ready = ::poll(&waiting, 1, 100);
      if (ready <= 0) continue;
      int connection = ::accept(fd, nullptr, nullptr);
      if (connection < 0) continue;
      std::thread([connection, shared_handler] { serve_connection(connection, *shared_handler); }).detach();
    }
  });
  shared->reaper = std::thread([shared] {
    std::unique_lock<std::mutex> serving_lock(shared->serving_mutex);
    while (!shared->stopping) {
      if (shared->serving_changed.wait_for(serving_lock, std::chrono::seconds(1), [&] { return shared->stopping; })) break;
      serving_lock.unlock();
      shared->reap();
      serving_lock.lock();
    }
  });
  std::string shown = host.find(':') != std::string::npos ? "[" + host + "]" : host;
  return "http://" + shown + ":" + std::to_string(bound_port);
}

void StepServer::stop() {
  auto shared = shared_;
  std::thread accept_loop;
  std::thread reaper;
  int fd = -1;
  {
    std::lock_guard<std::mutex> lock(shared->serving_mutex);
    if (shared->serving) {
      shared->stopping = true;
      shared->serving = false;
      fd = shared->listener;
      shared->listener = -1;
      accept_loop = std::move(shared->accept_loop);
      reaper = std::move(shared->reaper);
    }
    shared->serving_changed.notify_all();
  }
  if (accept_loop.joinable()) accept_loop.join();
  if (reaper.joinable()) reaper.join();
  if (fd >= 0) ::close(fd);
  shared->close();
}

#else

std::string StepServer::start(const std::string&, int, StepHandler) {
  throw std::runtime_error("StepServer::start needs POSIX sockets; serve StepServer::handle from your own HTTP server");
}

void StepServer::stop() { shared_->close(); }

#endif

}  // namespace axllm::train
