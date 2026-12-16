#pragma once

// Serves an Ax agent to a trainer in another process.
//
// Training engines are Python; StepServer lets one train the model behind a
// C++ agent. It speaks ax-step/1 (docs/AGENT_TRAINING_STEP_PROTOCOL.md in the
// Ax repository): every model call from a trained stage is parked and handed
// to the trainer as an observation, the trainer's completion is the model's
// reply, and when the run ends the server scores it with the metric (or a run
// function grades it) and returns the score and the run's turn records. The Python client is
// axllm.train.remote.RemoteAgent.
//
// StepServer::handle answers one request without any HTTP stack, and
// StepServer::start serves it over a small built-in HTTP/1.1 server (POSIX
// sockets; on Windows, start throws and a host serves handle itself).
//
// Agents run one at a time: the agent library keeps process-wide registries
// that are not safe to use from several threads at once, so a run holds a
// process-wide lock while its agent works and lets go of it while it waits for
// the trainer. Episodes that wait for the trainer do not block each other.

#include "axllm/axllm.hpp"

#include <chrono>
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace axllm::train {

// The protocol StepServer speaks.
inline constexpr const char* PROTOCOL = "ax-step/1";
// The protocol revision StepServer speaks (revision in GET /step/info).
inline constexpr int REVISION = 3;

// What a run function returns.
struct StepResult {
  Value prediction;
  double score = 0;
  // Becomes extra fields of the result: a pass flag, a grade breakdown, a
  // task id. Clients keep them as the run's info.
  Value info = Value::object();
};

struct StepOptions {
  // Returns a fresh agent: every episode runs its own. With `run`, it only
  // supplies the reply contracts.
  std::function<AxAgent()> program;
  // Scores a finished run: the agent's prediction against the example. Not
  // needed with `run`.
  std::function<double(const Value& prediction, const Value& example)> metric;
  // Runs one episode instead of the program's forward and the metric, for a
  // run that does more than one forward or grades itself. It gets the model to
  // use (the trainer for trained stages, support for the rest), the whole
  // example and the forward options to pass to every agent forward (they carry
  // onTurnRecord and the run id). It runs inside the episode's cancellation
  // scope.
  std::function<StepResult(AIClient& client, const Value& example, Value options)> run;
  // What GET /step/examples serves; without it that answers 404.
  std::function<Value()> examples;
  // The client features prompts are rendered for. Default: no native
  // functions, no streaming.
  Value features;
  // Who answers a stage nobody trains: a stage name, or "helper" for calls
  // without a stage, mapped to "policy" (the trainer, recorded as not
  // trained) or "support". By default support answers them, or the trainer
  // when there is none. Trained stages go to the trainer.
  std::map<std::string, std::string> routes;
  // Answers the stages the trainer does not train. Without one the trainer is
  // asked for those too, and they are recorded as not trained.
  std::shared_ptr<AIClient> support;
  // The stages the trainer trains. Default: executor.
  std::vector<std::string> stages{"executor"};
  // Forward options for every run (a code runtime goes here, under
  // "runtime"); onTurnRecord is the server's.
  Value forward_options = Value::object();
  // The score of a run whose agent failed.
  double error_score = 0;
  // How long the server waits for the agent's next call, and how long an
  // episode nobody drives can wait before it is reclaimed.
  std::chrono::milliseconds timeout{std::chrono::minutes(5)};
  // Caps open episodes; 0 for no limit.
  int capacity = 0;
  int physical_capacity = 0;
  std::size_t queue_size = 0;
  std::chrono::milliseconds queue_timeout{0};
  Value metadata = Value::object();
  std::function<std::pair<Value,Value>(const Value&)> prepare;
  std::map<std::string,decltype(run)> candidates;
};

// A response: the HTTP status and the JSON body.
struct StepResponse {
  int status = 200;
  Value body;
};

// Answers one request: method, path, and the request's body text.
using StepHandler = std::function<StepResponse(const std::string& method, const std::string& path, const std::string& body)>;

class StepServer {
 public:
  explicit StepServer(StepOptions options);
  ~StepServer();
  StepServer(const StepServer&) = delete;
  StepServer& operator=(const StepServer&) = delete;

  // Answers one request.
  StepResponse handle(const std::string& method, const std::string& path, const std::string& body);
  // Ends episodes nobody has driven for longer than the timeout and returns
  // how many it ended.
  int reap();
  // Abandons every open episode.
  void close();
  bool shutdown(std::chrono::milliseconds timeout);
  // Serves this server at host:port (port 0 picks one) with a thread per
  // connection, and reaps idle episodes every second. Returns the base URL.
  std::string start(const std::string& host, int port);
  // Serves `handler` instead, so a host can wrap the protocol (to log,
  // authenticate or rewrite it) and still use this server's HTTP loop, reaper
  // and stop().
  std::string start(const std::string& host, int port, StepHandler handler);
  // Stops serving and abandons every open episode.
  void stop();

  struct Shared;

 private:
  std::shared_ptr<Shared> shared_;
};

}  // namespace axllm::train
