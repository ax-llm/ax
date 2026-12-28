// Seeded environments for local optimization and ax-step/1.
package train

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"reflect"
	"slices"
	"strings"
	"sync"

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
	// Reward overrides the default scalar only. Nil keeps correctness-gated utility.
	Reward     *float64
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
	if v.Reward != nil {
		score = *v.Reward
		if math.IsNaN(score) || math.IsInf(score, 0) {
			return StepResult{}, errors.New("reward must be finite")
		}
	}
	info := map[string]any{}
	maps.Copy(info, v.Info)
	info["passed"] = pass
	info["checks"] = maps.Clone(v.Checks)
	info["objectives"] = maps.Clone(v.Objectives)
	return StepResult{Prediction: prediction, Score: score, Info: info}, nil
}

// Task.Expected stays inside the evaluator. Use JSON values for reproducibility checks.
type Task struct {
	Input    map[string]ax.Value
	Expected ax.Value
}

// Copy JSON containers without converting typed slices or integer IDs to float64.
func snapshotInput(input map[string]ax.Value) map[string]ax.Value {
	return snapshotValue(reflect.ValueOf(input)).Interface().(map[string]ax.Value)
}

func snapshotValue(v reflect.Value) reflect.Value {
	switch v.Kind() {
	case reflect.Interface:
		if !v.IsNil() {
			return snapshotValue(v.Elem())
		}
	case reflect.Map:
		if !v.IsNil() {
			out := reflect.MakeMapWithSize(v.Type(), v.Len())
			for it := v.MapRange(); it.Next(); {
				out.SetMapIndex(it.Key(), snapshotValue(it.Value()))
			}
			return out
		}
	case reflect.Slice:
		if !v.IsNil() {
			out := reflect.MakeSlice(v.Type(), v.Len(), v.Len())
			for i := 0; i < v.Len(); i++ {
				out.Index(i).Set(snapshotValue(v.Index(i)))
			}
			return out
		}
	}
	return v
}

// Environment allocates a new world for every attempt, including GEPA bootstrap.
// Program binds an agent to it. Policy optionally replaces forward for custom harnesses.
type Environment[W any] struct {
	Seed, Count, Difficulty uint32
	// Counts overrides Count for individual splits.
	Counts       map[string]uint32
	Setup        func(context.Context, Scenario) (W, error)
	Reset        func(context.Context, W, Scenario) error
	GenerateTask func(context.Context, W, Scenario) (Task, error)
	Program      func(W) *ax.AxAgent
	Policy       func(context.Context, W, *ax.AxAgent, ax.AIClient, map[string]ax.Value, map[string]ax.Value) (ax.Value, error)
	Verify       func(context.Context, W, Task, ax.Value, []map[string]ax.Value) (Verdict, error)
	Teardown     func(context.Context, W) error
}

// ComparisonPolicy receives a fresh world, task input, and forward options with
// a scoped turn recorder. It may call the world's program or return a prediction.
type ComparisonPolicy[W any] struct {
	Name string
	Run  func(context.Context, W, Scenario, map[string]ax.Value, map[string]ax.Value) (ax.Value, error)
}

type ComparisonOptions struct {
	Split       string
	VerifyPairs bool
}

// ComparisonReportOptions controls repeated policy evaluation.
type ComparisonReportOptions struct {
	Split       string
	VerifyPairs bool
	Trials      int // Zero uses one trial.
	Diagnostics bool
}

// ComparisonReport contains the detailed rows and a summary safe to share.
type ComparisonReport struct {
	Rows    []map[string]ax.Value `json:"rows"`
	Summary map[string]ax.Value   `json:"summary"`
}

type pairContainer struct {
	pointer uintptr
	kind    reflect.Kind
	length  int
}

// Convert Go's typed maps and slices to the Core JSON shapes before verifying.
func pairData(value reflect.Value, active map[pairContainer]bool) (ax.Value, error) {
	invalid := errors.New("verifyPairs requires plain JSON data for input and reference")
	if !value.IsValid() {
		return nil, nil
	}
	if value.Kind() == reflect.Interface {
		return pairData(value.Elem(), active)
	}
	if value.Type() == reflect.TypeFor[*ax.AxArray]() {
		if value.IsNil() {
			return nil, nil
		}
		return pairData(reflect.ValueOf(value.Interface().(*ax.AxArray).Items), active)
	}
	switch value.Kind() {
	case reflect.Map, reflect.Slice, reflect.Array:
		if value.Kind() != reflect.Array {
			if value.IsNil() {
				return nil, nil
			}
			container := pairContainer{value.Pointer(), value.Kind(), value.Len()}
			if active[container] {
				return nil, invalid
			}
			active[container] = true
			defer delete(active, container)
		}
		if value.Kind() == reflect.Map {
			if value.Type().Key().Kind() != reflect.String {
				return nil, invalid
			}
			items := make(map[string]ax.Value, value.Len())
			for entry := value.MapRange(); entry.Next(); {
				item, err := pairData(entry.Value(), active)
				if err != nil {
					return nil, err
				}
				items[entry.Key().String()] = item
			}
			return items, nil
		}
		items := make([]ax.Value, value.Len())
		for index := range items {
			item, err := pairData(value.Index(index), active)
			if err != nil {
				return nil, err
			}
			items[index] = item
		}
		return items, nil
	case reflect.String:
		return value.String(), nil
	case reflect.Bool:
		return value.Bool(), nil
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return value.Int(), nil
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		n := value.Uint()
		if n > math.MaxInt64 {
			return nil, invalid
		}
		return int64(n), nil
	case reflect.Float32, reflect.Float64:
		return value.Float(), nil
	default:
		return nil, invalid
	}
}

// Compare evaluates named policies in order against the first, using the test
// split by default. Task snapshots, including references, stay inside the run.
func (e Environment[W]) Compare(ctx context.Context, policies []ComparisonPolicy[W], options ComparisonOptions) ([]map[string]ax.Value, error) {
	report, err := e.CompareReport(ctx, policies, ComparisonReportOptions{
		Split: options.Split, VerifyPairs: options.VerifyPairs,
	})
	return report.Rows, err
}

// CompareReport alternates policy order across trials and keeps the first
// declared policy as the paired baseline. Forward the supplied options to Ax.
func (e Environment[W]) CompareReport(ctx context.Context, policies []ComparisonPolicy[W], options ComparisonReportOptions) (ComparisonReport, error) {
	if len(policies) == 0 {
		return ComparisonReport{}, errors.New("Supply at least one policy")
	}
	names := make([]ax.Value, 0, len(policies))
	seen := make(map[string]bool, len(policies))
	for _, policy := range policies {
		if seen[policy.Name] || policy.Run == nil {
			return ComparisonReport{}, errors.New("expected distinct named comparison policies")
		}
		seen[policy.Name] = true
		names = append(names, policy.Name)
	}
	split := options.Split
	if split == "" {
		split = "test"
	}
	examples, err := e.Examples(split)
	if err != nil {
		return ComparisonReport{}, err
	}
	trials := options.Trials
	if trials == 0 {
		trials = 1
	}
	if err := ax.ValidateEnvironmentTrials(trials); err != nil {
		return ComparisonReport{}, err
	}
	snapshots := map[string]ax.Value{}
	var first ax.Value
	var rows []ax.Value
	for trial := 1; trial <= trials; trial++ {
		batches := make(map[string]ax.Value, len(policies))
		for i := range policies {
			index := i
			if trial % 2 == 0 {
				index = len(policies) - 1 - i
			}
			policy := policies[index]
			runs := make([]ax.Value, 0, len(examples))
			for _, example := range examples {
				scenario, err := ParseScenario(example)
				if err != nil {
					return ComparisonReport{}, err
				}
				err = e.withTask(ctx, scenario, func(world W, task Task) error {
					if options.VerifyPairs {
						active := make(map[pairContainer]bool)
						input, err := pairData(reflect.ValueOf(task.Input), active)
						if err != nil {
							return err
						}
						reference, err := pairData(reflect.ValueOf(task.Expected), active)
						if err != nil {
							return err
						}
						if err := ax.VerifyEnvironmentPair(snapshots, example, input, reference); err != nil {
							return err
						}
					}
					verification := Task{Input: snapshotInput(task.Input), Expected: task.Expected}
					if task.Expected != nil {
						verification.Expected = snapshotValue(reflect.ValueOf(task.Expected)).Interface()
					}
					var mu sync.Mutex
					turns := []map[string]ax.Value{}
					forward := map[string]ax.Value{"onTurnRecord": ax.AxTurnRecordFn(func(turn map[string]ax.Value) error {
						mu.Lock()
						defer mu.Unlock()
						turns = append(turns, snapshotInput(turn))
						return nil
					})}
					forward["trial"] = trial
					var finish func([]ax.Value) (ax.Value, error)
					if options.Diagnostics {
						id, stop := ax.StartEnvironmentDiagnostics()
						forward["usageContext"] = map[string]ax.Value{"runId": id}
						finish = stop
						defer finish(nil)
					}
					prediction, err := policy.Run(ctx, world, scenario, snapshotInput(task.Input), forward)
					if err != nil {
						return err
					}
					if err := ctx.Err(); err != nil {
						return err
					}
					mu.Lock()
					records := slices.Clone(turns)
					mu.Unlock()
					var diagnostic ax.Value
					if finish != nil {
						observed := make([]ax.Value, 0, len(records))
						for _, turn := range records {
							observed = append(observed, turn)
						}
						diagnostic, err = finish(observed)
						if err != nil {
							return err
						}
					}
					verdict, err := e.Verify(ctx, world, verification, prediction, records)
					if err != nil {
						return err
					}
					result, err := Grade(prediction, verdict)
					if err != nil {
						return err
					}
					checks := map[string]ax.Value{}
					for name, passed := range verdict.Checks {
						checks[name] = passed
					}
					run := map[string]ax.Value{"scenario": example, "score": result.Score,
						"prediction": prediction, "checks": checks, "passed": result.Info["passed"], "info": result.Info, "turns": records}
					if diagnostic != nil {
						run["diagnostics"] = diagnostic
					}
					runs = append(runs, run)
					return nil
				})
				if err != nil {
					return ComparisonReport{}, err
				}
			}
			batches[policy.Name] = runs
		}
		if trial == 1 {
			first = batches[policies[0].Name]
		}
		batch, err := ax.EnvironmentTrialRows(names, batches, first, trial, options.VerifyPairs)
		if err != nil {
			return ComparisonReport{}, err
		}
		rows = append(rows, batch...)
	}
	summary, err := ax.EnvironmentComparisonSummary(rows, split, trials, options.VerifyPairs)
	if err != nil {
		return ComparisonReport{}, err
	}
	detailed := make([]map[string]ax.Value, 0, len(rows))
	for _, row := range rows {
		detailed = append(detailed, row.(map[string]ax.Value))
	}
	return ComparisonReport{Rows: detailed, Summary: summary}, nil
}

func (e Environment[W]) bounds(split string) (uint32, uint32, uint32, error) {
	off, err := offset(split)
	count, d := e.Count, e.Difficulty
	if count == 0 {
		count = 8
	}
	if n, ok := e.Counts[split]; ok {
		if n == 0 {
			return 0, 0, 0, errors.New("split count must be positive")
		}
		count = n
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
	if err := ctx.Err(); err != nil {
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
		var recordMu sync.Mutex
		turns := []map[string]ax.Value{}
		record, _ := opts["onTurnRecord"].(ax.AxTurnRecordFn)
		opts["onTurnRecord"] = ax.AxTurnRecordFn(func(turn map[string]ax.Value) error {
			recordMu.Lock()
			defer recordMu.Unlock()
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
			before := instructions(a)
			if err := apply(a, candidate); err != nil {
				return err
			}
			changed := instructions(a)
			for key, value := range changed {
				if before[key] == value {
					delete(changed, key)
				}
			}
			ctx = context.WithValue(ctx, instructionKey{}, changed)
		}
		input := snapshotInput(t.Input)
		var pred ax.Value
		var err error
		if e.Policy != nil {
			pred, err = e.Policy(ctx, w, a, client, input, opts)
		} else if a != nil && client != nil {
			pred, err = a.Forward(ctx, client, input, opts)
		} else {
			return errors.New("environment needs a program and client or a policy")
		}
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		recordMu.Lock()
		snapshot := slices.Clone(turns)
		recordMu.Unlock()
		v, err := e.Verify(ctx, w, t, pred, snapshot)
		if err != nil {
			return err
		}
		result, err = Grade(pred, v)
		return err
	})
	if err != nil {
		return StepResult{}, err
	}
	if err := ctx.Err(); err != nil {
		return StepResult{}, err
	}
	return result, nil
}

type instructionKey struct{}

// BindCandidate applies only changed instructions to a freshly built worker
// inside a custom Policy. Its tools, permissions and other defaults stay local.
func BindCandidate(ctx context.Context, worker *ax.AxAgent) error {
	changes, _ := ctx.Value(instructionKey{}).(map[string]any)
	if len(changes) == 0 {
		return nil
	}
	return apply(worker, maps.Clone(changes))
}

func instructions(agent *ax.AxAgent) map[string]any {
	out := map[string]any{}
	items, _ := plain(agent.GetOptimizableComponents()).([]any)
	for _, raw := range items {
		m, _ := raw.(map[string]any)
		if m["kind"] == "instruction" {
			out[m["id"].(string)] = m["current"]
		}
	}
	return out
}

// The AxAgent API raises incompatible artifact errors as panics.
func apply(agent *ax.AxAgent, components map[string]any) (err error) {
	defer func() {
		if problem := recover(); problem != nil {
			err = fmt.Errorf("invalid candidate: %v", problem)
		}
	}()
	agent.ApplyOptimizedComponents(components)
	return nil
}

func componentsFor(agent *ax.AxAgent, artifact ax.Value) (components map[string]any, err error) {
	defer func() {
		if problem := recover(); problem != nil {
			err = fmt.Errorf("invalid artifact: %v", problem)
		}
	}()
	var data []byte
	if text, ok := artifact.(string); ok {
		data = []byte(text)
	} else if data, err = json.Marshal(artifact); err != nil {
		return nil, err
	}
	agent.ApplyOptimization(string(data))
	var parsed struct {
		ComponentMap map[string]any `json:"componentMap"`
	}
	if err = json.Unmarshal(data, &parsed); err != nil {
		return nil, err
	}
	return parsed.ComponentMap, nil
}

// StepServer serves one split, defaulting to train. Use a separate test host
// for evaluation. Only names of registered artifacts cross the wire.
func (e Environment[W]) StepServer(options StepOptions, maxDifficulty uint32) (*StepServer, error) {
	split := options.Split
	if split == "" {
		split = "train"
	}
	first, count, d, err := e.bounds(split)
	if err != nil {
		return nil, err
	}
	if maxDifficulty == 0 {
		maxDifficulty = d
	}
	if maxDifficulty < d {
		return nil, errors.New("maxDifficulty below initial difficulty")
	}
	if len(options.Candidates) != 0 {
		return nil, errors.New("environment candidates must be registered as artifacts")
	}
	validate := func(example map[string]any) error {
		s, err := ParseScenario(example)
		if err != nil || s.Split != split || s.Seed < first || (s.Seed-first)/3 >= count || s.Difficulty > maxDifficulty || (split != "train" && s.Difficulty != d) {
			return errors.New("scenario outside served split")
		}
		return nil
	}
	prepare := options.Prepare
	options.Prepare = func(ctx context.Context, ex map[string]any) (map[string]any, map[string]any, error) {
		var meta map[string]any
		if prepare != nil {
			var err error
			ex, meta, err = prepare(ctx, ex)
			if err != nil {
				return nil, nil, err
			}
		}
		return ex, meta, validate(ex)
	}
	options.Examples = func() ([]map[string]any, error) { return e.Examples(split) }
	runner := func(candidate map[string]any) RunFunc {
		return func(ctx context.Context, client ax.AIClient, example, opts map[string]any) (StepResult, error) {
			if err := validate(example); err != nil {
				return StepResult{}, err
			}
			return e.play(ctx, client, example, opts, candidate, nil)
		}
	}
	options.Run = runner(nil)
	options.Candidates = map[string]RunFunc{}
	for name, artifact := range options.Artifacts {
		if options.Program == nil || e.Program == nil {
			return nil, errors.New("artifacts require fresh contract and world programs")
		}
		m, err := componentsFor(options.Program(), artifact)
		if err != nil {
			return nil, err
		}
		options.Candidates[name] = runner(m)
	}
	options.Split, options.Artifacts = "", nil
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
			"scores", ax.Object("score", r.Score), "scalar", r.Score, "demoEligible", r.Info["passed"], "trace", ax.Object("checks", r.Info["checks"])))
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
				tasks = append(tasks, ax.Object("input", snapshotInput(t.Input), "metadata", example))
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
