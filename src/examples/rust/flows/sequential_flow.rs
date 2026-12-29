// ax-example:start
// title: Rust Sequential Flow
// group: flows
// description: Uses a public flow signature, explicit field bindings, and a run report.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: beginner
// order: 10
// story: 30
// ax-example:end
use axllm::{ax, flow, AxResult, OpenAICompatibleClient};
use serde_json::json;
use std::env;


fn openai_client() -> AxResult<OpenAICompatibleClient> {
    let api_key = env::var("OPENAI_API_KEY").or_else(|_| env::var("OPENAI_APIKEY")).map_err(|_| axllm::AxError::runtime("Set OPENAI_API_KEY or OPENAI_APIKEY to run this example."))?;
    let model = env::var("AX_OPENAI_MODEL").unwrap_or_else(|_| "gpt-5.4-mini".to_string());
    axllm::ai("openai", json!({"api_key": api_key, "model": model, "model_config": {"temperature": 0}}))
}

fn main() -> AxResult<()> {
    let mut client = openai_client()?;
    let step = ax("documentText:string -> summaryText:string")?;
    let mut program = flow("examples.sequentialFlow")
        .with_signature("documentText:string -> summary:string")?
        .execute_fields("step", step, &json!({"documentText": "documentText"}))?
        .returns(json!({"summary": "stepResult.summaryText"}));
    let output = program.forward(&mut client, json!({"documentText": "Ax gives developers signatures, provider clients, agents, flows, tracing, and optimization."}))?;
    for key in ["summary"] {
        let value = &output[key];
        assert!(!value.is_null() && value != "" && *value != json!([]), "flow output field {key} is empty: {output}");
    }
    assert_eq!(program.get_last_run_report()["status"], "completed");
    println!("{}", serde_json::to_string_pretty(&output)?);
    Ok(())
}
