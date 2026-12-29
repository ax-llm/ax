// ax-example:start
// title: Go Sequential Flow
// group: flows
// description: Uses a public flow signature, explicit field bindings, and a run report.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: beginner
// order: 10
// story: 30
// ax-example:end
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"time"

	ax "github.com/ax-llm/ax/packages/go"
)


func openAIClient() ax.AIClient {
	apiKey := os.Getenv("OPENAI_API_KEY")
	if apiKey == "" { apiKey = os.Getenv("OPENAI_APIKEY") }
	if apiKey == "" { panic("Set OPENAI_API_KEY or OPENAI_APIKEY to run this example.") }
	model := os.Getenv("AX_OPENAI_MODEL")
	if model == "" { model = "gpt-5.4-mini" }
	return ax.NewAI("openai", map[string]ax.Value{"api_key": apiKey, "model": model, "model_config": ax.Object("temperature", 0)})
}

func printJSON(value ax.Value) {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil { panic(err) }
	fmt.Println(string(data))
}

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	client := openAIClient()
	step := ax.NewAx("documentText:string -> summaryText:string", nil)
	program := ax.NewFlow(map[string]ax.Value{"id": "examples.sequentialFlow", "signature": "documentText:string -> summary:string"}).
		ExecuteFields("step", step, map[string]ax.Value{"documentText": "documentText"}).
		Returns(map[string]ax.Value{"summary": "stepResult.summaryText"})
	output, err := program.Forward(ctx, client, map[string]ax.Value{"documentText": "Ax gives developers signatures, provider clients, agents, flows, tracing, and optimization."}, nil)
	if err != nil { panic(err) }
	for _, key := range []string{"summary"} {
		switch fmt.Sprint(output.(map[string]ax.Value)[key]) {
		case "", "<nil>", "[]":
			panic(fmt.Sprintf("flow output field %s is empty: %v", key, output))
		}
	}
	if program.GetLastRunReport().(map[string]ax.Value)["status"] != "completed" {
		panic("expected a completed flow report")
	}
	printJSON(output)
}
