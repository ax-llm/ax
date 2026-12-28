package dev.axllm.ax;

import java.util.*;
import java.util.function.BiFunction;
import java.util.function.Consumer;
import java.util.function.Supplier;

/** A fresh world per attempt. Only task inputs and seed descriptors enter GEPA. */
public final class AxEnvironment<W extends AxEnvironment.World> {
  private static final long MAX = 0xffffffffL;
  private static int offset(String split) {
    return switch (split) {
      case "train" -> 0;
      case "validation" -> 1;
      case "test" -> 2;
      default -> throw new IllegalArgumentException("unknown split");
    };
  }

  public record Scenario(String split, long seed, long difficulty) {
    public Scenario {
      if (seed < 0 || seed > MAX || seed % 3 != offset(split) || difficulty < 1 || difficulty > MAX)
        throw new IllegalArgumentException("invalid scenario");
    }
    public Map<String,Object> example() { return Map.of("split",split,"seed",seed,"difficulty",difficulty); }
    private static long integer(Object value) {
      if (!(value instanceof Number n) || n.doubleValue() != n.longValue())
        throw new IllegalArgumentException("expected integer");
      return n.longValue();
    }
    public static Scenario parse(Map<String,Object> example) {
      if (example.size() != 3 || !(example.get("split") instanceof String split))
        throw new IllegalArgumentException("expected split, seed and difficulty");
      return new Scenario(split,integer(example.get("seed")),integer(example.get("difficulty")));
    }
  }
  private static Map<String,Object> copyInput(Map<String,Object> input) {
    return Core.asMap(Core.ownedCopy(input));
  }

  public record Task(Map<String,Object> input, Object expected) {}
  @FunctionalInterface
  public interface ComparisonPolicy<W> {
    Map<String,Object> run(W world, Scenario scenario, Map<String,Object> input, Map<String,Object> forwardOptions);
  }
  public record ComparisonOptions(String split, boolean verifyPairs, long trials, boolean diagnostics) {
    public ComparisonOptions() { this("test", false); }
    public ComparisonOptions(String split, boolean verifyPairs) { this(split, verifyPairs, 1, false); }
  }

  public record ComparisonReport(List<Map<String,Object>> rows, Map<String,Object> summary) {}
  public record Objective(String direction, double value, double scale) {
    public Objective {
      if (!("min".equals(direction) || "max".equals(direction)) || !Double.isFinite(value) ||
          !Double.isFinite(scale) || value < 0 || scale <= 0) throw new IllegalArgumentException("invalid objective");
    }
    double utility() {
      double cost = 1 / (1 + value / scale);
      return direction.equals("min") ? cost : 1 - cost;
    }
  }
  public static Objective minimize(double value, double scale) { return new Objective("min",value,scale); }
  public static Objective maximize(double value, double scale) { return new Objective("max",value,scale); }

  public record Verdict(Map<String,Boolean> checks, Map<String,Objective> objectives,
                        Double reward, Map<String,Object> info) {
    public Verdict(Map<String,Boolean> checks, Map<String,Objective> objectives) {
      this(checks, objectives, null, Map.of());
    }
    public Verdict(Map<String,Boolean> checks, Map<String,Objective> objectives, Double reward) {
      this(checks, objectives, reward, Map.of());
    }
    public AxStepServer.Result grade(Map<String,Object> prediction) {
      if (checks.isEmpty() || checks.keySet().stream().anyMatch(String::isBlank) ||
          objectives.keySet().stream().anyMatch(String::isBlank)) throw new IllegalArgumentException("expected named checks and objectives");
      boolean passed = true;
      for (boolean check : checks.values()) passed &= check;
      var details = new LinkedHashMap<String,Object>();
      objectives.forEach((key,o) -> details.put(key,Map.of("direction",o.direction(),"value",o.value(),"scale",o.scale())));
      double quality = objectives.values().stream().mapToDouble(Objective::utility).average().orElse(1);
      double score = reward == null ? (passed ? 0.5 + quality / 2 : 0) : reward;
      if (!Double.isFinite(score)) throw new IllegalArgumentException("reward must be finite");
      var result = new LinkedHashMap<>(info);
      result.put("checks",Map.copyOf(checks));
      result.put("passed",passed);
      result.put("objectives",details);
      return new AxStepServer.Result(prediction, score, result);
    }
  }
  public interface World extends AutoCloseable {
    default void reset(Scenario scenario) {}
    Task generateTask(Scenario scenario);
    AxAgent program();
    Verdict verify(Task task, Map<String,Object> prediction, List<Map<String,Object>> turns);
    default Map<String,Object> policy(AxAgent agent, AiClient client, Map<String,Object> input, Map<String,Object> options) {
      return agent.forward(client,input,options);
    }
    @Override default void close() {}
  }

  private final long seed, difficulty;
  private final int count;
  private final Map<String,Integer> counts;
  private final java.util.function.Function<Scenario,W> setup;
  public AxEnvironment(long seed, int count, long difficulty, java.util.function.Function<Scenario,W> setup) {
    this(seed, count, difficulty, setup, Map.of());
  }
  public AxEnvironment(long seed, int count, long difficulty, java.util.function.Function<Scenario,W> setup,
                       Map<String,Integer> counts) {
    this.counts=Map.copyOf(counts);
    counts.forEach((split,n) -> { offset(split); if (n<1) throw new IllegalArgumentException("empty split"); });
    if (seed < 0 || seed > MAX || count < 1 || difficulty < 1 || difficulty > MAX)
      throw new IllegalArgumentException("invalid scenario range");
    this.seed = seed;
    this.count = count;
    this.difficulty = difficulty;
    this.setup = Objects.requireNonNull(setup);
  }
  public List<Map<String,Object>> examples(String split) {
    int count=counts.getOrDefault(split,this.count);
    if ((seed + count - 1) * 3 + offset(split) > MAX) throw new IllegalArgumentException("scenario seed overflow");
    List<Map<String,Object>> out = new ArrayList<>();
    for (int i = 0; i < count; ++i) out.add(new Scenario(split,3*(seed+i)+offset(split),difficulty).example());
    return out;
  }
  private static String fingerprint(Task task) {
    return Json.stableStringify(Arrays.asList(task.input(),task.expected()));
  }
  public AxStepServer.Result run(AiClient client, Map<String,Object> example, Map<String,Object> options) {
    return play(client,Scenario.parse(example),options,null,null);
  }
  private <R> R withTask(Scenario scenario, BiFunction<W,Task,R> run) {
    try (W world = setup.apply(scenario)) {
      world.reset(scenario);
      return run.apply(world, world.generateTask(scenario));
    }
  }

  /** Compare policies in iteration order against the first. Use a LinkedHashMap to set the order. */
  public List<Map<String,Object>> compare(Map<String,ComparisonPolicy<W>> policies) {
    return compare(policies, new ComparisonOptions());
  }

  public List<Map<String,Object>> compare(Map<String,ComparisonPolicy<W>> policies, ComparisonOptions options) {
    return compareReport(policies, options).rows();
  }

  /** Repeat fresh worlds and report the paired results and shareable counters. */
  public ComparisonReport compareReport(Map<String,ComparisonPolicy<W>> policies, ComparisonOptions options) {
    if (policies.isEmpty()) throw new IllegalArgumentException("Supply at least one policy");
    Core._environment_validate_trials(options.trials());
    var cases = examples(options.split());
    var snapshots = new LinkedHashMap<String,Object>();
    var rows = new ArrayList<Map<String,Object>>();
    var entries = new ArrayList<>(policies.entrySet());
    var names = new ArrayList<>(policies.keySet());
    Object first = null;
    for (long trial = 1; trial <= options.trials(); trial++) {
      final long currentTrial = trial;
      var batches = new LinkedHashMap<String,Object>();
      for (int i = 0; i < entries.size(); i++) {
        var entry = entries.get(trial % 2 == 1 ? i : entries.size() - 1 - i);
        var runs = new ArrayList<Map<String,Object>>();
        for (var example : cases) {
          var scenario = Scenario.parse(example);
          runs.add(withTask(scenario, (world, task) -> {
            if (options.verifyPairs()) Core._environment_verify_pair(snapshots, example, task.input(), task.expected());
            var verification = new Task(copyInput(task.input()), Core.ownedCopy(task.expected()));
            List<Map<String,Object>> turns = Collections.synchronizedList(new ArrayList<>());
            Consumer<Map<String,Object>> record = turn -> turns.add(copyInput(turn));
            var forward = new LinkedHashMap<String,Object>();
            forward.put("onTurnRecord", record);
            forward.put("trial", currentTrial);
            Map<String,Object> prediction;
            Object diagnostics = null;
            try (var meter = options.diagnostics() ? new Core.EnvironmentMeter() : null) {
              if (meter != null) forward.put("usageContext", Map.of("runId", meter.id));
              prediction = entry.getValue().run(world, scenario, copyInput(task.input()), forward);
              if (meter != null) diagnostics = meter.finish(List.copyOf(turns));
            }
            var result = world.verify(verification, prediction, turns).grade(prediction);
            var run = new LinkedHashMap<String,Object>();
            run.put("scenario", example);
            run.put("prediction", result.prediction());
            run.put("score", result.score());
            run.put("checks", result.info().get("checks"));
            run.put("passed", result.info().get("passed"));
            run.put("info", result.info());
            run.put("turns", turns);
            if (diagnostics != null) run.put("diagnostics", diagnostics);
            return run;
          }));
        }
        batches.put(entry.getKey(), runs);
      }
      if (trial == 1) first = batches.get(names.get(0));
      for (var row : Core.asList(Core._environment_trial_rows(names, batches, first, trial, options.verifyPairs()))) {
        rows.add(Core.asMap(row));
      }
    }
    return new ComparisonReport(rows, Core.asMap(Core._environment_comparison_summary(
        rows, options.split(), options.trials(), options.verifyPairs())));
  }

  @SuppressWarnings("unchecked")
  private AxStepServer.Result play(AiClient client, Scenario s, Map<String,Object> options,
                                   Map<String,Object> candidate, Map<Long,String> refs) {
    return withTask(s, (w, task) -> {
      if (refs != null && !fingerprint(task).equals(refs.get(s.seed())))
        throw new IllegalStateException("non-reproducible environment task");
      AxAgent agent = w.program();
      if (candidate != null) agent.applyOptimizedComponents(candidate);
      List<Map<String,Object>> turns = Collections.synchronizedList(new ArrayList<>());
      Map<String,Object> forward = new LinkedHashMap<>(options);
      var observer = (Consumer<Map<String,Object>>)forward.get("onTurnRecord");
      forward.put("onTurnRecord",(Consumer<Map<String,Object>>)t -> {
        turns.add(t);
        if (observer != null) observer.accept(t);
      });
      var prediction = w.policy(agent,client,copyInput(task.input()),forward);
      return w.verify(task,prediction,turns).grade(prediction);
    });
  }
  /** Configure routing, support and limits on these options before starting the server. */
  public AxStepServer.Options stepOptions(Supplier<AxAgent> program, long maxDifficulty) {
    return stepOptions(program,maxDifficulty,"train",Map.of());
  }
  public AxStepServer.Options stepOptions(Supplier<AxAgent> program, long maxDifficulty, String split,
                                           Map<String,Map<String,Object>> artifacts) {
    if (maxDifficulty < difficulty || maxDifficulty > MAX) throw new IllegalArgumentException("invalid maxDifficulty");
    var cases = List.copyOf(examples(split));
    java.util.function.Consumer<Map<String,Object>> validate = example -> {
          var s = Scenario.parse(example);
          if (!s.split().equals(split) || s.seed()/3 < seed || s.seed()/3 >= seed+cases.size()
              || s.difficulty()>maxDifficulty || (!split.equals("train") && s.difficulty()!=difficulty))
            throw new IllegalArgumentException("scenario outside served split");
        };
    java.util.function.Function<Map<String,Object>,AxStepServer.Run> runner = candidate ->
        (client,example,opts) -> play(client, Scenario.parse(example),opts,candidate,null);
    Map<String,AxStepServer.Run> candidates=new LinkedHashMap<>();
    artifacts.forEach((name,artifact)->{
      var frozen=Core.asMap(Core.ownedCopy(artifact));
      program.get().applyOptimization(frozen);
      candidates.put(name,runner.apply(Core.asMap(frozen.get("componentMap"))));
    });
    var options = new AxStepServer.Options(program,runner.apply(null)).examples(() -> cases).candidates(candidates);
    options.validate = validate;
    return options;
  }
  public AxStepServer stepServer(Supplier<AxAgent> program, long maxDifficulty) {
    return new AxStepServer(stepOptions(program,maxDifficulty));
  }

  public Map<String,Object> optimize(AxAgent agent, OptimizerEngine engine, Map<String,Object> options) {
    Map<Long,String> refs = new HashMap<>();
    Map<String,Object> dataset = new LinkedHashMap<>();
    for (String split : List.of("train","validation")) {
      List<Object> tasks = new ArrayList<>();
      for (var example : examples(split)) {
        var s = Scenario.parse(example);
        try (W w = setup.apply(s)) {
          w.reset(s);
          Task task = w.generateTask(s);
          refs.put(s.seed(),fingerprint(task));
          tasks.add(Map.of("input",copyInput(task.input()),"metadata",example));
        }
      }
      dataset.put(split,tasks);
    }
    var opts = new LinkedHashMap<>(options);
    opts.remove("engine");
    opts.remove("optimizer");
    AiClient client = (AiClient)opts.remove("client");
    var forward = options.containsKey("forwardOptions") ? Core.asMap(opts.remove("forwardOptions")) : Map.<String,Object>of();
    opts.putIfAbsent("maxMetricCalls",8L*counts.getOrDefault("train", count));
    var artifact = engine.optimize(Map.of("programKind","axagent","components",agent.getOptimizableComponents(),
        "dataset",dataset,"options",opts), (candidate,params) -> {
      List<Object> rows = new ArrayList<>();
      double sum = 0;
      for (Object raw : Core.asList(Core.asMap(params.get("dataset")).get("train"))) {
        var task = Core.asMap(raw);
        var s = Scenario.parse(Core.asMap(task.get("metadata")));
        var result = play(client,s,forward,candidate,refs);
        sum += result.score();
        rows.add(Map.of("input",task,"prediction",Map.of("completionType","final","output",result.prediction()),
            "scalar",result.score(),"demoEligible",result.info().get("passed"),"scores",Map.of("score",result.score()),"trace",Map.of("checks",result.info().get("checks"))));
      }
      return Map.of("rows",rows,"count",rows.size(),"sum",sum,"avg",sum/Math.max(1,rows.size()),
          "phase",params.getOrDefault("phase","train"),"candidateMap",candidate);
    });
    if (!Boolean.FALSE.equals(options.get("apply"))) agent.applyOptimization(artifact);
    return artifact;
  }
}
