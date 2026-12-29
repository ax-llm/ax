// ax-example:start
// title: Save an AxFlow execution plan
// group: flows
// description: Compare two models on examples, check the winner on a separate example, and use the saved plan.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: intermediate
// ax-example:end
#include "axllm/axllm.hpp"
#include <cstdlib>
#include <iostream>

int main() {
  using namespace axllm;
  const char* key = std::getenv("OPENAI_API_KEY");
  if (key == nullptr || *key == '\0') key = std::getenv("OPENAI_APIKEY");
  if (key == nullptr || *key == '\0') throw std::runtime_error("Set OPENAI_API_KEY or OPENAI_APIKEY.");
  auto client = ai("openai", object({{"api_key", key}, {"model", "gpt-5.4-mini"}}));
  const std::string signature = R"(invoiceText:string -> currency:string "Return only the three-letter currency code")";
  AxGen read = ax(signature);
  AxFlow program = flow(object({{"signature", signature}}));
  program.execute_fields("readCurrency", read, object({{"invoiceText", "invoiceText"}})).returns_node("readCurrency");
  Value bindings = object({
      {"revision", "invoice-v1"},
      {"models", object({{"small", "gpt-5.4-nano"}})},
      {"decisionModel", "gpt-5.4-mini"},
      {"verification", object({
          {"checks", object({{"currencyMatches", "Does the answer match the currency in the invoice?"}})},
          {"evidence", flow_callback([](Value row) { return stringify(row); })},
          {"onFailure", "reject"},
      })},
  });
  Value metric = flow_callback([](Value row) {
    auto expected = Core::get(Core::get(row, "example"), "expected");
    auto actual = Core::get(Core::get(row, "output"), "currency");
    return stringify(expected) == stringify(actual) ? 1 : 0;
  });
  Value search = optimize_execution(program, *client, object({
      {"bindings", bindings},
      {"replaySafe", true},
      {"examples", Value(Array{object({{"input", object({{"invoiceText", "Total: USD 12.00"}})}, {"expected", "USD"}})})},
      {"validationExamples", Value(Array{object({{"input", object({{"invoiceText", "Amount due: EUR 18.00"}})}, {"expected", "EUR"}})})},
      {"metric", metric},
      {"objective", "tokens"},
      {"constraints", object({{"minQuality", 1}})},
      {"budget", object({{"maxEvaluations", 4}})},
  }));
  Value options = Value::object();
  Value plan = Core::get(search, "plan");
  if (!plan.is_null()) {
    std::string saved = stringify(plan);
    options = object({{"executionPlan", parse_json(saved)}, {"executionBindings", bindings}});
  }
  Value answer = program.forward(*client, object({{"invoiceText", "Subtotal: GBP 23.00"}}), options);
  std::cout << stringify(object({{"search", Core::get(search, "status")}, {"answer", answer}})) << "\n";
}
