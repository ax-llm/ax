package dev.axllm.ax;

import java.util.*;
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
  public record Task(Map<String,Object> input, Object expected) {}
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

  public record Verdict(Map<String,Boolean> checks, Map<String,Objective> objectives) {
    public AxStepServer.Result grade(Map<String,Object> prediction) {
      if (checks.isEmpty() || checks.keySet().stream().anyMatch(String::isBlank) ||
          objectives.keySet().stream().anyMatch(String::isBlank)) throw new IllegalArgumentException("expected named checks and objectives");
      boolean passed = true;
      for (boolean check : checks.values()) passed &= check;
      var details = new LinkedHashMap<String,Object>();
      objectives.forEach((key,o) -> details.put(key,Map.of("direction",o.direction(),"value",o.value(),"scale",o.scale())));
      double quality = objectives.values().stream().mapToDouble(Objective::utility).average().orElse(1);
      return new AxStepServer.Result(prediction, passed ? 0.5 + quality / 2 : 0,
          Map.of("checks",checks,"passed",passed,"objectives",details));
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
  private final java.util.function.Function<Scenario,W> setup;
  public AxEnvironment(long seed, int count, long difficulty, java.util.function.Function<Scenario,W> setup) {
    if (seed < 0 || seed > MAX || count < 1 || difficulty < 1 || difficulty > MAX)
      throw new IllegalArgumentException("invalid scenario range");
    this.seed = seed;
    this.count = count;
    this.difficulty = difficulty;
    this.setup = Objects.requireNonNull(setup);
  }
  public List<Map<String,Object>> examples(String split) {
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
  @SuppressWarnings("unchecked")
  private AxStepServer.Result play(AiClient client, Scenario s, Map<String,Object> options,
                                   Map<String,Object> candidate, Map<Long,String> refs) {
    try (W w = setup.apply(s)) {
      w.reset(s);
      Task task = w.generateTask(s);
      if (refs != null && !fingerprint(task).equals(refs.get(s.seed())))
        throw new IllegalStateException("non-reproducible environment task");
      AxAgent agent = w.program();
      if (candidate != null) agent.applyOptimizedComponents(candidate);
      List<Map<String,Object>> turns = new ArrayList<>();
      Map<String,Object> forward = new LinkedHashMap<>(options);
      var observer = (Consumer<Map<String,Object>>)forward.get("onTurnRecord");
      forward.put("onTurnRecord",(Consumer<Map<String,Object>>)t -> {
        turns.add(t);
        if (observer != null) observer.accept(t);
      });
      var prediction = w.policy(agent,client,task.input(),forward);
      return w.verify(task,prediction,turns).grade(prediction);
    }
  }
  /** Configure routing, support and limits on these options before starting the server. */
  public AxStepServer.Options stepOptions(Supplier<AxAgent> program, long maxDifficulty) {
    if (maxDifficulty < difficulty || maxDifficulty > MAX) throw new IllegalArgumentException("invalid maxDifficulty");
    var train = List.copyOf(examples("train"));
    return new AxStepServer.Options(program,(client,example,opts) -> {
      var s = Scenario.parse(example);
      if (!s.split().equals("train") || s.seed()/3 < seed || s.seed()/3 >= seed+count || s.difficulty()>maxDifficulty)
        throw new IllegalArgumentException("scenario outside training set");
      return play(client,s,opts,null,null);
    }).examples(() -> train);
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
          tasks.add(Map.of("input",task.input(),"metadata",example));
        }
      }
      dataset.put(split,tasks);
    }
    var opts = new LinkedHashMap<>(options);
    opts.remove("engine");
    opts.remove("optimizer");
    AiClient client = (AiClient)opts.remove("client");
    var forward = options.containsKey("forwardOptions") ? Core.asMap(opts.remove("forwardOptions")) : Map.<String,Object>of();
    opts.putIfAbsent("maxMetricCalls",8L*count);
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
            "scalar",result.score(),"scores",Map.of("score",result.score()),"trace",Map.of("checks",result.info().get("checks"))));
      }
      return Map.of("rows",rows,"count",rows.size(),"sum",sum,"avg",sum/Math.max(1,rows.size()),
          "phase",params.getOrDefault("phase","train"),"candidateMap",candidate);
    });
    if (!Boolean.FALSE.equals(options.get("apply"))) agent.applyOptimization(artifact);
    return artifact;
  }
}
