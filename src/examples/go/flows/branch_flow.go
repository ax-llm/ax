// ax-example:start
// title: Go Branching Flow
// group: flows
// description: Binds the classifier’s route to the reply step and validates the public result.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: intermediate
// order: 20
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
	if apiKey == "" {
		apiKey = os.Getenv("OPENAI_APIKEY")
	}
	if apiKey == "" {
		panic("Set OPENAI_API_KEY or OPENAI_APIKEY to run this example.")
	}
	model := os.Getenv("AX_OPENAI_MODEL")
	if model == "" {
		model = "gpt-6-sol"
	}
	return ax.NewAI("openai", map[string]ax.Value{"api_key": apiKey, "model": model, "model_config": ax.Object("temperature", 0)})
}

func printJSON(value ax.Value) {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		panic(err)
	}
	fmt.Println(string(data))
}

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	client := openAIClient()
	classifier := ax.NewAx("request:string -> route:class \"support, sales, engineering\"", nil)
	responder := ax.NewAx("request:string, route:string -> response:string", nil)
	program := ax.NewFlow(ax.Object(
		"id", "examples.branchFlow",
		"signature", "request:string -> route:string, response:string",
		"decisionModel", "gpt-6-luna",
	)).
		ExecuteFields("classifier", classifier, ax.Object("request", "request")).
		ExecuteFields("responder", responder, ax.Object("request", "request", "route", "classifierResult.route")).
		Returns(map[string]ax.Value{"route": "classifierResult.route", "response": "responderResult.response"})
	output, err := program.Forward(ctx, client, map[string]ax.Value{"request": "A customer says checkout is down for their enterprise account."}, nil)
	if err != nil {
		panic(err)
	}
	for _, key := range []string{"route", "response"} {
		switch fmt.Sprint(output.(map[string]ax.Value)[key]) {
		case "", "<nil>", "[]":
			panic(fmt.Sprintf("flow output field %s is empty: %v", key, output))
		}
	}
	printJSON(output)
}
