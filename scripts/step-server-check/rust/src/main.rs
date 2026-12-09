// The scripted step server in Rust (axllm::train::StepServer from
// packages/rust).
//
// Every server in servers.json serves the same scripted agent; see
// step-server-check.mjs for what that agent is. No model is called: a
// scripted support model answers the distiller and the responder, and the
// agent's QuickJS runtime runs the executor's JavaScript.

use axllm::runtime::quickjs::QuickJsCodeRuntime;
use axllm::train::{StepOptions, StepServer};
use axllm::{agent_with_options, AxAIClient, AxError, AxResult};
use serde_json::{json, Value};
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

fn text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

fn main() -> AxResult<()> {
    let options = StepOptions::new(
        || {
            agent_with_options(
                "question:string -> answer:string",
                json!({"directResponse": "off", "functionDiscovery": false}),
            )?
            .with_runtime(Box::new(QuickJsCodeRuntime::new()))
        },
        |prediction: &Value, example: &Value| {
            let got = prediction.get("answer").map(text).unwrap_or_default();
            let want = example.get("answer").map(text).unwrap_or_default();
            Ok(if got == want { 1.0 } else { 0.0 })
        },
    )
    .with_support(|| Support);
    let server = StepServer::new(StepOptions {
        capacity: 2,
        timeout: Duration::from_secs(60),
        ..options
    })?;
    let url = server.start("127.0.0.1:0")?;
    println!("AX_STEP_URL={url}");
    // The process ends on SIGTERM; nothing needs closing first.
    loop {
        std::thread::park();
    }
}
