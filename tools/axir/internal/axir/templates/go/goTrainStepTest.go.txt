package train

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	ax "github.com/ax-llm/ax/packages/go"
	axgoja "github.com/ax-llm/ax/packages/go/runtime/goja"
)

// scriptedSupport answers the distiller and the responder; it refuses any other stage.
type scriptedSupport struct{ fail string }

var answerPattern = regexp.MustCompile(`answer\\*":\s*\\*"?([0-9]+)`)

func (s scriptedSupport) Chat(_ context.Context, values map[string]ax.Value, options map[string]ax.Value) (ax.Value, error) {
	stage := stageOf(options["stageIdentity"])
	if stage == s.fail {
		return nil, fmt.Errorf("the %s model is down", stage)
	}
	content := ""
	switch stage {
	case "distiller":
		content = `Javascript Code: await final("Answer the question", {})`
	case "responder":
		prompt, _ := json.Marshal(plain(values["chat_prompt"]))
		found := answerPattern.FindAllStringSubmatch(string(prompt), -1)
		content = "Answer: unknown"
		if len(found) > 0 {
			content = "Answer: " + found[len(found)-1][1]
		}
	default:
		return nil, fmt.Errorf("support asked for the %s stage", stage)
	}
	return map[string]ax.Value{"results": []ax.Value{map[string]ax.Value{"index": int64(0), "content": content, "finish_reason": "stop"}}}, nil
}
func (scriptedSupport) Embed(context.Context, map[string]ax.Value, map[string]ax.Value) (ax.Value, error) {
	return nil, fmt.Errorf("no embed")
}
func (scriptedSupport) Stream(context.Context, map[string]ax.Value, map[string]ax.Value) ([]ax.Value, error) {
	return nil, fmt.Errorf("no stream")
}

func makeAgent() *ax.AxAgent {
	return ax.NewAgent("question:string -> answer:string", map[string]ax.Value{
		"runtime": axgoja.NewRuntime(), "directResponse": "off", "functionDiscovery": false,
	})
}

func exact(prediction ax.Value, example map[string]ax.Value) (float64, error) {
	got := fmt.Sprint(plain(prediction).(map[string]any)["answer"])
	if got == fmt.Sprint(example["answer"]) {
		return 1, nil
	}
	return 0, nil
}

const passing = `Javascript Code: await final("answer", { answer: "5" })`

// Two fenced blocks: the agent refuses the reply and asks again. Plain text
// with no code field label is not refused: it is the code, and it runs.
const refused = "```js\nconsole.log(1)\n```\n```js\nconsole.log(2)\n```"

var example = map[string]any{"question": "What is 2 + 3?", "answer": "5"}

func serve(t *testing.T, options StepOptions) string {
	t.Helper()
	if options.Program == nil {
		options.Program = makeAgent
	}
	if options.Metric == nil {
		options.Metric = exact
	}
	server, err := NewStepServer(options)
	if err != nil {
		t.Fatal(err)
	}
	httpServer := httptest.NewServer(server)
	t.Cleanup(func() { server.Close(); httpServer.Close() })
	return httpServer.URL
}

func call(t *testing.T, method, url string, body any) (int, map[string]any) {
	t.Helper()
	var reader *bytes.Reader
	if body != nil {
		data, _ := json.Marshal(body)
		reader = bytes.NewReader(data)
	} else {
		reader = bytes.NewReader(nil)
	}
	request, _ := http.NewRequest(method, url, reader)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(response.Body).Decode(&out)
	return response.StatusCode, out
}

func TestInfoCarriesTheReplyContracts(t *testing.T) {
	url := serve(t, StepOptions{Support: scriptedSupport{}})
	status, body := call(t, "GET", url+"/step/info", nil)
	contract, _ := makeAgent().GetReplyContract("executor")
	if status != 200 || body["protocol"] != Protocol {
		t.Fatalf("info: %d %v", status, body)
	}
	got := body["reply_contracts"].(map[string]any)["executor"].(map[string]any)
	if got["codeFieldName"] != plain(contract).(map[string]any)["codeFieldName"] || got["language"] != "JavaScript" {
		t.Fatalf("executor contract %v, want %v", got, plain(contract))
	}
}

func TestARunIsParkedAnsweredAndScored(t *testing.T) {
	url := serve(t, StepOptions{Support: scriptedSupport{}})
	status, first := call(t, "POST", url+"/step/reset", map[string]any{"example": example, "run_id": "run-9"})
	if status != 200 || first["done"] != false {
		t.Fatalf("reset: %d %v", status, first)
	}
	identity := first["observation"].(map[string]any)["identity"].(map[string]any)
	if identity["stage"] != "executor" || identity["runId"] != "run-9" {
		t.Fatalf("identity %v", identity)
	}
	id := first["episode_id"]
	if _, second := call(t, "POST", url+"/step", map[string]any{"episode_id": id, "completion": refused}); second["done"] != false {
		t.Fatalf("a refused reply should come back as the next observation: %v", second)
	}
	status, last := call(t, "POST", url+"/step", map[string]any{"episode_id": id, "completion": passing, "prompt_tokens": 100, "completion_tokens": 9})
	if status != 200 || last["done"] != true || last["status"] != "completed" || last["score"] != 1.0 {
		t.Fatalf("result: %d %v", status, last)
	}
	var got [][]any
	var fromTrainer []any
	for _, raw := range last["turns"].([]any) {
		turn := raw.(map[string]any)
		record := turn["record"].(map[string]any)
		got = append(got, []any{record["identity"].(map[string]any)["stage"], turn["trained"], record["accepted"]})
		if turn["from_trainer"] == true {
			fromTrainer = append(fromTrainer, record["reply"])
		}
	}
	want := [][]any{{"distiller", false, true}, {"executor", true, false}, {"executor", true, true}, {"responder", false, true}}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("turns %v, want %v", got, want)
	}
	if fmt.Sprint(fromTrainer) != fmt.Sprint([]any{refused, passing}) {
		t.Fatalf("trainer replies %v", fromTrainer)
	}
	if status, _ := call(t, "POST", url+"/step", map[string]any{"episode_id": id, "completion": passing}); status != 410 {
		t.Fatalf("a finished episode should be gone, got %d", status)
	}
}

func TestRoutesSendAStageNobodyTrainsToTheTrainer(t *testing.T) {
	url := serve(t, StepOptions{Support: scriptedSupport{}, Routes: map[string]string{"responder": "policy"}})
	_, first := call(t, "POST", url+"/step/reset", map[string]any{"example": example})
	id := first["episode_id"]
	_, second := call(t, "POST", url+"/step", map[string]any{"episode_id": id, "completion": passing})
	if stage := second["observation"].(map[string]any)["identity"].(map[string]any)["stage"]; stage != "responder" {
		t.Fatalf("the responder should be asked of the trainer: %v", second)
	}
	_, last := call(t, "POST", url+"/step", map[string]any{"episode_id": id, "completion": "Answer: 5"})
	var got [][]any
	for _, raw := range last["turns"].([]any) {
		turn := raw.(map[string]any)
		got = append(got, []any{turn["trained"], turn["from_trainer"]})
	}
	if last["score"] != 1.0 || fmt.Sprint(got) != fmt.Sprint([][]any{{false, false}, {true, true}, {false, true}}) {
		t.Fatalf("result %v, turns %v", last["score"], got)
	}
	for _, routes := range []map[string]string{{"executor": "support"}, {"responder": "model"}} {
		if _, err := NewStepServer(StepOptions{Program: makeAgent, Metric: exact, Support: scriptedSupport{}, Routes: routes}); err == nil {
			t.Fatalf("routes %v should be refused", routes)
		}
	}
}

func TestARunFunctionGradesWithInfoAndExamplesAreServed(t *testing.T) {
	url := serve(t, StepOptions{Support: scriptedSupport{},
		Run: func(ctx context.Context, client ax.AIClient, example map[string]ax.Value, options map[string]ax.Value) (StepResult, error) {
			prediction, err := makeAgent().Forward(ctx, client, map[string]ax.Value{"question": example["question"]}, options)
			return StepResult{Prediction: prediction, Score: 0.5, Info: map[string]any{"task_id": "t-1", "score": 9}}, err
		},
		Examples: func() ([]map[string]any, error) { return []map[string]any{example}, nil },
	})
	if status, body := call(t, "GET", url+"/step/examples", nil); status != 200 || fmt.Sprint(body["examples"]) != fmt.Sprint([]any{example}) {
		t.Fatalf("examples: %d %v", status, body)
	}
	_, first := call(t, "POST", url+"/step/reset", map[string]any{"example": example})
	_, last := call(t, "POST", url+"/step", map[string]any{"episode_id": first["episode_id"], "completion": passing, "finish_reason": "stop"})
	if last["score"] != 0.5 || last["task_id"] != "t-1" || len(last["turns"].([]any)) != 3 {
		t.Fatalf("result %v", last)
	}
	plainURL := serve(t, StepOptions{Support: scriptedSupport{}})
	if status, _ := call(t, "GET", plainURL+"/step/examples", nil); status != 404 {
		t.Fatalf("a server without examples should answer 404, got %d", status)
	}
}

func TestARunGradedAtResetIsAResultWithNoTurns(t *testing.T) {
	url := serve(t, StepOptions{Support: scriptedSupport{},
		Run: func(context.Context, ax.AIClient, map[string]ax.Value, map[string]ax.Value) (StepResult, error) {
			return StepResult{Score: 1, Info: map[string]any{"passed": true}}, nil
		},
	})
	status, body := call(t, "POST", url+"/step/reset", map[string]any{"example": example})
	turns, _ := body["turns"].([]any)
	if status != 200 || body["done"] != true || body["status"] != "completed" || body["score"] != 1.0 ||
		body["passed"] != true || turns == nil || len(turns) != 0 || body["observation"] != nil {
		t.Fatalf("reset: %d %v", status, body)
	}
}

func TestSupportOutageStopsTraining(t *testing.T) {
	url := serve(t, StepOptions{Support: scriptedSupport{fail: "responder"}, ErrorScore: -1})
	_, first := call(t, "POST", url+"/step/reset", map[string]any{"example": example})
	status, last := call(t, "POST", url+"/step", map[string]any{"episode_id": first["episode_id"], "completion": passing})
	if status != 500 || last["error"] != "episode_failed" {
		t.Fatalf("result %v", last)
	}
}

func TestStatusCodes(t *testing.T) {
	url := serve(t, StepOptions{Support: scriptedSupport{}, Capacity: 1})
	_, first := call(t, "POST", url+"/step/reset", map[string]any{"example": example})
	if status, _ := call(t, "POST", url+"/step/reset", map[string]any{"example": example}); status != 503 {
		t.Fatalf("over capacity: %d", status)
	}
	var wg sync.WaitGroup
	statuses := make([]int, 2)
	for i := range statuses {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			statuses[i], _ = call(t, "POST", url+"/step", map[string]any{"episode_id": first["episode_id"], "completion": passing})
		}(i)
	}
	wg.Wait()
	if !(statuses[0] == 200 && (statuses[1] == 409 || statuses[1] == 410)) && !(statuses[1] == 200 && (statuses[0] == 409 || statuses[0] == 410)) {
		t.Fatalf("two answers to one call: %v", statuses)
	}
	if status, _ := call(t, "DELETE", fmt.Sprintf("%s/step/%v", url, first["episode_id"]), nil); status != 410 {
		t.Fatalf("delete after finish: %d", status)
	}
	for _, bad := range []struct {
		method, path string
		body         any
		status       int
	}{
		{"POST", "/step/reset", map[string]any{"example": 3}, 400},
		{"POST", "/step", map[string]any{"episode_id": "x"}, 400},
		{"GET", "/nope", nil, 404},
		{"POST", "/step", map[string]any{"episode_id": "x", "completion": "y"}, 410},
	} {
		if status, _ := call(t, bad.method, url+bad.path, bad.body); status != bad.status {
			t.Fatalf("%s %s: %d, want %d", bad.method, bad.path, status, bad.status)
		}
	}
}

func TestIdleEpisodesAreReclaimedAndStuckOnesTimeOut(t *testing.T) {
	// Long enough for the agent's first call under the race detector.
	server, _ := NewStepServer(StepOptions{Program: makeAgent, Metric: exact, Support: scriptedSupport{}, Timeout: time.Second})
	httpServer := httptest.NewServer(server)
	defer httpServer.Close()
	status, first := call(t, "POST", httpServer.URL+"/step/reset", map[string]any{"example": example})
	if status != 200 {
		t.Fatalf("reset: %d %v", status, first)
	}
	time.Sleep(1100 * time.Millisecond)
	if reaped := server.Reap(); reaped != 1 {
		t.Fatalf("reaped %d", reaped)
	}
	if status, _ := call(t, "POST", httpServer.URL+"/step", map[string]any{"episode_id": first["episode_id"], "completion": passing}); status != 410 {
		t.Fatalf("a reclaimed episode should be gone, got %d", status)
	}

	stuck := serve(t, StepOptions{Support: blocking{}, Timeout: 100 * time.Millisecond})
	if status, _ := call(t, "POST", stuck+"/step/reset", map[string]any{"example": example}); status != 504 {
		t.Fatalf("stuck agent: %d", status)
	}
}

// blocking never answers until the run is cancelled.
type blocking struct{ scriptedSupport }

func (blocking) Chat(ctx context.Context, _ map[string]ax.Value, _ map[string]ax.Value) (ax.Value, error) {
	<-ctx.Done()
	return nil, ctx.Err()
}

// deaf never answers and ignores cancellation for a while, like a tool that
// does not check its context.
type deaf struct{ scriptedSupport }

func (deaf) Chat(context.Context, map[string]ax.Value, map[string]ax.Value) (ax.Value, error) {
	time.Sleep(2 * time.Second)
	return nil, fmt.Errorf("too late")
}

func TestATimeoutDoesNotWaitForAStuckAgent(t *testing.T) {
	server, _ := NewStepServer(StepOptions{Program: makeAgent, Metric: exact, Support: deaf{}, Timeout: 100 * time.Millisecond})
	httpServer := httptest.NewServer(server)
	defer httpServer.Close()
	started := time.Now()
	if status, _ := call(t, "POST", httpServer.URL+"/step/reset", map[string]any{"example": example}); status != 504 {
		t.Fatalf("stuck agent: %d", status)
	}
	if elapsed := time.Since(started); elapsed > time.Second {
		t.Fatalf("the 504 took %s", elapsed)
	}
	started = time.Now()
	server.Close()
	if elapsed := time.Since(started); elapsed > 100*time.Millisecond {
		t.Fatalf("Close took %s", elapsed)
	}
}

// slowResponder answers the responder late, so a step is in flight for a while.
type slowResponder struct{ scriptedSupport }

func (s slowResponder) Chat(ctx context.Context, values map[string]ax.Value, options map[string]ax.Value) (ax.Value, error) {
	if stageOf(options["stageIdentity"]) == "responder" {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(500 * time.Millisecond):
		}
	}
	return s.scriptedSupport.Chat(ctx, values, options)
}

func TestAStepWaitingWhenItsEpisodeIsAbandonedGets410(t *testing.T) {
	url := serve(t, StepOptions{Support: slowResponder{}})
	_, first := call(t, "POST", url+"/step/reset", map[string]any{"example": example})
	id := first["episode_id"]
	result := make(chan int, 1)
	go func() {
		data, _ := json.Marshal(map[string]any{"episode_id": id, "completion": passing})
		response, err := http.Post(url+"/step", "application/json", bytes.NewReader(data))
		if err != nil {
			result <- 0
			return
		}
		response.Body.Close()
		result <- response.StatusCode
	}()
	time.Sleep(100 * time.Millisecond)
	if status, _ := call(t, "DELETE", fmt.Sprintf("%s/step/%s", url, id), nil); status != 200 {
		t.Fatalf("delete: %d", status)
	}
	select {
	case status := <-result:
		if status != 410 {
			t.Fatalf("the waiting step got %d, want 410", status)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the waiting step never answered")
	}
}

func TestVerifiedEnvironmentComparison(t *testing.T) {
	opened, closed, ran := 0, 0, 0
	order := []string{}
	drift := false
	env := Environment[[]string]{
		Count: 2,
		Setup: func(context.Context, Scenario) ([]string, error) { opened++; return make([]string, 2), nil },
		GenerateTask: func(_ context.Context, private []string, scenario Scenario) (Task, error) {
			private[0], private[1] = "private", fmt.Sprint(scenario.Seed)
			if drift && opened > 2 {
				slices.Reverse(private)
			}
			return Task{Input: map[string]any{"items": []map[string]int{{"id": 7}}}, Expected: private}, nil
		},
		Verify: func(_ context.Context, _ []string, task Task, prediction any, _ []map[string]any) (Verdict, error) {
			if task.Input["items"].([]map[string]int)[0]["id"] != 7 || task.Expected.([]string)[0] != "private" {
				t.Fatal("policy changed verifier data")
			}
			task.Expected.([]string)[0] = "verifier consumed it"
			if prediction == "renamed" {
				return Verdict{Checks: map[string]bool{"other": true}}, nil
			}
			return Verdict{Checks: map[string]bool{"required": prediction == true}}, nil
		},
		Teardown: func(context.Context, []string) error { closed++; return nil },
	}
	policy := func(name string, passingSeed uint32) ComparisonPolicy[[]string] {
		return ComparisonPolicy[[]string]{Name: name, Run: func(_ context.Context, world []string, scenario Scenario, input, forward map[string]any) (any, error) {
			order = append(order, fmt.Sprintf("%s:%v", name, forward["trial"]))
			ran++
			input["items"].([]map[string]int)[0]["id"] = 9
			world[0] = "policy changed its world"
			return scenario.Seed == passingSeed, nil
		}}
	}
	policies := []ComparisonPolicy[[]string]{policy("base", 4), policy("candidate", 1)}
	options := ComparisonOptions{Split: "validation", VerifyPairs: true}
	rows, err := env.Compare(context.Background(), policies, options)
	if err != nil {
		t.Fatal(err)
	}
	changes, _ := json.Marshal(rows[1]["checkChanges"])
	if !strings.Contains(string(changes), `"improvements":[1]`) || !strings.Contains(string(changes), `"regressions":[4]`) || closed != 4 {
		t.Fatalf("expected paired validation changes and four closed worlds, got %s, closed %d", changes, closed)
	}
	order = nil
	report, err := env.CompareReport(context.Background(), policies, ComparisonReportOptions{
		Split: "validation", VerifyPairs: true, Trials: 2, Diagnostics: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	wantOrder := []string{"base:1", "base:1", "candidate:1", "candidate:1", "candidate:2", "candidate:2", "base:2", "base:2"}
	if !slices.Equal(order, wantOrder) || len(report.Rows) != 4 || report.Rows[2]["name"] != "base" || closed != 12 {
		t.Fatalf("unexpected trial order or world count: %v / %d", order, closed)
	}
	summary, err := json.Marshal(report.Summary)
	if err != nil {
		t.Fatal(err)
	}
	for _, wanted := range []string{`"distinctCases":2`, `"attempts":4`, `"improvements":2`, `"modelCalls":null`, `"meteredAttempts":0`} {
		if !strings.Contains(string(summary), wanted) {
			t.Fatalf("summary missing %s: %s", wanted, summary)
		}
	}
	for _, redacted := range []string{"private", "prediction", "turns", "runId", "question"} {
		if strings.Contains(string(summary), redacted) {
			t.Fatalf("summary included %s: %s", redacted, summary)
		}
	}
	opened, closed, ran, drift = 0, 0, 0, true
	_, err = env.Compare(context.Background(), policies, options)
	if err == nil || !strings.Contains(err.Error(), "did not reproduce its input and reference for validation seed 1") || ran != 2 || closed != 3 {
		t.Fatalf("drift was not rejected before running the candidate: %v, ran %d, closed %d", err, ran, closed)
	}
	drift = false
	policies[1].Run = func(context.Context, []string, Scenario, map[string]any, map[string]any) (any, error) {
		return "renamed", nil
	}
	_, err = env.Compare(context.Background(), policies, ComparisonOptions{VerifyPairs: true})
	if err == nil || !strings.Contains(err.Error(), "Required checks changed for test seed 2") {
		t.Fatal(err)
	}
}

func TestEnvironmentSnapshots(t *testing.T) {
	checks := map[string]bool{"ok": true}
	objectives := map[string]Objective{"latency": Minimize(1, 1)}
	env := Environment[int]{
		Setup: func(context.Context, Scenario) (int, error) { return 0, nil },
		GenerateTask: func(context.Context, int, Scenario) (Task, error) {
			return Task{Input: map[string]any{"items": []map[string]int{{"id": 7}}, "empty": nil}}, nil
		},
		Policy: func(_ context.Context, _ int, _ *ax.AxAgent, _ ax.AIClient, in, _ map[string]any) (any, error) {
			in["items"].([]map[string]int)[0]["id"] = 9
			return 42, nil
		},
		Verify: func(_ context.Context, _ int, task Task, _ any, _ []map[string]any) (Verdict, error) {
			if task.Input["items"].([]map[string]int)[0]["id"] != 7 {
				t.Fatal("policy changed the verifier input")
			}
			return Verdict{Checks: checks, Objectives: objectives}, nil
		},
		Teardown: func(context.Context, int) error {
			clear(checks)
			clear(objectives)
			return nil
		},
	}
	cases, _ := env.Examples("test")
	result, err := env.Run(context.Background(), nil, cases[0], nil)
	if err != nil || !result.Info["checks"].(map[string]bool)["ok"] || len(result.Info["objectives"].(map[string]Objective)) != 1 {
		t.Fatal(result, err)
	}
}

func TestEnvironment(t *testing.T) {
	opened, closed := 0, 0
	fail := false
	env := Environment[int]{
		Seed: 7, Count: 1,
		Setup: func(_ context.Context, s Scenario) (int, error) { opened++; return int(s.Seed), nil },
		GenerateTask: func(_ context.Context, w int, _ Scenario) (Task, error) {
			return Task{map[string]any{"question": w}, 42}, nil
		},
		Program: func(int) *ax.AxAgent { return makeAgent() },
		Policy: func(_ context.Context, _ int, _ *ax.AxAgent, _ ax.AIClient, in, opts map[string]any) (any, error) {
			if len(in) != 1 || opts["onTurnRecord"] == nil {
				t.Fatal("private label exposed or recorder missing")
			}
			return 42, nil
		},
		Verify: func(_ context.Context, _ int, task Task, p any, _ []map[string]any) (Verdict, error) {
			if fail && task.Input["question"] == 21 {
				return Verdict{}, fmt.Errorf("verifier unavailable")
			}
			return Verdict{Checks: map[string]bool{"exact": p == task.Expected}, Objectives: map[string]Objective{"tokens": Minimize(5, 5)}}, nil
		},
		Teardown: func(context.Context, int) error { closed++; return nil },
	}
	server, err := env.StepServer(StepOptions{Program: makeAgent}, 2)
	if err != nil {
		t.Fatal(err)
	}
	examples, _ := server.options.Examples()
	if examples[0]["seed"] != uint32(21) {
		t.Fatal(examples)
	}
	run := func(x map[string]any) (StepResult, error) {
		return server.options.Run(context.Background(), nil, x, nil)
	}
	result, err := run(examples[0])
	if err != nil || result.Score != 0.75 {
		t.Fatal(result, err)
	}
	for _, s := range []Scenario{{"validation", 22, 1}, {"test", 23, 1}, {"train", 24, 1}, {"train", 21, 3}} {
		if _, err = run(s.Example()); err == nil {
			t.Fatal("accepted", s)
		}
	}
	if opened != 1 {
		t.Fatal("rejected case reached setup")
	}
	opts := map[string]any{"engine": ax.NewGEPA(nil, nil), "numTrials": 0, "apply": false}
	if _, err = makeAgent().Optimize(env, opts); err != nil {
		t.Fatal(err)
	}
	fail = true
	opts["bootstrap"] = true
	if _, err = makeAgent().Optimize(env, opts); err == nil {
		t.Fatal("lost verifier error")
	}
	if opened != closed {
		t.Fatal(opened, closed)
	}
	if r, err := Grade(nil, Verdict{Checks: map[string]bool{"ok": false}, Objectives: map[string]Objective{"speed": Maximize(1, 2)}}); err != nil || r.Score != 0 {
		t.Fatal(r, err)
	}
}

func TestEnvironmentStepWithRealAgent(t *testing.T) {
	env := Environment[int]{
		Count: 1,
		Setup: func(context.Context, Scenario) (int, error) { return 1, nil },
		GenerateTask: func(context.Context, int, Scenario) (Task, error) {
			return Task{map[string]any{"question": example["question"]}, "5"}, nil
		},
		Program: func(int) *ax.AxAgent { return makeAgent() },
		Verify: func(_ context.Context, _ int, task Task, p any, turns []map[string]any) (Verdict, error) {
			return Verdict{Checks: map[string]bool{"exact": plain(p).(map[string]any)["answer"] == task.Expected, "recorded": len(turns) > 0}, Info: map[string]any{"task_id": "addition"}}, nil
		},
	}
	server, err := env.StepServer(StepOptions{Program: makeAgent, Support: scriptedSupport{}}, 1)
	if err != nil {
		t.Fatal(err)
	}
	host := httptest.NewServer(server)
	defer host.Close()
	cases, _ := env.Examples("train")
	status, first := call(t, "POST", host.URL+"/step/reset", map[string]any{"example": cases[0], "run_id": "env-run"})
	if status != 200 || first["done"] != false {
		t.Fatal(first)
	}
	status, last := call(t, "POST", host.URL+"/step", map[string]any{"episode_id": first["episode_id"], "completion": passing})
	if status != 200 || last["passed"] != true || last["task_id"] != "addition" || last["score"] != 1.0 || len(last["turns"].([]any)) == 0 {
		t.Fatal(last)
	}
}

func TestIndependentReward(t *testing.T) {
	for _, n := range []float64{0, 0.3, 0.75, -2, math.NaN(), math.Inf(1), math.Inf(-1)} {
		pass := n == 0 || n == 0.75
		r, err := Grade(nil, Verdict{Reward: &n, Checks: map[string]bool{"safe": pass}, Info: map[string]any{"method": "read", "passed": !pass}, Objectives: map[string]Objective{"calls": Minimize(2, 4)}})
		if math.IsNaN(n) || math.IsInf(n, 0) {
			if err == nil {
				t.Fatal("invalid reward")
			}
			continue
		}
		if err != nil || r.Score != n || r.Info["passed"] != pass || r.Info["method"] != "read" {
			t.Fatal(r, err)
		}
	}
}

func resetAsync(s *StepServer, ctx context.Context, example string) <-chan int {
	result := make(chan int, 1)
	go func() {
		req := httptest.NewRequest("POST", "/step/reset", bytes.NewBufferString(example)).WithContext(ctx)
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
		result <- w.Code
	}()
	return result
}

func awaitQueue(t *testing.T, s *StepServer, n int) {
	t.Helper()
	until := time.Now().Add(3 * time.Second)
	for time.Now().Before(until) {
		s.mu.Lock()
		length := len(s.queue)
		s.mu.Unlock()
		if length == n {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("admission queue did not reach expected size", n)
}

func TestQueueIsBoundedAndCancelledWaitersLeave(t *testing.T) {
	started := make(chan string, 8)
	release := make(chan struct{})
	s, err := NewStepServer(StepOptions{Program: makeAgent, Capacity: 1, QueueSize: 2,
		Run: func(ctx context.Context, _ ax.AIClient, ex, opts map[string]any) (StepResult, error) {
			started <- ex["id"].(string)
			select {
			case <-ctx.Done():
				return StepResult{}, ctx.Err()
			case <-release:
				return StepResult{}, nil
			}
		}})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	ctx := context.Background()
	start := func(ctx context.Context, id string) <-chan int {
		return resetAsync(s, ctx, fmt.Sprintf(`{"example":{"id":"%s"}}`, id))
	}
	a := start(ctx, "a")
	<-started
	cancelled, cancel := context.WithCancel(ctx)
	b := start(cancelled, "b")
	awaitQueue(t, s, 1)
	c := start(ctx, "c")
	awaitQueue(t, s, 2)
	if <-start(ctx, "d") != 503 {
		t.Fatal("queue overflow")
	}
	cancel()
	if <-b != 503 {
		t.Fatal("cancelled waiter admitted")
	}
	e := start(ctx, "e")
	awaitQueue(t, s, 2)
	close(release)
	if <-a != 200 || <-c != 200 || <-e != 200 || <-started != "c" || <-started != "e" {
		t.Fatal("FIFO handoff")
	}
}

func TestShutdownJoinsTeardownAndCancelsQueue(t *testing.T) {
	started, unwind, release := make(chan struct{}), make(chan struct{}), make(chan struct{})
	s, _ := NewStepServer(StepOptions{Program: makeAgent, Capacity: 1, QueueSize: 1, Run: func(ctx context.Context, c ax.AIClient, ex, opts map[string]any) (StepResult, error) {
		close(started)
		<-ctx.Done()
		close(unwind)
		<-release
		return StepResult{}, ctx.Err()
	}})
	ctx := context.Background()
	first := resetAsync(s, ctx, `{"example":{}}`)
	<-started
	second := resetAsync(s, ctx, `{"example":{}}`)
	awaitQueue(t, s, 1)
	timeout, cancel := context.WithTimeout(ctx, 20*time.Millisecond)
	defer cancel()
	if s.Shutdown(timeout) != context.DeadlineExceeded {
		t.Fatal("premature shutdown")
	}
	<-unwind
	if <-first != 410 || <-second != 503 || <-resetAsync(s, ctx, `{"example":{}}`) != 503 {
		t.Fatal("unblocked requests")
	}
	close(release)
	for range 2 {
		if err := s.Shutdown(ctx); err != nil {
			t.Fatal(err)
		}
	}
}

func TestDisconnectAtEveryStage(t *testing.T) {
	for _, stage := range []string{"setup", "reset", "task", "policy", "verify", "teardown"} {
		t.Run(stage, func(t *testing.T) {
			started, release := make(chan struct{}), make(chan struct{})
			cleaned := make(chan struct{}, 2)
			pause := func(ctx context.Context, where string) error {
				if stage != where {
					return nil
				}
				close(started)
				if where == "teardown" {
					<-release
					return ctx.Err()
				}
				<-ctx.Done()
				return ctx.Err()
			}
			env := Environment[int]{
				Setup:        func(ctx context.Context, _ Scenario) (int, error) { return 1, pause(ctx, "setup") },
				Reset:        func(ctx context.Context, _ int, _ Scenario) error { return pause(ctx, "reset") },
				GenerateTask: func(ctx context.Context, _ int, _ Scenario) (Task, error) { return Task{}, pause(ctx, "task") },
				Policy: func(ctx context.Context, _ int, _ *ax.AxAgent, _ ax.AIClient, _, _ map[string]any) (any, error) {
					return nil, pause(ctx, "policy")
				},
				Verify: func(ctx context.Context, _ int, _ Task, _ any, _ []map[string]any) (Verdict, error) {
					return Verdict{Checks: map[string]bool{"a": true}}, pause(ctx, "verify")
				},
				Teardown: func(ctx context.Context, _ int) error { cleaned <- struct{}{}; return pause(ctx, "teardown") },
			}
			s, err := env.StepServer(StepOptions{Program: makeAgent, Capacity: 1}, 1)
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			result := resetAsync(s, ctx, `{"example":{"split":"train","seed":0,"difficulty":1}}`)
			<-started
			cancel()
			if <-result != 410 {
				t.Fatal("disconnected request")
			}
			close(release)
			if err := s.Shutdown(context.Background()); err != nil {
				t.Fatal(err)
			}
			if (stage == "setup" && len(cleaned) != 0) || (stage != "setup" && len(cleaned) != 1) {
				t.Fatal("incorrect teardown", len(cleaned))
			}
		})
	}
}

func TestAbandonHoldsCapacityUntilCallbackExits(t *testing.T) {
	release := make(chan struct{})
	first := true
	s, _ := NewStepServer(StepOptions{Program: makeAgent, Capacity: 1, QueueSize: 1, QueueTimeout: 25 * time.Millisecond,
		Run: func(ctx context.Context, c ax.AIClient, _, _ map[string]any) (StepResult, error) {
			if first {
				first = false
				_, _ = c.Chat(ctx, nil, nil)
				<-release
			}
			return StepResult{Score: 1}, nil
		}})
	defer s.Close()
	url := httptest.NewServer(s)
	defer url.Close()
	_, obs := call(t, "POST", url.URL+"/step/reset", map[string]any{"example": example})
	path := url.URL + "/step/" + obs["episode_id"].(string)
	if status, _ := call(t, "DELETE", path, nil); status != 200 {
		t.Fatal(status)
	}
	if status, _ := call(t, "DELETE", path, nil); status != 410 {
		t.Fatal(status)
	}
	if status, _ := call(t, "POST", url.URL+"/step/reset", map[string]any{"example": example}); status != 503 {
		t.Fatal(status)
	}
	close(release)
	if status, _ := call(t, "POST", url.URL+"/step/reset", map[string]any{"example": example}); status != 200 {
		t.Fatal(status)
	}
}

func TestPreparePrecedesCapacityAndMasksErrors(t *testing.T) {
	s, _ := NewStepServer(StepOptions{Program: makeAgent, PhysicalCapacity: 3, Prepare: func(ctx context.Context, m map[string]any) (map[string]any, map[string]any, error) {
		if m["slug"] != "addition" {
			return nil, nil, fmt.Errorf("private")
		}
		return example, map[string]any{"task": "public"}, nil
	}, Run: func(ctx context.Context, c ax.AIClient, ex, opts map[string]any) (StepResult, error) {
		if ex["answer"] != "5" {
			t.Error("missing canonical example")
		}
		return StepResult{}, fmt.Errorf("private")
	}})
	defer s.Close()
	_, info := s.info()
	if info["capacity"] != 3 {
		t.Fatal(info)
	}
	for _, slug := range []string{"invalid", "addition"} {
		status, body := s.reset(context.Background(), map[string]any{"example": map[string]any{"slug": slug}})
		if (slug == "invalid" && status != 400) || (slug == "addition" && status != 500) || bytes.Contains([]byte(fmt.Sprint(body)), []byte("private")) {
			t.Fatal(status, body)
		}
	}
}

func TestBindCandidateToDynamicWorker(t *testing.T) {
	const key = "task.root::instruction"
	baseline := instructions(makeAgent())[key]
	if baseline == nil {
		t.Fatal("missing baseline instruction")
	}
	var seen []any
	env := Environment[int]{
		Count: 2, Counts: map[string]uint32{"test": 1},
		Setup: func(context.Context, Scenario) (int, error) { return 1, nil },
		GenerateTask: func(context.Context, int, Scenario) (Task, error) {
			return Task{map[string]any{"question": "public"}, 42}, nil
		},
		Program: func(int) *ax.AxAgent { return makeAgent() },
		Policy: func(ctx context.Context, _ int, _ *ax.AxAgent, _ ax.AIClient, _, _ map[string]any) (any, error) {
			worker := makeAgent()
			if err := BindCandidate(ctx, worker); err != nil {
				return nil, err
			}
			seen = append(seen, instructions(worker)[key])
			return 41, nil
		},
		Verify: func(context.Context, int, Task, any, []map[string]any) (Verdict, error) {
			reward := 0.3
			return Verdict{Checks: map[string]bool{"exact": false}, Reward: &reward}, nil
		},
	}
	cases, err := env.Examples("test")
	if err != nil || len(cases) != 1 {
		t.Fatal(cases, err)
	}
	for _, m := range []map[string]any{nil, {key: "changed instructions"}, nil} {
		res, err := env.play(context.Background(), nil, cases[0], nil, m, nil)
		if err != nil || res.Score != 0.3 || res.Info["passed"] != false {
			t.Fatal(res, err)
		}
	}
	if seen[0] != baseline || seen[1] != "changed instructions" || seen[2] != baseline {
		t.Fatal(seen)
	}
}

func TestGEPAExcludesFailedChecks(t *testing.T) {
	reward := .95
	env := Environment[int]{
		Count: 1, Setup: func(context.Context, Scenario) (int, error) { return 1, nil },
		Program: func(int) *ax.AxAgent { return makeAgent() },
		GenerateTask: func(context.Context, int, Scenario) (Task, error) {
			return Task{Input: map[string]any{"question": "Two plus three?"}, Expected: "5"}, nil
		},
		Policy: func(context.Context, int, *ax.AxAgent, ax.AIClient, map[string]any, map[string]any) (any, error) {
			return map[string]any{"answer": "4"}, nil
		},
		Verify: func(context.Context, int, Task, any, []map[string]any) (Verdict, error) {
			return Verdict{Checks: map[string]bool{"required": false}, Reward: &reward}, nil
		},
	}
	artifact, err := makeAgent().Optimize(env, map[string]any{"engine": ax.NewGEPA(nil, nil), "numTrials": 0, "apply": false, "bootstrap": true})
	if err != nil {
		t.Fatal(err)
	}
	if demos, _ := plain(artifact).(map[string]any)["demos"].([]any); len(demos) != 0 {
		t.Fatal("bootstrapped failed checks", demos)
	}
}
