// ax-example:start
// title: Rust Amazon Ergo via Bedrock HTTP
// group: generation
// description: Uses Amazon Ergo through the Bedrock Responses profile with a bearer token.
// provider: amazon-bedrock-responses
// env: AWS_BEARER_TOKEN_BEDROCK
// level: beginner
// order: 61
// ax-example:end
use axllm::{ai, AxAIClient, AxResult};
use serde_json::json;
use std::env;

fn main() -> AxResult<()> {
    let key = env::var("AWS_BEARER_TOKEN_BEDROCK").map_err(|_| {
        axllm::AxError::runtime("Set AWS_BEARER_TOKEN_BEDROCK to run this example.")
    })?;
    let region = env::var("AWS_REGION").unwrap_or_else(|_| "us-west-2".to_string());
    let mut client = ai(
        "amazon-bedrock-responses",
        json!({
            "api_key": key,
            "model": "global.amazon.ergo-1.0",
            "base_url": format!("https://bedrock-runtime.{region}.amazonaws.com/openai/v1"),
            "model_config": {"max_tokens": 8192}
        }),
    )?;
    let response = client.chat(json!({
        "chat_prompt": [{"role": "user", "content": "Explain how a rainbow forms."}]
    }))?;
    println!("{}", serde_json::to_string_pretty(&response)?);
    Ok(())
}
