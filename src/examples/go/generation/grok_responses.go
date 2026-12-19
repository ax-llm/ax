// ax-example:start
// title: Go Grok Responses
// group: generation
// description: Uses Grok 4.7 with automatic Responses routing and encrypted reasoning.
// provider: grok
// env: XAI_API_KEY
// level: beginner
// order: 62
// ax-example:end
package main

import (
	"context"
	"fmt"
	"os"

	ax "github.com/ax-llm/ax/packages/go"
)

func main() {
	apiKey := os.Getenv("XAI_API_KEY")
	if apiKey == "" {
		panic("Set XAI_API_KEY to run this example.")
	}
	client := ax.NewAI("grok", map[string]ax.Value{
		"api_key": apiKey,
		"model":   "grok-4.7",
	})
	response, err := client.Chat(context.Background(), map[string]ax.Value{
		"chat_prompt": ax.Array(ax.Object("role", "user", "content", "Explain how a rainbow forms.")),
	}, nil)
	if err != nil {
		panic(err)
	}
	fmt.Println(response)
}
