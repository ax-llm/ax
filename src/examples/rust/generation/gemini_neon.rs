// ax-example:start
// title: Rust Gemini 4 Neon
// group: generation
// description: Try Gemini 4 Neon or set AX_GEMINI_MODEL to gemini-4-carbon to compare the same prompt.
// provider: google-gemini
// env: GOOGLE_API_KEY, GOOGLE_APIKEY
// level: beginner
// order: 52
// ax-example:end
use axllm::{ai, AxAIClient, AxError, AxResult};
use serde_json::json;
use std::env;

fn main() -> AxResult<()> {
    let api_key = env::var("GOOGLE_API_KEY")
        .or_else(|_| env::var("GOOGLE_APIKEY"))
        .map_err(|_| {
            AxError::runtime("Set GOOGLE_API_KEY or GOOGLE_APIKEY to run this example.")
        })?;
    let model = env::var("AX_GEMINI_MODEL")
        .ok()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "gemini-4-neon".to_string());
    let mut client = ai("google-gemini", json!({"api_key": api_key, "model": model}))?;
    let result = client.chat_with_options(json!({
        "chat_prompt": [{"role": "user", "content": "Why does batching improve throughput in model inference?"}],
        "model_config": {"max_tokens": 4096},
    }), json!({"thinking_token_budget": "low"}))?;
    println!(
        "{}",
        result["results"][0]["content"].as_str().unwrap_or_default()
    );
    Ok(())
}
