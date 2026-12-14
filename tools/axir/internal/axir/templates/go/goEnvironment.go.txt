// Seeded environments for local optimization and ax-step/1.
package train

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"math"
	"slices"
	"strings"

	ax "github.com/ax-llm/ax/packages/go"
)

type Scenario struct {
	Split      string `json:"split"`
	Seed       uint32 `json:"seed"`
	Difficulty uint32 `json:"difficulty"`
}

func (s Scenario) Example() map[string]any {
	return map[string]any{"split": s.Split, "seed": s.Seed, "difficulty": s.Difficulty}
}

func offset(split string) (uint32, error) {
	switch split {
	case "train":
		return 0, nil
	case "validation":
		return 1, nil
	case "test":
		return 2, nil
	}
	return 0, errors.New("unknown environment split")
}

func ParseScenario(example map[string]any) (Scenario, error) {
	split, _ := example["split"].(string)
	n, err := offset(split)
	var s Scenario
	b, e := json.Marshal(example)
	if len(example) != 3 || err != nil || e != nil || json.Unmarshal(b, &s) != nil ||
		example["seed"] == nil || example["difficulty"] == nil || s.Seed%3 != n || s.Difficulty == 0 {
		return Scenario{}, errors.New("invalid scenario")
	}
	return s, nil
}

type Objective struct {
	Direction string  `json:"direction"`
	Value     float64 `json:"value"`
	Scale     float64 `json:"scale"`
}

func Minimize(value, scale float64) Objective { return Objective{"min", value, scale} }
func Maximize(value, scale float64) Objective { return Objective{"max", value, scale} }

type Verdict struct {
	Checks     map[string]bool
	Objectives map[string]Objective
	// Info carries optional domain metadata alongside the checks.
	Info map[string]any
}

func Grade(prediction ax.Value, v Verdict) (StepResult, error) {
	if len(v.Checks) == 0 {
		return StepResult{}, errors.New("expected named checks")
	}
	pass := true
	for k, b := range v.Checks {
		if strings.TrimSpace(k) == "" {
			return StepResult{}, errors.New("empty check name")
		}
		pass = pass && b
	}
	sum := 0.0
	for _, k := range slices.Sorted(maps.Keys(v.Objectives)) {
		o := v.Objectives[k]
		if strings.TrimSpace(k) == "" || !(o.Value >= 0 && o.Scale > 0) || math.IsInf(o.Scale, 0) ||
			math.IsInf(o.Value, 0) || (o.Direction != "min" && o.Direction != "max") {
			return StepResult{}, errors.New("invalid objective")
		}
		u := 1 / (1 + o.Value/o.Scale)
		if o.Direction == "max" {
			u = 1 - u
		}
		sum += u
	}
	score := 1.0
	if len(v.Objectives) > 0 {
		score = 0.5 + 0.5*sum/float64(len(v.Objectives))
	}
	if !pass {
		score = 0
	}
	info := map[string]any{}
	maps.Copy(info, v.Info)
	info["passed"] = pass
	info["checks"] = v.Checks
	info["objectives"] = v.Objectives
	return StepResult{Prediction: prediction, Score: score, Info: info}, nil
}

// Task.Expected stays inside the evaluator. Use JSON values for reproducibility checks.
type Task struct {
	Input    map[string]ax.Value
	Expected ax.Value
}

// Environment allocates a new world for every attempt, including GEPA bootstrap.
// Program binds an agent to it. Policy optionally replaces forward for custom harnesses.
type Environment[W any] struct {
	Seed, Count, Difficulty uint32
	Setup                  func(context.Context, Scenario) (W, error)
	Reset                  func(context.Context, W, Scenario) error
	GenerateTask           func(context.Context, W, Scenario) (Task, error)
	Program                func(W) *ax.AxAgent
	Policy                 func(context.Context, W, *ax.AxAgent, ax.AIClient, map[string]ax.Value, map[string]ax.Value) (ax.Value, error)
	Verify                 func(context.Context, W, Task, ax.Value, []map[string]ax.Value) (Verdict, error)
	Teardown               func(context.Context, W) error
}

func (e Environment[W]) bounds(split string) (uint32, uint32, uint32, error) {
	off, err := offset(split)
	count, d := e.Count, e.Difficulty
	if count == 0 {
		count = 8
	}
	if d == 0 {
		d = 1
	}
	if err != nil || (uint64(e.Seed)+uint64(count)-1)*3+uint64(off) > math.MaxUint32 {
		return 0, 0, 0, errors.New("invalid scenario range")
	}
	return 3*e.Seed + off, count, d, nil
}

func (e Environment[W]) Examples(split string) ([]map[string]any, error) {
	first, count, d, err := e.bounds(split)
	if err != nil {
		return nil, err
	}
	out := make([]map[string]any, count)
	for i := range out {
		out[i] = Scenario{split, first + 3*uint32(i), d}.Example()
	}
	return out, nil
}

func (e Environment[W]) withTask(ctx context.Context, s Scenario, fn func(W, Task) error) (err error) {
	if e.Setup == nil || e.GenerateTask == nil || e.Verify == nil {
		return errors.New("environment requires setup, generateTask and verify")
	}
	w, err := e.Setup(ctx, s)
	if err != nil {
		return err
	}
	if e.Teardown != nil {
		defer func() { err = errors.Join(err, e.Teardown(context.WithoutCancel(ctx), w)) }()
	}
	if e.Reset != nil {
		if err = e.Reset(ctx, w, s); err != nil {
			return err
		}
	}
	task, err := e.GenerateTask(ctx, w, s)
	if err != nil {
		return err
	}
	return fn(w, task)
}

func (e Environment[W]) Run(ctx context.Context, client ax.AIClient, example, options map[string]ax.Value) (StepResult, error) {
	return e.play(ctx, client, example, options, nil, nil)
}

func (e Environment[W]) play(ctx context.Context, client ax.AIClient, example, options, candidate map[string]ax.Value, refs map[uint32]string) (result StepResult, err error) {
	s, err := ParseScenario(example)
	if err != nil {
		return StepResult{}, err
	}
	err = e.withTask(ctx, s, func(w W, t Task) error {
		if refs != nil {
			b, err := json.Marshal(t)
			if err != nil || refs[s.Seed] != string(b) {
				return errors.New("non-reproducible environment task")
			}
		}
		opts := map[string]ax.Value{}
		maps.Copy(opts, options)
		turns := []map[string]ax.Value{}
		record, _ := opts["onTurnRecord"].(ax.AxTurnRecordFn)
		opts["onTurnRecord"] = ax.AxTurnRecordFn(func(turn map[string]ax.Value) error {
			turns = append(turns, turn)
			if record != nil {
				return record(turn)
			}
			return nil
		})
		var a *ax.AxAgent
		if e.Program != nil {
			a = e.Program(w)
		}
		if candidate != nil {
			if a == nil {
				return errors.New("optimization requires a fresh program")
			}
			a.ApplyOptimizedComponents(candidate)
		}
		var pred ax.Value
		var err error
		if e.Policy != nil {
			pred, err = e.Policy(ctx, w, a, client, t.Input, opts)
		} else if a != nil && client != nil {
			pred, err = a.Forward(ctx, client, t.Input, opts)
		} else {
			return errors.New("environment needs a program and client or a policy")
		}
		if err != nil {
			return err
		}
		v, err := e.Verify(ctx, w, t, pred, turns)
		if err != nil {
			return err
		}
		result, err = Grade(pred, v)
		return err
	})
	if err != nil {
		return StepResult{}, err
	}
	return result, nil
}

// StepServer publishes only the configured training seeds. A zero limit uses the initial difficulty.
func (e Environment[W]) StepServer(options StepOptions, maxDifficulty uint32) (*StepServer, error) {
	first, count, d, err := e.bounds("train")
	if err != nil {
		return nil, err
	}
	if maxDifficulty == 0 {
		maxDifficulty = d
	}
	if maxDifficulty < d {
		return nil, errors.New("maxDifficulty below initial difficulty")
	}
	options.Examples = func() ([]map[string]any, error) { return e.Examples("train") }
	options.Run = func(ctx context.Context, client ax.AIClient, example, opts map[string]ax.Value) (StepResult, error) {
		s, err := ParseScenario(example)
		if err != nil || s.Split != "train" || s.Seed < first || (s.Seed-first)/3 >= count || s.Difficulty > maxDifficulty {
			return StepResult{}, errors.New("scenario outside training set")
		}
		return e.Run(ctx, client, example, opts)
	}
	return NewStepServer(options)
}

type environmentEvaluator[W any] struct {
	env     Environment[W]
	ctx     context.Context
	client  ax.AIClient
	refs    map[uint32]string
	options map[string]ax.Value
}

func (ev environmentEvaluator[W]) Evaluate(candidate, options map[string]ax.Value) (ax.Value, error) {
	rows := ax.Array()
	sum := 0.0
	dataset, _ := options["dataset"].(map[string]any)
	tasks, ok := dataset["train"].([]any)
	if !ok {
		return nil, errors.New("missing environment dataset")
	}
	for _, raw := range tasks {
		task, _ := raw.(map[string]any)
		rawMeta, ok := task["metadata"].(map[string]any)
		if !ok {
			return nil, errors.New("missing environment scenario")
		}
		meta := maps.Clone(rawMeta)
		delete(meta, "__order")
		r, err := ev.env.play(ev.ctx, ev.client, meta, ev.options, candidate, ev.refs)
		if err != nil {
			return nil, err
		}
		rows = append(rows, ax.Object("input", task, "prediction", ax.Object("completionType", "final", "output", r.Prediction),
			"scores", ax.Object("score", r.Score), "scalar", r.Score, "trace", ax.Object("checks", r.Info["checks"])))
		sum += r.Score
	}
	return ax.Object("rows", rows, "count", len(rows), "avg", sum/float64(max(1, len(rows))), "sum", sum, "candidateMap", candidate, "phase", options["phase"]), nil
}

// OptimizeAgent implements the dataset hook used by AxAgent.OptimizeWith.
func (e Environment[W]) OptimizeAgent(a *ax.AxAgent, engine ax.OptimizerEngine, options map[string]ax.Value) (ax.Value, error) {
	ctx, _ := options["context"].(context.Context)
	if ctx == nil {
		ctx = context.Background()
	}
	client, _ := options["client"].(ax.AIClient)
	fwd, _ := options["forwardOptions"].(map[string]any)
	ev := environmentEvaluator[W]{e, ctx, client, map[uint32]string{}, fwd}
	dataset := map[string]any{}
	for _, split := range []string{"train", "validation"} {
		cases, err := e.Examples(split)
		if err != nil {
			return nil, err
		}
		tasks := ax.Array()
		for _, example := range cases {
			s, err := ParseScenario(example)
			if err != nil {
				return nil, err
			}
			err = e.withTask(ctx, s, func(_ W, t Task) error {
				b, err := json.Marshal(t)
				if err != nil {
					return err
				}
				ev.refs[s.Seed] = string(b)
				tasks = append(tasks, ax.Object("input", t.Input, "metadata", example))
				return nil
			})
			if err != nil {
				return nil, err
			}
		}
		dataset[split] = tasks
	}
	opts := map[string]any{"maxMetricCalls": 8 * len(dataset["train"].([]any))}
	for k, v := range options {
		switch k {
		case "engine", "optimizer", "context", "client", "forwardOptions", "__order":
			continue
		}
		opts[k] = v
	}
	artifact, err := engine.Optimize(ax.Object("programKind", "axagent", "components", a.GetOptimizableComponents(), "dataset", dataset, "options", opts), ev)
	if err == nil && options["apply"] != false {
		a.ApplyOptimization(artifact)
	}
	return artifact, err
}
