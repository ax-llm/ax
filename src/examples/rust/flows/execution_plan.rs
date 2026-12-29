// ax-example:start
// title: Save an AxFlow execution plan
// group: flows
// description: Compare two models on examples, check the winner on a separate example, and use the saved plan.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: intermediate
// ax-example:end
use axllm::{ai, ax, flow, AxError, AxExecutionBindings, AxResult};
use serde_json::{json, Value};
use std::env;

fn main() -> AxResult<()> {
    let key = env::var("OPENAI_API_KEY")
        .or_else(|_| env::var("OPENAI_APIKEY"))
        .map_err(|_| AxError::runtime("Set OPENAI_API_KEY or OPENAI_APIKEY."))?;
    let mut client = ai("openai", json!({"api_key": key, "model": "gpt-5.4-mini"}))?;
    let signature =
        r#"invoiceText:string -> currency:string "Return only the three-letter currency code""#;
    let mut program = flow("invoice")
        .with_signature(signature)?
        .execute_fields(
            "readCurrency",
            ax(signature)?,
            &json!({"invoiceText": "invoiceText"}),
        )?
        .returns_node("readCurrency")?;
    let bindings = json!({
        "revision": "invoice-v1",
        "models": {"small": "gpt-5.4-nano"},
        "decisionModel": "gpt-5.4-mini",
        "verification": {
            "checks": {"currencyMatches": "Does the answer match the currency in the invoice?"},
            "onFailure": "reject"
        }
    });
    let callbacks = || AxExecutionBindings {
        verification_evidence: Some(Box::new(|row| json!(row.to_string()))),
        ..Default::default()
        ..Default::default()
    };
    let search = program.optimize_execution_with_callbacks(
        &mut client,
        &json!({
            "bindings": bindings,
            "replaySafe": true,
            "examples": [{"input": {"invoiceText": "Total: USD 12.00"}, "expected": "USD"}],
            "validationExamples": [{"input": {"invoiceText": "Amount due: EUR 18.00"}, "expected": "EUR"}],
            "objective": "tokens",
            "constraints": {"minQuality": 1},
            "budget": {"maxEvaluations": 4}
        }),
        |row| json!(i32::from(row["output"]["currency"] == row["example"]["expected"])),
        None,
        callbacks(),
    )?;
    let input = json!({"invoiceText": "Subtotal: GBP 23.00"});
    let answer = if let Some(plan) = search.get("plan") {
        let loaded: Value = serde_json::from_str(&plan.to_string())
            .map_err(|error| AxError::runtime(error.to_string()))?;
        let options = json!({"executionPlan": loaded, "executionBindings": bindings});
        program.forward_with_execution_callbacks(&mut client, input, options, callbacks())?
    } else {
        program.forward(&mut client, input)?
    };
    println!("{}", json!({"search": search["status"], "answer": answer}));
    Ok(())
}
