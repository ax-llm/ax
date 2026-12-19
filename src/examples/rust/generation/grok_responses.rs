// ax-example:start
// title: Rust Grok Responses
// group: generation
// description: Uses Grok 4.7 with automatic Responses routing and encrypted reasoning.
// provider: grok
// env: XAI_API_KEY
// level: beginner
// order: 62
// ax-example:end
use axllm::{ai, AxAIClient, AxResult};
use serde_json::json;
use std::env;

fn main() -> AxResult<()> {
    let key = env::var("XAI_API_KEY")
        .map_err(|_| axllm::AxError::runtime("Set XAI_API_KEY to run this example."))?;
    let mut client = ai(
        "grok",
        json!({
            "api_key": key,
            "model": "grok-4.7"
        }),
    )?;
    let response = client.chat(json!({
        "chat_prompt": [{"role": "user", "content": "Explain how a rainbow forms."}]
    }))?;
    println!("{}", serde_json::to_string_pretty(&response)?);
    Ok(())
}
