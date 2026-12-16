// ax-example:start
// title: Go Gemini 4 Neon
// group: generation
// description: Try Gemini 4 Neon or set AX_GEMINI_MODEL to gemini-4-carbon to compare the same prompt.
// provider: google-gemini
// env: GOOGLE_API_KEY, GOOGLE_APIKEY
// level: beginner
// order: 52
// ax-example:end
package main

import (
	"context"
	"fmt"
	"os"

	ax "github.com/ax-llm/ax/packages/go"
)

func main() {
	apiKey := os.Getenv("GOOGLE_API_KEY")
	if apiKey == "" {
		apiKey = os.Getenv("GOOGLE_APIKEY")
	}
	if apiKey == "" {
		panic("Set GOOGLE_API_KEY or GOOGLE_APIKEY to run this example.")
	}
	model := os.Getenv("AX_GEMINI_MODEL")
	if model == "" {
		model = "gemini-4-neon"
	}
	client := ax.NewAI("google-gemini", map[string]ax.Value{
		"api_key": apiKey, "model": model,
	})
	result, err := client.Chat(context.Background(), map[string]ax.Value{
		"chat_prompt":  ax.Array(ax.Object("role", "user", "content", "Why does batching improve throughput in model inference?")),
		"model_config": ax.Object("max_tokens", 4096),
	}, map[string]ax.Value{"thinking_token_budget": "low"})
	if err != nil {
		panic(err)
	}
	results := result.(map[string]ax.Value)["results"].(*ax.AxArray).Items
	fmt.Println(results[0].(map[string]ax.Value)["content"])
}
