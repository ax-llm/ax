/// A descriptor shared with Python and TypeScript. Targets stay inside the verifier.
#[derive(Debug, Clone)]
pub struct Scenario {
    pub split: String,
    pub seed: u32,
    pub difficulty: u32,
}

impl Scenario {
    fn offset(split: &str) -> AxResult<u32> {
        match split {
            "train" => Ok(0),
            "validation" => Ok(1),
            "test" => Ok(2),
            _ => Err(AxError::runtime("unknown split")),
        }
    }

    pub fn example(&self) -> Value {
        json!({"split":self.split,"seed":self.seed,"difficulty":self.difficulty})
    }

    pub fn parse(v: &Value) -> AxResult<Self> {
        let number = |k: &str| {
            v[k].as_u64()
                .and_then(|n| u32::try_from(n).ok())
                .ok_or_else(|| AxError::runtime("invalid scenario"))
        };
        let s = Self {
            split: v["split"].as_str().unwrap_or_default().to_owned(),
            seed: number("seed")?,
            difficulty: number("difficulty")?,
        };
        if v.as_object().map(|m| m.len()) != Some(3)
            || s.difficulty == 0 || s.seed % 3 != Self::offset(&s.split)?
        {
            return Err(AxError::runtime("invalid scenario"));
        }
        Ok(s)
    }
}

pub struct Objective {
    maximize: bool,
    value: f64,
    scale: f64,
}

pub fn minimize(value: f64, scale: f64) -> Objective {
    Objective { maximize: false, value, scale }
}

pub fn maximize(value: f64, scale: f64) -> Objective {
    Objective { maximize: true, value, scale }
}

#[derive(Default)]
pub struct Verdict {
    pub checks: BTreeMap<String, bool>,
    pub reward: Option<f64>,
    pub info: Map<String, Value>,
    pub objectives: BTreeMap<String, Objective>,
}

impl Verdict {
    pub fn grade(&self, prediction: Value) -> AxResult<StepResult> {
        if self.checks.is_empty() || self.checks.keys().any(|k| k.trim().is_empty()) {
            return Err(AxError::runtime("expected named checks"));
        }
        let passed = self.checks.values().all(|b| *b);
        let mut details = Map::new();
        let mut total = 0.0;
        for (key, o) in &self.objectives {
            if key.trim().is_empty() || !o.value.is_finite() || !o.scale.is_finite()
                || o.value < 0.0 || o.scale <= 0.0
            {
                return Err(AxError::runtime("invalid objective"));
            }
            let cost = 1.0 / (1.0 + o.value / o.scale);
            total += if o.maximize { 1.0 - cost } else { cost };
            details.insert(key.clone(), json!({
                "direction": if o.maximize { "max" } else { "min" },
                "value": o.value, "scale": o.scale
            }));
        }
        let quality = if details.is_empty() { 1.0 } else { total / details.len() as f64 };
        let mut info = self.info.clone();
        info.extend([
            ("passed".into(), json!(passed)),
            ("checks".into(), json!(self.checks)),
            ("objectives".into(), Value::Object(details)),
        ]);
        let score = self.reward.unwrap_or(if passed { 0.5 + quality / 2.0 } else { 0.0 });
        if !score.is_finite() { return Err(AxError::runtime("reward must be finite")); }
        Ok(StepResult { prediction, score, info })
    }
}

#[derive(PartialEq, Clone)]
pub struct Task {
    pub input: Value,
    pub expected: Value,
}

pub type ComparisonPolicy<'a, W> = dyn Fn(&mut W, &Scenario, Value, Value) -> AxResult<Value> + 'a;

pub struct ComparisonOptions<'a> {
    pub split: &'a str,
    pub verify_pairs: bool,
}

impl Default for ComparisonOptions<'_> {
    fn default() -> Self {
        Self { split: "test", verify_pairs: false }
    }
}

/// Return a fresh world from setup. Release resources in Drop, including on errors.
pub trait World {
    fn reset(&mut self, _: &Scenario) -> AxResult<()> { Ok(()) }
    fn generate_task(&mut self, s: &Scenario) -> AxResult<Task>;
    fn program(&mut self) -> AxResult<AxAgent>;
    fn verify(&mut self, t: &Task, prediction: &Value, turns: &[Value]) -> AxResult<Verdict>;
    fn policy<C: AxAIClient>(
        &mut self,
        agent: &mut AxAgent,
        client: &mut C,
        input: Value,
        options: Value,
        cancel: &AxCancellationToken,
    ) -> AxResult<Value> {
        agent.forward_with_cancellation(client, input, options, cancel)
    }
}

pub struct Environment<W> {
    setup: Arc<dyn Fn(&Scenario) -> AxResult<W> + Send + Sync>,
    seed: u32,
    count: u32,
    counts: BTreeMap<String,u32>,
    difficulty: u32,
}

struct ScopedRecord(String);
impl Drop for ScopedRecord {
    fn drop(&mut self) {
        crate::AGENT_TURN_RECORD_REGISTRY.with(|m| m.borrow_mut().remove(&self.0));
    }
}

fn recorded_policy(
    mut options: Value, run: impl FnOnce(Value) -> AxResult<Value>,
) -> AxResult<(Value, Vec<Value>)> {
    let turns = std::rc::Rc::new(std::cell::RefCell::new(Vec::new()));
    let records = turns.clone();
    let opts = options.as_object_mut().ok_or_else(|| AxError::runtime("expected forward options"))?;
    let original = opts.remove("on_turn_record").or_else(|| opts.remove("onTurnRecord")).unwrap_or_default();
    let observer = original["__agent_turn_record_id"].as_str().and_then(|id| {
        crate::AGENT_TURN_RECORD_REGISTRY.with(|r| r.borrow().get(id).cloned())
    });
    let marker = agent_turn_record_observer(move |record| {
        records.borrow_mut().push(record.clone());
        if let Some(cb) = &observer {
            cb(record)?;
        }
        Ok(())
    });
    let guard = ScopedRecord(marker["__agent_turn_record_id"].as_str().unwrap().to_owned());
    opts.insert("onTurnRecord".into(), marker);
    let prediction = run(options)?;
    drop(guard);
    Ok((prediction, turns.take()))
}

impl<W: World + 'static> Environment<W> {
    pub fn new(
        seed: u32,
        count: u32,
        difficulty: u32,
        setup: impl Fn(&Scenario) -> AxResult<W> + Send + Sync + 'static,
    ) -> AxResult<Self> {
        if count == 0 || difficulty == 0 {
            return Err(AxError::runtime("invalid scenario range"));
        }
        Ok(Self { setup: Arc::new(setup), seed, count, difficulty, counts: BTreeMap::new() })
    }

    pub fn with_count(mut self, split: &str, count: u32) -> AxResult<Self> {
        Scenario::offset(split)?;
        if count == 0 { return Err(AxError::runtime("empty split")); }
        self.counts.insert(split.into(), count);
        Ok(self)
    }

    pub fn examples(&self, split: &str) -> AxResult<Vec<Value>> {
        let off = Scenario::offset(split)?;
        let size = *self.counts.get(split).unwrap_or(&self.count);
        if (u64::from(self.seed) + u64::from(size) - 1) * 3 + u64::from(off) > u64::from(u32::MAX) {
            return Err(AxError::runtime("scenario seed overflow"));
        }
        Ok((0..size).map(|i| Scenario {
            split: split.into(),
            seed: 3 * (self.seed + i) + off,
            difficulty: self.difficulty,
        }.example()).collect())
    }

    fn fresh(&self, s: &Scenario) -> AxResult<(W, Task)> {
        let mut world = (self.setup)(s)?;
        world.reset(s)?;
        let task = world.generate_task(s)?;
        Ok((world, task))
    }

    pub fn run<C: AxAIClient>(
        &self, client: &mut C, example: &Value, options: Value, cancel: &AxCancellationToken,
    ) -> AxResult<StepResult> {
        self.play(client, &Scenario::parse(example)?, options, cancel, None)
    }

    /// Run policies in order against the first, with a fresh world for each case.
    /// The policy receives task input and forward options with a turn recorder.
    pub fn compare(
        &self,
        policies: &[(&str, &ComparisonPolicy<'_, W>)],
        options: ComparisonOptions<'_>,
    ) -> AxResult<Vec<Value>> {
        if policies.is_empty() {
            return Err(AxError::runtime("Supply at least one policy"));
        }
        let mut names = std::collections::BTreeSet::new();
        for (name, _) in policies {
            if !names.insert(*name) {
                return Err(AxError::runtime("expected distinct named comparison policies"));
            }
        }
        let cases = self.examples(options.split)?;
        let snapshots = crate::CoreValue::new_map();
        let mut baseline = None;
        let mut rows = Vec::with_capacity(policies.len());
        for (name, policy) in policies {
            let mut runs = Vec::with_capacity(cases.len());
            for example in &cases {
                let scenario = Scenario::parse(example)?;
                let (mut world, task) = self.fresh(&scenario)?;
                if options.verify_pairs {
                    crate::_environment_verify_pair(&[
                        snapshots.clone(), crate::core_value_from_json(example),
                        crate::core_value_from_json(&task.input), crate::core_value_from_json(&task.expected),
                    ])?;
                }
                let (prediction, turns) = recorded_policy(json!({}), |forward| {
                    policy(&mut world, &scenario, task.input.clone(), forward)
                })?;
                let grade = world.verify(&task, &prediction, &turns)?.grade(prediction)?;
                runs.push(json!({
                    "scenario": example, "prediction": grade.prediction, "score": grade.score,
                    "checks": grade.info.get("checks"), "passed": grade.info.get("passed"),
                    "info": grade.info, "turns": turns,
                }));
            }
            let batch = crate::core_value_from_json(&Value::Array(runs));
            let prior = baseline.get_or_insert_with(|| batch.clone());
            let row = crate::_environment_compare_row(&[
                crate::CoreValue::from(*name), batch, prior.clone(), crate::CoreValue::Bool(options.verify_pairs),
            ])?;
            rows.push(crate::core_value_to_json(&row));
        }
        Ok(rows)
    }

    fn play<C: AxAIClient>(
        &self, client: &mut C, s: &Scenario, options: Value, cancel: &AxCancellationToken,
        optimization: Option<(&Value, Option<&BTreeMap<u32, Task>>)>,
    ) -> AxResult<StepResult> {
        let (mut world, task) = self.fresh(s)?;
        let mut agent = world.program()?;
        if let Some((candidate, refs)) = optimization {
            if refs.is_some_and(|r| r.get(&s.seed) != Some(&task)) {
                return Err(AxError::runtime("non-reproducible environment task"));
            }
            agent.apply_optimized_components(candidate)?;
        }
        let (p, turns) = recorded_policy(options, |forward| {
            world.policy(&mut agent, client, task.input.clone(), forward, cancel)
        })?;
        let verdict = world.verify(&task, &p, &turns)?;
        verdict.grade(p)
    }

    pub fn step_server(self, options: StepOptions, max_difficulty: u32) -> AxResult<StepServer> {
        self.serve_split(options, max_difficulty, "train", BTreeMap::new())
    }

    pub fn serve_split(self, mut options: StepOptions, max_difficulty: u32, split: &str,
                       artifacts: BTreeMap<String,Value>) -> AxResult<StepServer> {
        if max_difficulty < self.difficulty || !options.candidates.is_empty() {
            return Err(AxError::runtime("invalid environment options"));
        }
        let cases = self.examples(split)?;
        let count = cases.len() as u32;
        options.examples = Some(Arc::new(move || Ok(cases.clone())));
        let env = Arc::new(self);
        let prepare = options.prepare.take();
        let split = split.to_owned();
        let (seed, difficulty) = (env.seed, env.difficulty);
        options.prepare = Some(Arc::new(move |raw| {
            let pair = match &prepare {
                Some(f) => f(raw)?,
                None => (raw.clone(), json!({})),
            };
            let s = Scenario::parse(&pair.0)?;
            if s.split != split || s.seed / 3 < seed || s.seed / 3 - seed >= count
                || s.difficulty > max_difficulty || (split != "train" && s.difficulty != difficulty)
            {
                return Err(AxError::runtime("scenario outside served split"));
            }
            Ok(pair)
        }));
        let runner = |candidate: Option<Value>| -> StepRun {
            let env = env.clone();
            Arc::new(move |client, example, opts, cancel| {
                let s = Scenario::parse(example)?;
                env.play(client, &s, opts, cancel, candidate.as_ref().map(|c| (c, None)))
            })
        };
        options.run = Some(runner(None));
        for (name, artifact) in artifacts {
            (options.program)()?.apply_optimization(&artifact)?;
            options.candidates.insert(name, runner(Some(artifact["componentMap"].clone())));
        }
        StepServer::new(options)
    }

    pub fn optimize<C: AxAIClient>(
        &self, agent: &mut AxAgent, engine: &mut dyn crate::OptimizerEngine, client: &mut C, options: &Value,
    ) -> AxResult<Value> {
        let mut dataset = json!({});
        let mut refs = BTreeMap::new();
        for split in ["train", "validation"] {
            let mut tasks = vec![];
            for example in self.examples(split)? {
                let s = Scenario::parse(&example)?;
                let (_world, task) = self.fresh(&s)?;
                tasks.push(json!({"input":task.input,"metadata":example}));
                refs.insert(s.seed, task);
            }
            dataset[split] = Value::Array(tasks);
        }
        let mut opts = options.as_object().cloned().unwrap_or_default();
        opts.entry("maxMetricCalls").or_insert(json!(8 * u64::from(*self.counts.get("train").unwrap_or(&self.count))));
        let forward = opts.remove("forwardOptions").unwrap_or_else(|| json!({}));
        let request = json!({"programKind":"axagent","components":agent.get_optimizable_components()?,
                             "dataset":dataset,"options":opts});
        let artifact = engine.optimize(request, &mut |step| {
            let candidate = &step["candidateMap"];
            let mut rows = vec![];
            let mut sum = 0.0;
            let tasks = step["dataset"]["train"].as_array()
                .ok_or_else(|| AxError::runtime("missing environment dataset"))?;
            for task in tasks {
                let s = Scenario::parse(&task["metadata"])?;
                let result = self.play(client, &s, forward.clone(), &AxCancellationToken::default(),
                                       Some((candidate, Some(&refs))))?;
                rows.push(json!({
                    "input":task,"prediction":{"completionType":"final","output":result.prediction},
                    "scalar":result.score,"demoEligible":result.info["passed"],"scores":{"score":result.score},"trace":{"checks":result.info["checks"]}
                }));
                sum += result.score;
            }
            Ok(json!({"rows":rows,"sum":sum,"count":rows.len(),"avg":sum/rows.len().max(1) as f64,
                      "phase":step["options"]["phase"],"candidateMap":candidate}))
        })?;
        if options["apply"] != false {
            agent.apply_optimization(&artifact)?;
        }
        Ok(artifact)
    }
}

impl AxAgent {
    pub fn optimize_environment<W: World + 'static, C: AxAIClient>(
        &mut self, engine: &mut dyn crate::OptimizerEngine, env: &Environment<W>, client: &mut C, options: &Value,
    ) -> AxResult<Value> {
        env.optimize(self, engine, client, options)
    }
}
