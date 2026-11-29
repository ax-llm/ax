// ax-example:start
// title: Rust Multimodal Tool Result
// group: generation
// description: Returns a PNG from a plain Ax tool and asks Gemini to describe its color.
// provider: google-gemini
// env: GOOGLE_API_KEY, GOOGLE_APIKEY
// level: intermediate
// ax-example:end
use axllm::{ai, ax, tool, AxResult};
use serde_json::json;
use std::env;

fn main() -> AxResult<()> {
    let key = env::var("GOOGLE_API_KEY")
        .or_else(|_| env::var("GOOGLE_APIKEY"))
        .expect("Set GOOGLE_API_KEY or GOOGLE_APIKEY.");
    let mut client = ai(
        "google-gemini",
        json!({"api_key": key, "model": "gemini-4-hydrogen"}),
    )?;
    let photo = tool("getPhoto")
        .description("Return a sample PNG for visual inspection")
        .handler(|_| {
            let image = "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGN4bmhCU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULALAZMEy50MtOAAAAAElFTkSuQmCC";
            Ok(json!([{"type": "image", "mimeType": "image/png", "image": image}]))
        });
    let mut program = ax("question -> answer")?.with_tool(photo);
    let result = program.forward(
        &mut client,
        json!({"question": "Call getPhoto and describe the dominant color."}),
    )?;
    println!("{}", result["answer"].as_str().unwrap_or_default());
    Ok(())
}
