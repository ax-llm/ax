// ax-example:start
// title: Go Multimodal Tool Result
// group: generation
// description: Returns a PNG from a plain Ax tool and asks Gemini to describe its color.
// provider: google-gemini
// env: GOOGLE_API_KEY, GOOGLE_APIKEY
// level: intermediate
// ax-example:end
package main

import (
	"context"
	"fmt"
	"os"

	ax "github.com/ax-llm/ax/packages/go"
)

func main() {
	key := os.Getenv("GOOGLE_API_KEY")
	if key == "" {
		key = os.Getenv("GOOGLE_APIKEY")
	}
	if key == "" {
		panic("Set GOOGLE_API_KEY or GOOGLE_APIKEY.")
	}
	const image = "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGN4bmhCU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULALAZMEy50MtOAAAAAElFTkSuQmCC"
	client := ax.NewAI("google-gemini", ax.Object("api_key", key, "model", "gemini-4-hydrogen"))
	photo := ax.Fn("getPhoto").WithHandler(func(_ map[string]ax.Value) (ax.Value, error) {
		return ax.Array(ax.Object("type", "image", "mimeType", "image/png", "image", image)), nil
	})
	photo.Description = "Return a sample PNG for visual inspection"
	program := ax.NewAx("question -> answer", nil)
	program.Functions = []ax.Tool{photo}
	result, err := program.Forward(context.Background(), client,
		ax.Object("question", "Call getPhoto and describe the dominant color."), nil)
	if err != nil {
		panic(err)
	}
	fmt.Println(result.(map[string]ax.Value)["answer"])
}
