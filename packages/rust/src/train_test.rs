// The step server over real HTTP, with a real agent behind it: a scripted
// support model answers the distiller and the responder, and the trainer's
// replies are parsed and refused exactly as in a normal run. The code runtime
// runs only final("task", {...json...}) calls, which is all these runs write.

use super::*;
use crate::{
    agent_with_options, current_cancellation_token, AxCodeRuntime, AxCodeSession, RuntimeEnvelope,
};
use std::sync::Barrier;

const PASSING: &str = r#"Javascript Code: await final("answer", {"answer": "5"})"#;
const REFUSED: &str = "```js\nconsole.log(1)\n```\n```js\nconsole.log(2)\n```";

fn example() -> Value {
    json!({"question": "What is 2 + 3?", "answer": "5"})
}

// FinalRuntime runs final("task", {...}) and nothing else.
struct FinalRuntime;
struct FinalSession {
    retried: bool,
}

impl AxCodeRuntime for FinalRuntime {
    fn language(&self) -> &str {
        "JavaScript"
    }
    fn create_session(
        &mut self,
        _globals: Value,
        _options: Value,
    ) -> AxResult<Box<dyn AxCodeSession>> {
        Ok(Box::new(FinalSession { retried: false }))
    }
}

impl AxCodeSession for FinalSession {
    fn execute(&mut self, code: &str, _options: Value) -> AxResult<RuntimeEnvelope> {
        let call = code.trim().trim_start_matches("await ").trim();
        if call.starts_with("final(\"retry\"") && !self.retried {
            self.retried = true;
            return Ok(RuntimeEnvelope {
                payload: json!({"is_error": true, "error_category": "runtime", "error": "temporary failure"}),
            });
        }
        let args = call
            .strip_prefix("final(")
            .and_then(|rest| rest.strip_suffix(')'))
            .and_then(|inside| serde_json::from_str::<Value>(&format!("[{inside}]")).ok());
        Ok(match args {
            Some(Value::Array(args)) => RuntimeEnvelope::r#final(args),
            _ => RuntimeEnvelope {
                payload: json!({"is_error": true, "error_category": "runtime", "error": format!("cannot run {code}")}),
            },
        })
    }
    fn snapshot_globals(&mut self, _options: Value) -> AxResult<Value> {
        Ok(json!({"version": 1, "entries": [], "bindings": {}, "globals": {}}))
    }
}

fn make_agent() -> AxResult<AxAgent> {
    agent_with_options(
        "question:string -> answer:string",
        json!({"directResponse": "off", "functionDiscovery": false}),
    )?
    .with_runtime(Box::new(FinalRuntime))
}

fn exact(prediction: &Value, example: &Value) -> AxResult<f64> {
    Ok(if prediction.get("answer") == example.get("answer") {
        1.0
    } else {
        0.0
    })
}

// Support answers the distiller and the responder; it refuses any other
// stage. delay and fail shape the responder's answer.
#[derive(Clone, Default)]
struct Support {
    fail: &'static str,
    // Responder answers wait this long, or until the run is cancelled.
    slow: Option<Duration>,
    // Every call waits this long, ignoring cancellation.
    deaf: Option<Duration>,
    // Every call waits until the run is cancelled.
    blocking: bool,
}

impl AxAIClient for Support {
    fn chat(&mut self, request: Value) -> AxResult<Value> {
        self.chat_with_options(request, json!({}))
    }

    fn chat_with_options(&mut self, request: Value, options: Value) -> AxResult<Value> {
        let stage = stage_of(options.get("stageIdentity"));
        if let Some(delay) = self.deaf {
            std::thread::sleep(delay);
            return Err(AxError::runtime("too late"));
        }
        if self.blocking || (stage == "responder" && self.slow.is_some()) {
            let token = current_cancellation_token();
            let until = Instant::now() + self.slow.unwrap_or(Duration::from_secs(30));
            while Instant::now() < until {
                if token
                    .as_ref()
                    .map(|token| token.is_cancelled())
                    .unwrap_or(false)
                {
                    return Err(AxError::runtime("cancelled"));
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        if stage == self.fail {
            return Err(AxError::runtime(format!("the {stage} model is down")));
        }
        let content = match stage.as_str() {
            "distiller" => r#"Javascript Code: await final("Answer the question", {})"#.to_string(),
            "responder" => {
                let prompt = request
                    .get("chat_prompt")
                    .cloned()
                    .unwrap_or(Value::Null)
                    .to_string();
                let pattern = regex::Regex::new(r#"answer\\*":\s*\\*"?([0-9]+)"#).unwrap();
                match pattern.captures_iter(&prompt).last() {
                    Some(found) => format!("Answer: {}", &found[1]),
                    None => "Answer: unknown".to_string(),
                }
            }
            other => {
                return Err(AxError::runtime(format!(
                    "support asked for the {other} stage"
                )))
            }
        };
        Ok(json!({"results": [{"index": 0, "content": content, "finish_reason": "stop"}]}))
    }
}

fn serve(configure: impl FnOnce(StepOptions) -> StepOptions) -> (StepServer, String) {
    let options = configure(StepOptions::new(make_agent, exact).with_support(Support::default));
    let server = StepServer::new(options).unwrap();
    let url = server.start("127.0.0.1:0").unwrap();
    (server, url)
}

fn call(method: &str, url: &str, body: Option<Value>) -> (u16, Value) {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .unwrap();
    let mut request = client.request(reqwest::Method::from_bytes(method.as_bytes()).unwrap(), url);
    if let Some(body) = body {
        request = request
            .header("Content-Type", "application/json")
            .body(body.to_string());
    }
    let response = request.send().unwrap();
    let status = response.status().as_u16();
    let text = response.text().unwrap_or_default();
    (status, serde_json::from_str(&text).unwrap_or(Value::Null))
}

#[test]
fn info_carries_the_reply_contracts() {
    let (server, url) = serve(|options| options);
    let (status, body) = call("GET", &format!("{url}/step/info"), None);
    let contract = make_agent().unwrap().reply_contract("executor").unwrap();
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["protocol"], PROTOCOL);
    assert_eq!(body["revision"], 3);
    assert_eq!(body["stages"], json!(["executor"]));
    assert_eq!(body["reply_contracts"]["executor"], contract);
    assert_eq!(
        body["reply_contracts"]["executor"]["language"],
        "JavaScript"
    );
    server.stop();
}

#[test]
fn a_run_is_parked_answered_and_scored() {
    let (server, url) = serve(|options| options);
    let (status, first) = call(
        "POST",
        &format!("{url}/step/reset"),
        Some(json!({"example": example(), "run_id": "run-9"})),
    );
    assert_eq!(status, 200, "{first}");
    assert_eq!(first["done"], false);
    let identity = &first["observation"]["identity"];
    assert_eq!(identity["stage"], "executor");
    assert_eq!(identity["runId"], "run-9");
    assert!(first["observation"]["messages"]
        .as_array()
        .map(|m| !m.is_empty())
        .unwrap_or(false));
    let id = first["episode_id"].clone();
    let (_, second) = call(
        "POST",
        &format!("{url}/step"),
        Some(json!({"episode_id": id, "completion": REFUSED})),
    );
    assert_eq!(
        second["done"], false,
        "a refused reply comes back as the next observation: {second}"
    );
    let (status, last) = call(
        "POST",
        &format!("{url}/step"),
        Some(
            json!({"episode_id": id, "completion": PASSING, "prompt_tokens": 100, "completion_tokens": 9}),
        ),
    );
    assert_eq!(status, 200, "{last}");
    assert_eq!(last["done"], true);
    assert_eq!(last["status"], "completed", "{last}");
    assert_eq!(last["score"], 1.0);
    assert_eq!(last["prediction"]["answer"], "5");
    let turns = last["turns"].as_array().unwrap();
    let got: Vec<Value> = turns
        .iter()
        .map(|turn| {
            json!([
                turn["record"]["identity"]["stage"],
                turn["trained"],
                turn["record"]["accepted"]
            ])
        })
        .collect();
    assert_eq!(
        Value::Array(got),
        json!([
            ["distiller", false, true],
            ["executor", true, false],
            ["executor", true, true],
            ["responder", false, true]
        ])
    );
    let from_trainer: Vec<Value> = turns
        .iter()
        .filter(|turn| turn["from_trainer"] == true)
        .map(|turn| turn["record"]["reply"].clone())
        .collect();
    assert_eq!(Value::Array(from_trainer), json!([REFUSED, PASSING]));
    let (status, _) = call(
        "POST",
        &format!("{url}/step"),
        Some(json!({"episode_id": id, "completion": PASSING})),
    );
    assert_eq!(status, 410, "a finished episode is gone");
    server.stop();
}

#[test]
fn without_support_the_trainer_answers_every_stage() {
    let server = StepServer::new(StepOptions::new(make_agent, exact)).unwrap();
    let url = server.start("127.0.0.1:0").unwrap();
    let (_, mut body) = call(
        "POST",
        &format!("{url}/step/reset"),
        Some(json!({"example": example()})),
    );
    let replies = [
        (
            "distiller",
            r#"Javascript Code: await final("Answer the question", {})"#,
        ),
        ("executor", PASSING),
        ("responder", "Answer: 5"),
    ];
    for (stage, reply) in replies {
        assert_eq!(body["observation"]["identity"]["stage"], stage, "{body}");
        body = call(
            "POST",
            &format!("{url}/step"),
            Some(json!({"episode_id": body["episode_id"], "completion": reply})),
        )
        .1;
    }
    assert_eq!(body["score"], 1.0, "{body}");
    let marks: Vec<Value> = body["turns"]
        .as_array()
        .unwrap()
        .iter()
        .map(|turn| json!([turn["trained"], turn["from_trainer"]]))
        .collect();
    assert_eq!(
        Value::Array(marks),
        json!([[false, true], [true, true], [false, true]])
    );
    let reasons: Vec<Value> = body["turns"]
        .as_array()
        .unwrap()
        .iter()
        .map(|turn| turn["finish_reason"].clone())
        .collect();
    assert_eq!(Value::Array(reasons), json!(["stop", "stop", "stop"]));
    server.stop();
}

#[test]
fn a_summarizer_call_is_a_staged_turn_paired_with_its_finish_reason() {
    // A tombstoning agent summarizes a resolved error with a call of stage
    // "summarizer". Untrained, and with no support model it goes to the
    // trainer; its turn must take the finish reason sent for it.
    let make = || -> AxResult<AxAgent> {
        agent_with_options(
            "question:string -> answer:string",
            json!({"directResponse": "off", "functionDiscovery": false, "tombstoning": true}),
        )?
        .with_runtime(Box::new(FinalRuntime))
    };
    let server = StepServer::new(StepOptions::new(make, exact)).unwrap();
    let url = server.start("127.0.0.1:0").unwrap();
    let (_, mut body) = call(
        "POST",
        &format!("{url}/step/reset"),
        Some(json!({"example": example()})),
    );
    let replies = [
        (
            "distiller",
            r#"Javascript Code: await final("Answer the question", {})"#,
            "stop",
        ),
        (
            "executor",
            "Javascript Code: await final(\"retry\", {\"answer\": \"5\"})",
            "stop",
        ),
        (
            "executor",
            "Javascript Code: await final(\"retry\", {\"answer\": \"5\"})",
            "stop",
        ),
        (
            "summarizer",
            "[TOMBSTONE]: The identical retry succeeded after a temporary failure.",
            "length",
        ),
        ("responder", "Answer: 5", "stop"),
    ];
    for (stage, reply, reason) in replies {
        assert_eq!(body["observation"]["identity"]["stage"], stage, "{body}");
        body = call(
            "POST",
            &format!("{url}/step"),
            Some(json!({"episode_id": body["episode_id"], "completion": reply, "finish_reason": reason})),
        )
        .1;
    }
    assert_eq!(body["score"], 1.0, "{body}");
    let marks: Vec<Value> = body["turns"]
        .as_array()
        .unwrap()
        .iter()
        .map(|turn| {
            json!([
                turn["record"]["identity"]["stage"],
                turn["trained"],
                turn["from_trainer"],
                turn["finish_reason"]
            ])
        })
        .collect();
    assert_eq!(
        Value::Array(marks),
        json!([
            ["distiller", false, true, "stop"],
            ["executor", true, true, "stop"],
            ["executor", true, true, "stop"],
            ["summarizer", false, true, "length"],
            ["responder", false, true, "stop"]
        ])
    );
    server.stop();
}

#[test]
fn a_cut_off_completion_is_asked_for_again() {
    let (server, url) = serve(|options| options);
    let (_, first) = call(
        "POST",
        &format!("{url}/step/reset"),
        Some(json!({"example": example()})),
    );
    let id = first["episode_id"].clone();
    let (status, refused) = call(
        "POST",
        &format!("{url}/step"),
        Some(json!({"episode_id": id, "completion": PASSING, "finish_reason": "truncated"})),
    );
    assert_eq!(
        (status, refused["error"].clone()),
        (400, json!("invalid_body"))
    );
    let (_, second) = call(
        "POST",
        &format!("{url}/step"),
        Some(json!({"episode_id": id, "completion": PASSING, "finish_reason": "length"})),
    );
    assert_eq!(second["done"], false, "{second}");
    assert_eq!(
        second["observation"]["messages"],
        first["observation"]["messages"]
    );
    let (_, last) = call(
        "POST",
        &format!("{url}/step"),
        Some(json!({"episode_id": id, "completion": PASSING, "finish_reason": null})),
    );
    assert_eq!(last["score"], 1.0, "{last}");
    let got: Vec<Value> = last["turns"]
        .as_array()
        .unwrap()
        .iter()
        .map(|turn| {
            json!([
                turn["record"]["identity"]["stage"],
                turn["from_trainer"],
                turn["finish_reason"],
                turn["record"]["accepted"]
            ])
        })
        .collect();
    assert_eq!(
        Value::Array(got),
        json!([
            ["distiller", false, null, true],
            ["executor", true, "length", false],
            ["executor", true, "stop", true],
            ["responder", false, null, true]
        ])
    );
    let cut = &last["turns"][1]["record"];
    assert!(
        cut.get("correction")
            .map(|value| value.is_null() || value == "")
            .unwrap_or(true),
        "{cut}"
    );
    assert!(
        cut.get("execution").map(Value::is_null).unwrap_or(true),
        "{cut}"
    );
    server.stop();
}

#[test]
fn a_run_function_grades_the_run_and_its_info_joins_the_result() {
    let options = StepOptions::with_run_fn(make_agent, |client, example, options, cancellation| {
        let mut agent = make_agent()?;
        let prediction = agent.forward_with_cancellation(
            client,
            json!({"question": example["question"]}),
            options,
            cancellation,
        )?;
        let passed = prediction["answer"] == example["answer"];
        let mut info = Map::new();
        info.insert("passed".into(), json!(passed));
        info.insert("grade".into(), json!({"exact": if passed { 1 } else { 0 }}));
        info.insert("score".into(), json!(99));
        info.insert("turns".into(), json!("mine"));
        Ok(StepResult {
            prediction,
            score: if passed { 1.0 } else { 0.0 },
            info,
        })
    })
    .with_support(Support::default)
    .with_examples(|| Ok(vec![example()]));
    let server = StepServer::new(options).unwrap();
    let url = server.start("127.0.0.1:0").unwrap();
    assert_eq!(
        call("GET", &format!("{url}/step/examples"), None),
        (200, json!({"examples": [example()]}))
    );
    let (_, first) = call(
        "POST",
        &format!("{url}/step/reset"),
        Some(json!({"example": example(), "run_id": "graded"})),
    );
    assert_eq!(first["observation"]["identity"]["runId"], "graded");
    let (_, last) = call(
        "POST",
        &format!("{url}/step"),
        Some(json!({"episode_id": first["episode_id"], "completion": PASSING})),
    );
    assert_eq!(last["score"], 1.0, "{last}");
    assert_eq!(last["passed"], true);
    assert_eq!(last["grade"], json!({"exact": 1}));
    assert!(
        last["turns"].is_array(),
        "run info cannot replace the turns: {last}"
    );
    assert_eq!(last["turns"].as_array().unwrap().len(), 3);
    server.stop();
    let (plain, plain_url) = serve(|options| options);
    let (status, body) = call("GET", &format!("{plain_url}/step/examples"), None);
    assert_eq!((status, body["error"].clone()), (404, json!("not_found")));
    plain.stop();
}

#[test]
fn a_run_graded_at_reset_is_a_result_with_no_turns() {
    let mut options =
        StepOptions::with_run_fn(make_agent, |_client, example, _options, _cancellation| {
            if example.get("fail").is_some() {
                return Err(AxError::runtime("verifier unavailable at reset"));
            }
            let mut info = Map::new();
            info.insert("passed".into(), json!(true));
            Ok(StepResult {
                prediction: Value::Null,
                score: 1.0,
                info,
            })
        })
        .with_support(Support::default);
    options.capacity = 1;
    options.error_score = -1.0;
    let server = StepServer::new(options).unwrap();
    let url = server.start("127.0.0.1:0").unwrap();
    let (status, body) = call(
        "POST",
        &format!("{url}/step/reset"),
        Some(json!({"example": example()})),
    );
    assert_eq!(status, 200, "{body}");
    assert!(body.get("observation").is_none(), "{body}");
    assert_eq!(
        (
            &body["done"],
            &body["status"],
            &body["score"],
            &body["error"],
            &body["turns"],
            &body["passed"]
        ),
        (
            &json!(true),
            &json!("completed"),
            &json!(1.0),
            &Value::Null,
            &json!([]),
            &json!(true)
        )
    );
    // The episode is over and its slot is free.
    let id = body["episode_id"].as_str().unwrap().to_string();
    let (status, _) = call(
        "POST",
        &format!("{url}/step"),
        Some(json!({"episode_id": id, "completion": PASSING})),
    );
    assert_eq!(status, 410);
    assert_eq!(call("DELETE", &format!("{url}/step/{id}"), None).0, 410);
    let mut failing = example();
    failing["fail"] = json!(true);
    let (status, failed) = call(
        "POST",
        &format!("{url}/step/reset"),
        Some(json!({"example": failing})),
    );
    assert_eq!(status, 500, "{failed}");
    assert!(failed.get("score").is_none(), "{failed}");
    assert!(server.inner.open.lock().unwrap().is_empty());
    server.stop();
}

#[test]
fn routes_send_a_stage_to_the_trainer_and_are_checked() {
    let (server, url) = serve(|options| options.with_route("distiller", "policy"));
    let (_, first) = call(
        "POST",
        &format!("{url}/step/reset"),
        Some(json!({"example": example()})),
    );
    assert_eq!(
        first["observation"]["identity"]["stage"], "distiller",
        "{first}"
    );
    let (_, second) = call(
        "POST",
        &format!("{url}/step"),
        Some(
            json!({"episode_id": first["episode_id"], "completion": r#"Javascript Code: await final("Answer the question", {})"#}),
        ),
    );
    let (_, last) = call(
        "POST",
        &format!("{url}/step"),
        Some(json!({"episode_id": second["episode_id"], "completion": PASSING})),
    );
    let marks: Vec<Value> = last["turns"]
        .as_array()
        .unwrap()
        .iter()
        .map(|turn| {
            json!([
                turn["record"]["identity"]["stage"],
                turn["trained"],
                turn["from_trainer"]
            ])
        })
        .collect();
    assert_eq!(
        Value::Array(marks),
        json!([
            ["distiller", false, true],
            ["executor", true, true],
            ["responder", false, false]
        ])
    );
    server.stop();
    for (stage, route, support) in [
        ("distiller", "elsewhere", true),
        ("executor", "support", true),
        ("distiller", "support", false),
    ] {
        let mut options = StepOptions::new(make_agent, exact).with_route(stage, route);
        if support {
            options = options.with_support(Support::default);
        }
        assert!(StepServer::new(options).is_err(), "{stage} -> {route}");
    }
}

#[test]
fn support_outage_stops_training() {
    let options = StepOptions::new(make_agent, exact).with_support(|| Support {
        fail: "responder",
        ..Support::default()
    });
    let server = StepServer::new(options).unwrap();
    let (_, first) = server.handle(
        "POST",
        "/step/reset",
        json!({"example": example()}).to_string().as_bytes(),
    );
    let (status, last) = server.handle(
        "POST",
        "/step",
        json!({"episode_id": first["episode_id"], "completion": PASSING})
            .to_string()
            .as_bytes(),
    );
    assert_eq!(status, 500);
    assert_eq!(last["error"], "episode_failed");
}

#[test]
fn status_codes() {
    let (server, url) = serve(|options| StepOptions {
        capacity: 1,
        ..options
    });
    let (_, first) = call(
        "POST",
        &format!("{url}/step/reset"),
        Some(json!({"example": example()})),
    );
    let (status, _) = call(
        "POST",
        &format!("{url}/step/reset"),
        Some(json!({"example": example()})),
    );
    assert_eq!(status, 503, "over capacity");
    let barrier = Arc::new(Barrier::new(2));
    let answers: Vec<_> = (0..2)
        .map(|_| {
            let (url, id, barrier) = (url.clone(), first["episode_id"].clone(), barrier.clone());
            std::thread::spawn(move || {
                barrier.wait();
                call(
                    "POST",
                    &format!("{url}/step"),
                    Some(json!({"episode_id": id, "completion": PASSING})),
                )
                .0
            })
        })
        .collect();
    let mut statuses: Vec<u16> = answers
        .into_iter()
        .map(|answer| answer.join().unwrap())
        .collect();
    statuses.sort();
    assert!(
        statuses[0] == 200 && (statuses[1] == 409 || statuses[1] == 410),
        "two answers to one call: {statuses:?}"
    );
    let (status, _) = call(
        "DELETE",
        &format!("{url}/step/{}", first["episode_id"].as_str().unwrap()),
        None,
    );
    assert_eq!(status, 410, "delete after finish");
    for (method, path, body, want) in [
        ("POST", "/step/reset", Some(json!({"example": 3})), 400),
        ("POST", "/step", Some(json!({"episode_id": "x"})), 400),
        ("GET", "/nope", None, 404),
        (
            "POST",
            "/step",
            Some(json!({"episode_id": "x", "completion": "y"})),
            410,
        ),
    ] {
        assert_eq!(
            call(method, &format!("{url}{path}"), body).0,
            want,
            "{method} {path}"
        );
    }
    assert_eq!(server.handle("POST", "/step", b"not json").0, 400);
    server.stop();
}

#[test]
fn idle_episodes_are_reclaimed_and_stuck_ones_time_out() {
    let (server, url) = serve(|options| StepOptions {
        timeout: Duration::from_secs(1),
        ..options
    });
    let (status, first) = call(
        "POST",
        &format!("{url}/step/reset"),
        Some(json!({"example": example()})),
    );
    assert_eq!(status, 200, "{first}");
    std::thread::sleep(Duration::from_millis(1100));
    // The server's own reaper may have run first.
    let reaped = server.reap();
    assert!(reaped <= 1);
    let (status, _) = call(
        "POST",
        &format!("{url}/step"),
        Some(json!({"episode_id": first["episode_id"], "completion": PASSING})),
    );
    assert_eq!(status, 410, "a reclaimed episode is gone");
    server.stop();

    let (stuck, url) = serve(|options| StepOptions {
        timeout: Duration::from_millis(100),
        ..options.with_support(|| Support {
            blocking: true,
            ..Support::default()
        })
    });
    assert_eq!(
        call(
            "POST",
            &format!("{url}/step/reset"),
            Some(json!({"example": example()}))
        )
        .0,
        504
    );
    stuck.stop();
}

#[test]
fn a_timeout_does_not_wait_for_a_stuck_agent() {
    let (server, url) = serve(|options| StepOptions {
        timeout: Duration::from_millis(100),
        ..options.with_support(|| Support {
            deaf: Some(Duration::from_secs(2)),
            ..Support::default()
        })
    });
    let started = Instant::now();
    assert_eq!(
        call(
            "POST",
            &format!("{url}/step/reset"),
            Some(json!({"example": example()}))
        )
        .0,
        504
    );
    assert!(
        started.elapsed() < Duration::from_secs(1),
        "the 504 took {:?}",
        started.elapsed()
    );
    let started = Instant::now();
    server.stop();
    assert!(
        started.elapsed() < Duration::from_millis(100),
        "stop took {:?}",
        started.elapsed()
    );
}

#[test]
fn a_step_waiting_when_its_episode_is_abandoned_gets_410() {
    let (server, url) = serve(|options| {
        options.with_support(|| Support {
            slow: Some(Duration::from_millis(500)),
            ..Support::default()
        })
    });
    let (_, first) = call(
        "POST",
        &format!("{url}/step/reset"),
        Some(json!({"example": example()})),
    );
    let id = first["episode_id"].as_str().unwrap().to_string();
    let stepping = {
        let (url, id) = (url.clone(), id.clone());
        std::thread::spawn(move || {
            call(
                "POST",
                &format!("{url}/step"),
                Some(json!({"episode_id": id, "completion": PASSING})),
            )
            .0
        })
    };
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(call("DELETE", &format!("{url}/step/{id}"), None).0, 200);
    assert_eq!(stepping.join().unwrap(), 410);
    server.stop();
}

include!("train_environment_test.rs");

#[test]
fn metric_holds_capacity() -> AxResult<()> {
    let (signal, entered) = std::sync::mpsc::channel();
    let (resume, wait) = std::sync::mpsc::channel::<()>();
    let gate = std::sync::Mutex::new(wait);
    let mut opts = StepOptions::new(make_agent, move |_, _| {
        signal.send(()).unwrap();
        gate.lock()
            .unwrap()
            .recv_timeout(Duration::from_secs(10))
            .unwrap();
        Ok(1.0)
    })
    .with_support(Support::default);
    opts.capacity = 1;
    let server = StepServer::new(opts)?;
    let body = json!({"example":example()}).to_string();
    let (_, first) = server.handle("POST", "/step/reset", body.as_bytes());
    let s = server.clone();
    let result = std::thread::spawn(move || {
        s.handle(
            "POST",
            "/step",
            json!({"episode_id": first["episode_id"],"completion":PASSING})
                .to_string()
                .as_bytes(),
        )
    });
    entered.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(server.handle("POST", "/step/reset", body.as_bytes()).0, 503);
    assert!(!server.shutdown(Duration::from_millis(50)));
    resume.send(()).unwrap();
    result.join().unwrap();
    assert!(server.shutdown(Duration::from_secs(5)));
    Ok(())
}
