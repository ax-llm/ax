#[test]
fn explicit_rewards_do_not_override_checks() -> AxResult<()> {
    for reward in [0.0, -1.0, 0.3, 0.75, f64::NAN, f64::INFINITY] {
        let grade = Verdict {
            checks: BTreeMap::from([("ok".into(), false)]),
            reward: Some(reward),
            ..Verdict::default()
        }.grade(json!({}));
        if reward.is_finite() {
            let result = grade?;
            assert_eq!(result.score, reward);
            assert_eq!(result.info["passed"], false);
        } else {
            assert!(grade.is_err());
        }
    }
    Ok(())
}

#[test]
fn verified_environment_comparison() -> AxResult<()> {
    use std::sync::atomic::AtomicUsize;

    struct ComparisonWorld { closed: Arc<AtomicUsize>, drift: bool }
    impl Drop for ComparisonWorld {
        fn drop(&mut self) { self.closed.fetch_add(1, Ordering::SeqCst); }
    }
    impl World for ComparisonWorld {
        fn generate_task(&mut self, s: &Scenario) -> AxResult<Task> {
            Ok(Task { input: json!({"question":s.seed}),
                      expected: if self.drift { json!(["b","a"]) } else { json!(["a","b"]) } })
        }
        fn program(&mut self) -> AxResult<AxAgent> {
            Err(AxError::runtime("comparison policy supplies its own prediction"))
        }
        fn verify(&mut self, _: &Task, prediction: &Value, _: &[Value]) -> AxResult<Verdict> {
            let name = if prediction == "rename" { "other" } else { "required" };
            Ok(Verdict { checks: BTreeMap::from([(name.into(), prediction == true)]), ..Verdict::default() })
        }
    }
    let opened = Arc::new(AtomicUsize::new(0));
    let closed = Arc::new(AtomicUsize::new(0));
    let drift = Arc::new(AtomicBool::new(false));
    let (opens, closes, drifting) = (opened.clone(), closed.clone(), drift.clone());
    let env = Environment::new(0, 2, 1, move |_| {
        let index = opens.fetch_add(1, Ordering::SeqCst);
        Ok(ComparisonWorld { closed: closes.clone(), drift: index >= 2 && drifting.load(Ordering::SeqCst) })
    })?;
    let ran = AtomicUsize::new(0);
    let order = std::cell::RefCell::new(Vec::new());
    let base = |_: &mut ComparisonWorld, scenario: &Scenario, _: Value, options: Value| {
        order.borrow_mut().push(("base", options["trial"].as_u64().unwrap()));
        ran.fetch_add(1, Ordering::SeqCst);
        Ok(json!(scenario.seed == 4))
    };
    let candidate = |_: &mut ComparisonWorld, scenario: &Scenario, _: Value, options: Value| {
        assert!(options.get("onTurnRecord").is_some());
        order.borrow_mut().push(("candidate", options["trial"].as_u64().unwrap()));
        ran.fetch_add(1, Ordering::SeqCst);
        Ok(json!(scenario.seed == 1))
    };
    let options = || ComparisonOptions { split: "validation", verify_pairs: true };
    let rows = env.compare(&[("base", &base), ("candidate", &candidate)], options())?;
    assert_eq!(rows[1]["checkChanges"], json!({"required":{"improvements":[1],"regressions":[4]}}));
    assert_eq!(closed.load(Ordering::SeqCst), 4);
    order.borrow_mut().clear();
    let report = env.compare_report(&[("base", &base), ("candidate", &candidate)], ComparisonReportOptions {
        split: "validation", verify_pairs: true, trials: 2, diagnostics: true,
    })?;
    assert_eq!(*order.borrow(), [("base",1),("base",1),("candidate",1),("candidate",1),
        ("candidate",2),("candidate",2),("base",2),("base",2)]);
    assert_eq!(report.rows.len(), 4);
    assert_eq!(report.rows[2]["name"], "base");
    assert_eq!(closed.load(Ordering::SeqCst), 12);
    assert_eq!(report.summary["distinctCases"].as_f64(), Some(2.0));
    let details = &report.summary["policies"][1];
    assert_eq!(details["improvements"].as_f64(), Some(2.0));
    assert_eq!(details["attempts"].as_f64(), Some(4.0));
    assert_eq!(details["diagnostics"].get("modelCalls"), Some(&Value::Null));
    let summary = report.summary.to_string();
    for secret in ["prediction", "turns", "question", "runId"] { assert!(!summary.contains(secret)); }
    opened.store(0, Ordering::SeqCst);
    closed.store(0, Ordering::SeqCst);
    ran.store(0, Ordering::SeqCst);
    drift.store(true, Ordering::SeqCst);
    let error = env.compare(&[("base", &base), ("candidate", &candidate)], options()).unwrap_err();
    assert!(error.to_string().contains("did not reproduce its input and reference for validation seed 1"));
    assert_eq!((ran.load(Ordering::SeqCst), closed.load(Ordering::SeqCst)), (2, 3));
    drift.store(false, Ordering::SeqCst);
    let error = env.compare(
        &[("base", &base), ("candidate", &|_, _, _, _| Ok(json!("rename")))],
        ComparisonOptions { verify_pairs: true, ..Default::default() },
    ).unwrap_err();
    assert!(error.to_string().contains("Required checks changed for test seed 2"));
    Ok(())
}

#[test]
fn environment_grades_fresh_worlds_and_propagates_failures() -> AxResult<()> {
    use std::sync::atomic::AtomicUsize;

    #[derive(Default)]
    struct Stats {
        open: AtomicUsize,
        closed: AtomicUsize,
        fail: AtomicBool,
        partial: AtomicBool,
    }

    struct TestWorld(Arc<Stats>);
    impl Drop for TestWorld {
        fn drop(&mut self) {
            self.0.closed.fetch_add(1, Ordering::SeqCst);
        }
    }
    impl World for TestWorld {
        fn generate_task(&mut self, s: &Scenario) -> AxResult<Task> {
            Ok(Task { input: json!({"question":s.seed}), expected: json!(42) })
        }
        fn program(&mut self) -> AxResult<AxAgent> {
            make_agent()
        }
        fn policy<C: AxAIClient>(
            &mut self, _: &mut AxAgent, _: &mut C, input: Value, options: Value, _: &AxCancellationToken,
        ) -> AxResult<Value> {
            assert_eq!(input.as_object().unwrap().len(), 1);
            assert!(options.get("onTurnRecord").is_some());
            Ok(json!(if self.0.partial.load(Ordering::SeqCst) { 41 } else { 42 }))
        }
        fn verify(&mut self, t: &Task, p: &Value, _: &[Value]) -> AxResult<Verdict> {
            if self.0.fail.load(Ordering::SeqCst) && t.input["question"] == 21 {
                return Err(AxError::runtime("verifier unavailable"));
            }
            Ok(Verdict {
                checks: BTreeMap::from([("exact".into(), *p == t.expected)]),
                objectives: BTreeMap::from([("tokens".into(), minimize(5.0, 5.0))]),
                reward: (*p != t.expected).then_some(0.95),
                ..Verdict::default()
            })
        }
    }

    let sized = Environment::new(0, 8, 1, |_| Ok(TestWorld(Arc::default())))?.with_count("train", 2)?;
    assert_eq!(sized.examples("train")?.len(), 2);
    assert_eq!(sized.examples("validation")?.len(), 8);
    assert_eq!(sized.examples("test")?.len(), 8);
    let stats = Arc::new(Stats::default());
    let state = stats.clone();
    let env = Environment::new(7, 1, 1, move |_| {
        state.open.fetch_add(1, Ordering::SeqCst);
        Ok(TestWorld(state.clone()))
    })?;
    let mut client = Support::default();
    let example = &env.examples("train")?[0];
    assert_eq!(example["seed"], 21);
    assert_eq!(env.run(&mut client, example, json!({}), &AxCancellationToken::default())?.score, 0.75);
    let options = json!({"numTrials":0,"apply":false,"bootstrap":{"scoreThreshold":0.7}});
    let mut engine = crate::AxGEPA::default();
    let good = make_agent()?.optimize_environment(&mut engine, &env, &mut client, &options)?;
    assert!(!good["demos"].as_array().unwrap().is_empty());
    stats.partial.store(true, Ordering::SeqCst);
    let bad = make_agent()?.optimize_environment(&mut engine, &env, &mut client, &options)?;
    assert!(bad["demos"].as_array().unwrap().is_empty());
    stats.partial.store(false, Ordering::SeqCst);
    stats.fail.store(true, Ordering::SeqCst);
    let error = make_agent()?.optimize_environment(&mut engine, &env, &mut client, &options).unwrap_err();
    assert!(error.to_string().contains("verifier unavailable"), "{error}");
    let opened = stats.open.load(Ordering::SeqCst);
    assert_eq!(stats.closed.load(Ordering::SeqCst), opened);
    let server = env.step_server(StepOptions::new(make_agent, exact), 2)?;
    for (split, seed, difficulty) in [("test",23,1), ("train",24,1), ("train",21,3)] {
        let body = json!({"example":{"split":split,"seed":seed,"difficulty":difficulty}});
        assert_eq!(server.handle("POST", "/step/reset", body.to_string().as_bytes()).0, 400);
    }
    assert_eq!(stats.open.load(Ordering::SeqCst), opened);
    Ok(())
}
