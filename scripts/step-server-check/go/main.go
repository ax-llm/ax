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
	server := &http.Server{Handler: steps}
	go func() { _ = server.Serve(listener) }()
	fmt.Printf("AX_STEP_URL=http://%s\n", listener.Addr())
	<-ctx.Done()
	steps.Close()
	_ = server.Close()
}
