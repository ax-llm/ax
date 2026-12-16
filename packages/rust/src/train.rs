//! Serves an Ax agent to a trainer in another process.
//!
//! Training engines are Python; [`StepServer`] lets one train the model behind
//! a Rust agent. It speaks `ax-step/1` (docs/AGENT_TRAINING_STEP_PROTOCOL.md in
//! the Ax repository): every model call from a trained stage is parked and
//! handed to the trainer as an observation, the trainer's completion is the
//! model's reply, and when the run ends the server scores it with the metric
//! (or a run function grades it) and returns the score and the run's turn
//! records. The Python client is
//! `axllm.train.remote.RemoteAgent`.
//!
//! [`StepServer::handle`] answers one request and needs no HTTP stack;
//! [`StepServer::start`] serves it over a small HTTP/1.1 server built on the
//! standard library.

use crate::{
    agent_turn_record_observer, core_get, signature_from_record, AxAIClient, AxAgent,
    AxCancellationToken, AxError, AxResult, CoreValue,
};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

/// The protocol [`StepServer`] speaks.
pub const PROTOCOL: &str = "ax-step/1";

/// The protocol revision [`StepServer`] speaks (`revision` in `GET /step/info`).
pub const REVISION: u32 = 3;

// The result fields a client reads; a run's info may not use them.
const RESULT_FIELDS: [&str; 7] = [
    "episode_id",
    "done",
    "status",
    "score",
    "error",
    "prediction",
    "turns",
];

/// Returns a fresh agent: every episode runs its own, on its own thread.
pub type StepProgram = Arc<dyn Fn() -> AxResult<AxAgent> + Send + Sync>;
/// Scores a finished run: the agent's prediction against the example.
pub type StepMetric = Arc<dyn Fn(&Value, &Value) -> AxResult<f64> + Send + Sync>;
/// Returns the model for the stages the trainer does not train. Each episode
/// gets its own, made on the episode's thread.
pub type StepSupport = Arc<dyn Fn() -> Box<dyn AxAIClient> + Send + Sync>;
/// Runs one episode instead of the program's forward and the metric. It gets
/// the model to use (the trainer for trained stages, support for the rest),
/// the whole example, the forward options to pass to every agent forward
/// (they carry onTurnRecord and the run id) and the episode's cancellation.
pub type StepRun = Arc<
    dyn Fn(&mut StepClient, &Value, Value, &AxCancellationToken) -> AxResult<StepResult>
        + Send
        + Sync,
>;
/// Returns what `GET /step/examples` serves.
pub type StepExamples = Arc<dyn Fn() -> AxResult<Vec<Value>> + Send + Sync>;

/// What a run function returns.
#[derive(Clone, Debug, Default)]
pub struct StepResult {
    pub prediction: Value,
    pub score: f64,
    /// Becomes extra fields of the result: a pass flag, a grade breakdown, a
    /// task id. Clients keep them as the run's info.
    pub info: Map<String, Value>,
}

const MAX_BODY: usize = 4 << 20;

/// Configures a [`StepServer`].
#[derive(Clone)]
pub struct StepOptions {
    /// Returns a fresh agent: every episode runs its own. With `run`, it only
    /// supplies the reply contracts.
    pub program: StepProgram,
    /// Scores a finished run. Not needed with `run`.
    pub metric: Option<StepMetric>,
    /// Replaces the program's forward and the metric, for a run that does
    /// more than one forward or grades itself.
    pub run: Option<StepRun>,
    /// What `GET /step/examples` serves; without it that answers 404.
    pub examples: Option<StepExamples>,
    /// The client features prompts are rendered for. Default: no native
    /// functions, no streaming.
    pub features: Option<Value>,
    /// Who answers a stage nobody trains: a stage name, or "helper" for calls
    /// without a stage, mapped to "policy" (the trainer, recorded as not
    /// trained) or "support". By default support answers them, or the trainer
    /// when there is none. Trained stages go to the trainer.
    pub routes: BTreeMap<String, String>,
    /// Answers the stages the trainer does not train. Without one the trainer
    /// is asked for those too, and they are recorded as not trained.
    pub support: Option<StepSupport>,
    /// Stages the trainer trains. Default: executor.
    pub stages: Vec<String>,
    /// Forward options for every run; onTurnRecord is the server's.
    pub forward_options: Value,
    /// The score of a run whose agent failed.
    pub error_score: f64,
    /// How long the server waits for the agent's next call, and how long an
    /// episode nobody drives can wait before it is reclaimed. Default 5 minutes.
    pub timeout: Duration,
    /// Caps open episodes; 0 for no limit.
    pub capacity: usize,
    pub physical_capacity: usize,
    pub queue_size: usize,
    pub queue_timeout: Option<Duration>,
    pub metadata: Value,
    pub prepare: Option<Arc<dyn Fn(&Value) -> AxResult<(Value, Value)> + Send + Sync>>,
    pub candidates: BTreeMap<String, StepRun>,
}

impl StepOptions {
    pub fn new<P, M>(program: P, metric: M) -> Self
    where
        P: Fn() -> AxResult<AxAgent> + Send + Sync + 'static,
        M: Fn(&Value, &Value) -> AxResult<f64> + Send + Sync + 'static,
    {
        Self {
            program: Arc::new(program),
            metric: Some(Arc::new(metric)),
            run: None,
            examples: None,
            features: None,
            routes: BTreeMap::new(),
            support: None,
            stages: vec!["executor".to_string()],
            forward_options: json!({}),
            error_score: 0.0,
            timeout: Duration::from_secs(300),
            capacity: 0,
            physical_capacity: 0,
            queue_size: 0,
            queue_timeout: None,
            metadata: json!({}),
            prepare: None,
            candidates: BTreeMap::new(),
        }
    }

    /// Options whose episodes `run` runs and grades; `program` only supplies
    /// the reply contracts.
    pub fn with_run_fn<P, R>(program: P, run: R) -> Self
    where
        P: Fn() -> AxResult<AxAgent> + Send + Sync + 'static,
        R: Fn(&mut StepClient, &Value, Value, &AxCancellationToken) -> AxResult<StepResult>
            + Send
            + Sync
            + 'static,
    {
        let mut options = Self::new(program, |_: &Value, _: &Value| Ok(0.0));
        options.metric = None;
        options.run = Some(Arc::new(run));
        options
    }

    /// Sets what `GET /step/examples` serves.
    pub fn with_examples<F>(mut self, examples: F) -> Self
    where
        F: Fn() -> AxResult<Vec<Value>> + Send + Sync + 'static,
    {
        self.examples = Some(Arc::new(examples));
        self
    }

    /// Routes a stage nobody trains (or "helper") to "policy" or "support".
    pub fn with_route(mut self, stage: &str, route: &str) -> Self {
        self.routes.insert(stage.to_string(), route.to_string());
        self
    }

    /// Sets the client features prompts are rendered for.
    pub fn with_features(mut self, features: Value) -> Self {
        self.features = Some(features);
        self
    }

    /// Sets the support model; `support` makes one per episode.
    pub fn with_support<F, C>(mut self, support: F) -> Self
    where
        F: Fn() -> C + Send + Sync + 'static,
        C: AxAIClient + 'static,
    {
        self.support = Some(Arc::new(move || Box::new(support()) as Box<dyn AxAIClient>));
        self
    }
}

struct Answer {
    text: String,
    finish_reason: String,
    prompt_tokens: i64,
    completion_tokens: i64,
}

struct EpisodeState {
    // A call the agent made that no request has handed out yet.
    pending: Option<Value>,
    // A call handed to the trainer and waiting for its completion.
    parked: bool,
    reply: Option<Answer>,
    busy: bool,
    closed: bool,
    done: bool,
    records: Vec<Value>,
    // How each trainer completion for a stage call ended, in call order.
    finish_reasons: Vec<String>,
    // Set by a run function: its score and info.
    graded: Option<(f64, Map<String, Value>)>,
    prediction: Value,
    run_error: Option<String>,
    support_error: Option<String>,
    deadline: Instant,
}

struct Episode {
    run: Option<StepRun>,
    metadata: Value,
    id: String,
    example: Value,
    cancellation: AxCancellationToken,
    state: Mutex<EpisodeState>,
    changed: Condvar,
}

#[derive(Default)]
struct Admission {
    closed: bool,
    active: usize,
    queue: std::collections::VecDeque<Arc<()>>,
}

struct Inner {
    admission: Mutex<Admission>,
    available: Condvar,
    options: StepOptions,
    stages: BTreeSet<String>,
    open: Mutex<BTreeMap<String, Arc<Episode>>>,
    next: Mutex<u64>,
    contracts: Mutex<Option<Value>>,
    stopped: AtomicBool,
    listener: Mutex<Option<TcpListener>>,
}

/// Serves `ax-step/1`. Call [`StepServer::reap`] now and then (or serve with
/// [`StepServer::start`], which does) so episodes a crashed trainer left
/// behind are reclaimed.
#[derive(Clone)]
pub struct StepServer {
    inner: Arc<Inner>,
}

impl StepServer {
    pub fn new(mut options: StepOptions) -> AxResult<Self> {
        if (options.capacity > 0 && options.physical_capacity > 0)
            || (options.capacity == 0 && options.queue_size > 0)
            || options.candidates.keys().any(|key| key.trim().is_empty())
        {
            return Err(AxError::runtime("invalid step configuration"));
        }
        if options.timeout.is_zero() {
            options.timeout = Duration::from_secs(300);
        }
        if options.stages.is_empty() {
            options.stages = vec!["executor".to_string()];
        }
        if options.metric.is_none() && options.run.is_none() {
            return Err(AxError::runtime(
                "a step server needs a metric or a run function",
            ));
        }
        let stages: BTreeSet<String> = options.stages.iter().cloned().collect();
        for (stage, route) in &options.routes {
            if route != "policy" && route != "support" {
                return Err(AxError::runtime(format!(
                    "route {stage} to policy or support, not {route}"
                )));
            }
            if route == "support" && stages.contains(stage) {
                return Err(AxError::runtime(format!(
                    "{stage} is trained, so it cannot go to support"
                )));
            }
            if route == "support" && options.support.is_none() {
                return Err(AxError::runtime(format!(
                    "{stage} goes to support, but there is no support model"
                )));
            }
        }
        Ok(Self {
            inner: Arc::new(Inner {
                options,
                stages,
                admission: Mutex::new(Admission::default()),
                available: Condvar::new(),
                open: Mutex::new(BTreeMap::new()),
                next: Mutex::new(0),
                contracts: Mutex::new(None),
                stopped: AtomicBool::new(false),
                listener: Mutex::new(None),
            }),
        })
    }

    /// Answers one request: the status and the JSON body.
    pub fn handle(&self, method: &str, path: &str, body: &[u8]) -> (u16, Value) {
        let path = path.split('?').next().unwrap_or("");
        match (method, path) {
            ("GET", "/step/info") => self.info(),
            ("GET", "/step/examples") => match &self.inner.options.examples {
                None => failure(404, "not_found", "this server offers no examples"),
                Some(examples) => match examples() {
                    Ok(examples) => (200, json!({ "examples": examples })),
                    Err(_) => failure(500, "episode_failed", "examples unavailable"),
                },
            },
            ("POST", "/step/reset") | ("POST", "/step") => {
                let request = if body.len() > MAX_BODY {
                    None
                } else {
                    serde_json::from_slice::<Value>(body)
                        .ok()
                        .filter(Value::is_object)
                };
                let Some(request) = request else {
                    return failure(400, "invalid_body", "the body must be a JSON object");
                };
                if path == "/step/reset" {
                    self.reset(&request)
                } else {
                    self.step(&request)
                }
            }
            ("DELETE", _) if path.starts_with("/step/") => {
                let id = &path["/step/".len()..];
                if !id.is_empty() && !id.contains('/') {
                    self.abandon(id)
                } else {
                    failure(404, "not_found", path)
                }
            }
            _ => failure(404, "not_found", path),
        }
    }

    fn info(&self) -> (u16, Value) {
        let mut contracts = self.inner.contracts.lock().unwrap();
        if contracts.is_none() {
            let agent = match (self.inner.options.program)() {
                Ok(agent) => agent,
                Err(_) => return failure(500, "episode_failed", "contract unavailable"),
            };
            let mut out = Map::new();
            for stage in ["executor", "distiller"] {
                match agent.reply_contract(stage) {
                    Ok(contract) => {
                        out.insert(stage.to_string(), contract);
                    }
                    Err(_) => return failure(500, "episode_failed", "contract unavailable"),
                }
            }
            *contracts = Some(Value::Object(out));
        }
        (
            200,
            json!({
                "protocol": PROTOCOL,
                "revision": REVISION,
                "stages": self.inner.options.stages,
                "capacity": self.inner.options.capacity.max(self.inner.options.physical_capacity),
                "metadata": self.inner.options.metadata,
                "support": self.inner.options.support.is_some(),
                "features": self.inner.options.features.clone().unwrap_or_else(|| json!({"functions":false,"streaming":false})),
                "candidates": self.inner.options.candidates.keys().collect::<Vec<_>>(),
                "reply_contracts": contracts.clone().unwrap_or(Value::Null),
            }),
        )
    }

    fn reset(&self, request: &Value) -> (u16, Value) {
        let Some(example) = request.get("example").filter(|value| value.is_object()) else {
            return failure(400, "invalid_body", r#"reset takes {"example": {...}}"#);
        };
        let opts = &self.inner.options;
        let run = match request.get("candidate") {
            None => opts.run.clone(),
            Some(name) => match name.as_str().and_then(|n| opts.candidates.get(n)) {
                Some(run) => Some(run.clone()),
                None => return failure(400, "invalid_candidate", "unknown candidate"),
            },
        };
        let (example, metadata) = if let Some(prepare) = &opts.prepare {
            match prepare(example) {
                Ok((ex, public)) if ex.is_object() && public.is_object() => (ex, public),
                _ => return failure(400, "invalid_example", "example rejected"),
            }
        } else {
            (example.clone(), Value::Null)
        };
        let episode = {
            let mut slots = self.inner.admission.lock().unwrap();
            if !slots.closed
                && opts.capacity > 0
                && (slots.active >= opts.capacity || !slots.queue.is_empty())
            {
                if slots.queue.len() >= opts.queue_size {
                    return failure(503, "no_capacity", "queue full");
                }
                let ticket = Arc::new(());
                slots.queue.push_back(ticket.clone());
                let (mut state, status) = self
                    .inner
                    .available
                    .wait_timeout_while(slots, opts.queue_timeout.unwrap_or(opts.timeout), |s| {
                        !s.closed
                            && (s.active >= opts.capacity
                                || !Arc::ptr_eq(s.queue.front().unwrap(), &ticket))
                    })
                    .unwrap();
                state.queue.retain(|item| !Arc::ptr_eq(item, &ticket));
                self.inner.available.notify_all();
                if status.timed_out() {
                    return failure(503, "no_capacity", "queue timed out");
                }
                slots = state;
            }
            if slots.closed {
                return failure(503, "server_closed", "server shutting down");
            }
            slots.active += 1;
            let mut open = self.inner.open.lock().unwrap();
            let mut next = self.inner.next.lock().unwrap();
            *next += 1;
            let episode = Arc::new(Episode {
                id: format!("step-{}", *next),
                example,
                run,
                metadata,
                cancellation: AxCancellationToken::default(),
                state: Mutex::new(EpisodeState {
                    pending: None,
                    parked: false,
                    reply: None,
                    busy: true,
                    closed: false,
                    done: false,
                    records: Vec::new(),
                    finish_reasons: Vec::new(),
                    graded: None,
                    prediction: Value::Null,
                    run_error: None,
                    support_error: None,
                    deadline: Instant::now() + self.inner.options.timeout,
                }),
                changed: Condvar::new(),
            });
            open.insert(episode.id.clone(), episode.clone());
            episode
        };
        let run_id = request
            .get("run_id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let inner = self.inner.clone();
        let playing = episode.clone();
        let spawned = std::thread::Builder::new()
            .name("axllm-step-episode".into())
            .spawn(move || play(inner, playing, run_id));
        if spawned.is_err() {
            release(&self.inner);
            self.finish(&episode);
            return failure(500, "episode_failed", "could not start episode");
        }
        let out = self.advance(&episode);
        episode.state.lock().unwrap().busy = false;
        out
    }

    fn step(&self, request: &Value) -> (u16, Value) {
        let id = request
            .get("episode_id")
            .and_then(Value::as_str)
            .unwrap_or("");
        let Some(completion) = request.get("completion").and_then(Value::as_str) else {
            return failure(
                400,
                "invalid_body",
                r#"step takes {"episode_id", "completion"}"#,
            );
        };
        let finish_reason = match request.get("finish_reason") {
            None | Some(Value::Null) => "stop",
            Some(Value::String(reason)) if reason == "stop" || reason == "length" => {
                reason.as_str()
            }
            Some(_) => {
                return failure(
                    400,
                    "invalid_body",
                    r#"finish_reason is "stop" or "length""#,
                )
            }
        };
        let Some(episode) = self.lookup(id) else {
            return gone();
        };
        {
            let mut state = episode.state.lock().unwrap();
            if state.closed {
                return gone();
            }
            if state.busy || !state.parked {
                return failure(
                    409,
                    "nothing_awaiting",
                    "This episode is not waiting for a completion.",
                );
            }
            state.busy = true;
            state.parked = false;
            state.reply = Some(Answer {
                text: completion.to_string(),
                finish_reason: finish_reason.to_string(),
                prompt_tokens: number(request.get("prompt_tokens")),
                completion_tokens: number(request.get("completion_tokens")),
            });
            episode.changed.notify_all();
        }
        let out = self.advance(&episode);
        episode.state.lock().unwrap().busy = false;
        out
    }

    fn abandon(&self, id: &str) -> (u16, Value) {
        let Some(episode) = self.lookup(id) else {
            return gone();
        };
        self.finish(&episode);
        (
            200,
            json!({"episode_id": id, "done": true, "status": "abandoned"}),
        )
    }

    /// Ends episodes nobody has driven for longer than the timeout and
    /// returns how many it ended.
    pub fn reap(&self) -> usize {
        let now = Instant::now();
        let stale: Vec<Arc<Episode>> = self
            .inner
            .open
            .lock()
            .unwrap()
            .values()
            .filter(|episode| {
                let state = episode.state.lock().unwrap();
                now > state.deadline && !state.busy
            })
            .cloned()
            .collect();
        for episode in &stale {
            self.finish(episode);
        }
        stale.len()
    }

    /// Abandons every open episode.
    pub fn close(&self) {
        self.inner.admission.lock().unwrap().closed = true;
        self.inner.available.notify_all();
        let episodes: Vec<Arc<Episode>> =
            self.inner.open.lock().unwrap().values().cloned().collect();
        for episode in &episodes {
            self.finish(episode);
        }
    }

    /// Cancel episodes and wait for callbacks, including world destruction.
    pub fn shutdown(&self, timeout: Duration) -> bool {
        self.close();
        let state = self.inner.admission.lock().unwrap();
        let (state, _) = self
            .inner
            .available
            .wait_timeout_while(state, timeout, |s| s.active > 0)
            .unwrap();
        state.active == 0
    }

    /// Serves HTTP on `address` (for example `127.0.0.1:0`) on background
    /// threads, one per connection, and reaps idle episodes every second.
    /// Returns the base URL.
    pub fn start(&self, address: &str) -> AxResult<String> {
        let server = self.clone();
        self.start_handler(address, move |method, path, body| {
            server.handle(method, path, body)
        })
    }

    /// Serves `handler` over HTTP instead of [`StepServer::handle`], so a host
    /// can wrap the protocol (to log, authenticate or rewrite it) and still use
    /// this server's HTTP loop, reaper and [`StepServer::stop`].
    pub fn start_handler<H>(&self, address: &str, handler: H) -> AxResult<String>
    where
        H: Fn(&str, &str, &[u8]) -> (u16, Value) + Send + Sync + 'static,
    {
        let listener = TcpListener::bind(address)
            .map_err(|error| AxError::runtime(format!("step server bind {address}: {error}")))?;
        let local = listener
            .local_addr()
            .map_err(|error| AxError::runtime(error.to_string()))?;
        let accepting = listener
            .try_clone()
            .map_err(|error| AxError::runtime(error.to_string()))?;
        *self.inner.listener.lock().unwrap() = Some(listener);
        let handler = Arc::new(handler);
        let server = self.clone();
        std::thread::Builder::new()
            .name("axllm-step-server".into())
            .spawn(move || {
                for stream in accepting.incoming() {
                    if server.inner.stopped.load(Ordering::SeqCst) {
                        break;
                    }
                    let Ok(stream) = stream else { continue };
                    let handler = handler.clone();
                    let _ = std::thread::Builder::new()
                        .name("axllm-step-request".into())
                        .spawn(move || serve_connection(stream, handler.as_ref()));
                }
            })
            .map_err(|error| AxError::runtime(error.to_string()))?;
        let reaper = self.clone();
        std::thread::Builder::new()
            .name("axllm-step-reaper".into())
            .spawn(move || {
                while !reaper.inner.stopped.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_secs(1));
                    reaper.reap();
                }
            })
            .map_err(|error| AxError::runtime(error.to_string()))?;
        Ok(format!("http://{local}"))
    }

    /// Stops serving and abandons every open episode.
    pub fn stop(&self) {
        self.inner.stopped.store(true, Ordering::SeqCst);
        if let Some(listener) = self.inner.listener.lock().unwrap().take() {
            // Wake the accept loop so it sees the stop.
            if let Ok(address) = listener.local_addr() {
                let _ = TcpStream::connect(address);
            }
        }
        self.close();
    }

    fn lookup(&self, id: &str) -> Option<Arc<Episode>> {
        self.inner.open.lock().unwrap().get(id).cloned()
    }

    // finish ends an episode once: it wakes a parked call and cancels the run.
    // It does not wait for the run to stop: an agent stuck in a tool keeps its
    // thread until that returns, but no request, reap or close waits on it.
    fn finish(&self, episode: &Episode) {
        self.inner.open.lock().unwrap().remove(&episode.id);
        {
            let mut state = episode.state.lock().unwrap();
            if state.closed {
                return;
            }
            state.closed = true;
            state.parked = false;
            episode.changed.notify_all();
        }
        episode
            .cancellation
            .cancel("the episode was abandoned".to_string());
    }

    // advance waits for the agent's next call or the end of the run.
    fn advance(&self, episode: &Arc<Episode>) -> (u16, Value) {
        let timeout = self.inner.options.timeout;
        let until = Instant::now() + timeout;
        let mut state = episode.state.lock().unwrap();
        loop {
            if state.closed {
                // Abandoned (DELETE, reap or close) while this request was in flight.
                return gone();
            }
            if let Some(mut observation) = state.pending.take() {
                if !episode.metadata.is_null() {
                    observation["metadata"] = episode.metadata.clone();
                }
                state.parked = true;
                state.deadline = Instant::now() + timeout;
                return (
                    200,
                    json!({"episode_id": episode.id, "done": false, "observation": observation}),
                );
            }
            if state.done {
                drop(state);
                return self.completed(episode);
            }
            let now = Instant::now();
            if now >= until {
                drop(state);
                self.finish(episode);
                return failure(
                    504,
                    "episode_timeout",
                    "The agent neither asked for a completion nor finished in time.",
                );
            }
            state = episode.changed.wait_timeout(state, until - now).unwrap().0;
        }
    }

    fn completed(&self, episode: &Episode) -> (u16, Value) {
        let (prediction, run_error, support_error, records, finish_reasons, graded) = {
            let state = episode.state.lock().unwrap();
            if state.closed {
                return gone();
            }
            (
                state.prediction.clone(),
                state.run_error.clone(),
                state.support_error.clone(),
                state.records.clone(),
                state.finish_reasons.clone(),
                state.graded.clone(),
            )
        };
        self.finish(episode);
        let options = &self.inner.options;
        if support_error.is_some() || (run_error.is_some() && episode.run.is_some()) {
            return failure(500, "episode_failed", "episode could not be graded");
        }
        let mut info = Map::new();
        let (status, score, error) = match (run_error, graded) {
            (Some(error), _) => ("failed", options.error_score, Value::String(error)),
            (None, Some((score, graded_info))) => {
                info = graded_info;
                ("completed", score, Value::Null)
            }
            (None, None) => return failure(500, "episode_failed", "the metric failed"),
        };
        if !score.is_finite() {
            return failure(500, "episode_failed", "score must be finite");
        }
        let mut finish_reasons = finish_reasons.into_iter();
        let turns: Vec<Value> = records
            .into_iter()
            .map(|record| {
                let stage = stage_of(record.get("identity"));
                let trained = self.inner.stages.contains(&stage);
                let from_trainer = route_of(&self.inner, &stage) == "policy";
                let finish_reason = if from_trainer {
                    finish_reasons
                        .next()
                        .map(Value::String)
                        .unwrap_or(Value::Null)
                } else {
                    Value::Null
                };
                json!({
                    "trained": trained,
                    "from_trainer": from_trainer,
                    "finish_reason": finish_reason,
                    "record": record,
                })
            })
            .collect();
        let mut body: Map<String, Value> = info
            .into_iter()
            .filter(|(key, _)| !RESULT_FIELDS.contains(&key.as_str()))
            .collect();
        if !episode.metadata.is_null() {
            body.insert("metadata".into(), episode.metadata.clone());
        }
        for (key, value) in [
            ("episode_id", Value::String(episode.id.clone())),
            ("done", Value::Bool(true)),
            ("status", Value::String(status.to_string())),
            ("score", json!(score)),
            ("error", error),
            ("prediction", prediction),
            ("turns", Value::Array(turns)),
        ] {
            body.insert(key.to_string(), value);
        }
        (200, Value::Object(body))
    }
}

// route_of says who answers a model call from `stage` ("" for a helper call).
fn route_of<'a>(inner: &'a Inner, stage: &str) -> &'a str {
    if inner.stages.contains(stage) {
        return "policy";
    }
    let key = if stage.is_empty() { "helper" } else { stage };
    if let Some(route) = inner.options.routes.get(key) {
        return route.as_str();
    }
    if inner.options.support.is_some() {
        "support"
    } else {
        "policy"
    }
}

// play runs the agent on its own thread; trained-stage calls are parked for
// the trainer.
fn play(inner: Arc<Inner>, episode: Arc<Episode>, run_id: String) {
    let mut outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        run_episode(&inner, &episode, &run_id)
    }))
    .unwrap_or_else(|_| Err(AxError::runtime("episode failed")));
    // The worker holds its slot through scoring. Drop the lock before invoking user code.
    if let (Ok((prediction, grade @ None)), Some(metric)) = (&mut outcome, &inner.options.metric) {
        let should_grade = {
            let state = episode.state.lock().unwrap();
            !state.closed && state.support_error.is_none()
        };
        if should_grade {
            *grade = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                metric(prediction, &episode.example)
            }))
            .ok()
            .and_then(Result::ok)
            .map(|score| (score, Map::new()));
        }
    }
    release(&inner);
    let mut state = episode.state.lock().unwrap();
    match outcome {
        Ok((prediction, graded)) => {
            state.prediction = prediction;
            state.graded = graded;
        }
        Err(error) => {
            if !state.closed {
                state.run_error = Some(error.to_string());
            }
        }
    }
    state.done = true;
    episode.changed.notify_all();
}

fn release(inner: &Inner) {
    inner.admission.lock().unwrap().active -= 1;
    inner.available.notify_all();
}

type Graded = Option<(f64, Map<String, Value>)>;

fn run_episode(
    inner: &Arc<Inner>,
    episode: &Arc<Episode>,
    run_id: &str,
) -> AxResult<(Value, Graded)> {
    let mut options = match &inner.options.forward_options {
        Value::Object(map) => map.clone(),
        _ => Map::new(),
    };
    if !run_id.is_empty() {
        let mut usage = match options.get("usageContext") {
            Some(Value::Object(map)) => map.clone(),
            _ => Map::new(),
        };
        usage.insert("runId".into(), Value::String(run_id.to_string()));
        options.insert("usageContext".into(), Value::Object(usage));
    }
    let recording = episode.clone();
    options.insert(
        "onTurnRecord".into(),
        agent_turn_record_observer(move |record| {
            recording.state.lock().unwrap().records.push(record);
            Ok(())
        }),
    );
    let mut client = StepClient {
        inner: inner.clone(),
        episode: episode.clone(),
        support: inner.options.support.as_ref().map(|make| make()),
    };
    if let Some(run) = &episode.run {
        let result = run(
            &mut client,
            &episode.example,
            Value::Object(options),
            &episode.cancellation,
        )?;
        return Ok((result.prediction, Some((result.score, result.info))));
    }
    let mut agent = (inner.options.program)()?;
    let signature = signature_from_record(&core_get(
        &agent.state,
        &CoreValue::from("signature"),
        CoreValue::Null,
    ))?;
    let mut values = Map::new();
    for field in &signature.inputs {
        if let Some(value) = episode.example.get(&field.name) {
            values.insert(field.name.clone(), value.clone());
        }
    }
    let prediction = agent.forward_with_cancellation(
        &mut client,
        Value::Object(values),
        Value::Object(options),
        &episode.cancellation,
    )?;
    Ok((prediction, None))
}

/// The model a step-driven agent sees: the trainer for trained stages (and
/// the stages routed to it), the support model for the rest. A run function
/// passes it to every agent forward.
pub struct StepClient {
    inner: Arc<Inner>,
    episode: Arc<Episode>,
    support: Option<Box<dyn AxAIClient>>,
}

impl StepClient {
    fn ask(&mut self, request: Value, options: Value) -> AxResult<Value> {
        let identity = options
            .get("stageIdentity")
            .or_else(|| options.get("stage_identity"))
            .cloned();
        let stage = stage_of(identity.as_ref());
        if route_of(&self.inner, &stage) == "support" {
            if let Some(support) = self.support.as_mut() {
                let result = support.chat_with_options(request, options);
                if let Err(error) = &result {
                    self.episode.state.lock().unwrap().support_error = Some(error.to_string());
                }
                return result;
            }
        }
        let observation = json!({
            "identity": identity.filter(|value| !value.is_null()).unwrap_or_else(|| json!({})),
            "messages": messages(request.get("chat_prompt").or_else(|| request.get("chatPrompt"))),
            "functions": request.get("functions").cloned().unwrap_or(Value::Null),
            "response_format": request
                .get("response_format")
                .or_else(|| request.get("responseFormat"))
                .cloned()
                .unwrap_or(Value::Null),
        });
        let episode = &self.episode;
        let mut state = episode.state.lock().unwrap();
        if state.closed {
            return Err(abandoned());
        }
        state.pending = Some(observation);
        episode.changed.notify_all();
        loop {
            if state.closed {
                return Err(abandoned());
            }
            if let Some(answer) = state.reply.take() {
                if !stage.is_empty() {
                    state.finish_reasons.push(answer.finish_reason.clone());
                }
                return Ok(json!({
                    "results": [{"index": 0, "content": answer.text, "finish_reason": answer.finish_reason}],
                    "model_usage": {"ai": "ax-step", "model": "ax-step", "tokens": {
                        "promptTokens": answer.prompt_tokens,
                        "completionTokens": answer.completion_tokens,
                        "totalTokens": answer.prompt_tokens + answer.completion_tokens,
                    }},
                }));
            }
            state = episode.changed.wait(state).unwrap();
        }
    }
}

impl AxAIClient for StepClient {
    fn chat(&mut self, request: Value) -> AxResult<Value> {
        self.ask(request, json!({}))
    }

    fn chat_with_options(&mut self, request: Value, options: Value) -> AxResult<Value> {
        self.ask(request, options)
    }

    fn get_name(&self) -> String {
        "ax-step".to_string()
    }

    // The prompts are rendered for the server's features: by default no native
    // functions and no streaming, as in the other Ax step servers.
    fn get_features(&self, _model: Option<&str>) -> Value {
        self.inner
            .options
            .features
            .clone()
            .unwrap_or_else(|| json!({"functions": false, "streaming": false}))
    }

    fn embed(&mut self, _request: Value) -> AxResult<Value> {
        Err(AxError::runtime("a step-driven agent does not embed"))
    }
}

fn abandoned() -> AxError {
    AxError::runtime("the episode was abandoned")
}

fn stage_of(identity: Option<&Value>) -> String {
    identity
        .and_then(|value| value.get("stage"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

// messages renders the prompt as sent: an assistant message's finishReason is
// Ax's bookkeeping, which no provider sends to the model.
fn messages(prompt: Option<&Value>) -> Value {
    let mut list = match prompt {
        Some(Value::Array(items)) => items.clone(),
        _ => Vec::new(),
    };
    for message in &mut list {
        if let Value::Object(map) = message {
            if map.get("role").and_then(Value::as_str) == Some("assistant") {
                map.remove("finishReason");
                map.remove("finish_reason");
            }
        }
    }
    Value::Array(list)
}

fn number(value: Option<&Value>) -> i64 {
    value.and_then(Value::as_f64).map(|n| n as i64).unwrap_or(0)
}

fn failure(status: u16, code: &str, message: &str) -> (u16, Value) {
    (status, json!({"error": code, "message": message}))
}

fn gone() -> (u16, Value) {
    failure(
        410,
        "episode_gone",
        "That episode has ended or was reclaimed.",
    )
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        400 => "Bad Request",
        404 => "Not Found",
        409 => "Conflict",
        410 => "Gone",
        500 => "Internal Server Error",
        503 => "Service Unavailable",
        504 => "Gateway Timeout",
        _ => "Status",
    }
}

// serve_connection answers one request on `stream` and closes it.
fn serve_connection(stream: TcpStream, handler: &dyn Fn(&str, &str, &[u8]) -> (u16, Value)) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(60)));
    let Ok(reading) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(reading);
    let (status, body) = match read_request(&mut reader) {
        Ok((method, path, body)) => handler(&method, &path, &body),
        Err(message) => failure(400, "invalid_body", &message),
    };
    let data = serde_json::to_vec(&body).unwrap_or_else(|_| {
        br#"{"error":"episode_failed","message":"unencodable response"}"#.to_vec()
    });
    let head = format!(
        "HTTP/1.1 {status} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        reason(status),
        data.len()
    );
    let mut stream = stream;
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(&data);
    let _ = stream.flush();
}

// read_request reads one HTTP/1.1 request: its method, path and body. Bodies
// need a Content-Length; the step client always sends one.
fn read_request(reader: &mut impl BufRead) -> Result<(String, String, Vec<u8>), String> {
    let mut line = String::new();
    reader
        .read_line(&mut line)
        .map_err(|error| error.to_string())?;
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").to_string();
    if method.is_empty() || path.is_empty() {
        return Err("a request line must name a method and a path".into());
    }
    let mut length = 0usize;
    loop {
        let mut header = String::new();
        reader
            .read_line(&mut header)
            .map_err(|error| error.to_string())?;
        let header = header.trim_end();
        if header.is_empty() {
            break;
        }
        if let Some((name, value)) = header.split_once(':') {
            let name = name.trim().to_ascii_lowercase();
            if name == "content-length" {
                length = value
                    .trim()
                    .parse()
                    .map_err(|_| "a bad Content-Length".to_string())?;
            } else if name == "transfer-encoding" && !value.trim().eq_ignore_ascii_case("identity")
            {
                return Err("send the body with a Content-Length".into());
            }
        }
    }
    if length > MAX_BODY {
        return Err("the body is too large".into());
    }
    let mut body = vec![0u8; length];
    reader
        .read_exact(&mut body)
        .map_err(|error| error.to_string())?;
    Ok((method, path, body))
}

include!("train_environment.rs");

#[cfg(test)]
#[path = "train_test.rs"]
mod tests;
