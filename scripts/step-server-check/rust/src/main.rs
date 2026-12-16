// The scripted step server in Rust (axllm::train::StepServer from
// packages/rust).
//
// Every server in servers.json serves the same scripted agent; see
// step-server-check.mjs for what that agent is. No model is called: a
// scripted support model answers the distiller and the responder, and the
// agent's QuickJS runtime runs the executor's JavaScript.

use axllm::runtime::quickjs::QuickJsCodeRuntime;
use axllm::train::{StepOptions, StepResult, StepServer};
use axllm::{agent_with_options, AxAIClient, AxError, AxResult};
use serde_json::{json, Map, Value};
use std::time::Duration;

struct Support;

impl AxAIClient for Support {
    fn chat(&mut self, request: Value) -> AxResult<Value> {
        self.chat_with_options(request, json!({}))
    }

    fn chat_with_options(&mut self, request: Value, options: Value) -> AxResult<Value> {
        let content = match options["stageIdentity"]["stage"].as_str().unwrap_or("") {
            "distiller" => r#"Javascript Code: await final("Answer the question", {})"#.to_string(),
            "responder" => {
                let prompt = request["chat_prompt"].to_string();
                let pattern = regex::Regex::new(r#"answer\\*":\s*\\*"?([0-9]+)"#)
                    .map_err(|error| AxError::runtime(error.to_string()))?;
                match pattern.captures_iter(&prompt).last() {
                    Some(found) => format!("Answer: {}", &found[1]),
                    None => "Answer: unknown".to_string(),
                }
            }
            stage => {
                return Err(AxError::runtime(format!(
                    "support asked for the {stage} stage"
                )))
            }
        };
        Ok(json!({"results": [{"index": 0, "content": content, "finish_reason": "stop"}]}))
    }
}

fn make_agent() -> AxResult<axllm::AxAgent> {
    agent_with_options(
        "question:string -> answer:string",
        json!({"directResponse": "off", "functionDiscovery": false}),
    )?
    .with_runtime(Box::new(QuickJsCodeRuntime::new()))
}

fn text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

fn environment_server() -> AxResult<StepServer> {
    use axllm::train::{Environment, Scenario, Task, Verdict, World};
    use std::{collections::BTreeMap, sync::Arc};

    struct Addition;
    impl World for Addition {
        fn generate_task(&mut self, _: &Scenario) -> AxResult<Task> {
            Ok(Task {
                input: json!({"question": "What is 2 + 3?"}),
                expected: json!("oracle-only"),
            })
        }
        fn program(&mut self) -> AxResult<axllm::AxAgent> {
            make_agent()
        }
        fn verify(&mut self, _: &Task, p: &Value, _: &[Value]) -> AxResult<Verdict> {
            let passed = p["answer"] == "5";
            Ok(Verdict {
                checks: BTreeMap::from([("answer".into(), passed)]),
                reward: Some(if passed { 0.75 } else { 0.3 }),
                ..Default::default()
            })
        }
    }
    let env = Environment::new(0, 2, 1, |_| Ok(Addition))?.with_count("train", 1)?;
    let artifact = json!({"artifactVersion":"axir-optimized-artifact-v1","optimizerName":"GEPA",
        "optimizerVersion":"test","metadata":{},"provenance":{},"evidence":{},
        "componentMap":{"task.root::instruction":"CANDIDATE_ONLY. Compute the sum carefully."}});
    let mut options = StepOptions::new(make_agent, |_, _| unreachable!()).with_support(|| Support);
    options.capacity = 2;
    options.metadata = json!({"fixture": "audit-1"});
    options.prepare = Some(Arc::new(|raw| Ok((raw.clone(), json!({"task":"addition"})))));
    env.serve_split(options, 1, "test", BTreeMap::from([("gepa".into(), artifact)]))
}

fn main() -> AxResult<()> {
    // The run function: the agent's forward, graded here, with the grade as
    // run info beside the score. An example marked "decide" is graded at
    // reset, before any model call.
    let options = StepOptions::with_run_fn(make_agent, |client, example, options, cancellation| {
        if example.get("decide") == Some(&json!(true)) {
            let mut info = Map::new();
            info.insert("passed".into(), json!(true));
            info.insert("decided_at_reset".into(), json!(true));
            return Ok(StepResult { prediction: Value::Null, score: 1.0, info });
        }
        let prediction = make_agent()?.forward_with_cancellation(
            client,
            json!({"question": example["question"]}),
            options,
            cancellation,
        )?;
        let passed = prediction.get("answer").map(text) == example.get("answer").map(text);
        let mut info = Map::new();
        info.insert("passed".into(), json!(passed));
        info.insert("grade".into(), json!({"exact": if passed { 1 } else { 0 }}));
        Ok(StepResult {
            prediction,
            score: if passed { 1.0 } else { 0.0 },
            info,
        })
    })
    .with_examples(|| Ok(vec![json!({"question": "What is 2 + 3?", "answer": "5"})]))
    .with_support(|| Support);
    let server = StepServer::new(StepOptions {
        capacity: 2,
        timeout: Duration::from_secs(60),
        ..options
    })?;
    let test = environment_server()?;
    let test_url = test.start("127.0.0.1:0")?;
    println!("AX_STEP_ENV_URL={test_url}");
    let url = server.start("127.0.0.1:0")?;
    println!("AX_STEP_URL={url}");
    // The process ends on SIGTERM; nothing needs closing first.
    loop {
        std::thread::park();
    }
}
