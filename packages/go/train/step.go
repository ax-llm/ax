// Package train serves an Ax agent to a trainer in another process.
//
// Training engines are Python; StepServer lets one train the model behind a
// Go agent. It speaks ax-step/1 (docs/AGENT_TRAINING_STEP_PROTOCOL.md in the
// Ax repository): every model call from a trained stage is parked and handed
// to the trainer as an observation, the trainer's completion is the model's
// reply, and when the run ends the server scores it with the metric and
// returns the score and the run's turn records. The Python client is
// axllm.train.remote.RemoteAgent.
package train

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"math"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	ax "github.com/ax-llm/ax/packages/go"
)

// Protocol is the protocol StepServer speaks.
const Protocol = "ax-step/1"

// Revision is the protocol revision StepServer speaks (revision in GET /step/info).
const Revision = 3

// resultFields are the result fields a client reads; a run's Info may not use them.
var resultFields = map[string]bool{
	"episode_id": true, "done": true, "status": true, "score": true, "error": true, "prediction": true, "turns": true,
}

// StepResult is what a Run function returns.
type StepResult struct {
	Prediction ax.Value
	Score      float64
	// Info becomes extra fields of the result: a pass flag, a grade
	// breakdown, a task id. Clients keep them as the run's info.
	Info map[string]any
}

// RunFunc runs one episode instead of Program's forward and Metric. It gets
// the model to use (the trainer for trained stages, support for the rest),
// the whole example and the forward options to pass to every agent forward
// (they carry onTurnRecord and the run id).
type RunFunc func(ctx context.Context, client ax.AIClient, example map[string]ax.Value, options map[string]ax.Value) (StepResult, error)

// Metric scores a finished run: the agent's prediction against the example.
type Metric func(prediction ax.Value, example map[string]ax.Value) (float64, error)

// StepOptions configures a StepServer.
type StepOptions struct {
	// Program returns a fresh agent: every episode runs its own. With Run,
	// it only supplies the reply contracts.
	Program func() *ax.AxAgent
	// Metric scores a finished run.
	Metric Metric
	// Run replaces Program's forward and Metric, for a run that does more
	// than one forward or grades itself.
	Run RunFunc
	// Examples is what GET /step/examples serves; without it that answers 404.
	Examples func() ([]map[string]any, error)
	// Features are the client features prompts are rendered for. Default:
	// no native functions, no streaming.
	Features map[string]ax.Value
	// Routes says who answers a stage nobody trains: a stage name, or
	// "helper" for calls without a stage, mapped to "policy" (the trainer,
	// recorded as not trained) or "support". By default Support answers them,
	// or the trainer when there is none. Trained stages go to the trainer.
	Routes map[string]string
	// Support answers the stages the trainer does not train. Without one the
	// trainer is asked for those too, and they are recorded as not trained.
	Support ax.AIClient
	// Stages the trainer trains. Default: executor.
	Stages []string
	// ForwardOptions for every run; onTurnRecord is the server's.
	ForwardOptions map[string]ax.Value
	// ErrorScore is the score of a run whose agent failed.
	ErrorScore float64
	// Timeout is how long the server waits for the agent's next call, and how
	// long an episode nobody drives can wait before it is reclaimed. Default 5 minutes.
	Timeout time.Duration
	// Capacity caps open episodes; 0 for no limit.
	Capacity int
	// QueueSize > 0 permits bounded FIFO waiting when Capacity is full.
	QueueSize int
	// QueueTimeout defaults to Timeout.
	QueueTimeout time.Duration
	// PhysicalCapacity reports a pool's size when the pool itself admits work.
	PhysicalCapacity int
	// Metadata is public host information, e.g. a fixture version.
	Metadata map[string]any
	// Prepare validates and normalizes an example before admission, returning
	// the example to run and public metadata repeated on every response.
	Prepare func(context.Context, map[string]any) (map[string]any, map[string]any, error)
	// Candidates are trusted, server-side alternatives to Run, selected by name.
	Candidates map[string]RunFunc
	// Environment.StepServer alone consumes Split and Artifacts.
	Split     string
	Artifacts map[string]ax.Value
}

// StepServer serves ax-step/1. It is an http.Handler; call Reap now and then
// (or run ReapUntil) so episodes a crashed trainer left behind are reclaimed.
type StepServer struct {
	options StepOptions
	stages  map[string]bool

	mu         sync.Mutex
	open       map[string]*stepEpisode
	next       int64
	contractMu sync.Mutex
	contracts  map[string]ax.Value
	active     int
	queue      []*admission
	stopping   bool
	drained    chan struct{}
}

type admission struct {
	ready   chan struct{}
	granted bool
}

type stepAnswer struct {
	text             string
	finishReason     string
	promptTokens     int64
	completionTokens int64
}

type stepParked struct {
	observation map[string]any
	reply       chan stepAnswer
}

type stepEpisode struct {
	id       string
	run      RunFunc
	metadata map[string]any
	stopped  <-chan struct{}
	example  map[string]ax.Value
	cancel   context.CancelFunc
	asks     chan *stepParked
	done     chan struct{}

	mu       sync.Mutex
	parked   *stepParked
	busy     bool
	closed   bool
	deadline time.Time
	records  []map[string]ax.Value
	// Set by a Run function: its score and info.
	scored bool
	score  float64
	info   map[string]any
	// How each trainer completion for a stage call ended, in call order.
	finishReasons []string
	prediction    ax.Value
	runErr        error
	supportErr    error
}

var errAbandoned = errors.New("the episode was abandoned")

// NewStepServer returns a server for options.
func NewStepServer(options StepOptions) (*StepServer, error) {
	if options.Split != "" || len(options.Artifacts) != 0 {
		return nil, errors.New("use Environment.StepServer for Split and Artifacts")
	}
	if options.Program == nil || (options.Metric == nil && options.Run == nil) {
		return nil, fmt.Errorf("a step server needs Program, and Metric or Run")
	}
	if options.Capacity < 0 || options.QueueSize < 0 || options.QueueTimeout < 0 || options.PhysicalCapacity < 0 ||
		(options.QueueSize > 0 && options.Capacity == 0) || (options.PhysicalCapacity > 0 && options.Capacity > 0) {
		return nil, errors.New("choose a nonnegative internal capacity or external physical capacity; queueing needs internal capacity")
	}
	options.Candidates = maps.Clone(options.Candidates)
	for name, run := range options.Candidates {
		if strings.TrimSpace(name) == "" || run == nil {
			return nil, errors.New("invalid candidate")
		}
	}
	if options.Timeout <= 0 {
		options.Timeout = 5 * time.Minute
	}
	if options.QueueTimeout == 0 {
		options.QueueTimeout = options.Timeout
	}
	if len(options.Stages) == 0 {
		options.Stages = []string{"executor"}
	}
	stages := map[string]bool{}
	for _, stage := range options.Stages {
		stages[stage] = true
	}
	for stage, route := range options.Routes {
		switch {
		case route != "policy" && route != "support":
			return nil, fmt.Errorf("route %s to policy or support, not %s", stage, route)
		case route == "support" && stages[stage]:
			return nil, fmt.Errorf("%s is trained, so it cannot go to support", stage)
		case route == "support" && options.Support == nil:
			return nil, fmt.Errorf("%s goes to support, but there is no Support", stage)
		}
	}
	return &StepServer{options: options, stages: stages, drained: make(chan struct{}), open: map[string]*stepEpisode{}}, nil
}

// routeOf says who answers a model call from stage ("" for a helper call).
func (s *StepServer) routeOf(stage string) string {
	if s.stages[stage] {
		return "policy"
	}
	key := stage
	if key == "" {
		key = "helper"
	}
	if route, ok := s.options.Routes[key]; ok {
		return route
	}
	if s.options.Support != nil {
		return "support"
	}
	return "policy"
}

func (s *StepServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	status, body := s.route(r)
	data, err := json.Marshal(body)
	if err != nil {
		status, data = http.StatusInternalServerError, []byte(`{"error":"episode_failed","message":"unencodable response"}`)
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, writeErr := w.Write(data)
	if body["done"] == false && (err != nil || writeErr != nil || r.Context().Err() != nil) {
		if id, ok := body["episode_id"].(string); ok {
			s.abandon(id)
		}
	}
}

func (s *StepServer) route(r *http.Request) (int, map[string]any) {
	path := r.URL.Path
	switch {
	case r.Method == http.MethodGet && path == "/step/info":
		return s.info()
	case r.Method == http.MethodGet && path == "/step/examples":
		if s.options.Examples == nil {
			return failure(http.StatusNotFound, "not_found", "this server offers no examples")
		}
		examples, err := s.options.Examples()
		if err != nil {
			return failure(http.StatusInternalServerError, "episode_failed", "episode could not be graded")
		}
		if examples == nil {
			examples = []map[string]any{}
		}
		return http.StatusOK, map[string]any{"examples": examples}
	case r.Method == http.MethodPost && (path == "/step/reset" || path == "/step"):
		body, err := io.ReadAll(io.LimitReader(r.Body, 4<<20))
		var request map[string]any
		if err == nil {
			err = json.Unmarshal(body, &request)
		}
		if err != nil || request == nil {
			return failure(http.StatusBadRequest, "invalid_body", "the body must be a JSON object")
		}
		if path == "/step/reset" {
			return s.reset(r.Context(), request)
		}
		return s.step(r.Context(), request)
	case r.Method == http.MethodDelete && strings.HasPrefix(path, "/step/"):
		id := strings.TrimPrefix(path, "/step/")
		if id != "" && !strings.Contains(id, "/") {
			return s.abandon(id)
		}
	}
	return failure(http.StatusNotFound, "not_found", path)
}

func (s *StepServer) info() (int, map[string]any) {
	s.contractMu.Lock()
	defer s.contractMu.Unlock()
	if s.contracts == nil {
		agent := s.options.Program()
		contracts := map[string]ax.Value{}
		for _, stage := range []string{"executor", "distiller"} {
			contract, err := agent.GetReplyContract(stage)
			if err != nil {
				return failure(http.StatusInternalServerError, "episode_failed", "episode could not be graded")
			}
			contracts[stage] = contract
		}
		s.contracts = contracts
	}
	return http.StatusOK, map[string]any{
		"protocol": Protocol, "revision": Revision, "stages": s.options.Stages, "capacity": max(s.options.Capacity, s.options.PhysicalCapacity),
		"metadata": s.options.Metadata, "candidates": slices.Sorted(maps.Keys(s.options.Candidates)),
		"features": plain((&stepClient{server: s}).GetFeatures("")), "support": s.options.Support != nil,
		"reply_contracts": plain(s.contracts),
	}
}

// acquire reserves one slot. A hand-off keeps active unchanged until the
// receiving waiter either starts or gives the slot back. All queue edits
// and transfers are serialized with shutdown.
func (s *StepServer) acquire(ctx context.Context) bool {
	s.mu.Lock()
	if s.stopping || ctx.Err() != nil {
		s.mu.Unlock()
		return false
	}
	if s.options.Capacity == 0 || s.active < s.options.Capacity {
		s.active++
		s.mu.Unlock()
		return true
	}
	if len(s.queue) >= s.options.QueueSize {
		s.mu.Unlock()
		return false
	}
	ready := &admission{ready: make(chan struct{})}
	s.queue = append(s.queue, ready)
	s.mu.Unlock()
	wait, cancel := context.WithTimeout(ctx, s.options.QueueTimeout)
	defer cancel()
	select {
	case <-ready.ready:
	case <-wait.Done():
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if i := slices.Index(s.queue, ready); i >= 0 {
		s.queue = slices.Delete(s.queue, i, i+1)
		return false
	}
	// Shutdown closes pending channels without granting a slot.
	if !ready.granted {
		return false
	}
	if s.stopping || wait.Err() != nil {
		s.releaseLocked()
		return false
	}
	return true
}

func (s *StepServer) releaseLocked() {
	if len(s.queue) > 0 && !s.stopping {
		next := s.queue[0]
		s.queue = slices.Delete(s.queue, 0, 1)
		next.granted = true
		close(next.ready)
		return
	}
	s.active--
	if s.stopping && s.active == 0 {
		close(s.drained)
	}
}

func (s *StepServer) reset(requestCtx context.Context, request map[string]any) (int, map[string]any) {
	example, ok := request["example"].(map[string]any)
	if !ok {
		return failure(400, "invalid_body", `reset takes {"example": {...}}`)
	}
	run := s.options.Run
	if raw, present := request["candidate"]; present {
		name, _ := raw.(string)
		run = s.options.Candidates[name]
		if run == nil {
			return failure(400, "invalid_candidate", "unknown candidate")
		}
	}
	var metadata map[string]any
	s.mu.Lock()
	stopping := s.stopping
	s.mu.Unlock()
	if stopping {
		return failure(503, "server_closed", "server shutting down")
	}
	if s.options.Prepare != nil {
		var err error
		example, metadata, err = s.options.Prepare(requestCtx, example)
		if err != nil || example == nil {
			return failure(400, "invalid_example", "example rejected")
		}
	}
	if !s.acquire(requestCtx) {
		return failure(503, "no_capacity", "episode capacity unavailable")
	}
	s.mu.Lock()
	if s.stopping || requestCtx.Err() != nil {
		s.releaseLocked()
		s.mu.Unlock()
		return gone()
	}
	s.next++
	ctx, cancel := context.WithCancel(context.WithoutCancel(requestCtx))
	episode := &stepEpisode{id: fmt.Sprintf("step-%d", s.next), example: toValues(example), cancel: cancel, stopped: ctx.Done(), run: run, metadata: metadata,
		asks: make(chan *stepParked), done: make(chan struct{}), busy: true, deadline: time.Now().Add(s.options.Timeout)}
	s.open[episode.id] = episode
	s.mu.Unlock()
	runID, _ := request["run_id"].(string)
	go s.play(ctx, episode, runID)
	defer episode.setBusy(false)
	return s.advance(requestCtx, episode)
}

func (s *StepServer) step(requestCtx context.Context, request map[string]any) (int, map[string]any) {
	id, _ := request["episode_id"].(string)
	completion, ok := request["completion"].(string)
	if !ok {
		return failure(http.StatusBadRequest, "invalid_body", `step takes {"episode_id", "completion"}`)
	}
	finishReason := "stop"
	if value, present := request["finish_reason"]; present && value != nil {
		reason, _ := value.(string)
		if reason != "stop" && reason != "length" {
			return failure(http.StatusBadRequest, "invalid_body", `finish_reason is "stop" or "length"`)
		}
		finishReason = reason
	}
	episode := s.lookup(id)
	if episode == nil {
		return gone()
	}
	episode.mu.Lock()
	parked := episode.parked
	if episode.closed {
		episode.mu.Unlock()
		return gone()
	}
	if episode.busy || parked == nil {
		episode.mu.Unlock()
		return failure(http.StatusConflict, "nothing_awaiting", "This episode is not waiting for a completion.")
	}
	episode.busy, episode.parked = true, nil
	episode.mu.Unlock()
	defer episode.setBusy(false)
	parked.reply <- stepAnswer{text: completion, finishReason: finishReason, promptTokens: number(request["prompt_tokens"]),
		completionTokens: number(request["completion_tokens"])}
	return s.advance(requestCtx, episode)
}

func (s *StepServer) abandon(id string) (int, map[string]any) {
	episode := s.lookup(id)
	if episode == nil {
		return gone()
	}
	s.finish(episode)
	return http.StatusOK, map[string]any{"episode_id": id, "done": true, "status": "abandoned"}
}

// Reap ends episodes nobody has driven for longer than the timeout and
// returns how many it ended.
func (s *StepServer) Reap() int {
	now := time.Now()
	s.mu.Lock()
	var stale []*stepEpisode
	for _, episode := range s.open {
		episode.mu.Lock()
		if now.After(episode.deadline) && !episode.busy {
			stale = append(stale, episode)
		}
		episode.mu.Unlock()
	}
	s.mu.Unlock()
	for _, episode := range stale {
		s.finish(episode)
	}
	return len(stale)
}

// ReapUntil reaps every second until ctx ends.
func (s *StepServer) ReapUntil(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.Reap()
		}
	}
}

// Shutdown stops admission and waits for every run, including teardown.
// Deadline expiration does not release a still-running world. Call again to join.
func (s *StepServer) Shutdown(ctx context.Context) error {
	s.Close()
	select {
	case <-s.drained:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Close stops admission and cancels all runs without waiting for callbacks.
func (s *StepServer) Close() {
	s.mu.Lock()
	if !s.stopping {
		s.stopping = true
		for _, w := range s.queue {
			close(w.ready)
		}
		s.queue = nil
		if s.active == 0 {
			close(s.drained)
		}
	}
	episodes := make([]*stepEpisode, 0, len(s.open))
	for _, episode := range s.open {
		episodes = append(episodes, episode)
	}
	s.mu.Unlock()
	for _, episode := range episodes {
		s.finish(episode)
	}
}

func (s *StepServer) lookup(id string) *stepEpisode {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.open[id]
}

// finish ends an episode once: it unblocks a parked call and cancels the run.
// It does not wait for the run to stop: an agent stuck in a tool or in code
// that ignores the context keeps its goroutine until that returns, but no
// request, reap or Close waits on it.
func (s *StepServer) finish(episode *stepEpisode) {
	s.mu.Lock()
	delete(s.open, episode.id)
	s.mu.Unlock()
	episode.mu.Lock()
	if episode.closed {
		episode.mu.Unlock()
		return
	}
	episode.closed = true
	parked := episode.parked
	episode.parked = nil
	episode.mu.Unlock()
	if parked != nil {
		close(parked.reply)
	}
	episode.cancel()
}

func (e *stepEpisode) setBusy(busy bool) {
	e.mu.Lock()
	e.busy = busy
	e.mu.Unlock()
}

// advance waits for the agent's next call or the end of the run.
func (s *StepServer) advance(ctx context.Context, episode *stepEpisode) (int, map[string]any) {
	select {
	case <-ctx.Done():
		s.finish(episode)
		return gone()
	case <-episode.stopped:
		return gone()
	case parked := <-episode.asks:
		episode.mu.Lock()
		if episode.closed {
			episode.mu.Unlock()
			return gone()
		}
		episode.parked = parked
		episode.deadline = time.Now().Add(s.options.Timeout)
		episode.mu.Unlock()
		body := map[string]any{"episode_id": episode.id, "done": false, "observation": parked.observation}
		if episode.metadata != nil {
			body["metadata"] = episode.metadata
			parked.observation["metadata"] = episode.metadata
		}
		return http.StatusOK, body
	case <-episode.done:
		return s.completed(episode)
	case <-time.After(s.options.Timeout):
		s.finish(episode)
		return failure(http.StatusGatewayTimeout, "episode_timeout",
			"The agent neither asked for a completion nor finished in time.")
	}
}

func (s *StepServer) completed(episode *stepEpisode) (int, map[string]any) {
	episode.mu.Lock()
	closed := episode.closed
	supportErr := episode.supportErr
	prediction, runErr, records := episode.prediction, episode.runErr, episode.records
	scored, runScore, info := episode.scored, episode.score, episode.info
	finishReasons := append([]string(nil), episode.finishReasons...)
	episode.mu.Unlock()
	if closed {
		// Abandoned (DELETE, reap or Close) while this request was in flight.
		return gone()
	}
	s.finish(episode)
	if supportErr != nil {
		return failure(http.StatusInternalServerError, "episode_failed", "episode could not be graded")
	}
	if runErr != nil && (episode.run != nil || scored) {
		return failure(http.StatusInternalServerError, "episode_failed", "episode could not be graded")
	}
	status, score, errorText := "completed", s.options.ErrorScore, any(nil)
	if runErr != nil {
		status, errorText = "failed", "agent failed"
	} else {
		score = runScore
	}
	if math.IsNaN(score) || math.IsInf(score, 0) {
		return failure(http.StatusInternalServerError, "episode_failed", "score must be finite")
	}
	turns := make([]map[string]any, 0, len(records))
	for _, record := range records {
		stage := stageOf(record["identity"])
		trained := s.stages[stage]
		fromTrainer := s.routeOf(stage) == "policy"
		var finishReason any
		if fromTrainer && len(finishReasons) > 0 {
			finishReason, finishReasons = finishReasons[0], finishReasons[1:]
		}
		turns = append(turns, map[string]any{
			"trained": trained, "from_trainer": fromTrainer, "finish_reason": finishReason, "record": plain(record),
		})
	}
	body := map[string]any{}
	for key, value := range info {
		if !resultFields[key] {
			body[key] = plainAny(value)
		}
	}
	for key, value := range map[string]any{
		"episode_id": episode.id, "done": true, "status": status, "score": score, "error": errorText,
		"prediction": plain(prediction), "turns": turns,
	} {
		body[key] = value
	}
	if episode.metadata != nil {
		body["metadata"] = episode.metadata
	}
	return http.StatusOK, body
}

// play runs the agent; trained-stage calls are parked for the trainer.
func (s *StepServer) play(ctx context.Context, episode *stepEpisode, runID string) {
	defer func() {
		s.mu.Lock()
		s.releaseLocked()
		s.mu.Unlock()
		close(episode.done)
	}()
	options := map[string]ax.Value{}
	for key, value := range s.options.ForwardOptions {
		options[key] = value
	}
	if runID != "" {
		usage := map[string]ax.Value{}
		if existing, ok := options["usageContext"].(map[string]ax.Value); ok {
			for key, value := range existing {
				usage[key] = value
			}
		}
		usage["runId"] = runID
		options["usageContext"] = usage
	}
	options["onTurnRecord"] = ax.AxTurnRecordFn(func(record map[string]ax.Value) error {
		episode.mu.Lock()
		episode.records = append(episode.records, record)
		episode.mu.Unlock()
		return nil
	})
	client := &stepClient{server: s, episode: episode}
	if episode.run != nil {
		result, err := episode.run(ctx, client, episode.example, options)
		episode.mu.Lock()
		episode.prediction, episode.scored, episode.score, episode.info = result.Prediction, err == nil, result.Score, result.Info
		if err != nil && !episode.closed {
			episode.runErr = err
		}
		episode.mu.Unlock()
		return
	}
	agent := s.options.Program()
	values := map[string]ax.Value{}
	for _, field := range agent.Signature.GetInputFields() {
		if value, ok := episode.example[field.Name]; ok {
			values[field.Name] = value
		}
	}
	prediction, err := agent.Forward(ctx, client, values, options)
	var score float64
	graded := err == nil && ctx.Err() == nil
	if graded {
		score, err = s.options.Metric(prediction, episode.example)
	}
	episode.mu.Lock()
	episode.scored, episode.score = graded, score
	episode.prediction = prediction
	if err != nil && !episode.closed {
		episode.runErr = err
	}
	episode.mu.Unlock()
}

// stepClient is the model the agent sees: support for the stages nobody
// trains, the trainer for the rest.
type stepClient struct {
	server  *StepServer
	episode *stepEpisode
}

func (c *stepClient) Chat(ctx context.Context, values map[string]ax.Value, options map[string]ax.Value) (ax.Value, error) {
	identity := options["stageIdentity"]
	if c.server.routeOf(stageOf(identity)) == "support" {
		response, err := c.server.options.Support.Chat(ctx, values, options)
		if err != nil {
			c.episode.mu.Lock()
			c.episode.supportErr = err
			c.episode.mu.Unlock()
		}
		return response, err
	}
	parked := &stepParked{
		observation: map[string]any{
			"identity": plainOr(identity, map[string]any{}), "messages": messages(values["chat_prompt"]),
			"functions": plain(values["functions"]), "response_format": plain(values["response_format"]),
		},
		reply: make(chan stepAnswer, 1),
	}
	select {
	case <-c.episode.stopped:
		return nil, errAbandoned
	case c.episode.asks <- parked:
	case <-ctx.Done():
		return nil, errAbandoned
	}
	select {
	case <-c.episode.stopped:
		return nil, errAbandoned
	case answer, ok := <-parked.reply:
		if !ok {
			return nil, errAbandoned
		}
		if stageOf(identity) != "" {
			c.episode.mu.Lock()
			c.episode.finishReasons = append(c.episode.finishReasons, answer.finishReason)
			c.episode.mu.Unlock()
		}
		return map[string]ax.Value{
			"results": []ax.Value{map[string]ax.Value{"index": int64(0), "content": answer.text, "finish_reason": answer.finishReason}},
			"model_usage": map[string]ax.Value{"ai": "ax-step", "model": "ax-step", "tokens": map[string]ax.Value{
				"promptTokens": answer.promptTokens, "completionTokens": answer.completionTokens,
				"totalTokens": answer.promptTokens + answer.completionTokens,
			}},
		}, nil
	case <-ctx.Done():
		return nil, errAbandoned
	}
}

// GetFeatures reports what the prompts are rendered for: StepOptions.Features,
// or no native functions and no streaming, as in the other Ax step servers.
func (c *stepClient) GetFeatures(string) map[string]ax.Value {
	if c.server.options.Features != nil {
		return c.server.options.Features
	}
	return map[string]ax.Value{"functions": false, "streaming": false}
}

func (c *stepClient) Embed(context.Context, map[string]ax.Value, map[string]ax.Value) (ax.Value, error) {
	return nil, fmt.Errorf("a step-driven agent does not embed")
}

func (c *stepClient) Stream(context.Context, map[string]ax.Value, map[string]ax.Value) ([]ax.Value, error) {
	return nil, fmt.Errorf("a step-driven agent does not stream")
}

func stageOf(identity ax.Value) string {
	if m, ok := plain(identity).(map[string]any); ok {
		stage, _ := m["stage"].(string)
		return stage
	}
	return ""
}

// messages renders the prompt as sent: an assistant message's finishReason
// is Ax's bookkeeping, which no provider sends to the model.
func messages(prompt ax.Value) []any {
	list, _ := plain(prompt).([]any)
	out := make([]any, 0, len(list))
	for _, item := range list {
		if message, ok := item.(map[string]any); ok && message["role"] == "assistant" {
			delete(message, "finishReason")
			delete(message, "finish_reason")
		}
		out = append(out, item)
	}
	return out
}

// plain turns an Ax value into plain JSON data, without the "__order"
// bookkeeping ordered maps carry.
func plain(value ax.Value) any {
	if value == nil {
		return nil
	}
	data, err := json.Marshal(value)
	if err != nil {
		return fmt.Sprint(value)
	}
	var out any
	if err := json.Unmarshal(data, &out); err != nil {
		return fmt.Sprint(value)
	}
	return withoutOrder(out)
}

// plainAny is a Go value as plain JSON data.
func plainAny(value any) any {
	data, err := json.Marshal(value)
	if err != nil {
		return fmt.Sprint(value)
	}
	var out any
	if err := json.Unmarshal(data, &out); err != nil {
		return fmt.Sprint(value)
	}
	return withoutOrder(out)
}

func plainOr(value ax.Value, fallback any) any {
	if out := plain(value); out != nil {
		return out
	}
	return fallback
}

func withoutOrder(value any) any {
	switch typed := value.(type) {
	case map[string]any:
		out := make(map[string]any, len(typed))
		for key, item := range typed {
			if key != "__order" {
				out[key] = withoutOrder(item)
			}
		}
		return out
	case []any:
		for i, item := range typed {
			typed[i] = withoutOrder(item)
		}
		return typed
	default:
		return value
	}
}

func toValues(m map[string]any) map[string]ax.Value {
	out := make(map[string]ax.Value, len(m))
	for key, value := range m {
		out[key] = value
	}
	return out
}

func number(value any) int64 {
	if f, ok := value.(float64); ok {
		return int64(f)
	}
	return 0
}

func failure(status int, code, message string) (int, map[string]any) {
	return status, map[string]any{"error": code, "message": message}
}

func gone() (int, map[string]any) {
	return failure(http.StatusGone, "episode_gone", "That episode has ended or was reclaimed.")
}
