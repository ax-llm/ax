#include <cmath>
#include <optional>
#include <cstdint>
#include <set>
#include <stdexcept>

namespace axllm::train {
struct Scenario {
  std::string split;
  uint32_t seed, difficulty;
  static uint32_t offset(const std::string& split) {
    if (split == "train") return 0;
    if (split == "validation") return 1;
    if (split == "test") return 2;
    throw std::invalid_argument("unknown split");
  }
  Value example() const {
    return object({{"split",split},{"seed",double(seed)},{"difficulty",double(difficulty)}});
  }
  static Scenario parse(const Value& v) {
    auto number = [&](const char* key) {
      Value x = Core::get(v,key);
      double n = x.is_number() ? std::get<double>(x.data) : -1;
      if (!(n >= 0 && n <= UINT32_MAX && n == std::floor(n))) throw std::invalid_argument("invalid scenario");
      return uint32_t(n);
    };
    auto split = Core::get(v,"split");
    if (!v.is_object() || std::get<std::shared_ptr<Array>>(Core::map_keys(v).data)->size()!=3 || !split.is_string())
      throw std::invalid_argument("expected split, seed and difficulty");
    Scenario s{std::get<std::string>(split.data),number("seed"),number("difficulty")};
    if (!s.difficulty || s.seed%3 != offset(s.split)) throw std::invalid_argument("invalid scenario");
    return s;
  }
};

struct Objective { bool maximize; double value, scale; };
inline Objective minimize(double v, double scale = 1) { return {false,v,scale}; }
inline Objective maximize(double v, double scale = 1) { return {true,v,scale}; }

struct Verdict {
  std::map<std::string,bool> checks;
  std::map<std::string,Objective> objectives;
  std::optional<double> reward = std::nullopt;
  Object info = {};
  StepResult grade(Value prediction) const {
    if (checks.empty()) throw std::invalid_argument("expected named checks");
    bool passed = true;
    Object flags, details;
    for (const auto& [key,ok] : checks) {
      if (key.find_first_not_of(" \t\r\n\f\v")==std::string::npos) throw std::invalid_argument("empty check");
      flags[key]=ok;
      passed &= ok;
    }
    double total = 0;
    for (const auto& [key,o] : objectives) {
      if (key.find_first_not_of(" \t\r\n\f\v")==std::string::npos || !std::isfinite(o.value) ||
          !std::isfinite(o.scale) || o.value<0 || o.scale<=0) throw std::invalid_argument("invalid objective");
      const double cost=1/(1+o.value/o.scale);
      total += o.maximize ? 1-cost : cost;
      details[key]=object({{"direction",o.maximize ? "max":"min"},{"value",o.value},{"scale",o.scale}});
    }
    double quality = objectives.empty() ? 1 : total/objectives.size();
    const double score = reward.value_or(passed ? 0.5+quality/2 : 0);
    if (!std::isfinite(score)) throw std::invalid_argument("reward must be finite");
    auto result = info;
    result["passed"]=passed; result["checks"]=flags; result["objectives"]=details;
    return {prediction,score,Value(result)};
  }
};

struct Task { Value input, expected; };

// Own all per-attempt resources here. Destruction also runs on reset and verifier failures.
struct World {
  virtual ~World() = default;
  virtual void reset(const Scenario&) {}
  virtual Task generate_task(const Scenario&) = 0;
  virtual AxAgent program() = 0;
  virtual Value policy(AxAgent& agent, AIClient& client, Value input, Value options) {
    return agent.forward(client,input,options);
  }
  virtual Verdict verify(const Task&, Value prediction, const Array& turns) = 0;
};

using ComparisonPolicy = std::function<Value(World&, const Scenario&, Value, Value)>;

struct ComparisonOptions {
  std::string split = "test";
  bool verify_pairs = false;
  uint32_t trials = 1;
  bool diagnostics = false;
};

struct ComparisonReport {
  Array rows;
  Value summary;
};


class Environment {
  using References = std::map<uint32_t,std::string>;
  std::function<std::unique_ptr<World>(const Scenario&)> setup_;
  uint32_t seed_,count_,difficulty_;
  std::map<std::string,uint32_t> counts_;
  std::unique_ptr<World> fresh(const Scenario& s) const {
    auto world=setup_(s);
    if (!world) throw std::runtime_error("setup returned no world");
    world->reset(s);
    return world;
  }
  static std::string fingerprint(const Task& task) {
    return stringify(Core::json_stable_stringify(array({task.input,task.expected})));
  }
  // Keep one registered observer. The active recorder is scoped to this synchronous forward.
  struct Recorder {
    static inline thread_local Recorder* current = nullptr;
    Recorder* previous = current;
    Value options;
    Array turns;
    explicit Recorder(Value original) : options(original) { current=this; }
    ~Recorder() { current=previous; }
    static Value marker() {
      static Value observer=register_agent_observer([](Value record){
        if (!current) return;
        current->turns.push_back(record);
        Core::agent_turn_record_emit(current->options,record);
      });
      return observer;
    }
  };
  StepResult play(AIClient& client, const Scenario& s, Value options, Value candidate, const References* refs) const {
    auto world=fresh(s);
    auto task=world->generate_task(s);
    if (refs && refs->at(s.seed)!=fingerprint(task)) throw std::runtime_error("non-reproducible environment task");
    auto agent=world->program();
    if (!candidate.is_null()) agent.apply_optimized_components(candidate);
    Recorder recorder(options);
    Object forward=options.is_object() ? *std::get<std::shared_ptr<Object>>(options.data) : Object{};
    forward.erase("on_turn_record");
    forward["onTurnRecord"]=Recorder::marker();
    auto prediction=world->policy(agent,client,Core::json_parse(Value(stringify(task.input))),forward);
    return world->verify(task,prediction,recorder.turns).grade(prediction);
  }
  struct Evaluator : OptimizerEvaluator {
    const Environment& env;
    AIClient& client;
    References refs;
    Value forward;
    Evaluator(const Environment& e, AIClient& c, Value f) : env(e),client(c),forward(f) {}
    Value evaluate(Value candidate,Value opts) override {
      Value tasks=Core::get(Core::get(opts,"dataset"),"train");
      Array rows;
      double sum=0;
      for (const auto& task : *std::get<std::shared_ptr<Array>>(tasks.data)) {
        auto s=Scenario::parse(Core::get(task,"metadata"));
        auto r=env.play(client,s,forward,candidate,&refs);
        rows.push_back(object({{"input",task},{"prediction",object({{"completionType","final"},{"output",r.prediction}})},
            {"scalar",r.score},{"demoEligible",Core::get(r.info,"passed")},{"scores",object({{"score",r.score}})},{"trace",object({{"checks",Core::get(r.info,"checks")}})}}));
        sum+=r.score;
      }
      return object({{"rows",rows},{"count",double(rows.size())},{"sum",sum},{"avg",rows.empty()?0:sum/rows.size()},
                     {"phase",Core::get(opts,"phase")},{"candidateMap",candidate}});
    }
  };
 public:
  Environment(std::function<std::unique_ptr<World>(const Scenario&)> setup, uint32_t seed=0, uint32_t count=8,
              uint32_t difficulty=1) : setup_(std::move(setup)),seed_(seed),count_(count),difficulty_(difficulty) {
    if (!count || !difficulty) throw std::invalid_argument("invalid scenario range");
  }
  Environment with_count(const std::string& split,uint32_t count) const {
    Scenario::offset(split);
    if (!count) throw std::invalid_argument("empty split");
    auto copy=*this;
    copy.counts_[split]=count;
    return copy;
  }
  Array examples(const std::string& split="train") const {
    auto off=Scenario::offset(split);
    auto size=counts_.count(split)?counts_.at(split):count_;
    if ((uint64_t(seed_)+size-1)*3+off>UINT32_MAX) throw std::invalid_argument("scenario seed overflow");
    Array out;
    for (uint32_t i=0;i<size;++i) out.push_back(Scenario{split,3*(seed_+i)+off,difficulty_}.example());
    return out;
  }
  StepResult run(AIClient& client,const Value& example,Value options=Value::object()) const {
    return play(client,Scenario::parse(example),options,Value(),nullptr);
  }

  // Policy order is significant: the first policy is the baseline.
  Array compare(const std::vector<std::pair<std::string, ComparisonPolicy>>& policies,
                const std::string& split = "test", bool verify_pairs = false) const {
    return compare_report(policies, ComparisonOptions{split, verify_pairs}).rows;
  }

  ComparisonReport compare_report(const std::vector<std::pair<std::string, ComparisonPolicy>>& policies,
                                  const ComparisonOptions& options = {}) const {
    if (policies.empty()) throw std::invalid_argument("Supply at least one policy");
    Core::_environment_validate_trials(double(options.trials));
    Array names;
    std::set<std::string> seen;
    for (const auto& [name, policy] : policies) {
      if (!policy || !seen.insert(name).second)
        throw std::invalid_argument("expected distinct named comparison policies");
      names.emplace_back(name);
    }
    const auto cases = examples(options.split);
    Value snapshots = Value::object();
    Value first;
    Array rows;
    for (uint64_t trial = 1; trial <= options.trials; ++trial) {
      Object batches;
      for (size_t i = 0; i < policies.size(); ++i) {
        const auto& [name, policy] = policies[trial % 2 ? i : policies.size() - i - 1];
        Array runs;
        for (const auto& example : cases) {
          const auto scenario = Scenario::parse(example);
          auto world = fresh(scenario);
          auto task = world->generate_task(scenario);
          if (options.verify_pairs) Core::_environment_verify_pair(snapshots, example, task.input, task.expected);
          auto copy_value = [](const Value& value) { return Core::json_parse(Value(stringify(value))); };
          Task verification{copy_value(task.input), copy_value(task.expected)};
          Recorder recorder(Value::object());
          auto forward = object({{"onTurnRecord", Recorder::marker()}, {"trial", double(trial)}});
          const auto diagnostic_id = options.diagnostics ? Core::environment_start_diagnostics() : "";
          struct MeterGuard {
            const std::string& id;
            ~MeterGuard() { if (!id.empty()) Core::environment_take_diagnostics(id); }
          } meter{diagnostic_id};
          if (options.diagnostics)
            Core::set(forward, "usageContext", object({{"runId", diagnostic_id}}));
          const auto started = std::chrono::steady_clock::now();
          auto prediction = policy(*world, scenario, copy_value(task.input), forward);
          Value diagnostics;
          if (options.diagnostics) {
            const double elapsed = std::chrono::duration<double, std::milli>(
                std::chrono::steady_clock::now() - started).count();
            diagnostics = Core::_environment_diagnostics_finish(Core::environment_take_diagnostics(diagnostic_id),
                                                                 std::round(elapsed), recorder.turns);
          }
          auto result = world->verify(verification, prediction, recorder.turns).grade(prediction);
          auto run = object({
              {"scenario", example}, {"prediction", result.prediction}, {"score", result.score},
              {"checks", Core::get(result.info, "checks")}, {"passed", Core::get(result.info, "passed")},
              {"info", result.info}, {"turns", recorder.turns},
          });
          if (options.diagnostics) Core::set(run, "diagnostics", diagnostics);
          runs.push_back(run);
        }
        batches.emplace(name, Value(std::move(runs)));
      }
      if (trial == 1) first = batches.at(policies.front().first);
      for (const auto& row : Core::iter(Core::_environment_trial_rows(names, batches, first, double(trial), options.verify_pairs)))
        rows.push_back(row);
    }
    auto summary = Core::_environment_comparison_summary(rows, options.split, double(options.trials), options.verify_pairs);
    return {std::move(rows), std::move(summary)};
  }

  StepServer step_server(StepOptions options,uint32_t max_difficulty,const std::string& split="train",
                         const std::map<std::string,Value>& artifacts={}) const {
    if (max_difficulty<difficulty_ || !options.candidates.empty()) throw std::invalid_argument("invalid environment options");
    auto cases=examples(split);
    options.examples=[cases]() {return Value(cases);};
    options.prepare=[prepare=options.prepare,seed=seed_,difficulty=difficulty_,max_difficulty,split,count=cases.size()](const Value& raw) {
      auto result=prepare ? prepare(raw) : std::make_pair(raw,Value::object());
      auto s=Scenario::parse(result.first);
      if (s.split!=split || s.seed/3<seed || s.seed/3-seed>=count || s.difficulty>max_difficulty ||
          (split!="train" && s.difficulty!=difficulty)) throw std::invalid_argument("scenario outside served split");
      return result;
    };
    auto runner=[env=*this](Value candidate) {
      return [env,candidate](AIClient& c,const Value& example,Value opts) {
        return env.play(c,Scenario::parse(example),opts,candidate,nullptr);
      };
    };
    options.run=runner(Value());
    for (auto& [name,artifact] : artifacts) {
      auto frozen=Core::json_parse(Value(stringify(artifact)));
      options.program().apply_optimization(frozen);
      options.candidates[name]=runner(Core::get(frozen,"componentMap"));
    }
    return StepServer(std::move(options));
  }
  Value optimize(AxAgent& agent,OptimizerEngine& engine,AIClient& client,Value options=Value::object()) const {
    Evaluator evaluator(*this,client,Core::get(options,"forwardOptions",Value::object()));
    Object dataset;
    for (auto split : {"train","validation"}) {
      Array tasks;
      for (auto example : examples(split)) {
        auto s=Scenario::parse(example);
        auto world=fresh(s);
        auto task=world->generate_task(s);
        evaluator.refs[s.seed]=fingerprint(task);
        tasks.push_back(object({{"input",Core::json_parse(Value(stringify(task.input)))},{"metadata",example}}));
      }
      dataset[split]=tasks;
    }
    Object opts=*std::get<std::shared_ptr<Object>>(options.data);
    opts.erase("forwardOptions");
    opts.try_emplace("maxMetricCalls",8.0*(counts_.count("train") ? counts_.at("train") : count_));
    auto artifact=engine.optimize(object({{"programKind","axagent"},{"components",agent.get_optimizable_components()},
                                          {"dataset",dataset},{"options",opts}}),&evaluator);
    if (!equal(Core::get(options,"apply"),false)) agent.apply_optimization(artifact);
    return artifact;
  }
};
} // namespace axllm::train

inline axllm::Value axllm::AxAgent::optimize(OptimizerEngine& engine, AIClient& client,
                                             const train::Environment& env, Value options) {
  return env.optimize(*this,engine,client,options);
}
