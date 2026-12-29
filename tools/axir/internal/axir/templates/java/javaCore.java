package dev.axllm.ax;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class Core {
  static final class EnvironmentMeter implements AutoCloseable {
    private static final java.util.concurrent.ConcurrentMap<String, EnvironmentMeter> ACTIVE =
        new java.util.concurrent.ConcurrentHashMap<>();
    final String id = java.util.UUID.randomUUID().toString();
    private final long started = System.nanoTime();
    private Object state = _environment_diagnostics_new();

    EnvironmentMeter() { ACTIVE.put(id, this); }

    @Override
    public synchronized void close() {
      ACTIVE.remove(id);
      state = null;
    }

    synchronized Object finish(List<Map<String,Object>> turns) {
      return _environment_diagnostics_finish(state, Math.round((System.nanoTime() - started) / 1e6), turns);
    }

    synchronized void record(Object metric, Object usage) {
      if (state != null) state = _environment_diagnostics_record(state, metric, usage);
    }
  }

  static Object environmentDiagnostic(Object options, Object metric, Object usage) {
    var opts = asMap(options);
    var ctx = asMap(opts.getOrDefault("usageContext", opts.get("usage_context")));
    if (ctx.getOrDefault("runId", ctx.get("run_id")) instanceof String id) {
      var meter = EnvironmentMeter.ACTIVE.get(id);
      if (meter != null) meter.record(metric, usage);
    }
    return null;
  }


  private static final String AXIR_COVERAGE_PATH = System.getenv("AXIR_COVERAGE_FILE");
  private static final java.util.Set<String> AXIR_COVERAGE_SEEN =
      java.util.concurrent.ConcurrentHashMap.newKeySet();

  static void axirCoverageMark(String name) {
    if (AXIR_COVERAGE_PATH == null || !AXIR_COVERAGE_SEEN.add(name)) {
      return;
    }
    try {
      java.nio.file.Files.writeString(
          java.nio.file.Path.of(AXIR_COVERAGE_PATH),
          name + "\n",
          java.nio.file.StandardOpenOption.CREATE,
          java.nio.file.StandardOpenOption.APPEND);
    } catch (java.io.IOException ignored) {
      // coverage tracing must never affect behavior
    }
  }

  private Core() {}
  static Object ownedCopy(Object value) {
    if(value instanceof Map<?,?> map){Map<String,Object> out=new LinkedHashMap<>();for(var entry:map.entrySet())out.put(String.valueOf(entry.getKey()),ownedCopy(entry.getValue()));return out;}
    if(value instanceof List<?> list){List<Object> out=new ArrayList<>();for(Object item:list)out.add(ownedCopy(item));return out;}
    if(value instanceof AxMemory memory)return memory.ownedCopy();
    return value;
  }
  static Object flowDispatchGroup(Object flowValue,Object clientValue,Object groupSteps,Object state,Object options) {
    if(!(clientValue instanceof AiClient client))throw new IllegalArgumentException("Flow requires an AI client");
    var clientFactory=client.ownedWorkerFactory();if(clientFactory==null)return null;
    record Task(int index,Object plan,Map<String,Object> step,AxProgram program,AiClient client){}
    record Delivery(int position,Object report,Map<String,Object> event){}
    List<Task> tasks=new ArrayList<>();
    for(Object plan:iter(groupSteps)){
      int index=(int)asDouble(get(plan,"stepIndex",0));Object step=get(get(flowValue,"steps",List.of()),index,null);
      if(!(get(step,"program",null) instanceof AxProgram program))return null;
      var factory=program.ownedWorkerFactory();if(factory==null)return null;
      tasks.add(new Task(index,ownedCopy(plan),asMap(ownedCopy(step)),factory.get(),clientFactory.get()));
    }
    var queue=new java.util.concurrent.LinkedBlockingQueue<Delivery>();
    Object deliveryLock=new Object();boolean[] acceptingDeliveries={true};
    java.util.function.Consumer<Delivery> deliver=value->{synchronized(deliveryLock){if(acceptingDeliveries[0])queue.add(value);}};
    Runnable closeDeliveries=()->{synchronized(deliveryLock){acceptingDeliveries[0]=false;}};
    var parent=get(options,"control",null) instanceof AxRunControl c?c:null;
    var parentToken=get(options,"cancellation",get(options,"cancellationToken",get(options,"cancellation_token",null))) instanceof AxCancellationToken token?token:null;
    List<AxCancellationToken> tokens=new ArrayList<>();List<Thread> threads=new ArrayList<>();
    for(int position=0;position<tasks.size();position++){
      Task task=tasks.get(position);int slot=position;task.step().put("program",task.program());
      Object workerFlow=ownedCopy(flowValue),workerState=ownedCopy(state);
      Map<String,Object> workerOptions=asMap(ownedCopy(options));var token=new AxCancellationToken();tokens.add(token);
      workerOptions.put("cancellation",token);
      workerOptions.put("control",new AxRunControl(parent,event->deliver.accept(new Delivery(-1,null,event))));
      Thread thread=new Thread(()->{
        Object report;
        try{report=flow_execute_owned_worker(workerFlow,task.step(),task.plan(),task.client(),workerState,workerOptions);}
        catch(Throwable error){report=Map.of("error",error.toString());}
        deliver.accept(new Delivery(slot,report,null));
      },"ax-flow-worker");thread.setDaemon(true);threads.add(thread);
    }
    threads.forEach(Thread::start);
    Object[] reports=new Object[tasks.size()];int remaining=tasks.size();long deadline=Long.MAX_VALUE;
    java.util.Set<String> pending=new java.util.LinkedHashSet<>();
    try{
      while(remaining>0){
        if(((parent!=null&&parent.isAborted())||(parentToken!=null&&parentToken.cancelled()))&&deadline==Long.MAX_VALUE){deadline=System.nanoTime()+100_000_000L;tokens.forEach(token->token.cancel("Flow group cancelled"));threads.forEach(Thread::interrupt);}
        Delivery delivery=queue.poll(20,java.util.concurrent.TimeUnit.MILLISECONDS);
        if(delivery!=null){
          if(delivery.event()!=null){var event=delivery.event();String key=event.get("path")+":"+event.get("call_id");if("tool.started".equals(event.get("type")))pending.add(key);if(List.of("tool.completed","tool.failed").contains(event.get("type")))pending.remove(key);if(parent!=null)parent.emit(event);}
          else if(reports[delivery.position()]==null){
            reports[delivery.position()]=delivery.report();remaining--;
            if(get(delivery.report(),"error",null)!=null){if(deadline==Long.MAX_VALUE)deadline=System.nanoTime()+100_000_000L;tokens.forEach(token->token.cancel("Flow sibling failed"));threads.forEach(Thread::interrupt);}
            else {
              Task task = tasks.get(delivery.position());
              if (!(task.program() instanceof AxGen) && !(task.program() instanceof AxFlow))
                set(get(get(flowValue, "steps", List.of()), task.index(), null), "program", task.program());
            }
          }
        }
        if(System.nanoTime()>=deadline)closeDeliveries.run();
        if(System.nanoTime()>=deadline&&queue.isEmpty()){
          for(int position=0;position<reports.length;position++)if(reports[position]==null){reports[position]=Map.of("error","Flow cancelled; unresolved node: "+tasks.get(position).step().get("name")+"; unresolved calls: "+pending);remaining--;}
        }
      }
    }catch(InterruptedException error){
      Thread.currentThread().interrupt();
      for(int position=0;position<reports.length;position++)if(reports[position]==null)reports[position]=Map.of("error","Flow interrupted; unresolved node: "+tasks.get(position).step().get("name")+"; unresolved calls: "+pending);
    }finally{closeDeliveries.run();tokens.forEach(token->token.cancel("Flow dispatcher closed"));threads.forEach(Thread::interrupt);}
    return new ArrayList<>(java.util.Arrays.asList(reports));
  }


  static boolean truthy(Object value) {
    if (value == null) return false;
    if (value instanceof Boolean b) return b;
    if (value instanceof String s) return !s.isEmpty();
    if (value instanceof Number n) return n.doubleValue() != 0.0;
    if (value instanceof Map<?, ?> m) return !m.isEmpty();
    if (value instanceof Iterable<?> i) return i.iterator().hasNext();
    return true;
  }
  static Object truthyValue(Object value) { return truthy(value); }
  static Object not(Object value) { return !truthy(value); }
  static Object and(Object left, Object right) { return truthy(left) && truthy(right); }
  static Object or(Object left, Object right) { return truthy(left) || truthy(right); }
  static Object eq(Object left, Object right) {
    if (left instanceof Number a && right instanceof Number b) return a.doubleValue() == b.doubleValue();
    return java.util.Objects.equals(left, right);
  }
  static Object ne(Object left, Object right) { return !truthy(eq(left, right)); }
  static Object lt(Object left, Object right) { return asDouble(left) < asDouble(right); }
  static Object lte(Object left, Object right) { return asDouble(left) <= asDouble(right); }
  static Object gt(Object left, Object right) { return asDouble(left) > asDouble(right); }
  static Object gte(Object left, Object right) { return asDouble(left) >= asDouble(right); }
  static Object add(Object left, Object right) {
    if (left instanceof Number || right instanceof Number) return asDouble(left) + asDouble(right);
    return String.valueOf(left) + String.valueOf(right);
  }
  static Object mul(Object left, Object right) { return asDouble(left) * asDouble(right); }
  static Object div(Object left, Object right) {
    double denom = asDouble(right);
    return asDouble(left) / (denom == 0.0 ? 1.0 : denom);
  }
  static Object mathAbs(Object value) { return Math.abs(asDouble(value)); }
  static Object stringUTF16Units(Object value) {
    List<Object> units=new ArrayList<>();String text=String.valueOf(value);
    for(int index=0;index<text.length();index++)units.add((int)text.charAt(index));
    return units;
  }
  static Object stringUTF8Length(Object value) {
    String text=String.valueOf(value);long bytes=0;
    for(int index=0;index<text.length();){int cp=text.codePointAt(index);index+=Character.charCount(cp);bytes+=cp<128?1:cp<2048?2:cp<65536?3:4;}
    return bytes;
  }
  static Object stringCodepointLength(Object value) { String text = String.valueOf(value); return text.codePointCount(0, text.length()); }
  // Streamed text appends chunk by chunk. Java strings hold UTF-16 units, so
  // a surrogate pair a provider split across two chunks joins back into one
  // character by plain concatenation.
  static Object stringConcatStreamText(Object left, Object right) { return String.valueOf(left) + String.valueOf(right); }
  // A streamed delta never ends in half of a surrogate pair: a trailing high
  // surrogate waits for its low half, or for the end of the stream.
  static Object stringDropTrailingHighSurrogate(Object value) {
    String text = String.valueOf(value);
    return !text.isEmpty() && Character.isHighSurrogate(text.charAt(text.length() - 1)) ? text.substring(0, text.length() - 1) : text;
  }
  /**
   * The epoch milliseconds of a java.time or java.util.Date value, read as
   * TypeScript reads a Date: Instant, OffsetDateTime, ZonedDateTime and Date
   * are their instant, a LocalDateTime is in the JVM's zone (as new Date(2024,
   * 4, 9) is local), and a LocalDate is its UTC midnight (as new
   * Date("2024-05-09") parses). Null for anything else.
   */
  static Long jsDateMillis(Object value) {
    if (value instanceof java.time.Instant instant) return instant.toEpochMilli();
    if (value instanceof java.time.OffsetDateTime time) return time.toInstant().toEpochMilli();
    if (value instanceof java.time.ZonedDateTime time) return time.toInstant().toEpochMilli();
    if (value instanceof java.time.LocalDateTime time) return time.atZone(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli();
    if (value instanceof java.time.LocalDate date) return date.toEpochDay() * 86_400_000L;
    if (value instanceof java.util.Date date) return date.getTime();
    return null;
  }
  /** Date.prototype.toISOString of epoch milliseconds. */
  static String jsISOString(long millis) {
    java.time.OffsetDateTime time = java.time.Instant.ofEpochMilli(millis).atOffset(java.time.ZoneOffset.UTC);
    int year = time.getYear();
    String yearText = year < 0 ? String.format("-%06d", -year) : year > 9999 ? String.format("+%06d", year) : String.format("%04d", year);
    return String.format("%s-%02d-%02dT%02d:%02d:%02d.%03dZ", yearText, time.getMonthValue(), time.getDayOfMonth(), time.getHour(), time.getMinute(), time.getSecond(), time.getNano() / 1_000_000);
  }
  /**
   * The prompt text TypeScript writes for a Date in a date-typed field
   * (processValue in src/ax/dsp/prompt.ts): a date field's UTC day, a datetime
   * without milliseconds, and for a range with two dates the {start, end}
   * JSON of those; a range object holding anything else is its JSON with each
   * date as toISOString. Null when TS would not see a Date.
   */
  static String jsDatePromptText(String typeName, Object value) {
    if ("date".equals(typeName) || "datetime".equals(typeName)) {
      Long millis = jsDateMillis(value);
      if (millis == null) return null;
      String iso = jsISOString(millis);
      return "date".equals(typeName) ? iso.substring(0, iso.indexOf('T')) : iso.substring(0, iso.length() - 5) + "Z";
    }
    if (("dateRange".equals(typeName) || "datetimeRange".equals(typeName)) && value instanceof Map<?, ?> map && map.containsKey("start") && map.containsKey("end")) {
      Long start = jsDateMillis(map.get("start"));
      Long end = jsDateMillis(map.get("end"));
      if (start != null && end != null) {
        Map<String, Object> bounds = new LinkedHashMap<>();
        boolean dayOnly = "dateRange".equals(typeName);
        String startIso = jsISOString(start), endIso = jsISOString(end);
        bounds.put("start", dayOnly ? startIso.substring(0, 10) : startIso.substring(0, startIso.length() - 5) + "Z");
        bounds.put("end", dayOnly ? endIso.substring(0, 10) : endIso.substring(0, endIso.length() - 5) + "Z");
        return Json.pretty(bounds);
      }
      boolean dated = false;
      Map<String, Object> copied = new LinkedHashMap<>();
      for (Map.Entry<?, ?> entry : map.entrySet()) {
        Long millis = jsDateMillis(entry.getValue());
        if (millis != null) dated = true;
        copied.put(String.valueOf(entry.getKey()), millis != null ? jsISOString(millis) : entry.getValue());
      }
      if (dated) return Json.pretty(copied);
    }
    return null;
  }
  private static final java.util.concurrent.ConcurrentHashMap<String, java.time.zone.ZoneRules> DATE_ZONE_RULES = new java.util.concurrent.ConcurrentHashMap<>();
  /**
   * The UTC offset in seconds of the IANA zone {@code name} at an instant
   * (epoch milliseconds), from java.time's tz database. Only region IDs count
   * as zones (ZoneId.of would also read "GMT+5" as an offset); an unknown one
   * throws.
   */
  static Object dateZoneOffset(Object name, Object epochMillis) {
    String zone = String.valueOf(name);
    java.time.zone.ZoneRules rules = DATE_ZONE_RULES.get(zone);
    if (rules == null) {
      if (!java.time.ZoneId.getAvailableZoneIds().contains(zone)) throw new RuntimeException("unknown time zone " + zone);
      rules = java.time.ZoneId.of(zone).getRules();
      DATE_ZONE_RULES.put(zone, rules);
    }
    long seconds = (long) Math.floor(asDouble(epochMillis) / 1000.0);
    return (double) rules.getOffset(java.time.Instant.ofEpochSecond(seconds)).getTotalSeconds();
  }
  static Object mathIsFinite(Object value) { return Double.isFinite(asDouble(value)); }
  static Object mathIsNegativeZero(Object value) {
    return Double.doubleToLongBits(asDouble(value)) == Double.doubleToLongBits(-0.0);
  }
  static Object mathFloor(Object value) { return Math.floor(asDouble(value)); }
  static Object mathLog(Object value) { return Math.log(asDouble(value)); }
  static Object mathExp(Object value) { return Math.exp(asDouble(value)); }
  static Object mathSqrt(Object value) { return Math.sqrt(asDouble(value)); }
  static Object mathCos(Object value) { return Math.cos(asDouble(value)); }
  static Object mathPow(Object left, Object right) { return Math.pow(asDouble(left), asDouble(right)); }
  private static final ThreadLocal<java.util.ArrayDeque<Double>> MATH_RANDOM_VALUES =
      ThreadLocal.withInitial(java.util.ArrayDeque::new);
  static void setMathRandomValues(List<?> values) {
    java.util.ArrayDeque<Double> queue = MATH_RANDOM_VALUES.get();
    queue.clear();
    for (Object value : values) queue.add(asDouble(value));
  }
  static Object mathRandom() {
    java.util.ArrayDeque<Double> queue = MATH_RANDOM_VALUES.get();
    return queue.isEmpty() ? java.util.concurrent.ThreadLocalRandom.current().nextDouble() : queue.removeFirst();
  }
  static Object contains(Object container, Object item) {
    if (container == null) return false;
    if (container instanceof Map<?, ?> map) return map.containsKey(item);
    if (container instanceof Iterable<?> list) { for (Object value : list) if (java.util.Objects.equals(value, item)) return true; return false; }
    return String.valueOf(container).contains(String.valueOf(item));
  }
  static Object len(Object value) {
    if (value == null) return 0;
    if (value instanceof String s) return s.length();
    if (value instanceof Map<?, ?> m) return m.size();
    if (value instanceof List<?> l) return l.size();
    if (value instanceof Iterable<?> i) { int n = 0; for (Object ignored : i) n++; return n; }
    return 0;
  }
  static Object isNone(Object value) { return value == null; }
  static Object isNotNone(Object value) { return value != null; }
  static Object none() { return null; }
  static Object coalesce(Object value, Object fallback) { return value == null ? fallback : value; }

  @SuppressWarnings("unchecked")
  static Map<String, Object> asMap(Object value) {
    if (value == null) return new LinkedHashMap<>();
    if (value instanceof Map<?, ?> map) return (Map<String, Object>) map;
    return new LinkedHashMap<>();
  }
  @SuppressWarnings("unchecked")
  static List<Object> asList(Object value) {
    if (value instanceof List<?> list) return (List<Object>) list;
    if (value instanceof Iterable<?> iterable) { List<Object> out = new ArrayList<>(); for (Object item : iterable) out.add(item); return out; }
    return new ArrayList<>();
  }
  @SuppressWarnings("unchecked")
  static List<Map<String, Object>> asMapList(Object value) {
    List<Map<String, Object>> out = new ArrayList<>();
    for (Object item : asList(value)) out.add(asMap(item));
    return out;
  }
  @SuppressWarnings("unchecked")
  static List<Field> asFields(Object value) {
    if (value instanceof List<?> list) return (List<Field>) list;
    return List.of();
  }
  static int asInt(Object value) { return value instanceof Number n ? n.intValue() : Integer.parseInt(String.valueOf(value)); }
  static double asDouble(Object value) { return value instanceof Number n ? n.doubleValue() : Double.parseDouble(String.valueOf(value)); }
  static String stringStr(Object value) { return jsText(value); }

  static Object get(Object target, Object key, Object defaultValue) {
    if (target == null) return defaultValue;
    if (target instanceof Map<?, ?> map) return map.containsKey(key) ? map.get(key) : defaultValue;
    if (target instanceof List<?> list && key instanceof Number n) {
      int idx = n.intValue();
      return idx >= 0 && idx < list.size() ? list.get(idx) : defaultValue;
    }
    String k = String.valueOf(key);
    if (target instanceof Field f) {
      return switch (k) {
        case "name" -> f.name;
        case "type" -> f.type;
        case "description" -> f.description;
        case "title" -> f.title;
        case "is_optional", "isOptional" -> f.optional;
        case "is_internal", "isInternal" -> f.internal;
        case "is_cached", "isCached" -> f.cached;
        default -> defaultValue;
      };
    }
    if (target instanceof FieldType t) {
      return switch (k) {
        case "name" -> t.name;
        case "is_array", "isArray" -> t.array;
        case "options" -> t.options;
        case "fields" -> t.fields;
        case "min_length", "minLength" -> t.minLength;
        case "max_length", "maxLength" -> t.maxLength;
        case "minimum" -> t.minimum;
        case "maximum" -> t.maximum;
        case "pattern" -> t.pattern;
        case "pattern_description", "patternDescription" -> t.patternDescription;
        case "value_descriptions", "valueDescriptions" -> t.valueDescriptions;
        case "evidence" -> t.evidence;
        case "format" -> t.format;
        case "language" -> t.language;
        case "description" -> t.description;
        default -> defaultValue;
      };
    }
    if (target instanceof AxSignature s) {
      return switch (k) {
        case "description" -> s.description;
        case "inputs", "input_fields" -> s.inputs;
        case "outputs", "output_fields" -> s.outputs;
        case "force_structured", "forceStructured" -> s.forceStructured;
        default -> defaultValue;
      };
    }
    if (target instanceof AxGen g) {
      return switch (k) {
        case "signature" -> g.signature;
        case "options" -> g.options;
        case "functions" -> g.functions;
        case "prompt_template" -> g.promptTemplate;
        case "examples" -> g.examples;
        case "demos" -> g.demos;
        case "assertions" -> g.assertions;
        case "streaming_assertions", "streamingAssertions" -> g.streamingAssertions;
        case "field_processors", "fieldProcessors" -> g.fieldProcessors;
        case "feedback_processors", "feedbackProcessors" -> g.feedbackProcessors;
        case "streaming_field_processors", "streamingFieldProcessors" -> g.streamingFieldProcessors;
        case "stop_functions", "stopFunctions" -> g.stopFunctions;
        case "memory" -> g.memory;
        case "chat_log", "chatLog" -> g.chatLog;
        case "function_call_traces", "functionCallTraces" -> g.functionCallTraces;
        case "traces" -> g.traces;
        default -> defaultValue;
      };
    }
    if (target instanceof AxAgent a) {
      return switch (k) {
        case "state" -> a.state;
        case "signature" -> a.signature;
        case "distiller" -> a.distiller;
        case "executor" -> a.executor;
        case "responder" -> a.responder;
        case "options" -> a.options;
        default -> defaultValue;
      };
    }
    if (target instanceof AxCodeRuntime r) {
      return switch (k) {
        case "language" -> r.language();
        case "usageInstructions", "usage_instructions" -> r.getUsageInstructions();
        default -> defaultValue;
      };
    }
    if (target instanceof Tool t) {
      return switch (k) {
        case "name" -> t.name;
        case "namespace" -> t.namespace() == null ? defaultValue : t.namespace();
        case "execution" -> t.execution;
        case "result_policy" -> t.resultPolicy == null ? defaultValue : t.resultPolicy;
        case "description" -> t.description;
        case "parameters" -> t.schema();
        case "args" -> t.args;
        case "returns" -> t.returns;
        default -> defaultValue;
      };
    }
    return defaultValue;
  }

  @SuppressWarnings("unchecked")
  static void set(Object target, Object key, Object value) {
    if (target instanceof Map<?, ?> map) ((Map<Object, Object>) map).put(key, value);
    else throw new IllegalArgumentException("core.set target must be a map");
  }
  @SuppressWarnings("unchecked")
  static void append(Object target, Object value) {
    if (target instanceof List<?> list) ((List<Object>) list).add(value);
    else throw new IllegalArgumentException("core.append target must be a list");
  }
  static Iterable<Object> iter(Object value) {
    if (value instanceof Map<?, ?> map) {
      List<Object> keys = new ArrayList<>();
      for (Object key : map.keySet()) keys.add(key);
      return keys;
    }
    return asList(value);
  }
  static RuntimeException asRuntime(Object error) {
    if (error instanceof RuntimeException e) return e;
    return new RuntimeException(String.valueOf(error));
  }

  static Object mapMerge(Object left, Object right) {
    Map<String, Object> out = new LinkedHashMap<>(asMap(left));
    out.putAll(asMap(right));
    return out;
  }
  static Object mapContains(Object values, Object key) { return values instanceof Map<?, ?> map && map.containsKey(key); }
  static Object mapGet(Object values, Object key) { return asMap(values).get(key); }
  static Object mapDelete(Object values, Object key) { asMap(values).remove(key); return values; }
  static Object mapUpdate(Object target, Object values) { asMap(target).putAll(asMap(values)); return target; }
  static Object mapKeys(Object values) { return new ArrayList<>(asMap(values).keySet()); }
  static Object mapValues(Object values) { return new ArrayList<>(asMap(values).values()); }
  static Object listGet(Object values, Object index, Object defaultValue) {
    List<Object> list = asList(values);
    int i = asInt(index);
    return i >= 0 && i < list.size() ? list.get(i) : defaultValue;
  }
  static Object listGet(Object values, Object index) { return listGet(values, index, null); }
  static Object typeIs(Object value, Object typeName) {
    return switch (String.valueOf(typeName)) {
      case "object" -> value instanceof Map<?, ?>;
      case "list" -> value instanceof List<?>;
      case "string" -> value instanceof String;
      case "number" -> value instanceof Number && !(value instanceof Boolean);
      case "boolean" -> value instanceof Boolean;
      case "null" -> value == null;
      case "json" -> value == null || value instanceof Map<?, ?> || value instanceof List<?> || value instanceof String || value instanceof Number || value instanceof Boolean;
      // A java.time or java.util.Date value, which a date or datetime field
      // takes where TypeScript takes a Date.
      case "date" -> jsDateMillis(value) != null;
      default -> false;
    };
  }
  static boolean regexMatch(Object pattern, Object value) { return value instanceof String s && Pattern.compile(String.valueOf(pattern)).matcher(s).find(); }
  // As JavaScript's String.prototype.trim: white space and line terminators,
  // not other control characters.
  static Object stringTrim(Object value) {
    String text = String.valueOf(value);
    int start = 0, end = text.length();
    while (start < end && isJsWhitespace(text.charAt(start))) start++;
    while (end > start && isJsWhitespace(text.charAt(end - 1))) end--;
    return text.substring(start, end);
  }
  static boolean isJsWhitespace(char c) {
    switch (c) {
      case '\t': case '\n': case '\u000b': case '\f': case '\r': case ' ': case '\u00a0': case '\u1680':
      case '\u2028': case '\u2029': case '\u202f': case '\u205f': case '\u3000': case '\ufeff':
        return true;
      default:
        return c >= '\u2000' && c <= '\u200a';
    }
  }
  static Object stringJoin(Object sep, Object values) { List<String> parts = new ArrayList<>(); for (Object item : asList(values)) parts.add(String.valueOf(item)); return String.join(String.valueOf(sep), parts); }
  static Object stringLower(Object value) { return String.valueOf(value).toLowerCase(java.util.Locale.ROOT); }
  static Object stringLowerCamel(Object values) {
    List<Object> words = asList(values);
    if (words.isEmpty()) return "";
    StringBuilder out = new StringBuilder(String.valueOf(words.get(0)).toLowerCase(java.util.Locale.ROOT));
    for (int i = 1; i < words.size(); i++) {
      String lower = String.valueOf(words.get(i)).toLowerCase(java.util.Locale.ROOT);
      if (!lower.isEmpty()) out.append(Character.toUpperCase(lower.charAt(0))).append(lower.substring(1));
    }
    return out.toString();
  }
  static Object stringTitleFromCamel(Object value) {
    String text = String.valueOf(value).replaceAll("Code$", " Code").replaceAll("([a-z0-9])([A-Z])", "$1 $2").trim();
    return text.isEmpty() ? text : Character.toUpperCase(text.charAt(0)) + text.substring(1);
  }
  static Object stringEndsWith(Object value, Object suffix) { return String.valueOf(value).endsWith(String.valueOf(suffix)); }
  static Object stringStartsWith(Object value, Object prefix) { return value instanceof String s && s.startsWith(String.valueOf(prefix)); }
  static Object stringReplace(Object value, Object oldValue, Object newValue) { return String.valueOf(value).replace(String.valueOf(oldValue), String.valueOf(newValue)); }
  static Object stringSlice(Object value, Object start, Object end) {
    String text = String.valueOf(value);
    int s = Math.max(0, Math.min(text.length(), asInt(start)));
    if (end == null) return text.substring(s);
    int e = Math.max(s, Math.min(text.length(), asInt(end)));
    return text.substring(s, e);
  }
  static Object stringSlice(Object value, Object start) { return stringSlice(value, start, null); }
  static Object stringRemoveSuffix(Object value, Object suffix) {
    String text = String.valueOf(value), suf = String.valueOf(suffix);
    Map<String, Object> out = new LinkedHashMap<>();
    if (!suf.isEmpty() && text.endsWith(suf)) { out.put("value", text.substring(0, text.length() - suf.length())); out.put("removed", true); }
    else { out.put("value", text); out.put("removed", false); }
    return out;
  }
  static Object stringWords(Object value) { return Arrays.asList(String.valueOf(value).split("\\s+")); }
  static Object stringDefaultIfEmpty(Object value, Object fallback) { String text = String.valueOf(value).trim(); return text.isEmpty() ? fallback : text; }
  // Each {} takes the next argument's jsText, from left to right and inserted
  // as is (never read as a template); {{ and }} write one brace, any other
  // brace is kept, and a {} past the last argument stays {}.
  static Object stringFormat(Object template, Object... args) {
    String text = String.valueOf(template);
    StringBuilder out = new StringBuilder();
    int next = 0;
    for (int i = 0; i < text.length(); ) {
      if (i + 1 < text.length()) {
        String pair = text.substring(i, i + 2);
        if (pair.equals("{{")) { out.append('{'); i += 2; continue; }
        if (pair.equals("}}")) { out.append('}'); i += 2; continue; }
        if (pair.equals("{}")) {
          out.append(next < args.length ? jsText(args[next++]) : "{}");
          i += 2;
          continue;
        }
      }
      out.append(text.charAt(i));
      i++;
    }
    return out.toString();
  }
  // A value's text in string.format and string.str, as every port writes it:
  // a string as is, null as "null", a boolean as "true" or "false", a number
  // as JavaScript's String(x), and a list or map as compact JSON with its keys
  // in insertion order (JSON.stringify).
  static String jsText(Object value) {
    if (value == null) return "null";
    if (value instanceof List<?> || value instanceof Map<?, ?>) return Json.stringify(value);
    return display(value);
  }
  static String display(Object value) {
    if (value instanceof Number n) return Json.numberText(n);
    return String.valueOf(value);
  }
  static Object stringSplit(Object value, Object sep) { return Arrays.asList(String.valueOf(value).split(Pattern.quote(String.valueOf(sep)), -1)); }
  static Object stringSplitOnce(Object value, Object sep) {
    String text = String.valueOf(value), s = String.valueOf(sep);
    int idx = text.indexOf(s);
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("found", idx >= 0);
    out.put("left", idx >= 0 ? text.substring(0, idx) : text);
    out.put("right", idx >= 0 ? text.substring(idx + s.length()) : "");
    return out;
  }
  // JS indexOf in UTF-16 units, the same units as len and string.slice: the
  // needle's index at or after start (a negative start searches from 0), else -1.
  static Object stringIndexOf(Object value, Object needle, Object start) {
    int from = start == null ? 0 : Math.max(0, asInt(start));
    return String.valueOf(value).indexOf(String.valueOf(needle), from);
  }
  static Object stringIndexOf(Object value, Object needle) { return stringIndexOf(value, needle, 0); }
  static Object stringSplitTrimNonEmpty(Object value, Object sep) {
    List<Object> out = new ArrayList<>();
    for (String part : String.valueOf(value).split(Pattern.quote(String.valueOf(sep)))) if (!part.trim().isEmpty()) out.add(part.trim());
    return out;
  }
  static Object stringFindOutsideQuotes(Object text, Object needle) {
    String s = String.valueOf(text), n = String.valueOf(needle);
    Character quote = null; boolean escaped = false;
    for (int i = 0; i < s.length(); i++) {
      char ch = s.charAt(i);
      if (escaped) { escaped = false; continue; }
      if (ch == '\\') { escaped = true; continue; }
      if (quote != null) { if (ch == quote) quote = null; continue; }
      if (ch == '\'' || ch == '"') { quote = ch; continue; }
      if (s.startsWith(n, i)) return i;
    }
    if (quote != null) throw new AxSignatureError("Unterminated string");
    return -1;
  }
  static Object stringSplitOutsideQuotes(Object text, Object sep) {
    String s = String.valueOf(text); char separator = String.valueOf(sep).charAt(0);
    List<Object> out = new ArrayList<>(); StringBuilder cur = new StringBuilder(); Character quote = null; boolean escaped = false;
    for (int i = 0; i < s.length(); i++) {
      char ch = s.charAt(i);
      if (escaped) { cur.append(ch); escaped = false; continue; }
      if (ch == '\\') { cur.append(ch); escaped = true; continue; }
      if (quote != null) { cur.append(ch); if (ch == quote) quote = null; continue; }
      if (ch == '\'' || ch == '"') { cur.append(ch); quote = ch; continue; }
      if (ch == separator) { String item = cur.toString().trim(); if (!item.isEmpty()) out.add(item); cur = new StringBuilder(); continue; }
      cur.append(ch);
    }
    if (quote != null) throw new AxSignatureError("Unterminated string");
    String item = cur.toString().trim(); if (!item.isEmpty()) out.add(item);
    return out;
  }
  static Object stringSplitTopLevel(Object text, Object sep) {
    String s = String.valueOf(text), delimiter = String.valueOf(sep);
    List<Object> out = new ArrayList<>(); StringBuilder cur = new StringBuilder(); Character quote = null; boolean escaped = false;
    int parenDepth = 0, braceDepth = 0;
    for (int i = 0; i < s.length();) {
      char ch = s.charAt(i);
      if (escaped) { cur.append(ch); escaped = false; i++; continue; }
      if (ch == '\\') { cur.append(ch); escaped = true; i++; continue; }
      if (quote != null) { cur.append(ch); if (ch == quote) quote = null; i++; continue; }
      if (ch == '\'' || ch == '"') { cur.append(ch); quote = ch; i++; continue; }
      if (ch == '(') parenDepth++;
      else if (ch == ')' && parenDepth > 0) parenDepth--;
      else if (ch == '{') braceDepth++;
      else if (ch == '}' && braceDepth > 0) braceDepth--;
      if (!delimiter.isEmpty() && parenDepth == 0 && braceDepth == 0 && s.startsWith(delimiter, i)) {
        out.add(cur.toString().trim()); cur = new StringBuilder(); i += delimiter.length(); continue;
      }
      cur.append(ch); i++;
    }
    if (quote != null) throw new AxSignatureError("Unterminated string");
    out.add(cur.toString().trim());
    return out;
  }
  static Object stringExtractLeadingGroup(Object text, Object open, Object close) {
    String s = String.valueOf(text), opening = String.valueOf(open), closing = String.valueOf(close);
    Map<String, Object> out = new LinkedHashMap<>();
    if (opening.isEmpty() || closing.isEmpty() || !s.startsWith(opening)) {
      out.put("found", false); out.put("balanced", true); out.put("group", ""); out.put("rest", s); return out;
    }
    Character quote = null; boolean escaped = false; int depth = 0;
    for (int i = 0; i < s.length(); i++) {
      char ch = s.charAt(i);
      if (escaped) { escaped = false; continue; }
      if (ch == '\\') { escaped = true; continue; }
      if (quote != null) { if (ch == quote) quote = null; continue; }
      if (ch == '\'' || ch == '"') { quote = ch; continue; }
      if (s.startsWith(opening, i)) { depth++; i += opening.length() - 1; continue; }
      if (s.startsWith(closing, i)) {
        depth--;
        if (depth == 0) {
          out.put("found", true); out.put("balanced", true); out.put("group", s.substring(opening.length(), i)); out.put("rest", s.substring(i + closing.length())); return out;
        }
        i += closing.length() - 1;
      }
    }
    if (quote != null) throw new AxSignatureError("Unterminated string");
    out.put("found", true); out.put("balanced", false); out.put("group", s.substring(opening.length())); out.put("rest", ""); return out;
  }
  static Object stringConsumeOptionalQuotedPrefix(Object text) {
    String s = String.valueOf(text);
    Map<String, Object> out = new LinkedHashMap<>();
    if (s.isEmpty() || (s.charAt(0) != '\'' && s.charAt(0) != '"')) { out.put("value", null); out.put("rest", s); out.put("found", false); return out; }
    char quote = s.charAt(0); boolean escaped = false; StringBuilder val = new StringBuilder();
    for (int i = 1; i < s.length(); i++) {
      char ch = s.charAt(i);
      if (escaped) { val.append(ch); escaped = false; }
      else if (ch == '\\') escaped = true;
      else if (ch == quote) { out.put("value", val.toString()); out.put("rest", s.substring(i + 1)); out.put("found", true); return out; }
      else val.append(ch);
    }
    throw new AxSignatureError("Unterminated string");
  }
  static Object stringExtractQuotedSuffix(Object text) {
    String s = String.valueOf(text); boolean escaped = false;
    for (int i = 0; i < s.length(); i++) {
      char ch = s.charAt(i);
      if (escaped) { escaped = false; continue; }
      if (ch == '\\') { escaped = true; continue; }
      if (ch == '\'' || ch == '"') {
        Map<String, Object> consumed = asMap(stringConsumeOptionalQuotedPrefix(s.substring(i)));
        Map<String, Object> out = new LinkedHashMap<>(consumed);
        out.put("index", i); out.put("head", s.substring(0, i)); return out;
      }
    }
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("value", null); out.put("index", null); out.put("rest", ""); out.put("head", s); out.put("found", false);
    return out;
  }
  static Object regexReplace(Object pattern, Object repl, Object value) { return String.valueOf(value).replaceAll(String.valueOf(pattern), Matcher.quoteReplacement(String.valueOf(repl))); }
  static Object sortedStrings(Object values) { List<String> out = new ArrayList<>(); for (Object item : asList(values)) out.add(String.valueOf(item)); out.sort(String::compareTo); return out; }
  static Object jsonParse(Object value) {
    String text = String.valueOf(value).trim();
    String fence = String.valueOf((char) 96).repeat(3);
    if (text.startsWith(fence)) {
      text = text.replace(String.valueOf((char) 96), "").trim();
      if (text.startsWith("json")) text = text.substring(4).trim();
    }
    return Json.parse(text);
  }
  static Object jsonParseStrict(Object value) { return Json.parse(String.valueOf(value).trim()); }
  static Object jsonStringify(Object value) { return Json.stringify(value); }
  static Object jsonStableStringify(Object value) { return Json.stableStringify(value); }
  static boolean sameReference(Object left, Object right) { return left == right; }
  static Object jsonPretty(Object value) { return Json.pretty(value); }

  static Object signatureError(Object message) { return new AxSignatureError(String.valueOf(message)); }
  static Object validationError(Object message) { return new AxValidationError(String.valueOf(message)); }
  static Object decisionRefusalError(Object path, Object provenance) { return new AxGen.AxDecisionRefusalError(String.valueOf(path), asMap(provenance)); }
  static Object runtimeError(Object message) { return new RuntimeException(String.valueOf(message)); }
  static Object exceptionMessage(Object error) { return error instanceof Throwable t ? t.getMessage() : String.valueOf(error); }
  // The same error with a new message and the original as its cause. It keeps
  // its class and the Ax error fields, so existing handlers still catch it (TS
  // wraps it in AxGenerateError, which the ports adopt at the next major). An
  // error this cannot rebuild becomes a RuntimeException.
  static Object exceptionGenerate(Object error, Object message) {
    if (error instanceof AxExecutionDeniedError) return error;
    return new AxGenerateError(String.valueOf(message), error instanceof Throwable cause ? cause : null);
  }
  static Object exceptionRewrap(Object error, Object message) {
    String text = String.valueOf(message);
    if (!(error instanceof Throwable original)) return new RuntimeException(text);
    RuntimeException wrapped = rebuildError(original, text);
    try {
      wrapped.initCause(original);
      return wrapped;
    } catch (IllegalStateException causeAlreadySet) {
      return new RuntimeException(text, original);
    }
  }
  private static RuntimeException rebuildError(Throwable error, String message) {
    Class<?> type = error.getClass();
    if (error instanceof AxAIServiceError ai) {
      if (type == AxAIServiceStatusError.class) return new AxAIServiceStatusError(message, ai.status, ai.code, ai.responseBody, ai.request, ai.retryable);
      if (type == AxAIServiceTimeoutError.class) return new AxAIServiceTimeoutError(message, ai.status, ai.code, ai.responseBody, ai.request, ai.retryable);
      if (type == AxAIServiceAuthenticationError.class) return new AxAIServiceAuthenticationError(message, ai.status, ai.code, ai.responseBody, ai.request);
      if (type == AxAIServiceStreamTerminatedError.class) return new AxAIServiceStreamTerminatedError(message, ai.responseBody, ai.retryable);
      if (type == AxAIServiceResponseError.class) return new AxAIServiceResponseError(message, ai.responseBody);
      if (type == AxAIServiceNetworkError.class) return new AxAIServiceNetworkError(message);
      if (type == AxAIRefusalError.class) return new AxAIRefusalError(message, ai.responseBody);
      if (type == AxUnsupportedCapabilityError.class) return new AxUnsupportedCapabilityError(message);
      if (type == AxAIServiceError.class) return new AxAIServiceError(message, ai.status, ai.code, ai.responseBody, ai.request, ai.retryable);
    }
    if (type == AxValidationError.class) return new AxValidationError(message);
    if (type == AxSignatureError.class) return new AxSignatureError(message);
    if (type == TemplateError.class) return new TemplateError(message);
    if (type == RuntimeException.class) return new RuntimeException(message);
    // Any other RuntimeException keeps its class when its public (String)
    // constructor rebuilds it with exactly this message.
    if (error instanceof RuntimeException) {
      try {
        Object rebuilt = type.getConstructor(String.class).newInstance(message);
        if (rebuilt instanceof RuntimeException same && message.equals(same.getMessage())) return same;
      } catch (ReflectiveOperationException | RuntimeException | LinkageError unsupported) {
        // falls back to a plain RuntimeException
      }
    }
    return new RuntimeException(message);
  }
  static Object exceptionIsDenied(Object error) {
    return error instanceof AxExecutionDeniedError;
  }

  static Object exceptionIsAborted(Object error) {
    Object current=error;
    while(current instanceof Throwable throwable){if(throwable instanceof AxAIServiceAbortedError || throwable instanceof java.util.concurrent.CancellationException)return true;current=throwable.getCause();}
    return false;
  }
  // TS AxGen retries only 5xx status, network, timeout and stream-termination errors.
  // The HTTP client's IOException (a failed connection, its timeout), which chat
  // and embed throw until the next major version, is TS's network or timeout
  // error.
  static Object exceptionIsInfrastructure(Object error) {
    Object current=error;
    while(current instanceof Throwable throwable){
      if(throwable instanceof AxAIServiceStatusError status)return status.status!=null&&status.status>=500&&status.status<600;
      if(throwable instanceof AxAIServiceNetworkError||throwable instanceof AxAIServiceTimeoutError||throwable instanceof AxAIServiceStreamTerminatedError)return true;
      if(throwable instanceof java.io.IOException)return true;
      current=throwable.getCause();
    }
    return false;
  }
  // TS AxGen retries a model refusal inside its validation loop.
  static Object exceptionIsValidation(Object error) {
    Object current=error;
    while(current instanceof Throwable throwable){
      if(throwable instanceof AxValidationError)return true;
      if(throwable.getCause()==null || throwable.getCause()==throwable)break;
      current=throwable.getCause();
    }
    return false;
  }
  static Object exceptionIsRefusal(Object error) {
    Object current=error;
    while(current instanceof Throwable throwable){
      if(throwable instanceof AxAIRefusalError)return true;
      current=throwable.getCause();
    }
    return false;
  }
  static Object aiErrorResponse(Object message) { return new AxAIServiceResponseError(String.valueOf(message)); }
  static Object aiErrorResponse(Object message, Object responseBody) { return new AxAIServiceResponseError(String.valueOf(message), responseBody); }
  static Object aiErrorRefusal(Object message, Object responseBody) { return new AxAIRefusalError(String.valueOf(message), responseBody); }
  static Object aiErrorStream(Object message, Object responseBody, Object retryable) { return new AxAIServiceStreamTerminatedError(String.valueOf(message), responseBody, truthy(retryable)); }
  static Object aiErrorUnsupported(Object message) { return new AxUnsupportedCapabilityError(String.valueOf(message)); }
  static Object aiErrorAuth(Object message, Object status, Object code, Object responseBody, Object request) { return new AxAIServiceAuthenticationError(String.valueOf(message), status == null ? null : asInt(status), code == null ? null : String.valueOf(code), responseBody, _ai_error_request(request, null)); }
  static Object aiErrorTimeout(Object message, Object status, Object code, Object responseBody, Object request, Object retryable) { return new AxAIServiceTimeoutError(String.valueOf(message), status == null ? null : asInt(status), code == null ? null : String.valueOf(code), responseBody, _ai_error_request(request, null), truthy(retryable)); }
  static Object aiErrorStatus(Object message, Object status, Object code, Object responseBody, Object request, Object retryable) { return new AxAIServiceStatusError(String.valueOf(message), status == null ? null : asInt(status), code == null ? null : String.valueOf(code), responseBody, _ai_error_request(request, null), truthy(retryable)); }

  static Object aiErrorTokenLimit(Object message, Object status, Object code, Object responseBody) {
    return new AxTokenLimitError(String.valueOf(message), asInt(status), code == null ? null : String.valueOf(code), responseBody);
  }

  static Object recordNew(Object name, Object values) {
    Map<String, Object> v = asMap(values);
    return switch (String.valueOf(name)) {
      case "FieldType" -> fieldTypeFromMap(v);
      case "Field" -> fieldFromMap(v);
      case "AxSignature" -> new AxSignature((String) v.get("description"), asFields(v.get("inputs")), asFields(v.get("outputs")));
      default -> throw new AxSignatureError("Unknown record type: " + name);
    };
  }
  static FieldType fieldTypeFromMap(Map<String, Object> v) {
    FieldType t = new FieldType((String) v.getOrDefault("name", v.getOrDefault("type", "string")));
    t.array = truthy(v.getOrDefault("is_array", v.getOrDefault("isArray", false)));
    Object opts = v.get("options"); if (opts instanceof List<?> list) { List<String> out = new ArrayList<>(); for (Object item : list) out.add(String.valueOf(item)); t.options = out; }
    Object fields = v.get("fields"); if (fields instanceof Map<?, ?> map) t.fields = asMap(map);
    if (v.get("minLength") != null || v.get("min_length") != null) t.minLength = asInt(v.getOrDefault("minLength", v.get("min_length")));
    if (v.get("maxLength") != null || v.get("max_length") != null) t.maxLength = asInt(v.getOrDefault("maxLength", v.get("max_length")));
    if (v.get("minimum") != null) t.minimum = asDouble(v.get("minimum"));
    if (v.get("maximum") != null) t.maximum = asDouble(v.get("maximum"));
    Object descriptions = v.getOrDefault("valueDescriptions", v.get("value_descriptions"));
    if (descriptions != null) {
      t.valueDescriptions = new LinkedHashMap<>();
      for (var entry : asMap(descriptions).entrySet()) t.valueDescriptions.put(entry.getKey(), (String) entry.getValue());
    }
    t.evidence = v.get("evidence") == null ? null : new LinkedHashMap<>(asMap(v.get("evidence")));
    t.pattern = (String) v.get("pattern");
    t.patternDescription = (String) v.getOrDefault("patternDescription", v.get("pattern_description"));
    t.format = (String) v.get("format");
    t.language = (String) v.get("language");
    t.description = (String) v.get("description");
    return t;
  }
  static Field fieldFromMap(Map<String, Object> v) {
    Object typ = v.get("type");
    FieldType fieldType = typ instanceof FieldType ft ? ft : typ instanceof Map<?, ?> map ? fieldTypeFromMap(asMap(map)) : new FieldType("string");
    return new Field(
      String.valueOf(v.get("name")),
      fieldType,
      (String) v.get("description"),
      (String) v.get("title"),
      truthy(v.getOrDefault("is_optional", v.getOrDefault("isOptional", false))),
      truthy(v.getOrDefault("is_internal", v.getOrDefault("isInternal", false))),
      truthy(v.getOrDefault("is_cached", v.getOrDefault("isCached", false)))
    );
  }
  static Object fieldsFromMap(Object fields) {
    List<Object> out = new ArrayList<>();
    for (Map.Entry<String, Object> e : asMap(fields).entrySet()) {
      Object item = e.getValue();
      if (item instanceof Field f) out.add(f);
      else if (item instanceof FieldType ft) out.add(new Field(e.getKey(), ft, ft.description, false, false, false));
      else if (item instanceof Map<?, ?> map) { Map<String, Object> v = asMap(map); v.putIfAbsent("name", e.getKey()); out.add(fieldFromMap(v)); }
    }
    return out;
  }
  static Object fieldItem(Object field) {
    // Structured validation describes a nested field as a {name, title, type}
    // map; its item is the same map with a scalar type.
    if (field instanceof Map<?, ?> map) {
      Map<String, Object> item = new LinkedHashMap<>(asMap(map));
      Object type = item.get("type");
      if (type instanceof FieldType fieldType) {
        FieldType scalar = fieldType.copy();
        scalar.array = false;
        item.put("type", scalar);
      } else if (type instanceof Map<?, ?> typeMap) {
        Map<String, Object> scalar = new LinkedHashMap<>(asMap(typeMap));
        scalar.remove("isArray");
        scalar.put("is_array", false);
        item.put("type", scalar);
      }
      return item;
    }
    Field f = (Field) field;
    FieldType t = f.type.copy();
    t.array = false;
    return new Field(f.name, t, f.description, f.title, f.optional, f.internal, f.cached);
  }
  // A field name's title as TS's toTitle writes it (src/ax/dsp/sig.ts):
  // underscores become spaces, and a word starts at a capital after a lowercase
  // letter or digit, at the last capital of a run that begins a word, and at each
  // run of digits; words are separated by one space. userID is "User ID",
  // parseHTTPResponse "Parse HTTP Response", item123 "Item 123", field_2 "Field 2".
  private static final Pattern TITLE_CAMEL_BOUNDARY = Pattern.compile("([a-z0-9])([A-Z])");
  private static final Pattern TITLE_ACRONYM_BOUNDARY = Pattern.compile("([A-Z])([A-Z][a-z])");
  private static final Pattern TITLE_DIGIT_BOUNDARY = Pattern.compile("([^0-9])([0-9])");
  private static final Pattern TITLE_SPACES = Pattern.compile("\\s+");

  static String title(String name) {
    String text = name == null ? "" : name.replace("_", " ");
    text = TITLE_CAMEL_BOUNDARY.matcher(text).replaceAll("$1 $2");
    text = TITLE_ACRONYM_BOUNDARY.matcher(text).replaceAll("$1 $2");
    text = TITLE_DIGIT_BOUNDARY.matcher(text).replaceAll("$1 $2");
    text = TITLE_SPACES.matcher(text).replaceAll(" ").trim();
    return text.isEmpty() ? text : text.substring(0, 1).toUpperCase() + text.substring(1);
  }
  static Object descriptionAppend(Object base, Object hint) {
    if (hint == null || String.valueOf(hint).trim().isEmpty()) return base;
    if (base == null || String.valueOf(base).trim().isEmpty()) return String.valueOf(hint);
    String text = String.valueOf(base).trim();
    if (!text.endsWith(".")) text += ".";
    return text + " " + hint;
  }
  // JavaScript's encodeURIComponent: every UTF-8 byte except A-Z a-z 0-9 and
  // - _ . ! ~ * ' ( ) becomes %XX.
  static Object urlEncodeComponent(Object value) {
    String text = value == null ? "" : String.valueOf(value);
    StringBuilder out = new StringBuilder();
    for (byte raw : text.getBytes(java.nio.charset.StandardCharsets.UTF_8)) {
      int c = raw & 0xff;
      boolean alnum = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
      if (alnum || "-_.!~*'()".indexOf(c) >= 0) out.append((char) c);
      else out.append('%').append("0123456789ABCDEF".charAt(c >> 4)).append("0123456789ABCDEF".charAt(c & 15));
    }
    return out.toString();
  }
  static Object urlValid(Object value) { return value instanceof String s && Pattern.compile("^[a-zA-Z][a-zA-Z0-9+.-]*://").matcher(s).find(); }
  static Object validImage(Object value) { return value instanceof Map<?, ?> map && map.containsKey("mimeType") && map.containsKey("data"); }
  static Object validAudio(Object value) { return value instanceof String || (value instanceof Map<?, ?> map && (map.containsKey("data") || map.containsKey("id"))); }
  static Object validFile(Object value) { return value instanceof Map<?, ?> map && map.containsKey("mimeType") && (map.containsKey("data") ^ map.containsKey("fileUri")); }
  static Object validUrlShape(Object value) { return value instanceof String || (value instanceof Map<?, ?> map && map.containsKey("url")); }

  static Object objectCallMethod(Object target, Object methodName, Object... args) {
    // AxGen renders with the selected structured-output rung's options.
    if (target instanceof PromptTemplate p && "render".equals(String.valueOf(methodName))) return p.render(asMap(args.length > 0 ? args[0] : null), args.length > 1 ? asMap(args[1]) : null);
    if (target instanceof AxFlow.Mapper mapper && "call".equals(String.valueOf(methodName))) return mapper.apply(asMap(args.length > 0 ? args[0] : null));
    if (target instanceof AxGen.FunctionResultFormatter formatter && "format_result".equals(String.valueOf(methodName))) {
      return formatter.format(args.length > 0 ? args[0] : null);
    }
    if (target instanceof AxGen.ResultPickerCallback picker && "call".equals(String.valueOf(methodName))) {
      Map<String, Object> payload = asMap(args.length > 0 ? args[0] : null);
      return picker.pick(asMapList(payload.get("results")));
    }
    if ("call".equals(String.valueOf(methodName)) && target instanceof java.util.function.Function<?, ?> function) {
      @SuppressWarnings("unchecked") var callback = (java.util.function.Function<Object, Object>) function;
      return callback.apply(args[0]);
    }
    if ("call".equals(String.valueOf(methodName)) && target instanceof java.util.function.Consumer<?> consumer) {
      @SuppressWarnings("unchecked") var callback = (java.util.function.Consumer<Object>) consumer;
      callback.accept(args[0]);
      return null;
    }
    throw new RuntimeException("unsupported method call: " + methodName);
  }
  static Object programComponents(Object program) {
    if (program instanceof AxProgram axProgram) return axProgram.getOptimizableComponents();
    return List.of();
  }
  static Object programApplyComponents(Object program, Object componentMap) {
    if (program instanceof AxProgram axProgram) axProgram.applyOptimizedComponents(asMap(componentMap));
    return Map.of();
  }
  static Object flowProgramRevision(Object program) {
    if (program instanceof AxGen gen) return _gen_cache_revision(gen);
    if (program instanceof AxFlow flow) return _flow_cache_revision(flow.state);
    return programSignature(program);
  }

  static Object flowChildReport(Object program) {
    return program instanceof AxFlow flow ? flow.state.get("last_run_report") : null;
  }

  static Object flowNestedState(Object program) {
    return program instanceof AxFlow flow ? flow.state : null;
  }

  static Object flowAgentState(Object program) {
    return program instanceof AxAgent agent ? agent.state : null;
  }

  static Object flowNow() {
    return System.nanoTime() / 1_000_000L;
  }

  static Object agentRerank(Object client, Object query, Object candidates, Object options) {
    return _flow_public_rerank(client, query, candidates, options);
  }

  static Object flowForwardRewrite(Object owner, Object client, Object values, Object options, Object specs) {
    List<Object> nodes = new ArrayList<>();
    for (Object spec : asList(specs)) {
      var node = new LinkedHashMap<>(asMap(spec));
      var program = Ax.ax(String.valueOf(node.get("signature")));
      if (node.containsKey("examples")) {
        var examples = new ArrayList<Map<String, Object>>();
        for (var example : asList(node.get("examples"))) examples.add(asMap(example));
        program.setExamples(examples);
      }
      node.put("program", program);
      nodes.add(node);
    }
    return _flow_execution_synthetic_forward(owner, client, values, options, nodes);
  }

  static Object flowRunPreparedNode(Object flow, Object prepared, Object client, Object state) {
    if (get(prepared, "program", null) instanceof AxGen gen) {
      var node = new LinkedHashMap<>(asMap(prepared));
      node.put("program", gen.forkForFlow());
      prepared = node;
    }
    return _flow_forward_prepared_node(flow, prepared, client, state);
  }

  static Object flowGeneratorOptions(Object program) {
    if (!(program instanceof AxGen gen) || !gen.functions.isEmpty() || gen.executionContext != null) return null;
    return gen.options;
  }

  // An AxGen's or AxAgent's signature text. Any other program (a nested flow,
  // a custom program) has none, and its undeclared step is a barrier.
  static Object programSignature(Object program) {
    if (program instanceof AxGen gen) return gen.signature.toString();
    if (program instanceof AxAgent agent) return String.valueOf(signature_to_string(agent.signature));
    return null;
  }
  static Object aiCompleteOnce(Object client, Object request, Object options) {
    try {
      // As in TS, a streamed forward folds the stream's chunks into one response.
      if (truthy(get(get(request, "model_config", Map.of()), "stream", false)) && client instanceof AiClient streaming) {
        List<Object> events = new ArrayList<>();
        for (Map<String, Object> event : streaming.stream(asMap(request))) events.add(event);
        return chat_response_to_completion(fold_chat_response_stream(events));
      }
      if (client instanceof AxAIService service) return chat_response_to_completion(service.chat(asMap(request), asMap(options)));
      if (client instanceof AiClient ai) return ai.complete(asMap(request));
      throw new RuntimeException("client does not implement AiClient");
    } catch (RuntimeException e) {
      throw e;
    } catch (Exception e) {
      throw new RuntimeException(e.getMessage(), e);
    }
  }
  /** Pull handle over an open provider stream: next() returns the next chunk, or null at the end. */
  static final class ChatStreamHandle {
    private final AxChatStream stream;
    private final java.util.Iterator<Map<String, Object>> iterator;
    private boolean closed;

    ChatStreamHandle(AxChatStream stream) {
      this.stream = stream;
      this.iterator = stream.iterator();
    }

    Map<String, Object> next() {
      if (closed || !iterator.hasNext()) return null;
      return iterator.next();
    }

    void close() {
      if (closed) return;
      closed = true;
      stream.close();
    }
  }
  // streaming_forward reads the provider stream chunk by chunk. openStream()
  // returns a pull-based AxChatStream (an HTTP provider reads each SSE event
  // as it arrives) with the call options and cancellation token, as
  // complete_once passes them to chat(); a client without streaming answers
  // with its chat response as one chunk.
  static Object aiStreamOpen(Object client, Object request, Object options) {
    if (!(client instanceof AiClient ai)) throw new RuntimeException("client does not implement AiClient");
    Map<String, Object> callOptions = new LinkedHashMap<>(asMap(options));
    Object token = callOptions.getOrDefault("cancellation", callOptions.getOrDefault("cancellationToken", callOptions.get("cancellation_token")));
    AxCancellationToken cancellation = token instanceof AxCancellationToken value ? value : null;
    try {
      AxChatStream stream = ai.openStream(asMap(request), callOptions, cancellation);
      if (stream == null) throw new AxAIServiceResponseError("AI client returned no stream");
      return new ChatStreamHandle(stream);
    } catch (RuntimeException error) {
      throw error;
    } catch (Exception error) {
      throw new RuntimeException(error.getMessage(), error);
    }
  }
  // Provider errors surface here as the client raised them, so the exception
  // intrinsics classify them as they do for complete_once.
  static Object aiStreamNext(Object handle) {
    if (!(handle instanceof ChatStreamHandle stream)) throw new IllegalArgumentException("not an open AI stream");
    return stream.next();
  }
  static Object aiStreamClose(Object handle) {
    if (handle instanceof ChatStreamHandle stream) {
      try {
        stream.close();
      } catch (RuntimeException ignored) {
        // closing an abandoned stream is best effort
      }
    }
    return null;
  }
  // The sink receives each {version, index, delta} envelope; its errors
  // propagate, so a consumer that stops aborts the run.
  @SuppressWarnings("unchecked")
  static Object axgenEmitDelta(Object sink, Object envelope) {
    if (sink == null) return null;
    if (!(sink instanceof java.util.function.Consumer<?> consumer)) throw new IllegalArgumentException("streaming sink must be a Consumer");
    ((java.util.function.Consumer<Object>) consumer).accept(envelope);
    return null;
  }
  // TS field processors take (value, {values, sessionId, done}); a
  // one-argument callback gets the value alone. A null result is undefined.
  @SuppressWarnings("unchecked")
  static Object axgenCallProcessor(Object spec, Object value, Object context) {
    Object processor = spec instanceof Map<?, ?> map ? (map.containsKey("processor") ? map.get("processor") : map.get("fn")) : spec;
    if (processor instanceof AxFieldProcessor fieldProcessor) {
      return fieldProcessor.process(value, new AxFieldProcessorContext(asMap(get(context, "values", null)), truthy(get(context, "done", false))));
    }
    Map<String, Object> processorContext = new LinkedHashMap<>();
    processorContext.put("values", new LinkedHashMap<>(asMap(get(context, "values", null))));
    processorContext.put("done", truthy(get(context, "done", false)));
    if (processor instanceof java.util.function.BiFunction<?, ?, ?> fn) return ((java.util.function.BiFunction<Object, Object, Object>) fn).apply(value, processorContext);
    if (processor instanceof AxGen.FieldProcessorCallback callback) return callback.apply(value);
    if (processor instanceof java.util.function.Function<?, ?> fn) return ((java.util.function.Function<Object, Object>) fn).apply(value);
    throw new IllegalArgumentException("field processor must be callable");
  }
  // A callable check(value, done) returns null or true to pass, a message
  // string, or false; a {not_contains} spec fails when the field text contains
  // it, without a message (the IR then uses the spec's message).
  @SuppressWarnings("unchecked")
  static Object axgenCheckStreamingAssertion(Object spec, Object value, Object done) {
    Object check = spec instanceof Map<?, ?> map ? (map.containsKey("fn") ? map.get("fn") : map.get("assert")) : spec;
    Object result;
    if (check instanceof AxStreamingAssertion assertion) result = assertion.check(value == null ? "" : String.valueOf(value), truthy(done));
    else if (check instanceof java.util.function.BiFunction<?, ?, ?> fn) result = ((java.util.function.BiFunction<Object, Object, Object>) fn).apply(value, truthy(done));
    else if (check instanceof java.util.function.Function<?, ?> fn) result = ((java.util.function.Function<Object, Object>) fn).apply(value);
    else {
      Map<String, Object> descriptor = asMap(spec);
      Object needle = descriptor.containsKey("not_contains") ? descriptor.get("not_contains") : descriptor.get("notContains");
      boolean failed = needle != null && String.valueOf(value).contains(String.valueOf(needle));
      return assertionOutcome(failed ? "fail" : "pass", null, null);
    }
    if (result == null || Boolean.TRUE.equals(result)) return assertionOutcome("pass", null, null);
    if (result instanceof String message) return assertionOutcome("fail", "message", message);
    return assertionOutcome("fail", null, null);
  }
  private static final Map<String, java.util.Optional<String>> ENV_OVERRIDES = new java.util.concurrent.ConcurrentHashMap<>();
  // Environment lookups for provider credentials and base URLs. Java cannot
  // change its own environment, so conformance fixtures set overrides here (a
  // null value hides the variable).
  static String env(String name) {
    java.util.Optional<String> override = ENV_OVERRIDES.get(name);
    if (override != null) return override.orElse(null);
    return System.getenv(name);
  }
  static void setEnvOverrides(Map<String, Object> values) {
    ENV_OVERRIDES.clear();
    if (values == null) return;
    for (Map.Entry<String, Object> entry : values.entrySet()) {
      ENV_OVERRIDES.put(entry.getKey(), java.util.Optional.ofNullable(entry.getValue() == null ? null : String.valueOf(entry.getValue())));
    }
  }
  private static final Set<String> AI_WARNINGS_SHOWN = java.util.concurrent.ConcurrentHashMap.newKeySet();
  private static volatile java.util.function.Consumer<String> aiWarningSink;
  // TS console.warn, once per key per process: a setting Ax could not send,
  // such as a sampling parameter the selected model rejects. A null key emits a per-event warning.
  static Object aiWarnOnce(Object key, Object message) {
    if (key != null && !AI_WARNINGS_SHOWN.add(String.valueOf(key))) return null;
    java.util.function.Consumer<String> sink = aiWarningSink;
    if (sink != null) {
      sink.accept(String.valueOf(message));
      return null;
    }
    try {
      System.getLogger("dev.axllm.ax").log(System.Logger.Level.WARNING, String.valueOf(message));
    } catch (RuntimeException ignored) {
      // a failing logger must not fail the request
    }
    return null;
  }
  // Conformance hook: forgets the one-time warnings already shown and sends
  // new ones to sink (null logs them again).
  static void aiCaptureWarnings(java.util.function.Consumer<String> sink) {
    AI_WARNINGS_SHOWN.clear();
    aiWarningSink = sink;
  }
  private static final Set<String> AXGEN_DEPRECATIONS_SHOWN = java.util.concurrent.ConcurrentHashMap.newKeySet();
  private static volatile java.util.function.Consumer<String> axgenDeprecationSink;
  // Deprecated port behavior warns once per key per process.
  static Object axgenDeprecation(Object key, Object message) {
    if (!AXGEN_DEPRECATIONS_SHOWN.add(String.valueOf(key))) return null;
    java.util.function.Consumer<String> sink = axgenDeprecationSink;
    if (sink != null) {
      sink.accept(String.valueOf(message));
      return null;
    }
    try {
      System.getLogger("dev.axllm.ax").log(System.Logger.Level.WARNING, String.valueOf(message));
    } catch (RuntimeException ignored) {
      // a failing logger must not fail the forward
    }
    return null;
  }
  // Conformance hook: forgets the deprecations already shown and sends new
  // ones to sink (null logs them again).
  static void axgenCaptureDeprecations(java.util.function.Consumer<String> sink) {
    AXGEN_DEPRECATIONS_SHOWN.clear();
    axgenDeprecationSink = sink;
  }
  // The lowercase hex SHA-256 of the text's UTF-8 bytes (AxGen cache keys).
  static Object cryptoSha256Hex(Object text) {
    try {
      byte[] digest = java.security.MessageDigest.getInstance("SHA-256").digest(String.valueOf(text).getBytes(java.nio.charset.StandardCharsets.UTF_8));
      return java.util.HexFormat.of().formatHex(digest);
    } catch (java.security.NoSuchAlgorithmException error) {
      throw new IllegalStateException("SHA-256 is unavailable", error);
    }
  }
  // The forward call's cachingFunction, else the AxGen constructor's, else the
  // process-wide one (AxGlobals.setCachingFunction); null when none is set.
  // The process-wide tool result formatter, or null.
  static Object axgenFunctionResultFormatter() {
    return AxGlobals.functionResultFormatter();
  }
  static Object axgenCachingFunction(Object gen, Object options) {
    Object fromCall = cachingFunctionOption(options);
    if (fromCall != null) return fromCall;
    Object fromGen = cachingFunctionOption(get(gen, "options", null));
    return fromGen != null ? fromGen : AxGlobals.cachingFunction();
  }
  // TS AxFlow's cachingFunction: the call's (cachingFunction or
  // caching_function), else the process-wide one; the flow's constructor
  // takes none. The flow passes its call options to its AxGen nodes, so they
  // cache through the same function.
  static Object flowCachingFunction(Object options) {
    Object fromCall = cachingFunctionOption(options);
    return fromCall != null ? fromCall : AxGlobals.cachingFunction();
  }
  private static Object cachingFunctionOption(Object options) {
    if (!(options instanceof Map<?, ?> map)) return null;
    Object value = map.get("cachingFunction");
    return value != null ? value : map.get("caching_function");
  }
  // fn.apply(key, null) returns a copy of the stored output, or null for a
  // miss. Its exceptions propagate: forward rethrows them, streaming_forward
  // ignores them.
  static Object axgenCacheRead(Object fn, Object key) {
    Map<String, Object> cached = applyCachingFunction(fn, key, null);
    return cached == null ? null : ownedCopy(cached);
  }
  // fn.apply(key, output) stores a copy of the output; the IR ignores its errors.
  static Object axgenCacheWrite(Object fn, Object key, Object value) {
    if (value == null) return null;
    applyCachingFunction(fn, key, asMap(ownedCopy(value)));
    return null;
  }
  private static Map<String, Object> applyCachingFunction(Object fn, Object key, Map<String, Object> value) {
    if (!(fn instanceof AxCachingFunction cachingFunction)) {
      throw new IllegalArgumentException("cachingFunction must be an AxCachingFunction, got " + (fn == null ? "null" : fn.getClass().getName()));
    }
    try {
      return cachingFunction.apply(String.valueOf(key), value);
    } catch (RuntimeException error) {
      throw error;
    } catch (Exception error) {
      if (error instanceof InterruptedException) Thread.currentThread().interrupt();
      throw new RuntimeException(error.getMessage(), error);
    }
  }
  // The run control updates pending for this run, which the forward applies
  // when a step starts, as TypeScript does: a steer, a thinking budget. Only
  // the run's request boundary (SessionRun without a native chat session)
  // tracks them; any other client has none.
  static Object aiControlTakePending(Object client) {
    return client instanceof SessionRun run ? run.takeControlUpdates() : new ArrayList<>();
  }
  static Object aiControlPendingCount(Object client) {
    return client instanceof SessionRun run ? run.pendingControlCount() : 0;
  }
  static Object aiClientFeatures(Object client, Object model) {
    if (client instanceof SessionRun session) return aiClientFeatures(session.client, model);
    if (client instanceof ChatRunFeatures features) return features.getFeatures(model == null ? null : String.valueOf(model));
    if (client instanceof AxAIService service) {
      return service.getFeatures(model == null ? null : String.valueOf(model));
    }
    return Map.of("functions", true, "structured_outputs", true);
  }
  static Object retrySleep(Object attempt,Object client,Object options) {
    long milliseconds=Math.min(250L*(asInt(attempt)+1L),1000L);
    Map<String,Object> optionMap=asMap(options);
    Object raw=optionMap.getOrDefault("cancellation",optionMap.getOrDefault("cancellationToken",optionMap.get("cancellation_token")));
    if(!(raw instanceof AxCancellationToken cancellation)){try{Thread.sleep(milliseconds);}catch(InterruptedException error){Thread.currentThread().interrupt();throw new RuntimeException(error);}return null;}
    try{cancellation.await(milliseconds);cancellation.throwIfCancelled();return null;}
    catch(InterruptedException error){Thread.currentThread().interrupt();cancellation.throwIfCancelled();throw new RuntimeException(error);}
  }
  static Object toolInvoke(Object fn,Object params){return toolInvoke(fn,params,()->Thread.currentThread().isInterrupted());}
  // extras: the run's tool_call_extras map, for an extrasHandler.
  static Object toolInvoke(Object fn,Object params,Object extras){return toolInvoke(fn,params,()->Thread.currentThread().isInterrupted(),extras);}
  static Object toolInvoke(Object fn, Object params,java.util.function.BooleanSupplier cancelled) {return toolInvoke(fn,params,cancelled,null);}
  static Object toolInvoke(Object fn, Object params,java.util.function.BooleanSupplier cancelled,Object extras) {
    if (!(fn instanceof Tool tool)) throw new RuntimeException("unknown tool");
    AxGlobals.Scope scope = AxGlobals.openScope(
        AxRuntimeHooks.empty(),
        AxRuntimeHooks.empty(),
        "ax_gen_tool",
        "ax_gen_tool",
        Map.of("ax.tool.name", tool.name));
    try {
      return tool.call(asMap(params),cancelled,extras);
    } catch (RuntimeException | Error error) {
      scope.fail(error);
      throw error;
    } finally {
      scope.close();
    }
  }

  static Map<String, Object> legacyResponseToChatResponse(Map<String, Object> raw) {
    if (raw.containsKey("results")) return raw;
    List<Object> calls = new ArrayList<>();
    for (Object item : asList(raw.get("function_calls"))) {
      Map<String, Object> call = asMap(item);
      Map<String, Object> fn = new LinkedHashMap<>();
      fn.put("name", call.get("name"));
      fn.put("params", call.get("params"));
      Map<String, Object> out = new LinkedHashMap<>();
      out.put("id", call.get("id"));
      out.put("type", "function");
      out.put("function", fn);
      calls.add(out);
    }
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("index", 0);
    result.put("content", raw.getOrDefault("content", ""));
    result.put("function_calls", calls);
    result.put("finish_reason", raw.getOrDefault("finish_reason", "stop"));
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("results", List.of(result));
    if (raw.get("usage") != null) out.put("model_usage", Map.of("tokens", raw.get("usage")));
    return out;
  }
  // A complete() answer as one chat response, for chat() and streams over a
  // complete()-only client: function calls take the chat {id, type,
  // function: {name, params}} shape and each result keeps its thought,
  // thought blocks, images and phase. A completion with per-sample results
  // (complete_once's shape) keeps every sample; a chat response passes
  // through with its calls unchanged.
  static Map<String, Object> completionToChatResponse(Map<String, Object> completion) {
    boolean sampled = completion.get("results") instanceof List<?>;
    List<Object> samples = sampled ? asList(completion.get("results")) : List.of(completion);
    List<Object> results = new ArrayList<>();
    for (int position = 0; position < samples.size(); position++) {
      Map<String, Object> sample = asMap(samples.get(position));
      Map<String, Object> result = new LinkedHashMap<>();
      if (sampled) result.putAll(sample);
      result.put("index", sample.containsKey("index") ? sample.get("index") : position);
      result.put("content", sample.get("content") == null ? "" : sample.get("content"));
      List<Object> calls = new ArrayList<>();
      for (Object item : asList(sample.get("function_calls"))) {
        Map<String, Object> call = asMap(item);
        if (call.get("function") instanceof Map<?, ?>) {
          calls.add(call);
          continue;
        }
        Map<String, Object> function = new LinkedHashMap<>();
        function.put("name", call.get("name"));
        function.put("params", call.get("params"));
        Map<String, Object> chatCall = new LinkedHashMap<>();
        chatCall.put("id", call.get("id"));
        chatCall.put("type", "function");
        chatCall.put("function", function);
        calls.add(chatCall);
      }
      result.put("function_calls", calls);
      for (String key : List.of("thought", "thought_blocks", "images", "phase")) if (sample.get(key) != null) result.put(key, sample.get(key));
      Object finish = sample.get("finish_reason");
      result.put("finish_reason", finish != null ? finish : calls.isEmpty() ? "stop" : "function_call");
      results.add(result);
    }
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("results", results);
    if (completion.get("model_usage") != null) out.put("model_usage", completion.get("model_usage"));
    else if (completion.get("usage") != null) out.put("model_usage", Map.of("tokens", completion.get("usage")));
    if (completion.get("remote_id") != null) out.put("remote_id", completion.get("remote_id"));
    return out;
  }
  static Map<String, Object> coerceChatRequest(Map<String, Object> request) {
    if (request.containsKey("chat_prompt")) return new LinkedHashMap<>(request);
    if (request.containsKey("chatPrompt")) { Map<String, Object> out = new LinkedHashMap<>(request); out.put("chat_prompt", out.remove("chatPrompt")); return out; }
    if (request.containsKey("messages")) {
      Map<String, Object> out = new LinkedHashMap<>();
      out.put("chat_prompt", request.get("messages"));
      out.put("functions", request.getOrDefault("functions", List.of()));
      out.put("function_call", request.getOrDefault("function_call", request.get("tool_choice")));
      out.put("response_format", request.get("response_format"));
      out.put("model", request.get("model"));
      out.put("model_config", request.getOrDefault("model_config", Map.of()));
      return out;
    }
    return new LinkedHashMap<>(request);
  }
  static Map<String, Object> defaultFeatures() {
    return Map.of("functions", true, "streaming", true, "structured_outputs", true, "multi_turn", true);
  }

  static Map<String, Object> defaultRouterFeatures() {
    return Map.of(
      "functions", false,
      "streaming", false,
      "media", Map.of(
        "images", Map.of("supported", false, "formats", List.of()),
        "audio", Map.of("supported", false, "formats", List.of(), "output", Map.of("supported", false, "formats", List.of())),
        "files", Map.of("supported", false, "formats", List.of(), "uploadMethod", "none"),
        "urls", Map.of("supported", false, "webSearch", false, "contextFetching", false)
      ),
      "caching", Map.of("supported", false, "types", List.of()),
      "thinking", false,
      "multiTurn", true
    );
  }

  static Object templateParse(Object template, Object context) { return TemplateEngine.parse(String.valueOf(template), String.valueOf(context)); }
  static Object templateRenderTree(Object nodes, Object vars, Object source, Object context) { return TemplateEngine.render(asList(nodes), asMap(vars), String.valueOf(source), String.valueOf(context)); }
  static Object templateCollectVars(Object nodes) { return TemplateEngine.collect(asList(nodes)); }
  static Object templateValidate(Object source, Object context, Object required) { return TemplateEngine.validate(String.valueOf(source), String.valueOf(context), asList(required)); }
  static Object promptStructured(Object signature, Object values, Object functions, Object options) { return PromptRuntime.structured((AxSignature) signature, asMap(values), asList(functions), asMap(options)); }
  static Object promptUserContent(Object signature, Object values) { return PromptRuntime.userContent((AxSignature) signature, asMap(values)); }
  static Object openai_normalize_chat_response(Object raw) { return openai_normalize_chat_response(raw, "openai", null); }
  static Object openai_normalize_stream_delta(Object raw, Object state) { return openai_normalize_stream_delta(raw, state, "openai", null); }
  static Object openai_normalize_embed_response(Object raw) { return openai_normalize_embed_response(raw, "openai", null); }
  static Object axgenRenderExamples(Object gen) {
    if (truthy(asMap(get(gen, "options", Map.of())).get("examplesInSystem"))) return List.of();
    return axgenRenderTurns(gen, asList(get(gen, "examples", List.of())), "Example");
  }
  static Object axgenRenderDemos(Object gen) {
    if (truthy(asMap(get(gen, "options", Map.of())).get("examplesInSystem"))) return List.of();
    return axgenRenderTurns(gen, asList(get(gen, "demos", List.of())), "Demo");
  }
  static String axgenValueText(Object value) {
    if (value instanceof String s) return s;
    return Json.stringify(value);
  }
  static String axgenFormatValues(Object gen, Object values, String kind) {
    Object decisionFields=get(get(gen,"signature",null),kind+"_fields",new ArrayList<>());
    if (kind.equals("output") && truthy(_evidence_has_fields_impl(decisionFields))) return Json.stringify(_evidence_example_values_impl(decisionFields,values));
    Map<String, Object> map = asMap(values);
    List<String> lines = new ArrayList<>();
    for (Object raw : asList(get(get(gen, "signature", null), kind + "_fields", List.of()))) {
      Field field = (Field) raw;
      if (!map.containsKey(field.name)) continue;
      String dated = field.type == null ? null : jsDatePromptText(field.type.name, map.get(field.name));
      lines.add(field.title + ": " + (dated != null ? dated : axgenValueText(map.get(field.name))));
    }
    if (lines.isEmpty()) for (Map.Entry<String, Object> e : map.entrySet()) lines.add(e.getKey() + ": " + axgenValueText(e.getValue()));
    return String.join("\n", lines);
  }
  static Object axgenRenderTurns(Object gen, List<Object> turns, String label) {
    List<Object> out = new ArrayList<>();
    for (Object item : turns) {
      Map<String, Object> turn = asMap(item);
      if ("Demo".equals(label) && !turn.containsKey("input") && !turn.containsKey("values")) continue;
      Object input = turn.getOrDefault("input", turn.getOrDefault("values", Map.of()));
      Object output = turn.getOrDefault("output", turn.getOrDefault("expected_output", Map.of()));
      out.add(new LinkedHashMap<>(Map.of("role", "user", "content", label + " Input:\n" + axgenFormatValues(gen, input, "input"))));
      out.add(new LinkedHashMap<>(Map.of("role", "assistant", "content", label + " Output:\n" + axgenFormatValues(gen, output, "output"))));
    }
    return out;
  }
  static Object axgenApplyContextCache(Object gen, Object rawMessages, Object runtimeOptions) {
    List<Object> messages = new ArrayList<>();
    for (Object raw : asList(rawMessages)) messages.add(new LinkedHashMap<>(asMap(raw)));
    Map<String, Object> options = new LinkedHashMap<>(asMap(get(gen, "options", Map.of())));
    options.putAll(asMap(runtimeOptions));
    if (truthy(options.get("examplesInSystem")) && !messages.isEmpty()) {
      List<String> blocks = new ArrayList<>();
      for (Object message : asList(axgenRenderTurns(gen, asList(get(gen, "examples", List.of())), "Example"))) blocks.add(String.valueOf(asMap(message).getOrDefault("content", "")));
      for (Object message : asList(axgenRenderTurns(gen, asList(get(gen, "demos", List.of())), "Demo"))) blocks.add(String.valueOf(asMap(message).getOrDefault("content", "")));
      if (!blocks.isEmpty()) {
        Map<String, Object> system = asMap(messages.get(0));
        system.put("content", String.valueOf(system.getOrDefault("content", "")) + "\n\n--- EXAMPLES ---\n" + String.join("\n\n", blocks) + "\n--- END OF EXAMPLES ---");
      }
    }
    Object contextCache = options.getOrDefault("context_cache", options.get("contextCache"));
    if (!truthy(contextCache) || truthy(options.get("ignore_cache_breakpoints"))) return messages;
    if (!messages.isEmpty()) asMap(messages.get(0)).put("cache", true);
    Object breakpoint = contextCache instanceof Map<?, ?> map ? asMap(map).getOrDefault("breakpoint", asMap(map).getOrDefault("cache_breakpoint", asMap(map).get("cacheBreakpoint"))) : "after_examples";
    if (breakpoint == null || "after_examples".equals(breakpoint) || "afterExamples".equals(breakpoint)) {
      for (int i = messages.size() - 2; i >= 0; i--) {
        Map<String, Object> msg = asMap(messages.get(i));
        if ("assistant".equals(msg.get("role")) || "tool".equals(msg.get("role"))) { msg.put("cache", true); break; }
      }
    }
    return messages;
  }
  static Object axgenApplyFieldProcessors(Object gen, Object output) {
    Map<String, Object> result = new LinkedHashMap<>(asMap(output));
    boolean changed = false;
    for (Object raw : asList(get(gen, "field_processors", List.of()))) {
      Map<String, Object> spec = asMap(raw);
      String field = String.valueOf(spec.getOrDefault("field", spec.get("name")));
      if (field == null || "null".equals(field) || !result.containsKey(field)) continue;
      Object processor = spec.getOrDefault("processor", spec.get("op"));
      if (processor instanceof AxGen.FieldProcessorCallback cb) {
        result.put(field, cb.apply(result.get(field)));
        changed = true;
        continue;
      }
      // AxFieldProcessorMode.TRANSFORM: the returned value rewrites the field.
      if (processor instanceof AxFieldProcessor fieldProcessor) {
        result.put(field, fieldProcessor.process(result.get(field), new AxFieldProcessorContext(result, true)));
        changed = true;
        continue;
      }
      String op = String.valueOf(processor);
      Object value = result.get(field);
      if ("uppercase".equals(op)) { result.put(field, String.valueOf(value).toUpperCase()); changed = true; }
      else if ("lowercase".equals(op)) { result.put(field, String.valueOf(value).toLowerCase()); changed = true; }
      else if ("trim".equals(op)) { result.put(field, String.valueOf(value).trim()); changed = true; }
      else if (op.startsWith("prefix:")) { result.put(field, op.substring(7) + String.valueOf(value)); changed = true; }
      else if (op.startsWith("suffix:")) { result.put(field, String.valueOf(value) + op.substring(7)); changed = true; }
    }
    if (changed && get(gen, "memory", null) instanceof AxMemory mem) mem.addProcessorOutput(result);
    return result;
  }
  // Evaluates the assertions in order and reports the first failure as
  // {status: "pass"}, {status: "fail", message?} or {status: "error", error};
  // gen.axir decides what each outcome raises, as TS assertAssertions does.
  static Object axgenRunAssertions(Object gen, Object output) {
    Map<String, Object> map = asMap(output);
    for (Object raw : asList(get(gen, "assertions", List.of()))) {
      AxGen.AssertionCallback callback = null;
      String callbackMessage = null;
      if (raw instanceof AxGen.AssertionCallback cb) callback = cb;
      if (raw instanceof AxGen.MessageAssertion messaged) {
        callback = messaged.callback();
        callbackMessage = messaged.message();
      }
      if (callback != null) {
        Object returned;
        try {
          returned = callback.apply(map);
        } catch (RuntimeException error) {
          return assertionOutcome("error", "error", error);
        }
        if (returned instanceof String s) return assertionOutcome("fail", "message", s);
        if (Boolean.FALSE.equals(returned)) return assertionOutcome("fail", "message", nonEmpty(callbackMessage));
        continue;
      }
      Map<String, Object> assertion = asMap(raw);
      if (assertion.containsKey("throw")) return assertionOutcome("error", "error", new RuntimeException(String.valueOf(assertion.get("throw"))));
      Object field = assertion.get("field");
      Object value = field == null ? output : map.get(String.valueOf(field));
      String message = nonEmpty(assertion.get("message"));
      if (assertion.containsKey("return")) {
        Object returned = assertion.get("return");
        if (returned == null) continue;
        if (Boolean.FALSE.equals(returned)) return assertionOutcome("fail", "message", message);
        if (returned instanceof String s) return assertionOutcome("fail", "message", s);
      }
      if (assertion.containsKey("contains") && !String.valueOf(value).contains(String.valueOf(assertion.get("contains")))) return assertionOutcome("fail", "message", message);
      if (assertion.containsKey("equals") && !java.util.Objects.equals(value, assertion.get("equals"))) return assertionOutcome("fail", "message", message);
    }
    return assertionOutcome("pass", null, null);
  }
  private static Map<String, Object> assertionOutcome(String status, String key, Object value) {
    Map<String, Object> outcome = new LinkedHashMap<>();
    outcome.put("status", status);
    if (key != null && value != null) outcome.put(key, value);
    return outcome;
  }
  private static String nonEmpty(Object message) {
    return message == null || String.valueOf(message).isEmpty() ? null : String.valueOf(message);
  }
  static Object axgenRecordTrace(Object gen, Object values, Object output, Object status) {
    Object traces = get(gen, "traces", List.of());
    Map<String, Object> trace = new LinkedHashMap<>();
    trace.put("status", String.valueOf(status));
    trace.put("input", values);
    trace.put("output", output);
    trace.put("chat_log", new ArrayList<>(asList(get(gen, "chat_log", List.of()))));
    trace.put("function_calls", new ArrayList<>(asList(get(gen, "function_call_traces", List.of()))));
    asList(traces).add(trace);
    return null;
  }
  static Object axgenMemoryAddRequest(Object gen, Object messages) {
    if (get(gen, "memory", null) instanceof AxMemory mem) mem.addRequest(messages);
    return null;
  }
  static Object axgenMemoryAddResponse(Object gen, Object request, Object response) {
    if (get(gen, "memory", null) instanceof AxMemory mem) mem.addResponse(response);
    return null;
  }
  // `result` and `result_text` both keep the text the model got.
  static Object axgenMemoryAddFunctionResult(Object gen, Object call, Object result, Object ok, Object resultText) {
    return axgenMemoryAddFunctionResult(gen, call, result, ok, resultText, null);
  }
  static Object axgenMemoryAddFunctionResult(Object gen, Object call, Object result, Object ok, Object resultText, Object content) {
    if (get(gen, "memory", null) instanceof AxMemory mem) {
      Map<String, Object> item = new LinkedHashMap<>();
      item.put("call", call);
      item.put("result", result);
      item.put("ok", truthy(ok));
      if (resultText != null) item.put("result_text", resultText);
      if (content != null) item.put("content", content);
      mem.addFunctionResults(item);
    }
    return null;
  }
  static Object axgenMemoryAddCorrection(Object gen, Object response, Object error) {
    if (get(gen, "memory", null) instanceof AxMemory mem) mem.addCorrection(response, exceptionMessage(error));
    return null;
  }
  static Object axgenMemoryCleanupCorrections(Object gen) {
    if (get(gen, "memory", null) instanceof AxMemory mem) mem.removeByTag("correction");
    return null;
  }
  /** The structured-output contract a request was rendered under, as AxChatLogEntry.outputContract. */
  static String chatLogOutputContract(Object request) {
    Object call = get(request, "function_call", null);
    if (call instanceof Map<?, ?>) {
      Object name = get(call, "name", null);
      if (name == null || String.valueOf(name).isEmpty()) name = get(get(call, "function", null), "name", "");
      if ("__axOutput".equals(String.valueOf(name))) return "function";
    }
    Object functions = get(request, "functions", null);
    if (functions instanceof List<?> list) {
      for (Object function : list) {
        if ("__axOutput".equals(String.valueOf(get(function, "name", "")))) return "function";
      }
    }
    Object format = get(request, "response_format", null);
    if (format instanceof Map<?, ?>) {
      String kind = String.valueOf(get(format, "type", ""));
      if (kind.equals("json_schema") || kind.equals("json_object")) return kind;
    }
    return "text";
  }
  static Object axgenRecordChatLog(Object gen, Object request, Object response) {
    Map<String, Object> entry = new LinkedHashMap<>();
    entry.put("model", asMap(request).get("model"));
    entry.put("messages", asMap(request).getOrDefault("chat_prompt", List.of()));
    entry.put("outputContract", chatLogOutputContract(request));
    entry.put("response", response);
    entry.put("remote_id", asMap(response).getOrDefault("remote_id", asMap(response).get("id")));
    entry.put("session_id", asMap(response).get("session_id"));
    entry.put("usage", asMap(response).getOrDefault("usage", asMap(response).get("model_usage")));
    entry.put("function_calls", asMap(response).getOrDefault("function_calls", List.of()));
    entry.put("thought", asMap(response).get("thought"));
    entry.put("thought_blocks", asMap(response).getOrDefault("thought_blocks", List.of()));
    entry.put("providerMetadata", asMap(request).getOrDefault("provider_metadata", Map.of()));
    _gen_citation_log_metadata(entry, response);
    asList(get(gen, "chat_log", List.of())).add(entry);
    return null;
  }
  static Object axgenRecordFunctionCall(Object gen, Object call, Object result, Object status) {
    Map<String, Object> c = asMap(call);
    Object fn = c.get("function");
    Map<String, Object> record = new LinkedHashMap<>();
    record.put("name", fn instanceof Map<?, ?> ? asMap(fn).get("name") : c.get("name"));
    record.put("id", c.get("id"));
    record.put("args", c.getOrDefault("params", c.getOrDefault("args", Map.of())));
    record.put("status", String.valueOf(status));
    record.put("result", result);
    asList(get(gen, "function_call_traces", List.of())).add(record);
    Object hook = asMap(get(gen, "options", Map.of())).getOrDefault("on_function_call", asMap(get(gen, "options", Map.of())).get("onFunctionCall"));
    if (hook instanceof AxGen.FunctionCallHook cb) {
      try { cb.accept(record); } catch (RuntimeException ignored) {}
    }
    return null;
  }
  static Object runControlAborted(Object control) {
    return control instanceof AxRunControl value ? value.isAborted() : truthy(get(control,"aborted",false));
  }

  static Object agentNativeStageForward(Object stage,Object state,Object client,Object values,Object options,Object selected) {
    if(!(stage instanceof AxGen gen)||!(client instanceof AiClient ai))throw new IllegalArgumentException("Native agent stage requires AxGen and an AI client");
    var tools=new ArrayList<Tool>();
    for(Object descriptor:asList(selected)) {
      Object source=_agent_callable_implementation(state,get(descriptor,"qualified_name",""));
      if(!(source instanceof Tool tool))throw new IllegalArgumentException("Background agent callables must have a typed fn() implementation");
      tools.add(new Tool(String.valueOf(get(descriptor,"native_name","")),String.valueOf(get(descriptor,"description","")),tool.args,tool.returns,tool.handler,"background",tool.contextHandler).parameters(tool.schema()));
    }
    var original=new ArrayList<>(gen.functions);var base=new ArrayList<>(gen.baseFunctions);var previous=new ArrayList<>(gen.functionCallTraces);
    gen.functions.addAll(tools);gen.baseFunctions.addAll(tools);gen.functionCallTraces.clear();
    try{return gen.forward(ai,asMap(values),asMap(options));}
    finally{var records=new ArrayList<>(gen.functionCallTraces);gen.functions.clear();gen.functions.addAll(original);gen.baseFunctions.clear();gen.baseFunctions.addAll(base);gen.functionCallTraces.clear();gen.functionCallTraces.addAll(previous);gen.functionCallTraces.addAll(records);_agent_record_native_calls(state,selected,records,options);}
  }

  // Streams the stage's AxGen deltas to sink, each through the agent's
  // citation handling (hidden citations leave the delta).
  @SuppressWarnings("unchecked")
  static Object agentStageStreamingForward(Object stage, Object state, Object client, Object values, Object options, Object sink) {
    if (!(stage instanceof AxGen program)) throw new RuntimeException("the agent's streamed stage must be an AxGen");
    if (!(client instanceof AiClient ai)) throw new RuntimeException("client does not implement AiClient");
    if (!(sink instanceof java.util.function.Consumer<?> consumer)) throw new IllegalArgumentException("the agent stream has no delta sink");
    java.util.function.Consumer<Object> deliver = (java.util.function.Consumer<Object>) consumer;
    return program.streamingForwardWith(ai, asMap(values), asMap(options), envelope -> deliver.accept(_agent_stream_citation_delta(state, envelope)));
  }
  static Object agentStageForward(Object stage, Object client, Object values, Object options) {
    if (!(stage instanceof AxProgram program)) throw new RuntimeException("agent stage is not AxProgram");
    if (!(client instanceof AiClient ai)) throw new RuntimeException("client does not implement AiClient");
    Map<String,Object> forwarded = new LinkedHashMap<>(asMap(options));
    if (stage instanceof AxAgent && forwarded.containsKey("mcpInheritanceFromParent")) {
      Object context = forwarded.remove("executionContext");
      Object policy = forwarded.remove("mcpInheritanceFromParent");
      if (context instanceof AxExecutionContext parent) forwarded.put("inheritedExecutionContext", parent.derive(policy));
    }
    return program.forward(ai, asMap(values), forwarded);
  }
  /** A one-off AxGen (the context map's distiller and cartographer), forwarded like an agent stage. */
  static Object agentProgramForward(Object signature, Object programOptions, Object client, Object values, Object options) {
    if (!(client instanceof AiClient ai)) throw new RuntimeException("client does not implement AiClient");
    AxGen program = new AxGen(AxSignature.create(String.valueOf(signature)), new LinkedHashMap<>(asMap(programOptions)));
    return program.forward(ai, asMap(values), new LinkedHashMap<>(asMap(options)));
  }
  static Object agentStageChatLog(Object stage) {
    if (stage instanceof AxProgram program) return program.getChatLog();
    return List.of();
  }
  static Object agentStageUsage(Object stage) {
    if (stage instanceof AxProgram program) {
      Object usage = program.getUsage();
      if (truthy(usage)) return usage;
      List<Object> items = new ArrayList<>();
      for (Object rawEntry : program.getChatLog()) {
        Map<String, Object> entry = asMap(rawEntry);
        Object item = entry.get("usage");
        if (truthy(item)) items.add(item);
      }
      return items;
    }
    return List.of();
  }
  static Object agentStageTraces(Object stage) {
    if (stage instanceof AxProgram program) return program.getTraces();
    return List.of();
  }
  static Object agentClarificationError(Object payload, Object state) {
    Object args = get(payload, "args", List.of());
    Object clarification = asList(args).isEmpty() ? payload : asList(args).get(0);
    return new AxAgentClarificationException(clarification, get(state, "runtime_state", Map.of()), payload);
  }
  static Object agentRuntimeObservationBoundaries(Object runtime) {
    return runtime instanceof AxCodeRuntime codeRuntime && codeRuntime.supportsObservationBoundaries();
  }
  static Object agentRuntimeIsExecutable(Object runtime) { return runtime instanceof AxCodeRuntime; }
  static Object agentRuntimeCreateSession(Object runtime, Object globals, Object options) {
    if (!(runtime instanceof AxCodeRuntime rt)) throw new RuntimeException("agent runtime does not implement AxCodeRuntime");
    AxCodeSession session = rt.createSession(asMap(globals), asMap(options));
    if (session == null) throw new RuntimeException("agent runtime returned no session");
    return session;
  }
  static Object agentRuntimeExecute(Object session, Object code, Object options) {
    if (!(session instanceof AxCodeSession active)) throw new RuntimeException("agent code session is not active");
    return active.execute(String.valueOf(code), asMap(options));
  }
  static Object agentRuntimeInspect(Object session, Object options) {
    if (!(session instanceof AxCodeSession active)) throw new RuntimeException("agent code session is not active");
    return active.inspectGlobals(asMap(options));
  }
  static Object agentRuntimeExportState(Object session, Object options) {
    if (!(session instanceof AxCodeSession active)) throw new RuntimeException("agent code session is not active");
    return active.exportState(asMap(options));
  }
  static Object agentRuntimeRestoreState(Object session, Object snapshot, Object options) {
    if (!(session instanceof AxCodeSession active)) throw new RuntimeException("agent code session is not active");
    return active.restoreState(snapshot, asMap(options));
  }
  // A runtime's language: a runtime config's "language", else the code
  // runtime's own, else JavaScript, TS's default runtime.
  static Object agentRuntimeLanguage(Object runtime) {
    String language = "";
    if (runtime instanceof Map<?, ?> config) {
      Object raw = config.get("language");
      language = raw == null ? "" : String.valueOf(raw).trim();
    } else if (runtime instanceof AxCodeRuntime code) {
      String raw = code.language();
      language = raw == null ? "" : raw.trim();
    }
    return language.isEmpty() ? "JavaScript" : language;
  }
  // A runtime's own usage instructions, as TS's getUsageInstructions(): a
  // runtime config's "usageInstructions", else the code runtime's own, else none.
  static Object agentRuntimeUsageInstructions(Object runtime) {
    if (runtime instanceof Map<?, ?> config) {
      Object raw = config.get("usageInstructions");
      if (raw == null) raw = config.get("usage_instructions");
      return raw == null ? "" : String.valueOf(raw);
    }
    if (runtime instanceof AxCodeRuntime code) {
      String raw = code.getUsageInstructions();
      return raw == null ? "" : raw;
    }
    return "";
  }
  static Object agentRuntimeClose(Object session) {
    if (!(session instanceof AxCodeSession active)) return Map.of("closed", true);
    Object result = active.close();
    return result == null ? Map.of("closed", true) : result;
  }
  static Object agentMemorySearch(Object state, Object searches, Object alreadyLoaded) {
    Map<String, Object> options = asMap(get(state, "options", Map.of()));
    // Native host callback: a BiFunction<List,List,List> passed under "onMemoriesSearch" at
    // construction receives the actor's recall() searches + already-loaded ids and returns matches.
    Object callback = options.getOrDefault("on_memories_search", options.get("onMemoriesSearch"));
    if (callback instanceof java.util.function.BiFunction<?, ?, ?> fn) {
      @SuppressWarnings("unchecked")
      Object result = ((java.util.function.BiFunction<Object, Object, Object>) fn).apply(asList(searches), asList(alreadyLoaded));
      return result == null ? List.of() : result;
    }
    Object scripted = options.getOrDefault("memory_search_results", options.get("memorySearchResults"));
    if (scripted instanceof Map<?, ?> map) {
      String joined = String.join("|", asList(searches).stream().map(String::valueOf).toList());
      if (map.containsKey(joined)) return map.get(joined);
      for (Object item : asList(searches)) if (map.containsKey(String.valueOf(item))) return map.get(String.valueOf(item));
      return map.containsKey("*") ? map.get("*") : List.of();
    }
    if (scripted instanceof List<?>) return scripted;
    return List.of();
  }
  static Object axgenSpeak(Object client, Object request, Object options) {
    // Backs intrinsic.axgen.speak: the AxGen audio output renderer calls the
    // client's speak(), as TS calls ai.speak().
    if (!(client instanceof AiClient ai)) throw new UnsupportedOperationException("Audio speech not supported by this AI client");
    try {
      return ai.speak(asMap(request), asMap(options));
    } catch (RuntimeException e) {
      throw e;
    } catch (Exception e) {
      throw new RuntimeException(e);
    }
  }

  static Object agentTranscribe(Object client, Object request, Object options) {
    // Backs intrinsic.agent.transcribe: call the AI client's transcribe so audio inputs become
    // text before the agent loop (the client passes through _agent_forward as a real client).
    if (!(client instanceof AiClient ai)) return Map.of("text", "");
    try {
      return ai.transcribe(asMap(request), asMap(options));
    } catch (Exception e) {
      throw new RuntimeException(e);
    }
  }

  static Object agentSkillSearch(Object state, Object searches) {
    Map<String, Object> options = asMap(get(state, "options", Map.of()));
    // Native host callback: a Function<List,List> passed under "onSkillsSearch" at construction
    // receives the actor's discover() searches and returns matching skills.
    Object callback = options.getOrDefault("on_skills_search", options.get("onSkillsSearch"));
    if (callback instanceof java.util.function.Function<?, ?> fn) {
      @SuppressWarnings("unchecked")
      Object result = ((java.util.function.Function<Object, Object>) fn).apply(asList(searches));
      return result == null ? List.of() : result;
    }
    Object scripted = options.getOrDefault("skill_search_results", options.get("skillSearchResults"));
    if (scripted instanceof Map<?, ?> map) {
      String joined = String.join("|", asList(searches).stream().map(String::valueOf).toList());
      if (map.containsKey(joined)) return map.get(joined);
      List<Object> out = new ArrayList<>();
      for (Object item : asList(searches)) out.addAll(asList(map.get(String.valueOf(item))));
      if (!out.isEmpty()) return out;
      return map.containsKey("*") ? map.get("*") : List.of();
    }
    if (scripted instanceof List<?>) return scripted;
    return List.of();
  }
  static Object agentObserverNotify(Object state, Object forwardOptionsValue, Object kindValue, Object payload) {
    Map<String, Object> constructorOptions = asMap(get(state, "options", Map.of()));
    Map<String, Object> forwardOptions = asMap(forwardOptionsValue);
    String kind = String.valueOf(kindValue);
    Map<String, String[]> keys = Map.of(
        "loaded_memories", new String[]{"on_loaded_memories", "onLoadedMemories"},
        "loaded_skills", new String[]{"on_loaded_skills", "onLoadedSkills"},
        "used_memories", new String[]{"on_used_memories", "onUsedMemories"},
        "used_skills", new String[]{"on_used_skills", "onUsedSkills"});
    String[] pair = keys.get(kind);
    if (pair == null) return null;
    Object callback = null;
    if (kind.startsWith("used_")) {
      callback = forwardOptions.getOrDefault(pair[0], forwardOptions.get(pair[1]));
    }
    if (callback == null) {
      callback = constructorOptions.getOrDefault(pair[0], constructorOptions.get(pair[1]));
    }
    if (callback instanceof java.util.function.Consumer<?> consumer) {
      try {
        @SuppressWarnings("unchecked")
        java.util.function.Consumer<Object> observer = (java.util.function.Consumer<Object>) consumer;
        observer.accept(new ArrayList<>(asList(payload)));
      } catch (Throwable ignored) {
        // Observer failures are intentionally non-fatal, matching TypeScript.
      }
    }
    return null;
  }
  /** Hands one turn record to the run's onTurnRecord callback (a Consumer of the record map). Unlike the observers, its exceptions end the run. */
  static Object agentTurnRecordEmit(Object forwardOptionsValue, Object record) {
    Map<String, Object> forwardOptions = asMap(forwardOptionsValue);
    Object callback = forwardOptions.get("on_turn_record");
    if (callback == null) callback = forwardOptions.get("onTurnRecord");
    if (callback instanceof java.util.function.Consumer<?> consumer) {
      @SuppressWarnings("unchecked")
      java.util.function.Consumer<Object> observer = (java.util.function.Consumer<Object>) consumer;
      observer.accept(ownedCopy(record));
    }
    return null;
  }
  static Object agentCallableInvoke(Object state, Object request, Object optionsArg) {
    Map<String, Object> options = asMap(get(state, "options", Map.of()));
    String qualified = String.valueOf(get(request, "qualified_name", get(request, "name", "")));
    Object implementation=_agent_callable_implementation(state,qualified);
    Object values=get(request,"args",Map.of());
    java.util.function.BooleanSupplier cancelled=()->Thread.currentThread().isInterrupted()
      || agentToolDeadlineExceeded(optionsArg)
      || get(optionsArg,"control",null) instanceof AxRunControl control && control.isAborted()
      || get(optionsArg,"cancellation",get(optionsArg,"cancellationToken",get(optionsArg,"cancellation_token",null))) instanceof AxCancellationToken token && token.cancelled();
    if(implementation instanceof Tool tool){var result=new LinkedHashMap<String,Object>();result.put("status","ok");result.put("value",toolInvoke(tool,values,cancelled));return result;}
    Object handler=get(implementation,"handler",null);
    if(handler instanceof Tool.Handler callback){try{Object value=callback.call(asMap(values));var result=new LinkedHashMap<String,Object>();result.put("status","ok");result.put("value",value);return result;}catch(Exception error){throw asRuntime(error);}}
    Object scripted = options.getOrDefault("callable_results", options.get("callableResults"));
    if (scripted instanceof Map<?, ?> map) {
      Object requestName = String.valueOf(get(request, "name", ""));
      Object result = map.containsKey(qualified) ? map.get(qualified) : (map.containsKey(requestName) ? map.get(requestName) : map.get("*"));
      if (result != null) {
        if (result instanceof Map<?, ?> raw) {
          Map<String, Object> copied = new LinkedHashMap<>(asMap(raw));
          if (copied.containsKey("error")) {
            Map<String, Object> error = new LinkedHashMap<>();
            error.put("status", "error");
            error.put("error", copied.get("error"));
            return error;
          }
          copied.putIfAbsent("status", "ok");
          return copied;
        }
        return new LinkedHashMap<>(Map.of("status", "ok", "value", result));
      }
    }
    return new LinkedHashMap<>(Map.of("status", "error", "error", "unknown callable: " + qualified));
  }

  private static boolean agentToolDeadlineExceeded(Object options) {
    return get(options, "runtime_turn_deadline_ms", null) instanceof Number deadline
      && System.currentTimeMillis() >= deadline.longValue();
  }

  private static void checkAgentToolDispatch(Object options) {
    if (agentToolDeadlineExceeded(options)) throw new IllegalStateException("Runtime execution timed out");
    if (Boolean.TRUE.equals(runControlAborted(get(options, "control", null)))) {
      throw new AxAIServiceAbortedError("Runtime execution ended before tool dispatch");
    }
  }

  static Object agentCallableInvokeGroup(Object state, Object requests, Object options) {
    List<Object> calls = asList(requests);
    java.util.function.Function<Object, Object> invoke = request -> {
      checkAgentToolDispatch(options);
      try {
        return _environment_invoke_callable(state, request, options);
      } catch (AxAIServiceAbortedError error) {
        throw error;
      } catch (RuntimeException error) {
        String message = error.getMessage();
        return Map.of("status", "error", "error", message == null ? error.toString() : message);
      }
    };
    if (calls.size() == 1) {
      Object result = invoke.apply(calls.get(0));
      checkAgentToolDispatch(options);
      return List.of(result);
    }
    List<java.util.concurrent.Callable<Object>> jobs = new ArrayList<>();
    for (Object request : calls) {
      jobs.add(() -> invoke.apply(request));
    }
    var workers = java.util.concurrent.Executors.newFixedThreadPool(calls.size());
    try {
      List<Object> results = new ArrayList<>(calls.size());
      for (var future : workers.invokeAll(jobs)) results.add(future.get());
      checkAgentToolDispatch(options);
      return results;
    } catch (InterruptedException error) {
      Thread.currentThread().interrupt();
      throw new AxAIServiceAbortedError("Runtime execution interrupted");
    } catch (java.util.concurrent.ExecutionException error) {
      throw asRuntime(error.getCause());
    } finally {
      workers.shutdown();
    }
  }
  static Object axgenShouldContinueSteps(Object gen, Object calls) {
    Set<String> stops = new LinkedHashSet<>();
    for (Object item : asList(get(gen, "stop_functions", List.of()))) stops.add(String.valueOf(item));
    if (stops.isEmpty()) return true;
    for (Object raw : asList(calls)) {
      Map<String, Object> call = asMap(raw);
      Object fn = call.get("function");
      Object name = fn instanceof Map<?, ?> ? asMap(fn).get("name") : call.get("name");
      if (stops.contains(String.valueOf(name))) return false;
    }
    return true;
  }
  static Object streamEventContentParts(Object event) {
    if (event instanceof String s) return List.of(s);
    Map<String, Object> data = asMap(event);
    Object nested = data.get("data");
    if (nested instanceof Map<?, ?>) data = asMap(nested);
    Object type = data.get("type");
    if ("done".equals(type) || "message_stop".equals(type)) return List.of();
    if (data.get("results") != null) {
      List<Object> out = new ArrayList<>();
      for (Object result : asList(data.get("results"))) out.add(String.valueOf(asMap(result).getOrDefault("content", "")));
      return out;
    }
    return List.of(String.valueOf(data.getOrDefault("delta", data.getOrDefault("content_delta", data.getOrDefault("contentDelta", data.getOrDefault("text", data.getOrDefault("content", "")))))));
  }

// AXIR_CORE_JAVA_FUNCTIONS
}

class AxValidationError extends IllegalArgumentException {
  AxValidationError(String message) { super(message); }
}

class TemplateEngine {
  private static final Pattern TAG = Pattern.compile("\\{\\{\\s*([^}]+?)\\s*\\}\\}");
  private static final Pattern IDENT = Pattern.compile("^[A-Za-z_][A-Za-z0-9_]*(?:\\.[A-Za-z_][A-Za-z0-9_]*)*$");
  private static final Pattern EQ = Pattern.compile("^([A-Za-z_][A-Za-z0-9_]*(?:\\.[A-Za-z_][A-Za-z0-9_]*)*)\\s*===\\s*(?:'([^']*)'|\\\"([^\\\"]*)\\\")$");

  static List<Object> parse(String source, String context) {
    List<Map<String, Object>> tokens = tokenize(source);
    Map<String, Object> result = parseRange(tokens, source, context, 0, Set.of());
    if (result.get("terminator") != null) throw new TemplateError("Unexpected template terminator '" + result.get("terminator") + "' in " + context);
    return Core.asList(result.get("nodes"));
  }

  static String render(List<Object> nodes, Map<String, Object> vars, String source, String context) {
    StringBuilder out = new StringBuilder();
    for (Object item : nodes) {
      Map<String, Object> node = Core.asMap(item);
      String type = String.valueOf(node.get("type"));
      if ("text".equals(type)) out.append(node.getOrDefault("value", ""));
      else if ("var".equals(type)) {
        Object value = resolve(vars, String.valueOf(node.get("name")), source, context, Core.asInt(node.get("index")));
        if (!(value instanceof String || value instanceof Number || value instanceof Boolean)) throw new TemplateError(error(context, source, Core.asInt(node.get("index")), "Variable '" + node.get("name") + "' must be string, number, or boolean"));
        out.append(Core.display(value));
      } else if ("if".equals(type)) {
        String condition = String.valueOf(node.get("condition"));
        Matcher m = EQ.matcher(condition);
        boolean ok;
        if (m.matches()) ok = java.util.Objects.equals(resolve(vars, m.group(1), source, context, Core.asInt(node.get("index"))), m.group(2) != null ? m.group(2) : m.group(3));
        else {
          Object resolved = resolve(vars, condition, source, context, Core.asInt(node.get("index")));
          if (!(resolved instanceof Boolean)) throw new TemplateError(error(context, source, Core.asInt(node.get("index")), "Condition '" + condition + "' must be boolean"));
          ok = Boolean.TRUE.equals(resolved);
        }
        out.append(render(Core.asList(ok ? node.get("then") : node.get("else")), vars, source, context));
      }
    }
    return out.toString();
  }

  static List<Object> collect(List<Object> nodes) {
    Set<String> out = new LinkedHashSet<>();
    collectInto(nodes, out);
    List<Object> result = new ArrayList<>(out);
    result.sort(Comparator.comparing(String::valueOf));
    return result;
  }

  static Object validate(String source, String context, List<Object> required) {
    try {
      Set<String> present = new LinkedHashSet<>();
      for (Object item : collect(parse(source, context))) present.add(String.valueOf(item));
      for (Object variable : required) if (!present.contains(String.valueOf(variable))) return "must preserve template variable {{" + variable + "}}";
      return true;
    } catch (RuntimeException e) {
      return e.getMessage();
    }
  }

  private static List<Map<String, Object>> tokenize(String source) {
    List<Map<String, Object>> tokens = new ArrayList<>();
    Matcher m = TAG.matcher(source);
    int last = 0;
    while (m.find()) {
      if (m.start() > last) tokens.add(new LinkedHashMap<>(Map.of("type", "text", "value", source.substring(last, m.start()))));
      Map<String, Object> tag = new LinkedHashMap<>();
      tag.put("type", "tag"); tag.put("value", m.group(1).trim()); tag.put("index", m.start());
      tokens.add(tag);
      last = m.end();
    }
    if (last < source.length()) tokens.add(new LinkedHashMap<>(Map.of("type", "text", "value", source.substring(last))));
    return tokens;
  }

  private static Map<String, Object> parseRange(List<Map<String, Object>> tokens, String source, String context, int start, Set<String> terminators) {
    List<Object> nodes = new ArrayList<>();
    int i = start;
    while (i < tokens.size()) {
      Map<String, Object> token = tokens.get(i);
      if ("text".equals(token.get("type"))) { nodes.add(new LinkedHashMap<>(Map.of("type", "text", "value", token.get("value")))); i++; continue; }
      String tag = String.valueOf(token.get("value"));
      if (terminators.contains(tag)) return rangeResult(nodes, i, tag);
      int index = Core.asInt(token.get("index"));
      if (tag.startsWith("if ")) {
        String condition = tag.substring(3).trim();
        if (!IDENT.matcher(condition).matches() && !EQ.matcher(condition).matches()) throw new TemplateError(error(context, source, index, "Invalid if condition '" + condition + "'"));
        Map<String, Object> thenResult = parseRange(tokens, source, context, i + 1, Set.of("else", "/if"));
        Object terminator = thenResult.get("terminator");
        if (terminator == null) throw new TemplateError(error(context, source, index, "Unclosed 'if' block"));
        List<Object> elseNodes = new ArrayList<>();
        int next = Core.asInt(thenResult.get("index"));
        if ("else".equals(terminator)) {
          Map<String, Object> elseResult = parseRange(tokens, source, context, next + 1, Set.of("/if"));
          if (!"/if".equals(elseResult.get("terminator"))) throw new TemplateError(error(context, source, index, "Unclosed 'if' block"));
          elseNodes = Core.asList(elseResult.get("nodes"));
          next = Core.asInt(elseResult.get("index"));
        }
        Map<String, Object> node = new LinkedHashMap<>();
        node.put("type", "if"); node.put("condition", condition); node.put("then", thenResult.get("nodes")); node.put("else", elseNodes); node.put("index", index);
        nodes.add(node); i = next + 1; continue;
      }
      if ("else".equals(tag)) throw new TemplateError(error(context, source, index, "Unexpected 'else'"));
      if ("/if".equals(tag)) throw new TemplateError(error(context, source, index, "Unexpected '/if'"));
      if (tag.startsWith("!")) { i++; continue; }
      if (tag.startsWith("include ")) throw new TemplateError(error(context, source, index, "Unexpected 'include' directive at runtime (includes must be compiled)"));
      if (!IDENT.matcher(tag).matches()) throw new TemplateError(error(context, source, index, "Invalid tag '" + tag + "'"));
      Map<String, Object> node = new LinkedHashMap<>();
      node.put("type", "var"); node.put("name", tag); node.put("index", index);
      nodes.add(node); i++;
    }
    return rangeResult(nodes, i, null);
  }

  private static Map<String, Object> rangeResult(List<Object> nodes, int index, Object terminator) {
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("nodes", nodes); out.put("index", index); out.put("terminator", terminator);
    return out;
  }

  private static Object resolve(Map<String, Object> vars, String path, String source, String context, int index) {
    Object current = vars;
    for (String part : path.split("\\.")) {
      if (!(current instanceof Map<?, ?> map) || !map.containsKey(part)) throw new TemplateError(error(context, source, index, "Missing template variable '" + path + "'"));
      current = map.get(part);
    }
    return current;
  }

  private static void collectInto(List<Object> nodes, Set<String> out) {
    for (Object item : nodes) {
      Map<String, Object> node = Core.asMap(item);
      if ("var".equals(node.get("type"))) out.add(String.valueOf(node.get("name")));
      else if ("if".equals(node.get("type"))) {
        Matcher m = EQ.matcher(String.valueOf(node.get("condition")));
        out.add(m.matches() ? m.group(1) : String.valueOf(node.get("condition")));
        collectInto(Core.asList(node.get("then")), out);
        collectInto(Core.asList(node.get("else")), out);
      }
    }
  }

  private static String error(String context, String source, int index, String message) {
    int line = 1, col = 1;
    for (int i = 0; i < index && i < source.length(); i++) { if (source.charAt(i) == '\n') { line++; col = 1; } else col++; }
    return context + ":" + line + ":" + col + " " + message;
  }
}

class TemplateError extends IllegalArgumentException {
  TemplateError(String message) { super(message); }
}

class PromptRuntime {
  static final String BT = String.valueOf((char) 96);
  static final String DEFAULT_DSPY_TEMPLATE =
    "<identity>\n{{ identityText }}\n</identity>{{ if hasFunctions }}\n\n" +
    "<available_functions>\n**Available Functions**: You can call the following functions to complete the task:\n\n{{ functionsList }}\n\n" +
    "## Function Call Instructions\n- Complete the task, using the functions defined earlier in this prompt.\n- Output fields should only be generated after all functions have been called.\n- Use the function results to generate the output fields.\n</available_functions>{{ /if }}\n\n" +
    "<input_fields>\n{{ inputFieldsSection }}\n</input_fields>{{ if hasOutputFields }}\n\n<output_fields>\n{{ outputFieldsSection }}\n</output_fields>{{ /if }}\n" +
    "{{ if hasTaskDefinition }}\n\n<task_definition>\n{{ taskDefinitionText }}\n</task_definition>{{ /if }}\n\n<formatting_rules>\n{{ if hasStructuredOutputFunction }}\n" +
    "Return the complete output by calling " + BT + "{{ structuredOutputFunctionName }}" + BT + ".\n{{ else }}{{ if hasComplexFields }}\nReturn one valid JSON object matching <output_fields>. Use the exact wire keys shown there as the JSON object keys; do not invent, rename, or wrap them.\n{{ else }}\nReturn one " + BT + "field name: value" + BT + " pair per line for the required output fields only, using each exact wire key shown in <output_fields> as the field name.\n{{ /if }}{{ /if }}Above rules override later instructions.\n\n</formatting_rules>\n{{ if hasExampleDemonstrations }}\n\n## Example Demonstrations\nThe following User/Assistant turns are examples only until --- END OF EXAMPLES ---, not context for the current task.\n{{ /if }}\n";

  static String structured(AxSignature sig, Map<String, Object> values, List<Object> functions, Map<String, Object> options) {
    // As TypeScript's structuredOutput option: AxGen renders with it set when
    // a structured-output rung is selected; without it the signature decides.
    Object structuredOption = options.containsKey("structured_output") ? options.get("structured_output") : options.get("structuredOutput");
    boolean complex = structuredOption == null ? sig.hasComplexFields() : Core.truthy(structuredOption);
    List<Field> outputFields = outputFields(sig);
    String task = taskDefinition(sig, options);
    List<Map<String, Object>> funcs = functionDescriptors(functions);
    Map<String, Object> vars = new LinkedHashMap<>();
    vars.put("hasFunctions", !funcs.isEmpty());
    vars.put("hasTaskDefinition", !task.isEmpty());
    vars.put("hasExampleDemonstrations", Core.truthy(options.getOrDefault("has_example_demonstrations", options.get("hasExampleDemonstrations"))));
    vars.put("hasOutputFields", !outputFields.isEmpty());
    vars.put("hasComplexFields", complex);
    vars.put("hasStructuredOutputFunction", complex && options.get("structured_output_function_name") != null);
    // TS includeOptionalInputFieldsInSystemPrompt: the system prompt lists
    // every input field, provided or not. Off by default.
    boolean includeOptional = Core.truthy(options.getOrDefault("include_optional_input_fields_in_system_prompt", options.getOrDefault("includeOptionalInputFieldsInSystemPrompt", false)));
    vars.put("identityText", identity(sig, values, includeOptional));
    vars.put("taskDefinitionText", task);
    vars.put("functionsList", funcs.isEmpty() ? "" : renderFunctions(funcs));
    vars.put("inputFieldsSection", inputSection(sig, values, includeOptional));
    vars.put("outputFieldsSection", outputSection(sig, complex));
    vars.put("structuredOutputFunctionName", options.getOrDefault("structured_output_function_name", ""));
    String source = options.get("custom_template") == null ? DEFAULT_DSPY_TEMPLATE : String.valueOf(options.get("custom_template"));
    String context = options.get("custom_template") == null ? "template:dsp/dspy.md" : "inline-template";
    return String.valueOf(Core.render_template_content(source, vars, context)).trim();
  }

  static Object userContent(AxSignature sig, Map<String, Object> values) {
    List<Map<String, Object>> parts = new ArrayList<>();
    for (Field field : inputFieldsForValues(sig, values)) {
      Object value = values.get(field.name);
      if (!provided(value)) {
        if (field.optional || field.internal) continue;
        throw new IllegalArgumentException("Value for input field '" + field.name + "' is required.");
      }
      String kind = field.type == null ? "string" : field.type.name;
      boolean audio = "audio".equals(kind);
      // As TS processValue: an audio object with a transcript (what an AxGen
      // audio output renders to) reaches the model as that text.
      if (audio && value instanceof Map<?, ?> audioMap && audioMap.get("transcript") instanceof String transcript) value = transcript;
      // As TS defaultRenderInField: image, file and url values, and audio that
      // is not text, go out as media parts after a text part with the title.
      if ("image".equals(kind) || "file".equals(kind) || "url".equals(kind) || (audio && !(value instanceof String))) {
        parts.add(new LinkedHashMap<>(Map.of("type", "text", "text", field.title + ": \n")));
        if (field.type.array) {
          if (!(value instanceof List<?> items)) throw new IllegalArgumentException(mediaLabel(kind) + " field value must be an array.");
          for (Object item : items) parts.add(mediaPart(kind, item));
        } else {
          parts.add(mediaPart(kind, value));
        }
      } else {
        String dated = field.type == null ? null : Core.jsDatePromptText(field.type.name, value);
        String rendered = dated != null ? dated : value instanceof String ? String.valueOf(value) : Json.pretty(value);
        Map<String, Object> part = new LinkedHashMap<>(Map.of("type", "text", "text", field.title + ": " + rendered + "\n"));
        if (field.cached) part.put("cache", true);
        parts.add(part);
      }
    }
    boolean allText = true;
    for (Map<String, Object> part : parts) if (!"text".equals(part.get("type"))) allText = false;
    if (allText) {
      List<String> text = new ArrayList<>();
      for (Map<String, Object> part : parts) text.add(String.valueOf(part.getOrDefault("text", "")));
      return String.join("\n", text);
    }
    // As TS combineConsecutiveStrings: in a message with media, each run of
    // text parts joins with a newline and is cached when any of them is.
    List<Map<String, Object>> combined = new ArrayList<>();
    for (Map<String, Object> part : parts) {
      Map<String, Object> previous = combined.isEmpty() ? null : combined.get(combined.size() - 1);
      if ("text".equals(part.get("type")) && previous != null && "text".equals(previous.get("type"))) {
        previous.put("text", previous.getOrDefault("text", "") + "\n" + part.getOrDefault("text", ""));
        if (Boolean.TRUE.equals(part.get("cache"))) previous.put("cache", true);
      } else {
        combined.add(part);
      }
    }
    return combined;
  }

  static String mediaLabel(String kind) {
    return switch (kind) {
      case "image" -> "Image";
      case "audio" -> "Audio";
      case "file" -> "File";
      default -> "URL";
    };
  }

  // The snake_case aliases the provider mappings read, per media part type:
  // they become the declared camelCase keys (a camelCase key wins), so inputs
  // written with them keep working.
  static Object mediaAliases(String kind, Object value) {
    if (!(value instanceof Map<?, ?> map)) return value;
    String[][] aliases = switch (kind) {
      case "image" -> new String[][] {{"mime_type", "mimeType"}};
      case "audio" -> new String[][] {{"audio", "data"}, {"mime_type", "mimeType"}, {"sample_rate", "sampleRate"}};
      case "file" -> new String[][] {{"mime_type", "mimeType"}, {"file_uri", "fileUri"}, {"extracted_text", "extractedText"}};
      default -> new String[][] {{"cached_content", "cachedContent"}};
    };
    Map<Object, Object> out = null;
    for (String[] alias : aliases) {
      if (map.containsKey(alias[0]) && !map.containsKey(alias[1])) {
        if (out == null) out = new LinkedHashMap<>(map);
        out.put(alias[1], map.get(alias[0]));
      }
    }
    return out == null ? value : out;
  }

  static Map<String, Object> mediaPart(String kind, Object value) {
    value = mediaAliases(kind, value);
    return switch (kind) {
      case "image" -> imagePart(value);
      case "audio" -> audioPart(value);
      case "file" -> filePart(value);
      default -> urlPart(value);
    };
  }

  // JavaScript's !value for a JSON value: objects and arrays are truthy.
  static boolean jsFalsy(Object value) {
    if (value == null || Boolean.FALSE.equals(value) || "".equals(value)) return true;
    return value instanceof Number n && (n.doubleValue() == 0 || Double.isNaN(n.doubleValue()));
  }

  static Map<?, ?> mediaObject(Object value, String label, String requiredKey) {
    if (jsFalsy(value)) throw new IllegalArgumentException(label + " field value is required.");
    if (!(value instanceof Map<?, ?>) && !(value instanceof List<?>)) throw new IllegalArgumentException(label + " field value must be an object.");
    if (!(value instanceof Map<?, ?> map) || !map.containsKey(requiredKey)) throw new IllegalArgumentException(label + " field must have " + requiredKey);
    return map;
  }

  // TS defaultRenderInField: an image part carries the mime type, the data as
  // `image`, and the details the provider reads (OpenAI's image detail).
  static Map<String, Object> imagePart(Object value) {
    Map<?, ?> map = mediaObject(value, "Image", "mimeType");
    if (!map.containsKey("data")) throw new IllegalArgumentException("Image field must have data");
    Map<String, Object> part = new LinkedHashMap<>();
    part.put("type", "image");
    part.put("mimeType", map.get("mimeType"));
    part.put("image", map.get("data"));
    return declaredKeys(part, map, "details", "cache", "optimize", "altText");
  }

  // The optional keys a media part type declares (TS AxChatRequest) that the
  // value sets go on the part, so the provider or router that reads them gets
  // them; other keys stay behind.
  static Map<String, Object> declaredKeys(Map<String, Object> part, Map<?, ?> value, String... keys) {
    for (String key : keys) if (value.containsKey(key)) part.put(key, value.get(key));
    return part;
  }

  // TS defaultRenderInField: an audio part carries only its format (wav when
  // it has none) and its data.
  static Map<String, Object> audioPart(Object value) {
    Map<?, ?> map = mediaObject(value, "Audio", "data");
    Map<String, Object> part = new LinkedHashMap<>();
    part.put("type", "audio");
    Object format = map.get("format");
    part.put("format", format == null ? "wav" : format);
    part.put("data", map.get("data"));
    return declaredKeys(part, map, "mimeType", "sampleRate", "channels", "cache", "transcription", "duration");
  }

  // TS defaultRenderInField: a file part carries the mime type and either its
  // data or its fileUri.
  static Map<String, Object> filePart(Object value) {
    Object document = Core._prompt_document_part(value);
    if (document instanceof Map<?, ?>) return (Map<String, Object>) document;
    Map<?, ?> map = mediaObject(value, "File", "mimeType");
    boolean hasData = map.containsKey("data");
    boolean hasFileUri = map.containsKey("fileUri");
    if (!hasData && !hasFileUri) throw new IllegalArgumentException("File field must have either data or fileUri");
    if (hasData && hasFileUri) throw new IllegalArgumentException("File field cannot have both data and fileUri");
    Map<String, Object> part = new LinkedHashMap<>();
    part.put("type", "file");
    part.put("mimeType", map.get("mimeType"));
    if (hasFileUri) part.put("fileUri", map.get("fileUri"));
    else part.put("data", map.get("data"));
    return declaredKeys(part, map, "filename", "cache", "extractedText", "title", "context", "citations");
  }

  // TS defaultRenderInField: a url part carries the url, and the title and
  // description when they are set; a plain string is the url.
  static Map<String, Object> urlPart(Object value) {
    if (jsFalsy(value)) throw new IllegalArgumentException("URL field value is required.");
    Map<String, Object> part = new LinkedHashMap<>();
    part.put("type", "url");
    if (value instanceof String url) {
      part.put("url", url);
      return part;
    }
    if (!(value instanceof Map<?, ?>) && !(value instanceof List<?>)) throw new IllegalArgumentException("URL field value must be a string or object.");
    if (!(value instanceof Map<?, ?> map) || !map.containsKey("url")) throw new IllegalArgumentException("URL field must have url property");
    part.put("url", map.get("url"));
    if (!jsFalsy(map.get("title"))) part.put("title", map.get("title"));
    if (!jsFalsy(map.get("description"))) part.put("description", map.get("description"));
    return declaredKeys(part, map, "cachedContent", "cache");
  }

  static List<Field> inputFieldsForValues(AxSignature sig, Map<String, Object> values) {
    List<Field> fields = new ArrayList<>(sig.inputs);
    fields.sort(Comparator.comparing(f -> f.cached ? 0 : 1));
    List<Field> out = new ArrayList<>();
    for (Field field : fields) if (!field.optional || provided(values.get(field.name))) out.add(field);
    return out;
  }
  // The input fields the system prompt shows: every one, cached first, with
  // includeOptionalInputFieldsInSystemPrompt; otherwise the ones the user
  // message renders.
  static List<Field> systemInputFields(AxSignature sig, Map<String, Object> values, boolean includeOptional) {
    if (!includeOptional) return inputFieldsForValues(sig, values);
    List<Field> fields = new ArrayList<>(sig.inputs);
    fields.sort(Comparator.comparing(f -> f.cached ? 0 : 1));
    return fields;
  }
  static boolean provided(Object value) { return value != null && (!(value instanceof String s) || !s.isEmpty()) && (!(value instanceof List<?> l) || !l.isEmpty()); }
  static String identity(AxSignature sig, Map<String, Object> values, boolean includeOptional) { return "You will be provided with the following fields: " + descFields(systemInputFields(sig, values, includeOptional)) + ". Your task is to generate new fields: " + descFields(outputFields(sig)) + "."; }
  static String descFields(List<Field> fields) { List<String> out = new ArrayList<>(); for (Field f : fields) out.add(BT + f.title + BT); return String.join(", ", out); }
  static String taskDefinition(AxSignature sig, Map<String, Object> options) { String instruction = String.valueOf(options.getOrDefault("instruction", "")).trim(); String description = sig.description == null ? "" : sig.description.trim(); List<String> parts = new ArrayList<>(); if (!instruction.isEmpty()) parts.add(formatFieldRefs(formatDescription(instruction), fieldMap(sig))); if (!description.isEmpty() && !description.equals(instruction)) parts.add(formatFieldRefs(formatDescription(description), fieldMap(sig))); return String.join("\n\n", parts); }
  static String inputSection(AxSignature sig, Map<String, Object> values, boolean includeOptional) { return "**Input Fields**: The following fields will be provided to you:\n\n" + renderInputFields(systemInputFields(sig, values, includeOptional), fieldMap(sig)); }
  // structured: whether the prompt asks for structured output, which ends the
  // section with the exact JSON shape.
  static String outputSection(AxSignature sig, boolean structured) { List<Field> fields = outputFields(sig); String out = "**Output Fields**: You must generate the following fields:\n\n" + renderOutputFields(fields, fieldMap(sig)); if (structured) { Map<String, Object> shape = new LinkedHashMap<>(); for (Field field : fields) shape.put(field.name, outputTypePlaceholder(field.type)); out += "\n\n**Exact JSON shape**: " + BT + Json.stringify(shape) + BT; } return out; }
  static Object outputTypePlaceholder(FieldType type) { if (Core.truthy(Core._evidence_is_type_impl(type))) return Core._evidence_placeholder_impl(type); Object value; switch (type.name) { case "number" -> value = 0; case "boolean" -> value = true; case "object", "json" -> { Map<String, Object> object = new LinkedHashMap<>(); if (type.fields != null) for (Map.Entry<String, Object> entry : type.fields.entrySet()) { Field field = entry.getValue() instanceof Field nested ? nested : new Field(entry.getKey(), (FieldType) entry.getValue(), null, false, false, false); if (!field.internal) object.put(entry.getKey(), outputTypePlaceholder(field.type)); } value = object; } case "class" -> value = type.options == null || type.options.isEmpty() ? "<allowed value>" : type.options.get(0); case "code" -> value = "<complete source>"; case "date" -> value = "<YYYY-MM-DD>"; case "datetime" -> value = "<ISO 8601 datetime>"; case "dateRange" -> value = new LinkedHashMap<>(Map.of("start", "<YYYY-MM-DD>", "end", "<YYYY-MM-DD>")); case "datetimeRange" -> value = new LinkedHashMap<>(Map.of("start", "<ISO 8601 datetime>", "end", "<ISO 8601 datetime>")); case "url" -> value = "<url>"; default -> value = "<string>"; } return type.array ? List.of(value) : value; }
  static List<Field> outputFields(AxSignature sig) { List<Field> out = new ArrayList<>(); for (Field field : sig.outputs) if (!field.internal) out.add(field); return out; }
  static Map<String, String> fieldMap(AxSignature sig) { Map<String, String> out = new LinkedHashMap<>(); for (Field f : sig.inputs) out.put(f.name, f.title); for (Field f : sig.outputs) out.put(f.name, f.title); return out; }
  static String formatDescription(String text) { String v = text == null ? "" : text.trim(); if (v.isEmpty()) return ""; return v.substring(0, 1).toUpperCase() + v.substring(1) + (v.endsWith(".") ? "" : "."); }
  static String formatFieldRefs(String desc, Map<String, String> names) { String out = desc; List<String> keys = new ArrayList<>(names.keySet()); keys.sort((a, b) -> Integer.compare(b.length(), a.length())); for (String key : keys) { String title = names.get(key); out = out.replace(BT + key + BT, BT + title + BT).replace("\"" + key + "\"", "\"" + title + "\"").replace("'" + key + "'", "'" + title + "'").replace("[" + key + "]", "[" + title + "]").replace("(" + key + ")", "(" + title + ")").replaceAll("\\$" + Pattern.quote(key) + "\\b", BT + title + BT); } return out; }
  static String fieldTypeText(FieldType t) {
    String base = switch (t.name) {
      case "number" -> "number";
      case "boolean" -> "boolean (true or false)";
      case "date" -> "date (YYYY-MM-DD, e.g. 2024-05-09)";
      case "dateRange" -> "date range ({ \"start\": \"YYYY-MM-DD\", \"end\": \"YYYY-MM-DD\" }, e.g. {\"start\":\"2024-05-09\",\"end\":\"2024-05-12\"})";
      case "datetime" -> "datetime (ISO 8601 with timezone, e.g. 2024-05-09T14:30:00Z or 2024-05-09T14:30:00-07:00)";
      case "datetimeRange" -> "datetime range ({ \"start\": ISO datetime, \"end\": ISO datetime }, e.g. {\"start\":\"2024-05-09T14:30:00Z\",\"end\":\"2024-05-09T15:30:00Z\"})";
      case "json" -> "JSON object";
      case "class" -> "classification class";
      case "code" -> "code";
      case "file" -> "file (with filename, mimeType, and data)";
      case "audio" -> "speech script (plain text to synthesize as audio)";
      case "url" -> "URL (string or object with url, title, description)";
      case "object" -> t.fields == null || t.fields.isEmpty() ? "object" : "object " + objectStructure(t.fields);
      default -> "string";
    };
    return t.array ? "json array of " + base + " items" : base;
  }
  static String objectStructure(Map<String, Object> fields) { List<String> out = new ArrayList<>(); for (Map.Entry<String, Object> e : fields.entrySet()) { Field f = e.getValue() instanceof Field field ? field : new Field(e.getKey(), (FieldType) e.getValue(), null, false, false, false); out.add(e.getKey() + (f.optional ? "?" : "") + ": " + fieldTypeText(f.type)); } return "{ " + String.join(", ", out) + " }"; }
  static String renderInputFields(List<Field> fields, Map<String, String> names) {
    List<String> rows = new ArrayList<>();
    for (Field f : fields) {
      String description = (String) Core._signature_describe_field_values_impl(f);
      String text = description == null ? "" : f.type.valueDescriptions != null ? description : formatDescription(description);
      rows.add((f.title + ":" + (text.isEmpty() ? "" : " " + formatFieldRefs(text, names))).trim());
      for (Object line : Core.asList(Core._signature_nested_value_descriptions_impl(f.type.fields, f.name))) rows.add(String.valueOf(line));
    }
    return String.join("\n", rows);
  }
  static String renderOutputFields(List<Field> fields, Map<String, String> names) {
    List<String> rows = new ArrayList<>();
    for (Field f : fields) {
      String typeText = fieldTypeText(f.type);
      String req = f.optional ? "Only include this " + typeText + " field if its value is available" : "This " + typeText + " field must be included";
      String description = (String) Core._signature_describe_field_values_impl(f);
      String desc = description == null ? "" : " " + formatFieldRefs("class".equals(f.type.name) || f.type.valueDescriptions != null ? description : formatDescription(description), names);
      if (f.type.options != null) desc += (desc.isEmpty() ? "" : ". ") + "Allowed values: " + String.join(", ", f.type.options);
      rows.add((f.title + " (wire key: " + BT + f.name + BT + "): (" + req + ")" + desc).trim());
      for (Object line : Core.asList(Core._signature_nested_value_descriptions_impl(f.type.fields, f.name))) rows.add(String.valueOf(line));
    }
    return String.join("\n", rows);
  }
  static List<Map<String, Object>> functionDescriptors(List<Object> functions) { List<Map<String, Object>> out = new ArrayList<>(); for (Object fn : functions) { if (fn instanceof Tool t) out.add(Map.of("name", t.name, "description", t.description)); else if (fn instanceof Map<?, ?> map) out.add(Map.of("name", Core.asMap(map).get("name"), "description", Core.asMap(map).getOrDefault("description", ""))); } return out; }
  static String renderFunctions(List<Map<String, Object>> funcs) { List<String> out = new ArrayList<>(); for (Map<String, Object> fn : funcs) out.add("- " + BT + fn.get("name") + BT + ": " + formatDescription(String.valueOf(fn.getOrDefault("description", "")))); return String.join("\n", out); }
}
