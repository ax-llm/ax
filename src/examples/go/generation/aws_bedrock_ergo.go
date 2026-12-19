// ax-example:start
// title: Go Amazon Ergo via Bedrock HTTP
// group: generation
// description: Uses Amazon Ergo through the Bedrock Responses profile with a bearer token.
// provider: amazon-bedrock-responses
// env: AWS_BEARER_TOKEN_BEDROCK
// level: beginner
// order: 61
// ax-example:end
package main

import (
	"context"
	"fmt"
	"os"

	ax "github.com/ax-llm/ax/packages/go"
)

func main() {
	apiKey := os.Getenv("AWS_BEARER_TOKEN_BEDROCK")
	if apiKey == "" {
		panic("Set AWS_BEARER_TOKEN_BEDROCK to run this example.")
	}
	region := os.Getenv("AWS_REGION")
	if region == "" {
		region = "us-west-2"
	}
	client := ax.NewAI("amazon-bedrock-responses", map[string]ax.Value{
		"api_key":      apiKey,
		"model":        "global.amazon.ergo-1.0",
		"base_url":     "https://bedrock-runtime." + region + ".amazonaws.com/openai/v1",
		"model_config": ax.Object("max_tokens", 8192),
	})
	response, err := client.Chat(context.Background(), map[string]ax.Value{
		"chat_prompt": ax.Array(ax.Object("role", "user", "content", "Explain how a rainbow forms.")),
	}, nil)
	if err != nil {
		panic(err)
	}
	fmt.Println(response)
}
