// ax-example:start
// title: Save an AxFlow execution plan
// group: flows
// description: Compare two models on examples, check the winner on a separate example, and use the saved plan.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: intermediate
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

func main() {
	key := os.Getenv("OPENAI_API_KEY")
	if key == "" {
		key = os.Getenv("OPENAI_APIKEY")
	}
	if key == "" {
		panic("Set OPENAI_API_KEY or OPENAI_APIKEY to run this example.")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	client := ax.NewAI("openai", ax.Object("api_key", key, "model", "gpt-5.4-mini"))
	signature := `invoiceText:string -> currency:string "Return only the three-letter currency code"`
	program := ax.NewFlow(ax.Object("signature", signature)).
		ExecuteFields("readCurrency", ax.NewAx(signature, nil), ax.Object("invoiceText", "invoiceText")).
		ReturnsNode("readCurrency")
	bindings := ax.Object(
		"revision", "invoice-v1",
		"models", ax.Object("small", "gpt-5.4-nano"),
		"decisionModel", "gpt-5.4-mini",
		"verification", ax.Object(
			"checks", ax.Object("currencyMatches", "Does the answer match the currency in the invoice?"),
			"evidence", func(row ax.Value) ax.Value {
				evidence, err := json.Marshal(row)
				if err != nil {
					panic(err)
				}
				return string(evidence)
			},
			"onFailure", "reject",
		),
	)
	result, err := ax.OptimizeExecution(ctx, program, client, ax.Object(
		"bindings", bindings,
		"replaySafe", true,
		"examples", ax.Array(ax.Object("input", ax.Object("invoiceText", "Total: USD 12.00"), "expected", "USD")),
		"validationExamples", ax.Array(ax.Object("input", ax.Object("invoiceText", "Amount due: EUR 18.00"), "expected", "EUR")),
		"objective", "tokens",
		"constraints", ax.Object("minQuality", 1),
		"budget", ax.Object("maxEvaluations", 4),
		"metric", func(row ax.Value) ax.Value {
			observation := row.(map[string]ax.Value)
			if observation["output"].(map[string]ax.Value)["currency"] == observation["example"].(map[string]ax.Value)["expected"] {
				return 1
			}
			return 0
		},
	))
	if err != nil {
		panic(err)
	}
	search := result.(map[string]ax.Value)
	var options map[string]ax.Value
	if plan := search["plan"]; plan != nil {
		saved, err := json.Marshal(plan)
		if err != nil {
			panic(err)
		}
		var loaded ax.Value
		if err := json.Unmarshal(saved, &loaded); err != nil {
			panic(err)
		}
		options = ax.Object("executionPlan", loaded, "executionBindings", bindings)
	}
	answer, err := program.Forward(ctx, client, ax.Object("invoiceText", "Subtotal: GBP 23.00"), options)
	if err != nil {
		panic(err)
	}
	fmt.Println(search["status"], answer)
}
