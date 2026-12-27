// ax-example:start
// title: Go Gemini Live Session
// group: audio
// description: Opens a Gemini Live 1 WebSocket, sends text, and reads the spoken transcript.
// provider: google-gemini
// env: GOOGLE_API_KEY, GEMINI_API_KEY
// level: advanced
// ax-example:end
package main

import (
	"context"
	"fmt"
	"time"

	ax "github.com/ax-llm/ax/packages/go"
)

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	client := ax.NewAI("google-gemini", ax.Object("model", "gemini-live-1")).(*ax.GoogleGeminiClient)
	session, err := client.OpenRealtimeSession(ctx, nil, nil)
	if err != nil {
		panic(err)
	}
	defer session.Close()
	if err := session.SendText("Say hello in one short sentence."); err != nil {
		panic(err)
	}
	for {
		value, err := session.NextEvent()
		if err != nil {
			panic(err)
		}
		if value == nil {
			return
		}
		event := value.(map[string]ax.Value)
		if event["type"] != "transcript" || event["source"] != "model" {
			continue
		}
		if text, ok := event["text"].(string); ok {
			fmt.Print(text)
		}
		if event["phase"] == "stop" {
			if _, err := session.Complete(); err != nil {
				panic(err)
			}
			fmt.Println()
			return
		}
	}
}
