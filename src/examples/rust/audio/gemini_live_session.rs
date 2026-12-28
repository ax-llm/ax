// ax-example:start
// title: Rust Gemini Live Session
// group: audio
// description: Opens a Gemini Live 1 WebSocket, sends text, and reads the spoken transcript.
// provider: google-gemini
// env: GOOGLE_API_KEY, GEMINI_API_KEY
// level: advanced
// ax-example:end
use axllm::{ai, AxResult};
use serde_json::json;
use std::env;

fn main() -> AxResult<()> {
    let api_key = env::var("GOOGLE_API_KEY").or_else(|_| env::var("GEMINI_API_KEY"))
        .expect("Set GOOGLE_API_KEY or GEMINI_API_KEY");
    let mut client = ai("google-gemini", json!({"api_key": api_key, "model": "gemini-live-1"}))?;
    let session = client.open_realtime_session(json!({}), None)?;
    session.send_text("Say hello in one short sentence.")?;
    while let Some(event) = session.next_event()? {
        if event["type"] != "transcript" || event["source"] != "model" {
            continue;
        }
        if let Some(text) = event["text"].as_str() {
            print!("{text}");
        }
        if event["phase"] == "stop" {
            session.complete()?;
            println!();
            break;
        }
    }
    Ok(())
}
