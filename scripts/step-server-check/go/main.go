// The scripted step server in Go (train.StepServer from packages/go/train).
//
// Every server in servers.json serves the same scripted agent; see
// step-server-check.mjs for what that agent is. No model is called: a
// scripted support model answers the distiller and the responder, and the
// agent's goja runtime runs the executor's JavaScript.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"regexp"
	"syscall"
	"time"

	ax "github.com/ax-llm/ax/packages/go"
	axgoja "github.com/ax-llm/ax/packages/go/runtime/goja"
	"github.com/ax-llm/ax/packages/go/train"
)

var answerPattern = regexp.MustCompile(`answer\\*":\s*\\*"?([0-9]+)`)

// plain is a Value as plain JSON data.
func plain(value ax.Value) any {
	data, err := json.Marshal(value)
	if err != nil {
		return nil
	}
	var out any
	if json.Unmarshal(data, &out) != nil {
		return nil
	}
	return out
}

type support struct{}

func (support) Chat(_ context.Context, values map[string]ax.Value, options map[string]ax.Value) (ax.Value, error) {
	stage := ""
	if identity, ok := plain(options["stageIdentity"]).(map[string]any); ok {
		stage, _ = identity["stage"].(string)
	}
	content := ""
	switch stage {
	case "distiller":
		content = `Javascript Code: await final("Answer the question", {})`
	case "responder":
		prompt, _ := json.Marshal(plain(values["chat_prompt"]))
		content = "Answer: unknown"
		if found := answerPattern.FindAllStringSubmatch(string(prompt), -1); len(found) > 0 {
			content = "Answer: " + found[len(found)-1][1]
		}
	default:
		return nil, fmt.Errorf("support asked for the %s stage", stage)
	}
	return map[string]ax.Value{"results": []ax.Value{map[string]ax.Value{
		"index": int64(0), "content": content, "finish_reason": "stop",
	}}}, nil
}

func (support) Embed(context.Context, map[string]ax.Value, map[string]ax.Value) (ax.Value, error) {
	return nil, fmt.Errorf("no embed")
}

func (support) Stream(context.Context, map[string]ax.Value, map[string]ax.Value) ([]ax.Value, error) {
	return nil, fmt.Errorf("no stream")
}

func newAgent() *ax.AxAgent {
	return ax.NewAgent("question:string -> answer:string", map[string]ax.Value{
		"runtime": axgoja.NewRuntime(), "directResponse": "off", "functionDiscovery": false,
	})
}

func main() {
	steps, err := train.NewStepServer(train.StepOptions{
		Program: newAgent,
		// The run function: the agent's forward, graded here, with the grade
		// as run info beside the score. An example marked "decide" is graded
		// at reset, before any model call.
		Run: func(ctx context.Context, client ax.AIClient, example map[string]ax.Value, options map[string]ax.Value) (train.StepResult, error) {
			if decide, _ := example["decide"].(bool); decide {
				return train.StepResult{Score: 1, Info: map[string]any{"passed": true, "decided_at_reset": true}}, nil
			}
			prediction, err := newAgent().Forward(ctx, client, map[string]ax.Value{"question": example["question"]}, options)
			if err != nil {
				return train.StepResult{}, err
			}
			values, _ := plain(prediction).(map[string]any)
			passed := fmt.Sprint(values["answer"]) == fmt.Sprint(example["answer"])
			score, exact := 0.0, 0
			if passed {
				score, exact = 1, 1
			}
			return train.StepResult{Prediction: prediction, Score: score,
				Info: map[string]any{"passed": passed, "grade": map[string]any{"exact": exact}}}, nil
		},
		Examples: func() ([]map[string]any, error) {
			return []map[string]any{{"question": "What is 2 + 3?", "answer": "5"}}, nil
		},
		Support:  support{},
		Capacity: 2,
		Timeout:  time.Minute,
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	go steps.ReapUntil(ctx)
	env := train.Environment[int]{
		Count: 2,
		Setup: func(context.Context, train.Scenario) (int, error) { return 0, nil },
		GenerateTask: func(context.Context, int, train.Scenario) (train.Task, error) {
			return train.Task{Input: map[string]any{"question": "Two plus three?"}, Expected: map[string]any{"answer": "5", "private": "oracle-only"}}, nil
		},
		Program: func(int) *ax.AxAgent { return newAgent() },
		Verify: func(_ context.Context, w int, t train.Task, p any, turns []map[string]any) (train.Verdict, error) {
			answer := plain(p).(map[string]any)["answer"] == t.Expected.(map[string]any)["answer"]
			reward := 0.3
			if answer {
				reward = 0.75
			}
			return train.Verdict{Checks: map[string]bool{"answer": answer, "readOnly": w == 0}, Reward: &reward, Objectives: map[string]train.Objective{"calls": train.Minimize(float64(len(turns)), 1)}}, nil
		},
	}
	artifact := map[string]any{"artifactVersion": "axir-optimized-artifact-v1", "optimizerName": "GEPA", "optimizerVersion": "test",
		"metadata": map[string]any{}, "evidence": map[string]any{}, "provenance": map[string]any{},
		"componentMap": map[string]any{"task.root::instruction": "CANDIDATE_ONLY. Compute the sum carefully."}}
	fixture, err := env.StepServer(train.StepOptions{
		Program: newAgent, Support: support{}, Split: "test", Capacity: 2, QueueSize: 2,
		Metadata: map[string]any{"fixture": "audit-1"}, Artifacts: map[string]any{"gepa": artifact},
		Prepare: func(ctx context.Context, ex map[string]any) (map[string]any, map[string]any, error) {
			return ex, map[string]any{"task": "addition"}, nil
		},
	}, 1)
	if err != nil {
		panic(err)
	}
	go fixture.ReapUntil(ctx)
	mux := http.NewServeMux()
	mux.Handle("/env/", http.StripPrefix("/env", fixture))
	mux.Handle("/", steps)
	server := &http.Server{Handler: mux}
	go func() { _ = server.Serve(listener) }()
	fmt.Printf("AX_STEP_URL=http://%s\n", listener.Addr())
	<-ctx.Done()
	_ = steps.Shutdown(context.Background())
	_ = fixture.Shutdown(context.Background())
	_ = server.Close()
}
