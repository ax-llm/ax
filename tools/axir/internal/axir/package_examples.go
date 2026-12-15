package axir

const pyModelCatalogExample = `from axllm import get_supported_ai_models


catalog = get_supported_ai_models()
providers = {entry["name"]: entry for entry in catalog}
azure = providers["azure-openai"]
openrouter = providers["openrouter"]

assert azure["isDynamic"] is True and azure["models"] == []
assert "high" in azure["capabilities"]["thinkingLevels"]
assert "priority" in azure["capabilities"]["serviceTiers"]
assert openrouter["isDynamic"] is True and "flex" in openrouter["capabilities"]["serviceTiers"]
assert all(entry["name"] in {item["name"] for item in get_supported_ai_models("text")} for entry in (azure, openrouter))

print("python-model-catalog-ok")
`

const javaModelCatalogExample = `import dev.axllm.ax.Ax;
import java.util.*;

public final class ModelCatalogExample {
  private static Map<?, ?> provider(List<Object> catalog, String name) {
    return catalog.stream()
      .map(entry -> (Map<?, ?>) entry)
      .filter(entry -> name.equals(entry.get("name")))
      .findFirst()
      .orElseThrow();
  }

  public static void main(String[] args) {
    List<Object> catalog = Ax.getSupportedAIModels();
    Map<?, ?> azure = provider(catalog, "azure-openai");
    Map<?, ?> openrouter = provider(catalog, "openrouter");
    Map<?, ?> azureCapabilities = (Map<?, ?>) azure.get("capabilities");
    Map<?, ?> openrouterCapabilities = (Map<?, ?>) openrouter.get("capabilities");

    if (!Boolean.TRUE.equals(azure.get("isDynamic")) || !((List<?>) azure.get("models")).isEmpty()) throw new AssertionError();
    if (!((List<?>) azureCapabilities.get("thinkingLevels")).contains("high")) throw new AssertionError();
    if (!((List<?>) azureCapabilities.get("serviceTiers")).contains("priority")) throw new AssertionError();
    if (!((List<?>) openrouterCapabilities.get("serviceTiers")).contains("flex")) throw new AssertionError();
    provider(Ax.getSupportedAIModels("text"), "azure-openai");

    System.out.println("java-model-catalog-ok");
  }
}
`

const cppModelCatalogExample = `#include "axllm/axllm.hpp"
#include <iostream>
#include <stdexcept>
#include <string>

axllm::Value provider(const axllm::Value& catalog, const std::string& name) {
  for (const auto& entry : axllm::Core::iter(catalog)) {
    if (axllm::display(axllm::Core::get(entry, "name")) == name) return entry;
  }
  throw std::runtime_error("missing provider " + name);
}

int main() {
  const auto catalog = axllm::get_supported_ai_models();
  const auto azure = provider(catalog, "azure-openai");
  const auto openrouter = provider(catalog, "openrouter");
  const auto azure_capabilities = axllm::Core::get(azure, "capabilities");
  const auto openrouter_capabilities = axllm::Core::get(openrouter, "capabilities");

  if (!axllm::equal(axllm::Core::get(azure, "isDynamic"), true)) return 2;
  if (!axllm::Core::iter(axllm::Core::get(azure, "models")).empty()) return 3;
  if (axllm::Core::iter(axllm::Core::get(azure_capabilities, "thinkingLevels")).empty()) return 4;
  if (axllm::Core::iter(axllm::Core::get(openrouter_capabilities, "serviceTiers")).size() != 3) return 5;
  provider(axllm::get_supported_ai_models(axllm::object({{"type", "text"}})), "azure-openai");

  std::cout << "cpp-model-catalog-ok\n";
}
`

const goModelCatalogExample = `package main

import (
  "fmt"
  ax "github.com/ax-llm/ax/packages/go"
)

func values(value ax.Value) []ax.Value {
  switch items := value.(type) {
  case []ax.Value:
    return items
  case *ax.AxArray:
    return items.Items
  default:
    panic(fmt.Sprintf("expected catalog array, got %T", value))
  }
}

func provider(catalog ax.Value, name string) map[string]ax.Value {
  for _, item := range values(catalog) {
    entry := item.(map[string]ax.Value)
    if entry["name"] == name {
      return entry
    }
  }
  panic("missing provider " + name)
}

func contains(items ax.Value, expected string) bool {
  for _, item := range values(items) {
    if item == expected {
      return true
    }
  }
  return false
}

func main() {
  catalog := ax.GetSupportedAIModels(map[string]ax.Value{})
  azure := provider(catalog, "azure-openai")
  openrouter := provider(catalog, "openrouter")
  azureCapabilities := azure["capabilities"].(map[string]ax.Value)
  openrouterCapabilities := openrouter["capabilities"].(map[string]ax.Value)

  if azure["isDynamic"] != true || len(values(azure["models"])) != 0 { panic("unexpected Azure profile") }
  if !contains(azureCapabilities["thinkingLevels"], "high") { panic("missing Azure thinking levels") }
  if !contains(azureCapabilities["serviceTiers"], "priority") { panic("missing Azure service tier") }
  if !contains(openrouterCapabilities["serviceTiers"], "flex") { panic("missing OpenRouter service tier") }
  provider(ax.GetSupportedAIModels(map[string]ax.Value{"type": "text"}), "azure-openai")

  fmt.Println("go-model-catalog-ok")
}
`

const rustModelCatalogExample = `use axllm::{
    get_supported_ai_models, get_supported_ai_models_with_options, AxResult,
};
use serde_json::{json, Value};

fn provider<'a>(catalog: &'a [Value], name: &str) -> &'a Value {
    catalog
        .iter()
        .find(|entry| entry["name"] == name)
        .unwrap_or_else(|| panic!("missing provider {name}"))
}

fn main() -> AxResult<()> {
    let catalog = get_supported_ai_models()?;
    let azure = provider(&catalog, "azure-openai");
    let openrouter = provider(&catalog, "openrouter");

    assert_eq!(azure["isDynamic"], true);
    assert_eq!(azure["models"], json!([]));
    assert!(azure["capabilities"]["thinkingLevels"]
        .as_array()
        .is_some_and(|levels| levels.iter().any(|level| level == "high")));
    assert!(azure["capabilities"]["serviceTiers"]
        .as_array()
        .is_some_and(|tiers| tiers.iter().any(|tier| tier == "priority")));
    assert!(openrouter["capabilities"]["serviceTiers"]
        .as_array()
        .is_some_and(|tiers| tiers.iter().any(|tier| tier == "flex")));

    let text = get_supported_ai_models_with_options(json!({"type": "text"}))?;
    provider(&text, "azure-openai");
    println!("rust-model-catalog-ok");
    Ok(())
}
`

const pyContextCacheRecoveryExample = `import json
import os
import time

from axllm import GoogleGeminiClient


def chat_response(text):
    return {"status": 200, "json": {"candidates": [{"content": {"parts": [{"text": text}]}, "finishReason": "STOP"}]}}


class ScriptedTransport:
    def __init__(self, responses):
        self.responses = list(responses)
        self.requests = []

    def __call__(self, request):
        self.requests.append(request)
        return self.responses.pop(0)


def client(transport):
    return GoogleGeminiClient(model="gemini-3.8-flash", api_key="gemini-key", transport=transport, retry={"maxRetries": 1, "initialDelayMs": 1, "maxDelayMs": 1}, contextCache={"minTokens": 0, "ttlSeconds": 3600, "refreshWindowSeconds": 300})


request = {"chat_prompt": [{"role": "system", "content": "stable context"}, {"role": "user", "content": "answer briefly"}]}
future = lambda seconds: int(time.time() * 1000) + seconds * 1000

recovery = ScriptedTransport([
    {"status": 200, "json": {"name": "cachedContents/cache-1", "expireTime": future(3600)}},
    {"status": 400, "json": {"error": {"message": "cachedContent is invalid"}}},
    chat_response("uncached recovery"),
])
assert client(recovery).chat(request)["results"][0]["content"] == "uncached recovery"
assert [item["method"] for item in recovery.requests] == ["POST", "POST", "POST"]
assert "cachedContent" in recovery.requests[1]["json"] and "cachedContent" not in recovery.requests[2]["json"]

# The old caches expire in two minutes: inside the 300-second refresh window,
# so the second chat refreshes them, and far enough out that a slow first chat
# cannot let them expire first.
refresh = ScriptedTransport([
    {"status": 200, "json": {"name": "cachedContents/old", "expireTime": future(120)}}, chat_response("old"),
    {"status": 500, "json": {"error": {"message": "refresh failed"}}},
    {"status": 500, "json": {"error": {"message": "refresh failed"}}},
    {"status": 200, "json": {"name": "cachedContents/new", "expireTime": future(3600)}}, chat_response("recreated"),
])
refresh_client = client(refresh)
refresh_client.chat(request)
assert refresh_client.chat(request)["results"][0]["content"] == "recreated"
assert [item["method"] for item in refresh.requests] == ["POST", "POST", "PATCH", "PATCH", "POST", "POST"]

fallback = ScriptedTransport([
    {"status": 200, "json": {"name": "cachedContents/old", "expireTime": future(120)}}, chat_response("old"),
    {"status": 500, "json": {"error": {"message": "refresh failed"}}},
    {"status": 500, "json": {"error": {"message": "refresh failed"}}},
    {"status": 500, "json": {"error": {"message": "recreate failed"}}},
    {"status": 500, "json": {"error": {"message": "recreate failed"}}}, chat_response("uncached fallback"),
])
fallback_client = client(fallback)
fallback_client.chat(request)
assert fallback_client.chat(request)["results"][0]["content"] == "uncached fallback"
assert [item["method"] for item in fallback.requests] == ["POST", "POST", "PATCH", "PATCH", "POST", "POST", "POST"]

if os.getenv("AX_CONTEXT_CACHE_LIVE") == "1":
    key = os.getenv("GOOGLE_APIKEY") or os.getenv("GOOGLE_API_KEY")
    if not key:
        raise SystemExit("Set GOOGLE_APIKEY to run the live Gemini cache exercise")
    entries = {}
    registry = {"get": lambda namespace, cache_key: entries.get((namespace, cache_key)), "set": lambda namespace, cache_key, entry: entries.__setitem__((namespace, cache_key), entry)}
    live = GoogleGeminiClient(model=os.getenv("AX_GEMINI_MODEL", "gemini-3.8-flash"), api_key=key, contextCache={"minTokens": 0, "ttlSeconds": 60, "refreshWindowSeconds": 120, "namespace": "live-example", "registry": registry})
    live_request = {"chat_prompt": [{"role": "system", "content": "This is stable reference context. " * 4000}, {"role": "user", "content": "Reply with the word ready."}]}
    live.chat(live_request)
    first_expiry = next(iter(entries.values()))["expiresAt"]
    live.chat(live_request)
    second_expiry = next(iter(entries.values()))["expiresAt"]
    assert second_expiry >= first_expiry
    print(json.dumps({"live": True, "createdExpiry": first_expiry, "refreshedExpiry": second_expiry}))
else:
    print("python-context-cache-recovery-ok")
`

const goContextCacheRecoveryExample = `package main

import (
  "context"
  "fmt"
  "time"
  ax "github.com/ax-llm/ax/packages/go"
)

func success(text string) ax.Value { return ax.Object("status", 200.0, "json", ax.Object("candidates", ax.Array(ax.Object("content", ax.Object("parts", ax.Array(ax.Object("text", text)))), "finishReason", "STOP"))) }
func cache(name string, seconds int64) ax.Value { return ax.Object("status", 200.0, "json", ax.Object("name", name, "expireTime", float64(time.Now().Add(time.Duration(seconds)*time.Second).UnixMilli()))) }
func failure(status float64, message string) ax.Value { return ax.Object("status", status, "json", ax.Object("error", ax.Object("message", message))) }
func service(transport *ax.ScriptedTransport) *ax.GoogleGeminiClient { return ax.NewGoogleGeminiClient(map[string]ax.Value{"model":"gemini-3.8-flash", "api_key":"gemini-key", "transport":transport, "retry":ax.Object("maxRetries",1,"initialDelayMs",1,"maxDelayMs",1), "contextCache":ax.Object("minTokens",0.0,"ttlSeconds",3600.0,"refreshWindowSeconds",300.0)}) }
func methods(requests []ax.Value) []string { out:=[]string{}; for _,request:=range requests { out=append(out, request.(map[string]ax.Value)["method"].(string)) }; return out }
func same(actual []string, expected ...string) bool { if len(actual)!=len(expected){return false}; for i:=range actual{if actual[i]!=expected[i]{return false}}; return true }

func main() {
  request:=map[string]ax.Value{"chat_prompt":ax.Array(ax.Object("role","system","content","stable context"),ax.Object("role","user","content","answer briefly"))}
  recovery:=ax.NewScriptedTransport([]ax.Value{cache("cachedContents/cache-1",3600),failure(400,"cachedContent is invalid"),success("uncached recovery")})
  out,err:=service(recovery).Chat(context.Background(),request,nil); if err!=nil||out==nil||!same(methods(recovery.Requests),"POST","POST","POST"){panic(fmt.Sprint(out,err,recovery.Requests))}
  // The old caches expire in two minutes: inside the 300-second refresh window,
  // so the second chat refreshes them, and far enough out that a slow first
  // chat cannot let them expire first.
  refresh:=ax.NewScriptedTransport([]ax.Value{cache("cachedContents/old",120),success("old"),failure(500,"refresh failed"),failure(500,"refresh failed"),cache("cachedContents/new",3600),success("recreated")})
  refreshClient:=service(refresh); if _,err=refreshClient.Chat(context.Background(),request,nil);err!=nil{panic(err)}; if _,err=refreshClient.Chat(context.Background(),request,nil);err!=nil||!same(methods(refresh.Requests),"POST","POST","PATCH","PATCH","POST","POST"){panic(fmt.Sprint(err,refresh.Requests))}
  fallback:=ax.NewScriptedTransport([]ax.Value{cache("cachedContents/old",120),success("old"),failure(500,"refresh failed"),failure(500,"refresh failed"),failure(500,"recreate failed"),failure(500,"recreate failed"),success("uncached fallback")})
  fallbackClient:=service(fallback); if _,err=fallbackClient.Chat(context.Background(),request,nil);err!=nil{panic(err)}; if _,err=fallbackClient.Chat(context.Background(),request,nil);err!=nil||!same(methods(fallback.Requests),"POST","POST","PATCH","PATCH","POST","POST","POST"){panic(fmt.Sprint(err,fallback.Requests))}
  fmt.Println("go-context-cache-recovery-ok")
}
`

const goVertexGeminiExample = `package main

import (
  "context"
  "encoding/json"
  "fmt"
  "os"
  "time"

  ax "github.com/ax-llm/ax/packages/go"
)

func required(name string) string {
  value := os.Getenv(name)
  if value == "" {
    fmt.Fprintf(os.Stderr, "Set %s to run this Vertex provider API example.\n", name)
    os.Exit(2)
  }
  return value
}

func vertexCredentials() ax.AxCredentialProvider {
  return ax.AxCredentialProviderFunc(func(_ context.Context, _ ax.AxCredentialRequest) (map[string]string, error) {
    token := os.Getenv("GOOGLE_VERTEX_ACCESS_TOKEN")
    if token == "" { return nil, fmt.Errorf("set GOOGLE_VERTEX_ACCESS_TOKEN to run this Vertex provider API example") }
    return map[string]string{"Authorization": "Bearer " + token}, nil
  })
}

func main() {
  model := os.Getenv("AX_VERTEX_MODEL")
  if model == "" { model = "google/gemini-3.5-flash" }
  client := ax.NewAI("vertex-ai", map[string]ax.Value{
    "api_url": required("VERTEX_AI_API_URL"),
    "credential_provider": vertexCredentials(),
    "model": model,
  })
  ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
  defer cancel()
  output, err := client.Chat(ctx, map[string]ax.Value{
    "chat_prompt": ax.Array(ax.Object("role", "user", "content", "Reply with the word ready.")),
  }, nil)
  if err != nil { panic(err) }
  data, err := json.MarshalIndent(output, "", "  ")
  if err != nil { panic(err) }
  fmt.Println(string(data))
}
`

const goVertexGemmaMaaSNoKeyExample = `package main

import (
  "context"
  "fmt"

  ax "github.com/ax-llm/ax/packages/go"
)

func values(value ax.Value) []ax.Value {
  switch typed := value.(type) {
  case []ax.Value:
    return typed
  case *ax.AxArray:
    return typed.Items
  default:
    return nil
  }
}

func main() {
  transport := ax.NewScriptedTransport([]ax.Value{ax.Object(
    "status", 200.0,
    "json", ax.Object(
      "id", "vertex-gemma",
      "model", "google/gemma-4-26b-a4b-it-maas",
      "choices", ax.Array(ax.Object(
        "index", 0.0,
        "finish_reason", "stop",
        "message", ax.Object(
          "role", "assistant",
          "content", "{\"answer\":\"ok\"}",
          "reasoning_content", "Fresh reasoning.",
        ),
      )),
    ),
  )})
  credentials := ax.AxCredentialProviderFunc(
    func(_ context.Context, request ax.AxCredentialRequest) (map[string]string, error) {
      if request.Profile != "vertex-ai" || request.Operation != "chat" {
        return nil, fmt.Errorf("unexpected credential request: %#v", request)
      }
      return map[string]string{"Authorization": "Bearer fresh-token"}, nil
    },
  )
  client := ax.NewAI("vertex-ai", map[string]ax.Value{
    "api_url": "https://vertex.test/v1",
    "model": "google/gemma-4-26b-a4b-it-maas",
    "credential_provider": credentials,
    "transport": transport,
  })
  output, err := client.Chat(context.Background(), map[string]ax.Value{
    "chat_prompt": ax.Array(
      ax.Object("role", "assistant", "content", "Previous answer.", "thought", "Previous reasoning."),
      ax.Object("role", "user", "content", "Return JSON."),
    ),
    "response_format": ax.Object("type", "json_object"),
  }, nil)
  if err != nil { panic(err) }

  request := transport.Requests[0].(map[string]ax.Value)
  body := request["json"].(map[string]ax.Value)
  thinking := body["chat_template_kwargs"].(map[string]ax.Value)
  messages := values(body["messages"])
  replay := messages[0].(map[string]ax.Value)
  headers := request["headers"].(map[string]ax.Value)
  results := values(output.(map[string]ax.Value)["results"])
  result := results[0].(map[string]ax.Value)
  if thinking["enable_thinking"] != true || replay["reasoning_content"] != "Previous reasoning." || headers["Authorization"] != "Bearer fresh-token" || result["thought"] != "Fresh reasoning." {
    panic(fmt.Sprintf("unexpected Vertex Gemma mapping: request=%#v output=%#v", request, output))
  }
  fmt.Println("go-vertex-gemma-maas-no-key-ok")
}
`

const javaContextCacheRecoveryExample = `import dev.axllm.ax.GoogleGeminiClient;
import dev.axllm.ax.OpenAICompatibleClient;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class ContextCacheRecoveryExample {
  static Object success(String text) { return Map.of("status",200,"json",Map.of("candidates",List.of(Map.of("content",Map.of("parts",List.of(Map.of("text",text))),"finishReason","STOP")))); }
  static Object cache(String name,long seconds) { return Map.of("status",200,"json",Map.of("name",name,"expireTime",System.currentTimeMillis()+seconds*1000)); }
  static Object failure(int status,String message) { return Map.of("status",status,"json",Map.of("error",Map.of("message",message))); }
  static final class Script implements OpenAICompatibleClient.Transport {
    final ArrayDeque<Object> responses; final List<Map<String,Object>> requests=new ArrayList<>();
    Script(Object... responses){this.responses=new ArrayDeque<>(List.of(responses));}
    public Object call(Map<String,Object> request){requests.add(new LinkedHashMap<>(request));return responses.removeFirst();}
    List<String> methods(){return requests.stream().map(value->String.valueOf(value.get("method"))).toList();}
  }
  static GoogleGeminiClient service(Script script){return new GoogleGeminiClient(Map.of("model","gemini-3.8-flash","api_key","gemini-key","transport",script,"retry",Map.of("maxRetries",1,"initialDelayMs",1,"maxDelayMs",1),"contextCache",Map.of("minTokens",0,"ttlSeconds",3600,"refreshWindowSeconds",300)));}
  public static void main(String[] args) throws Exception {
    Map<String,Object> request=Map.of("chat_prompt",List.of(Map.of("role","system","content","stable context"),Map.of("role","user","content","answer briefly")));
    Script recovery=new Script(cache("cachedContents/cache-1",3600),failure(400,"cachedContent is invalid"),success("uncached recovery")); service(recovery).chat(request); if(!recovery.methods().equals(List.of("POST","POST","POST")))throw new AssertionError(recovery.methods());
    // The old caches expire in two minutes: inside the 300-second refresh window,
    // so the second chat refreshes them, and far enough out that a slow first
    // chat cannot let them expire first.
    Script refresh=new Script(cache("cachedContents/old",120),success("old"),failure(500,"refresh failed"),failure(500,"refresh failed"),cache("cachedContents/new",3600),success("recreated")); GoogleGeminiClient refreshClient=service(refresh);refreshClient.chat(request);refreshClient.chat(request);if(!refresh.methods().equals(List.of("POST","POST","PATCH","PATCH","POST","POST")))throw new AssertionError(refresh.methods());
    Script fallback=new Script(cache("cachedContents/old",120),success("old"),failure(500,"refresh failed"),failure(500,"refresh failed"),failure(500,"recreate failed"),failure(500,"recreate failed"),success("uncached fallback"));GoogleGeminiClient fallbackClient=service(fallback);fallbackClient.chat(request);fallbackClient.chat(request);if(!fallback.methods().equals(List.of("POST","POST","PATCH","PATCH","POST","POST","POST")))throw new AssertionError(fallback.methods());
    System.out.println("java-context-cache-recovery-ok");
  }
}
`

const rustContextCacheRecoveryExample = `use axllm::{AxAIClient, AxError, AxResult, AxTransport, OpenAICompatibleClient};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::sync::{Arc,Mutex};
use std::time::{SystemTime,UNIX_EPOCH};

#[derive(Clone)] struct Script(Arc<Mutex<State>>); struct State{responses:VecDeque<Value>,requests:Vec<Value>}
impl Script{fn new(responses:Vec<Value>)->Self{Self(Arc::new(Mutex::new(State{responses:responses.into(),requests:vec![]})))}fn methods(&self)->Vec<String>{self.0.lock().unwrap().requests.iter().map(|value|value["method"].as_str().unwrap().to_string()).collect()}}
impl AxTransport for Script{fn send(&mut self,request:Value)->AxResult<Value>{let mut state=self.0.lock().unwrap();state.requests.push(request);state.responses.pop_front().ok_or_else(||AxError::runtime("script exhausted"))}}
fn now()->u64{SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis()as u64}
fn success(text:&str)->Value{json!({"status":200,"json":{"candidates":[{"content":{"parts":[{"text":text}]},"finishReason":"STOP"}]}})}
fn cache(name:&str,seconds:u64)->Value{json!({"status":200,"json":{"name":name,"expireTime":now()+seconds*1000}})}
fn failure(status:u16,message:&str)->Value{json!({"status":status,"json":{"error":{"message":message}}})}
fn service(script:Script)->OpenAICompatibleClient{OpenAICompatibleClient::new("gemini-key","gemini-3.8-flash").with_profile("google-gemini").with_options(json!({"retry":{"maxRetries":1,"initialDelayMs":1,"maxDelayMs":1},"contextCache":{"minTokens":0,"ttlSeconds":3600,"refreshWindowSeconds":300}})).with_transport(script)}
fn main()->AxResult<()>{
 let request=json!({"chat_prompt":[{"role":"system","content":"stable context"},{"role":"user","content":"answer briefly"}]});
 let recovery=Script::new(vec![cache("cachedContents/cache-1",3600),failure(400,"cachedContent is invalid"),success("uncached recovery")]);service(recovery.clone()).chat(request.clone())?;assert_eq!(recovery.methods(),vec!["POST","POST","POST"]);
 // The old caches expire in two minutes: inside the 300-second refresh window,
 // so the second chat refreshes them, and far enough out that a slow first
 // chat cannot let them expire first.
 let refresh=Script::new(vec![cache("cachedContents/old",120),success("old"),failure(500,"refresh failed"),failure(500,"refresh failed"),cache("cachedContents/new",3600),success("recreated")]);let mut refresh_client=service(refresh.clone());refresh_client.chat(request.clone())?;refresh_client.chat(request.clone())?;assert_eq!(refresh.methods(),vec!["POST","POST","PATCH","PATCH","POST","POST"]);
 let fallback=Script::new(vec![cache("cachedContents/old",120),success("old"),failure(500,"refresh failed"),failure(500,"refresh failed"),failure(500,"recreate failed"),failure(500,"recreate failed"),success("uncached fallback")]);let mut fallback_client=service(fallback.clone());fallback_client.chat(request.clone())?;fallback_client.chat(request)?;assert_eq!(fallback.methods(),vec!["POST","POST","PATCH","PATCH","POST","POST","POST"]);
 println!("rust-context-cache-recovery-ok");Ok(())
}
`

const rustVertexGeminiExample = `use axllm::{ai, AxAIClient, AxError, AxResult};
use serde_json::json;
use std::env;

fn required(name: &str) -> AxResult<String> {
    env::var(name).map_err(|_| AxError::runtime(format!("Set {name} to run this Vertex provider API example.")))
}

fn main() -> AxResult<()> {
    let model = env::var("AX_VERTEX_MODEL").unwrap_or_else(|_| "gemini-3.5-flash".to_string());
    let mut client = ai("google-gemini", json!({
        "api_key": required("GOOGLE_VERTEX_ACCESS_TOKEN")?,
        "project_id": required("GOOGLE_PROJECT_ID")?,
        "region": required("GOOGLE_REGION")?,
        "model": model,
    }))?;
    let output = client.chat(json!({
        "chat_prompt": [{"role": "user", "content": "Reply with the word ready."}]
    }))?;
    println!("{}", serde_json::to_string_pretty(&output)?);
    Ok(())
}
`

const cppContextCacheRecoveryExample = `#include "axllm/axllm.hpp"
#include <chrono>
#include <csignal>
#include <iostream>

struct Script : axllm::Transport {
  std::vector<axllm::Value> responses; std::vector<axllm::Value> requests; std::size_t index=0;
  explicit Script(std::vector<axllm::Value> values):responses(std::move(values)){}
  axllm::Value call(axllm::Value request) override {requests.push_back(request);return responses.at(index++);}
  std::vector<std::string> methods()const{std::vector<std::string> out;for(auto request:requests)out.push_back(axllm::display(axllm::Core::get(request,"method")));return out;}
};
double now_ms(){return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();}
axllm::Value success(std::string text){return axllm::object({{"status",200},{"json",axllm::object({{"candidates",axllm::array({axllm::object({{"content",axllm::object({{"parts",axllm::array({axllm::object({{"text",text}})})}})},{"finishReason","STOP"}})})}})}});}
axllm::Value cache(std::string name,int seconds){return axllm::object({{"status",200},{"json",axllm::object({{"name",name},{"expireTime",now_ms()+seconds*1000}})}});}
axllm::Value failure(int status,std::string message){return axllm::object({{"status",status},{"json",axllm::object({{"error",axllm::object({{"message",message}})}})}});}
axllm::GoogleGeminiClient service(Script* script){return axllm::GoogleGeminiClient(axllm::object({{"model","gemini-3.8-flash"},{"api_key","gemini-key"},{"retry",axllm::object({{"maxRetries",1},{"initialDelayMs",1},{"maxDelayMs",1}})},{"contextCache",axllm::object({{"minTokens",0},{"ttlSeconds",3600},{"refreshWindowSeconds",300}})}}),script);}
int main(){
 auto request=axllm::object({{"chat_prompt",axllm::array({axllm::object({{"role","system"},{"content","stable context"}}),axllm::object({{"role","user"},{"content","answer briefly"}})})}});
 Script recovery({cache("cachedContents/cache-1",3600),failure(400,"cachedContent is invalid"),success("uncached recovery")});auto recovery_client=service(&recovery);recovery_client.chat(request);if(recovery.methods()!=std::vector<std::string>({"POST","POST","POST"}))return 1;
 Script refresh({cache("cachedContents/old",120),success("old"),failure(500,"refresh failed"),failure(500,"refresh failed"),cache("cachedContents/new",3600),success("recreated")});auto refresh_client=service(&refresh);refresh_client.chat(request);refresh_client.chat(request);if(refresh.methods()!=std::vector<std::string>({"POST","POST","PATCH","PATCH","POST","POST"}))return 2;
 Script fallback({cache("cachedContents/old",120),success("old"),failure(500,"refresh failed"),failure(500,"refresh failed"),failure(500,"recreate failed"),failure(500,"recreate failed"),success("uncached fallback")});auto fallback_client=service(&fallback);fallback_client.chat(request);fallback_client.chat(request);if(fallback.methods()!=std::vector<std::string>({"POST","POST","PATCH","PATCH","POST","POST","POST"}))return 3;
 std::cout<<"cpp-context-cache-recovery-ok\n";
}
`

const pySignatureSchemaExample = `from axllm import s

sig = s("question:string -> answer:string")
schema = sig.to_json_schema("outputs")
assert "answer" in schema["properties"], schema
print("python-signature-schema-ok")
`

const pyAxGenScriptedClientToolExample = `from axllm import ax, f, fn, run_control, set_caching_function


class ScriptedClient:
    def __init__(self):
        self.calls = 0

    def complete(self, request):
        self.calls += 1
        if self.calls == 1:
            return {
                "content": "",
                "function_calls": [
                    {"id": "call_1", "name": "search", "params": {"query": "ax docs"}}
                ],
            }
        return {"content": "Answer:  Found Ax docs "}


searches = []


def search_docs(args):
    searches.append(args)
    return {"title": "Ax docs"}


search = (
    fn("search")
    .description("Search docs")
    .arg("query", f.string().min(1))
    .handler(search_docs)
    .build()
)

qa = ax("query:string -> answer:string", {"functions": [search]})
qa.add_assert({"field": "answer", "contains": "Ax", "message": "answer should mention Ax"})
qa.add_field_transform("answer", "trim")
out = qa.forward(ScriptedClient(), {"query": "ax docs"})
assert out == {"answer": "Found Ax docs"}, out
# The tool ran once, with the model's arguments.
assert searches == [{"query": "ax docs"}], searches
assert qa.get_traces()[-1]["output"] == out

# A caching function reads with fn(key), which returns a stored output or
# None, and stores with fn(key, output). As in TypeScript, a hit sends no
# request and records no span or metric, and a streamed hit is one delta.
class Span:
    def __init__(self, name, ended):
        self.name, self.ended = name, ended
    def set_attributes(self, attributes): pass
    def add_event(self, name, attributes=None): pass
    def record_exception(self, error): pass
    def set_status(self, status, description=None): pass
    def end(self): self.ended.append(self.name)


class Tracer:
    def __init__(self):
        self.spans = []
    def start_span(self, name, *, kind="internal", attributes=None, parent=None):
        return Span(name, self.spans)


class Meter:
    def __init__(self):
        self.recorded = []
    def instrument(self, name, **options):
        recorded = self.recorded
        class Instrument:
            def add(self, value, attributes=None): recorded.append(name)
            def record(self, value, attributes=None): recorded.append(name)
        return Instrument()
    create_counter = create_histogram = create_gauge = instrument


class CountingClient:
    def __init__(self):
        self.calls = 0
    def complete(self, request):
        self.calls += 1
        return {"content": "Answer: Paris"}


def memory_cache(store):
    def cache(key, output=None):
        if output is None:
            return store.get(key)
        store[key] = output
    return cache


store, tracer, meter, client = {}, Tracer(), Meter(), CountingClient()
cached = ax("question:string -> answer:string", {"caching_function": memory_cache(store)})
cached.set_tracer(tracer).set_meter(meter)
france = {"question": "Capital of France?"}
assert cached.forward(client, france) == {"answer": "Paris"}
assert client.calls == 1 and len(store) == 1, store
assert "ax_gen_forward" in tracer.spans and "ax_gen_generation_requests_total" in meter.recorded
spans, metrics = len(tracer.spans), len(meter.recorded)
assert cached.forward(client, france) == {"answer": "Paris"}
deltas = list(cached.streaming_forward(client, france))
assert deltas == [{"version": 0, "index": 0, "delta": {"answer": "Paris"}}], deltas
assert client.calls == 1, "a cache hit sent a request"
assert tracer.spans[spans:] == [] and meter.recorded[metrics:] == [], (tracer.spans[spans:], meter.recorded[metrics:])
# The forward call's function comes before the constructor's, and
# set_caching_function covers programs that set none; a control skips it.
call_store = {}
cached.forward(client, france, {"cachingFunction": memory_cache(call_store)})
assert client.calls == 2 and len(call_store) == 1
global_store = {}
set_caching_function(memory_cache(global_store))
try:
    plain = ax("question:string -> answer:string")
    plain.forward(client, france)
    plain.forward(client, france)
    assert client.calls == 3 and len(global_store) == 1
    plain.forward(client, france, {"control": run_control()})
    assert client.calls == 4
finally:
    set_caching_function(None)
print("python-axgen-ok")
`

const pyAxGenOpenAIExample = `import json
import os

from axllm import ai, ax


api_key = os.getenv("OPENAI_API_KEY") or os.getenv("OPENAI_APIKEY")
if not api_key:
    raise SystemExit("Set OPENAI_API_KEY to run this provider API example.")

client = ai(
    "openai",
    api_key=api_key,
    model=os.getenv("AX_OPENAI_MODEL", "gpt-5.6-luna"),
)
program = ax("question:string -> answer:string")
out = program.forward(
    client,
    {
        "question": "In one sentence, explain Ax as a language-agnostic LLM programming library."
    },
    {"promptCacheKey": "ax-openai-example", "contextCache": {}},
)
print(json.dumps(out, indent=2, sort_keys=True))
`

const pyVertexGeminiExample = `import json
import os

from axllm import GoogleGeminiClient


def required(name):
    value = os.getenv(name)
    if not value:
        raise SystemExit(f"Set {name} to run this Vertex provider API example.")
    return value


client = GoogleGeminiClient(
    api_key=required("GOOGLE_VERTEX_ACCESS_TOKEN"),
    project_id=required("GOOGLE_PROJECT_ID"),
    region=required("GOOGLE_REGION"),
    model=os.getenv("AX_VERTEX_MODEL", "gemini-3.5-flash"),
)
out = client.chat(
    {"chat_prompt": [{"role": "user", "content": "Reply with the word ready."}]}
)
print(json.dumps(out, indent=2, sort_keys=True))
`

const pyProviderMappingNoKeyExample = `from axllm import ai, set_usage_observer


def scripted_transport(request):
    return {
        "status": 200,
        "json": {
            "id": "chatcmpl_example",
            "model": "gpt-5.4-mini",
            "choices": [
                {
                    "index": 0,
                    "finish_reason": "stop",
                    "message": {"content": "hello from scripted transport"},
                }
            ],
            "usage": {"prompt_tokens": 1, "completion_tokens": 2, "total_tokens": 3},
        },
    }


events = []
set_usage_observer(events.append)
service = ai(
    "openai",
    model="gpt-5.4-mini",
    api_key="test-key",
    transport=scripted_transport,
    usage_context={"tenantId": "tenant-1", "feature": "no-key-example"},
)
response = service.chat(
    {"chat_prompt": [{"role": "user", "content": "hello"}]},
    {"usageContext": {"userId": "user-1", "requestId": "request-1"}},
)
set_usage_observer(None)
assert response["results"][0]["content"] == "hello from scripted transport", response
assert len(events) == 1, events
assert events[0]["context"] == {
    "tenantId": "tenant-1",
    "feature": "no-key-example",
    "userId": "user-1",
    "requestId": "request-1",
}, events
print("python-axai-ok")
`

const pyAxFlowProgramGraphExample = `from axllm import ax, flow


class ScriptedClient:
    def __init__(self):
        self.calls = 0

    def complete(self, request):
        self.calls += 1
        return {"content": "Answer: Paris"}


qa = ax("question:string -> answer:string")
program = flow({"id": "example.flow"}).execute("qa", qa).returns({"answer": "answer"})
out = program.forward(ScriptedClient(), {"question": "Capital of France?"})
assert out == {"answer": "Paris"}, out
assert program.get_plan()["steps"][0]["name"] == "qa"


# A caching function on the forward call caches the flow's output (and its
# AxGen nodes' outputs). As in TypeScript, a flow hit runs no node and records
# no span or metric.
class Span:
    def __init__(self, name, ended):
        self.name, self.ended = name, ended
    def set_attributes(self, attributes): pass
    def add_event(self, name, attributes=None): pass
    def record_exception(self, error): pass
    def set_status(self, status, description=None): pass
    def end(self): self.ended.append(self.name)


class Tracer:
    def __init__(self):
        self.spans = []
    def start_span(self, name, *, kind="internal", attributes=None, parent=None):
        return Span(name, self.spans)


class Meter:
    def __init__(self):
        self.recorded = []
    def instrument(self, name, **options):
        recorded = self.recorded
        class Instrument:
            def add(self, value, attributes=None): recorded.append(name)
            def record(self, value, attributes=None): recorded.append(name)
        return Instrument()
    create_counter = create_histogram = create_gauge = instrument


store = {}
def cache(key, output=None):
    if output is None:
        return store.get(key)
    store[key] = output


tracer, meter, client = Tracer(), Meter(), ScriptedClient()
program.set_tracer(tracer).set_meter(meter)
france = {"question": "Capital of France?"}
assert program.forward(client, france, {"caching_function": cache}) == {"answer": "Paris"}
assert client.calls == 1 and len(store) == 2, store
assert "ax_gen_flow_forward" in tracer.spans
spans, metrics = len(tracer.spans), len(meter.recorded)
assert program.forward(client, france, {"caching_function": cache}) == {"answer": "Paris"}
assert client.calls == 1, "a flow cache hit ran its nodes"
assert tracer.spans[spans:] == [] and meter.recorded[metrics:] == [], (tracer.spans[spans:], meter.recorded[metrics:])
print("python-axflow-ok")
`

const pyFlowMermaidExample = `from axllm import flow


source = """flowchart TD
  %%ax classify: requestText:string -> route:class \"support, sales\"
  %%ax reply: requestText:string -> replyText:string(max 300)
  classify{route} -->|support| reply
"""

program = flow(source)
rendered = str(program)
assert "%%ax reply: requestText:string -> replyText:string(max 300)" in rendered
assert "classify -->|support| reply" in rendered
assert str(flow(rendered)) == rendered
print("python-flow-mermaid-ok")
`

const pyRuntimeAdapterExample = `from axllm import AxCodeRuntime, AxCodeSession, RuntimeCapabilities, RuntimeEnvelope, agent


class DemoSession(AxCodeSession):
    def __init__(self, globals, options=None):
        self.globals = dict(globals or {})
        self.create_options = dict(options or {})
        self.closed = False

    def execute(self, code, options=None):
        assert "reservedNames" in (options or {}), options
        if code == "timeout()":
            return RuntimeEnvelope.timeout("demo timeout")
        self.globals["answer"] = "runtime"
        return RuntimeEnvelope.final({"answer": self.globals["answer"]})

    def inspect_globals(self, options=None):
        return dict(self.globals)

    def snapshot_globals(self, options=None):
        return {"version": 1, "bindings": dict(self.globals), "globals": dict(self.globals), "closed": self.closed}

    def patch_globals(self, snapshot, options=None):
        self.globals = dict((snapshot or {}).get("bindings") or {})
        return self.snapshot_globals(options)

    def close(self):
        self.closed = True
        return {"closed": True}


class DemoRuntime(AxCodeRuntime):
    language = "Python"

    def __init__(self):
        self.capabilities = RuntimeCapabilities(language="Python", snapshot=True, patch=True).to_dict()
        self.sessions = []

    def create_session(self, globals, options=None):
        session = DemoSession(globals, options)
        self.sessions.append(session)
        return session


runtime = DemoRuntime()
qa = agent("question:string -> answer:string", {"runtime": {"language": "Python"}})
out = qa.test(runtime, "final()", {"question": "adapter"})
assert out["kind"] == "final", out
assert runtime.sessions[-1].closed

runner = agent("question:string -> answer:string", {"runtime": {"language": "Python"}})
step = runner.execute_actor_step(runtime, "final()", {"question": "adapter"})
assert step["kind"] == "final", step
snapshot = runner.export_session_state()
runner.restore_session_state(snapshot)
timeout = runner.execute_actor_step(runtime, "timeout()", {"question": "adapter"})
assert timeout["error_category"] == "timeout", timeout
print("python-runtime-adapter-ok")
`

const pyRuntimeProtocolExample = `import os
from pathlib import Path

from axllm import ProcessCodeRuntime, agent


repo_root = Path(os.environ["AXIR_REPO_ROOT"])
server = os.environ["AXIR_AXJS_RUNTIME_SERVER"]
runtime = ProcessCodeRuntime(
    ["node", "--import=tsx", server],
    cwd=str(repo_root),
)
try:
    qa = agent("question:string -> answer:string", {"runtime": {"language": "JavaScript"}})
    out = qa.test(runtime, "answer = inputs.question; await final({ answer })", {"question": "protocol"})
    assert out["kind"] == "final", out
    assert out["completion_payload"]["args"][0]["answer"] == "protocol", out

    runner = agent("question:string -> answer:string", {"runtime": {"language": "JavaScript"}})
    step = runner.execute_actor_step(runtime, "answer = 'persisted'; await final({ answer })", {"question": "protocol"})
    assert step["kind"] == "final", step
    snapshot = runner.export_session_state()
    assert "bindings" in snapshot, snapshot
    runner.restore_session_state(snapshot)
    inspected = runner.inspect_runtime()
    assert "persisted" in str(inspected), inspected
    closed = runner.close_runtime_session()
    assert closed["closed"], closed
finally:
    runtime.shutdown()

print("python-runtime-protocol-ok")
`

const pyOptimizerArtifactExample = `import json

from axllm import OptimizerEngine, ax


class ScriptedOptimizer(OptimizerEngine):
    name = "fixture"
    version = "1"

    def optimize(self, request, evaluator=None):
        return {
            "componentMap": {"qa::instruction": "Prefer artifact-backed answers."},
            "metadata": {
                "evidence": {"avg": 1},
                "provenance": {"sourceProgramKind": "axgen"},
            },
        }


qa = ax("question:string -> answer:string", {"id": "qa", "instruction": "Base."})
artifact = qa.optimize_with(ScriptedOptimizer(), [], {"apply": False})
assert any(item["id"] == "qa::instruction" and item["current"] == "Base." for item in qa.get_optimizable_components())
qa.apply_optimization(json.dumps(artifact))
assert any(
    item["id"] == "qa::instruction" and item["current"] == "Prefer artifact-backed answers."
    for item in qa.get_optimizable_components()
)
print("python-optimizer-artifact-ok")
`

const pyACEPlaybookExample = `import json

from axllm import ax, playbook


# A scripted client stands in for a real provider so this example runs without
# a key. Swap it for ai("openai", api_key=...) to grow a playbook against a live
# model. Each program answers in its own output format, chosen by the output
# wire keys in its prompt: the bound program, then the playbook's reflector and
# curator, so the full ACE loop is exercised offline.
class ScriptedClient:
    @staticmethod
    def outputs(request, key):
        return "(wire key: " + chr(96) + key + chr(96) + ")" in json.dumps(request.get("chat_prompt"))

    def complete(self, request):
        if self.outputs(request, "errorIdentification"):
            content = "\n".join([
                "Reasoning: The playbook lacked a brevity rule.",
                "Error Identification: Answer was too verbose.",
                "Root Cause Analysis: No guidance on conciseness.",
                "Correct Approach: Add a concise-answer guideline.",
                "Key Insight: Prefer one-sentence answers.",
                "Bullet Tags: []",
            ])
        elif self.outputs(request, "operations"):
            content = "\n".join([
                "Reasoning: The playbook lacked a brevity rule.",
                'Operations: [{"type": "ADD", "section": "Guidelines", "content": "Answer in one concise sentence."}]',
            ])
        else:
            content = "Answer: Ax composes typed LLM programs."
        return {"content": content}


client = ScriptedClient()
program = ax("question:string -> answer:string", {"id": "qa", "instruction": "Answer the question."})

pb = playbook(program, {"studentAI": client, "maxEpochs": 1})


def metric(args):
    prediction = args.get("prediction") or {}
    answer = str(prediction.get("answer") or "")
    return 1.0 if answer else 0.0


examples = [{"question": "What is Ax?"}, {"question": "Why typed signatures?"}]
result = pb.evolve(examples, metric)
rendered = pb.render()
state = pb.to_json()
assert "bestScore" in result, result
assert "playbook" in state and "artifact" in state, state
assert "Answer in one concise sentence." in rendered, rendered
print(json.dumps({"bestScore": result["bestScore"], "rendered": rendered}, indent=2, sort_keys=True))
print("python-ace-playbook-ok")
`

const pyAgentPlaybookExample = `import json

from axllm import AxCodeRuntime, AxCodeSession, RuntimeEnvelope, agent


# The actor returns model-authored Python code and a real runtime executes it.
# Each stage answers in its own output format: the actor's code as JSON, and
# the responder, weakness miner, reflector and curator as field lines.
class ScriptedClient:
    @staticmethod
    def outputs(request, key):
        return "(wire key: " + chr(96) + key + chr(96) + ")" in json.dumps(request.get("chat_prompt"))

    def complete(self, request):
        if self.outputs(request, "pythonCode"):
            content = json.dumps({"pythonCode": "final('Answer', {'answer': 'Ax composes typed LLM programs.'})"})
        elif self.outputs(request, "weaknessDescription"):
            content = "\n".join([
                "Weakness Description: The agent does not verify its final step.",
                "Root Cause: The final step is accepted without a check.",
                "Proposed Guidance: Verify the final step before completing the task.",
                'Evidence Quotes: ["final", "snapshot", "Answer"]',
                "Config Recommendations: []",
            ])
        elif self.outputs(request, "errorIdentification"):
            content = "\n".join([
                "Reasoning: The playbook lacked a brevity rule.",
                "Error Identification: Answer was too verbose.",
                "Root Cause Analysis: No guidance on conciseness.",
                "Correct Approach: Add a concise-answer guideline.",
                "Key Insight: Prefer one-sentence answers.",
                "Bullet Tags: []",
            ])
        elif self.outputs(request, "operations"):
            content = "\n".join([
                "Reasoning: The playbook lacked a brevity rule.",
                'Operations: [{"type": "ADD", "section": "Guidelines", "content": "Answer in one concise sentence."}]',
            ])
        else:
            content = "Answer: Ax composes typed LLM programs."
        return {"content": content}


class RuntimeSession(AxCodeSession):
    def execute(self, code, options=None):
        assert "pythonCode" not in code, code
        return RuntimeEnvelope.final({"answer": "Ax composes typed LLM programs."})

    def snapshot_globals(self, options=None):
        return {"version": 1, "bindings": {}, "globals": {}, "closed": False}

    def patch_globals(self, snapshot, options=None):
        return snapshot


class Runtime(AxCodeRuntime):
    language = "Python"

    def create_session(self, globals, options=None):
        return RuntimeSession()


client = ScriptedClient()
runtime = Runtime()
# agent.playbook() binds an evolving context playbook to an agent stage. The
# "responder" target grows the user-facing answer stage; ACE remains an
# implementation detail behind playbook(), just as optimize() hides GEPA.
ag = agent(
    "question:string -> answer:string",
    {"name": "qa", "description": "Answer the question.", "ai": client, "runtime": runtime},
)
pb = ag.playbook({"target": "responder", "studentAI": client, "maxEpochs": 1})
dataset = {"train": [{"input": {"question": "Answer briefly."}, "score": 0}]}

# A zero minimum gain exercises verified acceptance. A positive minimum gain
# rejects the same flat score and must restore the exact pre-proposal snapshot.
accepted = pb.evolve(
    dataset,
    {"verify": True, "minHeldInGain": 0, "maxProposals": 1, "maxMetricCalls": 2},
)
before_rejection = json.dumps(pb.to_json(), sort_keys=True)
rejected = pb.evolve(
    dataset,
    {"verify": True, "minHeldInGain": 0.1, "maxProposals": 1, "maxMetricCalls": 2},
)
after_rejection = json.dumps(pb.to_json(), sort_keys=True)

assert accepted.get("metricCallsUsed") == 2, accepted
assert accepted["outcomes"][0]["accepted"] is True, accepted
assert rejected.get("metricCallsUsed") == 2, rejected
assert rejected["outcomes"][0]["accepted"] is False, rejected
assert after_rejection == before_rejection, (before_rejection, after_rejection)
assert "playbook" in pb.to_json() and "artifact" in pb.to_json(), pb.to_json()
print(json.dumps({"accepted": accepted["outcomes"][0], "rejected": rejected["outcomes"][0]}, indent=2, sort_keys=True))
print("python-agent-playbook-ok")
`

const javaSignatureSchemaExample = `import dev.axllm.ax.*;
import java.util.*;

public final class SignatureSchemaExample {
  public static void main(String[] args) {
    AxSignature sig = Ax.s("question:string -> answer:string");
    Map<String, Object> schema = sig.toJsonSchema("outputs", Map.of());
    Map<?, ?> properties = (Map<?, ?>) schema.get("properties");
    if (!properties.containsKey("answer")) throw new RuntimeException("bad schema: " + schema);
    System.out.println("java-signature-schema-ok");
  }
}
`

const javaAxGenScriptedClientToolExample = `import dev.axllm.ax.*;
import java.util.*;

public final class AxGenScriptedClientToolExample {
  static final class ScriptedClient implements AiClient {
    int calls = 0;

    public Map<String, Object> complete(Map<String, Object> request) {
      calls += 1;
      if (calls == 1) {
        return Map.of(
          "content", "",
          "function_calls", List.of(Map.of("id", "call_1", "name", "search", "params", Map.of("query", "ax docs")))
        );
      }
      return Map.of("content", "Answer: Found Ax docs");
    }
  }

  public static void main(String[] args) {
    List<Map<String, Object>> searches = new ArrayList<>();
    Tool search = Ax.fn("search")
      .description("Search docs")
      .arg("query", Ax.f().string().min(1))
      .handler(values -> {
        searches.add(values);
        return Map.of("title", "Ax docs");
      })
      .build();
    AxGen qa = Ax.ax("query:string -> answer:string")
      .addTool(search)
      .addAssert(Map.of("field", "answer", "contains", "Ax", "message", "answer should mention Ax"))
      .addFieldTransform("answer", "trim");
    Map<String, Object> out = qa.forward(new ScriptedClient(), Map.of("query", "ax docs"));
    if (!"Found Ax docs".equals(out.get("answer"))) throw new RuntimeException("bad output: " + out);
    // The tool ran once, with the model's arguments.
    if (!List.of(Map.of("query", "ax docs")).equals(searches)) throw new RuntimeException("search did not run once: " + searches);
    if (qa.getTraces().isEmpty()) throw new RuntimeException("missing trace");
    System.out.println("java-axgen-ok");
  }
}
`

const javaAxGenStreamingNoKeyExample = `import dev.axllm.ax.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.*;

public final class AxGenStreamingNoKeyExample {
  // Streams one scripted reply per request, chunk by chunk, and records the
  // requests and whether each provider stream was closed.
  static final class ScriptedStreamClient implements AiClient {
    final List<List<String>> replies;
    final List<Map<String, Object>> requests = new ArrayList<>();
    final AtomicInteger closedStreams = new AtomicInteger();

    ScriptedStreamClient(List<List<String>> replies) {
      this.replies = new ArrayList<>(replies);
    }

    public Map<String, Object> complete(Map<String, Object> request) {
      throw new UnsupportedOperationException("this client only streams");
    }

    @Override
    public AxChatStream openStream(Map<String, Object> request) {
      requests.add(request);
      if (replies.isEmpty()) throw new IllegalStateException("scripted client exhausted");
      Iterator<String> chunks = replies.remove(0).iterator();
      boolean[] finished = {false};
      return new AxChatStream(() -> {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("index", 0);
        if (chunks.hasNext()) result.put("content", chunks.next());
        else if (!finished[0]) { finished[0] = true; result.put("finish_reason", "stop"); }
        else return null;
        Map<String, Object> event = new LinkedHashMap<>();
        event.put("results", new ArrayList<>(List.of(result)));
        return event;
      }, closedStreams::incrementAndGet);
    }
  }

  // Merges a delta as TypeScript consumers do: strings and lists append, other
  // values replace, and a new version starts the sample over.
  static int merge(Map<String, Object> merged, int version, AxGenDelta delta) {
    if (delta.version() != version) merged.clear();
    for (Map.Entry<String, Object> entry : delta.delta().entrySet()) {
      Object previous = merged.get(entry.getKey());
      if (previous instanceof String text && entry.getValue() instanceof String more) merged.put(entry.getKey(), text + more);
      else if (previous instanceof List<?> items && entry.getValue() instanceof List<?> more) {
        List<Object> joined = new ArrayList<>(items);
        joined.addAll(more);
        merged.put(entry.getKey(), joined);
      } else merged.put(entry.getKey(), entry.getValue());
    }
    return delta.version();
  }

  static void check(boolean condition, String message) {
    if (!condition) throw new RuntimeException(message);
  }

  // An in-memory cachingFunction: apply(key, null) reads the stored output
  // (null for a miss) and apply(key, output) stores one.
  static AxCachingFunction memoryCache(Map<String, Map<String, Object>> store) {
    return (key, value) -> {
      if (value == null) return store.get(key);
      store.put(key, value);
      return null;
    };
  }

  // A tracer and meter that record span and metric names.
  static final class Telemetry implements AxTracer, AxMeter {
    final List<String> names = Collections.synchronizedList(new ArrayList<>());

    public AxSpan startSpan(AxSpanStart start) {
      names.add(start.name());
      return new AxSpan() {
        public void setAttributes(Map<String, Object> attributes) {}
        public void addEvent(String name, Map<String, Object> attributes) {}
        public void recordException(Throwable error) {}
        public void setStatus(String status, String description) {}
        public void end() {}
      };
    }

    public AxCounter createCounter(String name, AxMetricInstrumentOptions options) { return (value, attributes) -> names.add(name); }
    public AxHistogram createHistogram(String name, AxMetricInstrumentOptions options) { return (value, attributes) -> names.add(name); }
    public AxGauge createGauge(String name, AxMetricInstrumentOptions options) { return (value, attributes) -> names.add(name); }

    // The AxGen run telemetry recorded since the last call: ax_gen_forward
    // spans and ax_gen_generation_* metrics.
    List<String> takeRun() {
      synchronized (names) {
        List<String> run = new ArrayList<>();
        for (String name : names) if (name.equals("ax_gen_forward") || name.startsWith("ax_gen_generation_")) run.add(name);
        names.clear();
        return run;
      }
    }
  }

  public static void main(String[] args) throws Exception {
    // 1. A streamed forward with a streaming assertion, a streaming field
    //    processor, a TypeScript feedback processor, and field transforms.
    ScriptedStreamClient client = new ScriptedStreamClient(List.of(
        List.of("Answer: the ", "forbidden", " city\nNote: capital"),
        List.of("Answer: Pari", "ss\nNote:  capital  "),
        List.of("Answer: Paris\n", "Note:  capital  ")));
    List<String> streamedAnswers = new ArrayList<>();
    List<Object> feedbackValues = new ArrayList<>();
    AxGen gen = Ax.ax("question:string -> answer:string, note:string")
        .addStreamingAssert("answer", (text, done) -> text.contains("forbidden") ? "Do not say forbidden." : null, "Answer without forbidden words.")
        .addStreamingFieldProcessor("answer", (text, context) -> {
          streamedAnswers.add(String.valueOf(text));
          return null;
        })
        .addFieldProcessor("answer", (value, context) -> {
          feedbackValues.add(value);
          check(context.done() && context.values().containsKey("answer"), "feedback context: " + context);
          return "Pariss".equals(value) ? "Check the spelling." : null;
        }, AxFieldProcessorMode.FEEDBACK)
        .addFieldTransform("note", "trim")
        .addFieldProcessor("note", (value, context) -> String.valueOf(value).toUpperCase(), AxFieldProcessorMode.TRANSFORM);

    Map<String, Object> merged = new LinkedHashMap<>();
    int version = 0;
    SortedSet<Integer> versions = new TreeSet<>();
    try (AxGenDeltaStream stream = gen.streamingForward(client, Map.of("question", "Capital of France?"), Map.of())) {
      for (AxGenDelta delta : stream) {
        versions.add(delta.version());
        version = merge(merged, version, delta);
      }
    }
    check(Map.of("answer", "Paris", "note", "CAPITAL").equals(merged), "merged output: " + merged);
    check(versions.equals(new TreeSet<>(List.of(0, 1, 2))), "versions: " + versions);
    check(client.requests.size() == 3, "requests: " + client.requests.size());
    check(client.closedStreams.get() == 3, "closed provider streams: " + client.closedStreams.get());
    check(feedbackValues.equals(List.of("Pariss", "Paris")), "feedback processor values: " + feedbackValues);
    // A streaming processor sees the field's raw text so far.
    check(streamedAnswers.contains(" Pari"), "streaming processor chunks: " + streamedAnswers);
    String lastPrompt = Json.stringify(client.requests.get(2).get("chat_prompt"));
    check(lastPrompt.contains("Check the spelling."), "feedback missing from the next step: " + lastPrompt);
    String retryPrompt = Json.stringify(client.requests.get(1).get("chat_prompt"));
    check(retryPrompt.contains("Do not say forbidden."), "assertion correction missing from the retry: " + retryPrompt);

    // 2. Closing the stream early stops the run and closes the provider stream.
    ScriptedStreamClient early = new ScriptedStreamClient(List.of(List.of("Answer: one", " two", " three\nNote: n")));
    AxGen plain = Ax.ax("question:string -> answer:string, note:string");
    AxGenDeltaStream stopped = plain.streamingForward(early, Map.of("question", "Count"), Map.of());
    Iterator<AxGenDelta> iterator = stopped.iterator();
    check(iterator.hasNext(), "missing first delta");
    AxGenDelta first = iterator.next();
    check("one".equals(first.delta().get("answer")), "first delta: " + first);
    stopped.close();
    check(!iterator.hasNext(), "a closed stream kept yielding");
    check(early.closedStreams.get() == 1, "closing the stream left the provider stream open");
    check(early.requests.size() == 1, "closing the stream retried the request");
    try {
      stopped.iterator();
      throw new RuntimeException("a stream was consumed twice");
    } catch (IllegalStateException expected) {
      // single use
    }

    // 3. An exception a streaming assertion throws ends the forward without a
    //    retry. It reaches the consumer as "Generate failed: ...", with the
    //    exception it wraps as its cause, as TypeScript's AxGenerateError.
    ScriptedStreamClient failing = new ScriptedStreamClient(List.of(List.of("Answer: fine", " then boom", "\nNote: n")));
    AxGen strict = Ax.ax("question:string -> answer:string, note:string")
        .addStreamingAssert("answer", (text, done) -> {
          if (text.contains("boom")) throw new IllegalStateException("assertion exploded");
          return true;
        });
    List<AxGenDelta> beforeError = new ArrayList<>();
    try (AxGenDeltaStream stream = strict.streamingForward(failing, Map.of("question", "Status?"), Map.of())) {
      for (AxGenDelta delta : stream) beforeError.add(delta);
      throw new RuntimeException("the assertion error was not rethrown");
    } catch (AxGenerateError expected) {
      check(expected.getCause() instanceof IllegalStateException, "original assertion type was lost");
      check("Generate failed: assertion exploded".equals(expected.getMessage()), "error message: " + expected.getMessage());
      check(expected.getCause() != null && "assertion exploded".equals(expected.getCause().getMessage()), "error cause: " + expected.getCause());
    }
    check(!beforeError.isEmpty(), "deltas before the error were not delivered");
    check(failing.requests.size() == 1, "an assertion error was retried");

    // 4. Cancelling the token aborts the run with AxAIServiceAbortedError.
    ScriptedStreamClient slow = new ScriptedStreamClient(List.of(List.of("Answer: first", " second", " third\nNote: n")));
    AxCancellationToken token = new AxCancellationToken();
    try (AxGenDeltaStream stream = plain.streamingForward(slow, Map.of("question", "Count"), Map.of(), token)) {
      for (AxGenDelta delta : stream) token.cancel("user stopped");
      throw new RuntimeException("cancellation did not abort the stream");
    } catch (AxAIServiceAbortedError expected) {
      check(expected.getMessage().contains("user stopped"), "abort message: " + expected.getMessage());
    }

    // 5. Through a provider client and its SSE parser: a forward that names no
    //    model streams with the client's model.
    List<Object> sentModels = new ArrayList<>();
    OpenAICompatibleClient.Transport transport = call -> {
      sentModels.add(((Map<?, ?>) call.get("json")).get("model"));
      return Map.of("status", 200, "body",
          "data: {\"id\":\"c1\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Answer: Par\"}}]}\n\n"
              + "data: {\"id\":\"c1\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"is\"},\"finish_reason\":\"stop\"}]}\n\n"
              + "data: [DONE]\n\n");
    };
    OpenAICompatibleClient provider = new OpenAICompatibleClient(Map.of("api_key", "test-key", "model", "gpt-5.4-mini", "transport", transport));
    Map<String, Object> providerMerged = new LinkedHashMap<>();
    int providerVersion = 0;
    try (AxGenDeltaStream stream = Ax.ax("question:string -> answer:string").streamingForward(provider, Map.of("question", "Capital of France?"), Map.of())) {
      for (AxGenDelta delta : stream) providerVersion = merge(providerMerged, providerVersion, delta);
    }
    check(Map.of("answer", "Paris").equals(providerMerged), "provider stream output: " + providerMerged);
    check(sentModels.equals(List.of("gpt-5.4-mini")), "streamed request models: " + sentModels);

    // 6. A cachingFunction from the constructor, the forward call or
    //    AxGlobals: a hit sends no request, and streamingForward yields it as
    //    one delta. As in TypeScript, the cache is read before the run
    //    starts, so a hit records no ax_gen_forward span and no
    //    ax_gen_generation_* metric.
    AtomicInteger completions = new AtomicInteger();
    AiClient counting = request -> {
      completions.incrementAndGet();
      return Map.of("content", "Answer: Paris");
    };
    Map<String, Object> france = Map.of("question", "Capital of France?");
    Map<String, Map<String, Object>> store = new ConcurrentHashMap<>();
    Telemetry telemetry = new Telemetry();
    AxGen cachedGen = new AxGen(Ax.s("question:string -> answer:string"), Map.of("cachingFunction", memoryCache(store)))
        .setTracer(telemetry)
        .setMeter(telemetry);
    Map<String, Object> stored = cachedGen.forward(counting, france);
    List<String> missRun = telemetry.takeRun();
    check(missRun.contains("ax_gen_forward") && missRun.contains("ax_gen_generation_requests_total"), "a cache miss run: " + missRun);
    Map<String, Object> hit = cachedGen.forward(counting, france);
    Map<String, Object> streamedHit = cachedGen.forward(counting, france, Map.of("stream", true));
    check(Map.of("answer", "Paris").equals(stored) && stored.equals(hit) && stored.equals(streamedHit), "cached outputs: " + stored + ", " + hit + ", " + streamedHit);
    check(completions.get() == 1 && store.size() == 1, "a cache hit sent a request: " + completions.get());
    List<String> hitRun = telemetry.takeRun();
    check(hitRun.isEmpty(), "forward cache hits recorded run telemetry: " + hitRun);
    List<AxGenDelta> cachedDeltas = new ArrayList<>();
    try (AxGenDeltaStream stream = cachedGen.streamingForward(counting, france, Map.of())) {
      for (AxGenDelta delta : stream) cachedDeltas.add(delta);
    }
    check(cachedDeltas.equals(List.of(new AxGenDelta(0, 0, Map.of("answer", "Paris")))), "cached deltas: " + cachedDeltas);
    check(completions.get() == 1, "a streamed cache hit sent a request");
    List<String> streamedHitRun = telemetry.takeRun();
    check(streamedHitRun.isEmpty(), "a streamed cache hit recorded run telemetry: " + streamedHitRun);
    // A streamed miss runs, and records its run telemetry.
    Map<String, Object> spain = Map.of("question", "Capital of Spain?");
    try (AxGenDeltaStream stream = cachedGen.streamingForward(counting, spain, Map.of())) {
      for (AxGenDelta delta : stream) check(delta.version() == 0, "streamed miss delta: " + delta);
    }
    List<String> streamedMissRun = telemetry.takeRun();
    check(completions.get() == 2 && store.size() == 2, "a streamed cache miss: " + completions.get());
    check(streamedMissRun.contains("ax_gen_forward") && streamedMissRun.contains("ax_gen_generation_requests_total"), "a streamed cache miss run: " + streamedMissRun);
    // The forward call's function comes before the constructor's; the
    // caching_function key works too.
    Map<String, Map<String, Object>> callStore = new ConcurrentHashMap<>();
    cachedGen.forward(counting, france, Map.of("cachingFunction", memoryCache(callStore)));
    cachedGen.forward(counting, Map.of("question", "Capital of Italy?"), Map.of("caching_function", memoryCache(callStore)));
    check(completions.get() == 4 && callStore.size() == 2 && store.size() == 2, "per-call cache: " + callStore.keySet());
    // A run control skips the cache.
    cachedGen.forward(counting, france, Map.of("control", new AxRunControl()));
    check(completions.get() == 5, "a controlled run read the cache");
    // The process-wide function applies when neither the call nor the
    // constructor sets one; null clears it.
    Map<String, Map<String, Object>> globalStore = new ConcurrentHashMap<>();
    AxGlobals.setCachingFunction(memoryCache(globalStore));
    try {
      AxGen globalGen = Ax.ax("question:string -> answer:string");
      globalGen.forward(counting, france);
      globalGen.forward(counting, france);
      check(completions.get() == 6 && globalStore.size() == 1, "global cache: " + completions.get());
    } finally {
      AxGlobals.setCachingFunction(null);
    }
    Ax.ax("question:string -> answer:string").forward(counting, france);
    check(completions.get() == 7, "a cleared global cache still answered");

    System.out.println("java-axgen-streaming-ok " + merged);
  }
}
`

const javaAxGenOpenAIExample = `import dev.axllm.ax.*;
import java.util.*;

public final class AxGenOpenAIExample {
  public static void main(String[] args) throws Exception {
    String apiKey = System.getenv("OPENAI_API_KEY");
    if (apiKey == null || apiKey.isBlank()) apiKey = System.getenv("OPENAI_APIKEY");
    if (apiKey == null || apiKey.isBlank()) {
      throw new IllegalStateException("Set OPENAI_API_KEY to run this provider API example.");
    }
    AxAIService client = Ax.ai("openai", Map.of(
      "api_key", apiKey,
      "model", System.getenv().getOrDefault("AX_OPENAI_MODEL", "gpt-5.6-luna")
    ));
    AxGen program = Ax.ax("question:string -> answer:string");
    Map<String, Object> out = program.forward(client, Map.of(
      "question", "In one sentence, explain Ax as a language-agnostic LLM programming library."
    ), Map.of("promptCacheKey", "ax-openai-example", "contextCache", Map.of()));
    System.out.println(out);
  }
}
`

const javaVertexGeminiExample = `import dev.axllm.ax.*;
import java.util.*;

public final class VertexGeminiExample {
  private static String required(String name) {
    String value = System.getenv(name);
    if (value == null || value.isBlank()) {
      throw new IllegalStateException("Set " + name + " to run this Vertex provider API example.");
    }
    return value;
  }

  public static void main(String[] args) throws Exception {
    GoogleGeminiClient client = new GoogleGeminiClient(Map.of(
      "api_key", required("GOOGLE_VERTEX_ACCESS_TOKEN"),
      "project_id", required("GOOGLE_PROJECT_ID"),
      "region", required("GOOGLE_REGION"),
      "model", System.getenv().getOrDefault("AX_VERTEX_MODEL", "gemini-3.5-flash")
    ));
    Map<String, Object> out = client.chat(Map.of(
      "chat_prompt", List.of(Map.of("role", "user", "content", "Reply with the word ready."))
    ));
    System.out.println(Json.stringify(out));
  }
}
`

const javaProviderMappingNoKeyExample = `import dev.axllm.ax.*;
import java.util.*;

public final class ProviderMappingNoKeyExample {
  public static void main(String[] args) throws Exception {
    OpenAICompatibleClient.Transport transport = request -> Map.of(
      "status", 200,
      "json", Map.of(
        "id", "chatcmpl_example",
        "model", "gpt-5.4-mini",
        "choices", List.of(Map.of(
          "index", 0,
          "finish_reason", "stop",
          "message", Map.of("content", "hello from scripted transport")
        )),
        "usage", Map.of("prompt_tokens", 1, "completion_tokens", 2, "total_tokens", 3)
      )
    );
    List<AxUsageEvent> events = new ArrayList<>();
    AxGlobals.setUsageObserver(events::add);
    AxAIService service = Ax.ai("openai", Map.of(
      "model", "gpt-5.4-mini",
      "api_key", "test-key",
      "transport", transport,
      "usageContext", Map.of("tenantId", "tenant-1", "feature", "no-key-example")
    ));
    Map<String, Object> response = service.chat(
      Map.of("chat_prompt", List.of(Map.of("role", "user", "content", "hello"))),
      Map.of("usageContext", Map.of("userId", "user-1", "requestId", "request-1"))
    );
    AxGlobals.setUsageObserver(null);
    List<?> results = (List<?>) response.get("results");
    Map<?, ?> first = (Map<?, ?>) results.get(0);
    if (!"hello from scripted transport".equals(first.get("content"))) {
      throw new RuntimeException("bad response: " + response);
    }
    if (events.size() != 1 || !"tenant-1".equals(((Map<?, ?>) events.get(0).value().get("context")).get("tenantId"))) {
      throw new RuntimeException("bad usage event: " + events);
    }
    System.out.println("java-axai-ok");
  }
}
`

const javaAxFlowProgramGraphExample = `import dev.axllm.ax.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

public final class AxFlowProgramGraphExample {
  static final class ScriptedClient implements AiClient {
    final AtomicInteger calls = new AtomicInteger();

    public Map<String, Object> complete(Map<String, Object> request) {
      calls.incrementAndGet();
      return Map.of("content", "Answer: Paris");
    }
  }

  // A tracer and meter that record span and metric names.
  static final class Telemetry implements AxTracer, AxMeter {
    final List<String> spans = Collections.synchronizedList(new ArrayList<>());
    final List<String> metrics = Collections.synchronizedList(new ArrayList<>());

    public AxSpan startSpan(AxSpanStart start) {
      spans.add(start.name());
      return new AxSpan() {
        public void setAttributes(Map<String, Object> attributes) {}
        public void addEvent(String name, Map<String, Object> attributes) {}
        public void recordException(Throwable error) {}
        public void setStatus(String status, String description) {}
        public void end() {}
      };
    }

    public AxCounter createCounter(String name, AxMetricInstrumentOptions options) { return (value, attributes) -> metrics.add(name); }
    public AxHistogram createHistogram(String name, AxMetricInstrumentOptions options) { return (value, attributes) -> metrics.add(name); }
    public AxGauge createGauge(String name, AxMetricInstrumentOptions options) { return (value, attributes) -> metrics.add(name); }
  }

  static void check(boolean condition, String message) {
    if (!condition) throw new RuntimeException(message);
  }

  public static void main(String[] args) {
    AxGen qa = Ax.ax("question:string -> answer:string");
    AxFlow program = Ax.flow(Map.of("id", "example.flow")).execute("qa", qa).returns(Map.of("answer", "answer"));
    Map<String, Object> out = program.forward(new ScriptedClient(), Map.of("question", "Capital of France?"));
    if (!"Paris".equals(out.get("answer"))) throw new RuntimeException("bad output: " + out);
    if (!"qa".equals(((Map<?, ?>) ((List<?>) program.getPlan().get("steps")).get(0)).get("name"))) throw new RuntimeException("bad plan");

    // A caching function on the forward call caches the flow's output (and
    // its AxGen nodes' outputs). As in TypeScript, a flow hit runs no node and
    // records no span or metric.
    Map<String, Map<String, Object>> store = new ConcurrentHashMap<>();
    AxCachingFunction cache = (key, value) -> {
      if (value == null) return store.get(key);
      store.put(key, value);
      return null;
    };
    Telemetry telemetry = new Telemetry();
    program.setTracer(telemetry).setMeter(telemetry);
    ScriptedClient client = new ScriptedClient();
    Map<String, Object> france = Map.of("question", "Capital of France?");
    Map<String, Object> answer = Map.of("answer", "Paris");
    check(answer.equals(program.forward(client, france, Map.of("cachingFunction", cache))), "flow cache miss output");
    check(client.calls.get() == 1 && store.size() == 2, "a flow cache miss stores the flow's and its node's outputs: " + store.size());
    check(telemetry.spans.contains("ax_gen_flow_forward") && telemetry.metrics.contains("ax_gen_flow_requests_total"), "a flow cache miss run: " + telemetry.spans + " " + telemetry.metrics);
    int spans = telemetry.spans.size();
    int metrics = telemetry.metrics.size();
    check(answer.equals(program.forward(client, france, Map.of("cachingFunction", cache))), "flow cache hit output");
    List<Map<String, Object>> deltas = program.streamingForward(client, france, Map.of("cachingFunction", cache));
    check(deltas.equals(List.of(Map.of("version", 1, "index", 0, "delta", answer))), "streamed flow cache hit: " + deltas);
    check(client.calls.get() == 1, "a flow cache hit ran its nodes");
    List<String> hitSpans = new ArrayList<>(telemetry.spans.subList(spans, telemetry.spans.size()));
    List<String> hitMetrics = new ArrayList<>(telemetry.metrics.subList(metrics, telemetry.metrics.size()));
    check(hitSpans.isEmpty() && hitMetrics.isEmpty(), "flow cache hits recorded telemetry: " + hitSpans + " " + hitMetrics);
    System.out.println("java-axflow-ok");
  }
}
`

const javaFlowMermaidExample = `import dev.axllm.ax.*;

public class FlowMermaidExample {
  public static void main(String[] args) {
    String source = String.join("\n",
        "flowchart TD",
        "  %%ax classify: requestText:string -> route:class \"support, sales\"",
        "  %%ax reply: requestText:string -> replyText:string(max 300)",
        "  classify{route} -->|support| reply");
    AxFlow program = Ax.flow(source);
    String rendered = program.toString();
    if (!rendered.contains("%%ax reply: requestText:string -> replyText:string(max 300)")) throw new AssertionError(rendered);
    if (!rendered.contains("classify -->|support| reply")) throw new AssertionError(rendered);
    if (!Ax.flow(rendered).toString().equals(rendered)) throw new AssertionError("round-trip changed");
    System.out.println("java-flow-mermaid-ok");
  }
}
`

const javaRuntimeAdapterExample = `import dev.axllm.ax.*;
import java.util.*;

public final class RuntimeAdapterExample {
  @SuppressWarnings("unchecked")
  static Map<String, Object> asMap(Object value) {
    return value instanceof Map<?, ?> ? (Map<String, Object>) value : new LinkedHashMap<>();
  }

  static final class DemoRuntime implements AxCodeRuntime {
    final AxRuntimeCapabilities capabilities = new AxRuntimeCapabilities().language("Python").snapshot(true).patch(true);
    final List<DemoSession> sessions = new ArrayList<>();

    public String language() { return "Python"; }
    public AxCodeSession createSession(Map<String, Object> globals, Map<String, Object> options) {
      DemoSession session = new DemoSession(globals, options);
      sessions.add(session);
      return session;
    }
  }

  static final class DemoSession implements AxCodeSession {
    Map<String, Object> globals;
    final Map<String, Object> createOptions;
    boolean closed = false;

    DemoSession(Map<String, Object> globals, Map<String, Object> options) {
      this.globals = new LinkedHashMap<>(globals == null ? Map.of() : globals);
      this.createOptions = new LinkedHashMap<>(options == null ? Map.of() : options);
    }

    public Object execute(String code, Map<String, Object> options) {
      if (options == null || !options.containsKey("reservedNames")) throw new RuntimeException("missing reservedNames");
      if ("timeout()".equals(code)) return AxRuntimeEnvelope.timeout("demo timeout");
      globals.put("answer", "runtime");
      return AxRuntimeEnvelope.finalPayload(Map.of("answer", globals.get("answer")));
    }

    public Object inspectGlobals(Map<String, Object> options) { return new LinkedHashMap<>(globals); }
    public Object snapshotGlobals(Map<String, Object> options) { return Map.of("version", 1, "bindings", new LinkedHashMap<>(globals), "globals", new LinkedHashMap<>(globals), "closed", closed); }
    public Object patchGlobals(Object snapshot, Map<String, Object> options) {
      globals = new LinkedHashMap<>(asMap(asMap(snapshot).get("bindings")));
      return snapshotGlobals(options);
    }
    public Object close() { closed = true; return Map.of("closed", true); }
  }

  public static void main(String[] args) {
    DemoRuntime runtime = new DemoRuntime();
    AxAgent qa = Ax.agent("question:string -> answer:string", Map.of("runtime", Map.of("language", "Python")));
    Map<String, Object> out = qa.test(runtime, "final()", Map.of("question", "adapter"));
    if (!"final".equals(out.get("kind"))) throw new RuntimeException("bad test output: " + out);
    if (!runtime.sessions.get(runtime.sessions.size() - 1).closed) throw new RuntimeException("test session was not closed");

    AxAgent runner = Ax.agent("question:string -> answer:string", Map.of("runtime", Map.of("language", "Python")));
    Map<String, Object> step = runner.executeActorStep(runtime, "final()", Map.of("question", "adapter"));
    if (!"final".equals(step.get("kind"))) throw new RuntimeException("bad step output: " + step);
    Map<String, Object> snapshot = asMap(runner.exportSessionState());
    runner.restoreSessionState(snapshot);
    Map<String, Object> timeout = runner.executeActorStep(runtime, "timeout()", Map.of("question", "adapter"));
    if (!"timeout".equals(timeout.get("error_category"))) throw new RuntimeException("bad timeout: " + timeout);
    System.out.println("java-runtime-adapter-ok");
  }
}
`

const javaRuntimeProtocolExample = `import dev.axllm.ax.*;
import java.io.File;
import java.util.*;

public final class RuntimeProtocolExample {
  @SuppressWarnings("unchecked")
  static Map<String, Object> asMap(Object value) {
    return value instanceof Map<?, ?> ? (Map<String, Object>) value : new LinkedHashMap<>();
  }

  public static void main(String[] args) throws Exception {
    String repoRoot = System.getenv("AXIR_REPO_ROOT");
    String server = System.getenv("AXIR_AXJS_RUNTIME_SERVER");
    if (repoRoot == null || server == null) throw new RuntimeException("AXIR runtime protocol env vars are required");

    try (AxProcessCodeRuntime runtime = new AxProcessCodeRuntime(
      List.of("node", "--import=tsx", server),
      new File(repoRoot),
      Map.of()
    )) {
      AxAgent qa = Ax.agent("question:string -> answer:string", Map.of("runtime", Map.of("language", "JavaScript")));
      Map<String, Object> out = qa.test(runtime, "answer = inputs.question; await final({ answer })", Map.of("question", "protocol"));
      if (!"final".equals(out.get("kind"))) throw new RuntimeException("bad test output: " + out);
      Map<String, Object> completion = asMap(out.get("completion_payload"));
      Object firstArg = ((List<?>) completion.get("args")).get(0);
      if (!"protocol".equals(asMap(firstArg).get("answer"))) throw new RuntimeException("bad final payload: " + out);

      AxAgent runner = Ax.agent("question:string -> answer:string", Map.of("runtime", Map.of("language", "JavaScript")));
      Map<String, Object> step = runner.executeActorStep(runtime, "answer = 'persisted'; await final({ answer })", Map.of("question", "protocol"));
      if (!"final".equals(step.get("kind"))) throw new RuntimeException("bad step output: " + step);
      Map<String, Object> snapshot = asMap(runner.exportSessionState());
      if (!snapshot.containsKey("bindings")) throw new RuntimeException("bad snapshot: " + snapshot);
      runner.restoreSessionState(snapshot);
      Object inspected = runner.inspectRuntime();
      if (!String.valueOf(inspected).contains("persisted")) throw new RuntimeException("bad inspect: " + inspected);
      Map<String, Object> closed = asMap(runner.closeRuntimeSession());
      if (!Boolean.TRUE.equals(closed.get("closed"))) throw new RuntimeException("bad close: " + closed);
    }
    System.out.println("java-runtime-protocol-ok");
  }
}
`

const javaOptimizerArtifactExample = `import dev.axllm.ax.*;
import java.util.*;

public final class OptimizerArtifactExample {
  static final class ScriptedOptimizer implements OptimizerEngine {
    public String name() { return "fixture"; }
    public String version() { return "1"; }
    public Map<String, Object> optimize(Map<String, Object> request) {
      return Map.of(
        "componentMap", Map.of("qa::instruction", "Prefer artifact-backed answers."),
        "metadata", Map.of(
          "evidence", Map.of("avg", 1),
          "provenance", Map.of("sourceProgramKind", "axgen")
        )
      );
    }
  }

  static boolean hasInstruction(AxGen gen, String value) {
    for (Map<String, Object> item : gen.getOptimizableComponents()) {
      if ("qa::instruction".equals(item.get("id")) && value.equals(item.get("current"))) return true;
    }
    return false;
  }

  public static void main(String[] args) {
    AxGen qa = new AxGen(Ax.s("question:string -> answer:string"), Map.of("id", "qa", "instruction", "Base."));
    Map<String, Object> artifact = qa.optimizeWith(new ScriptedOptimizer(), List.of(), Map.of("apply", false));
    if (!hasInstruction(qa, "Base.")) throw new RuntimeException("apply=false mutated components");
    qa.applyOptimization(Json.stringify(artifact));
    if (!hasInstruction(qa, "Prefer artifact-backed answers.")) throw new RuntimeException("artifact not applied");
    System.out.println("java-optimizer-artifact-ok");
  }
}
`

const cppSignatureSchemaExample = `#include "axllm/axllm.hpp"
#include <iostream>

int main() {
  axllm::Value sig = axllm::s("question:string -> answer:string");
  axllm::Value schema = axllm::to_json_schema(axllm::Core::get(sig, "outputs"));
  if (!axllm::Core::truthy(axllm::Core::get(axllm::Core::get(schema, "properties"), "answer"))) return 1;
  std::cout << "cpp-signature-schema-ok\n";
}
`

const cppAxGenScriptedClientToolExample = `#include "axllm/axllm.hpp"
#include <iostream>

struct ScriptedClient : axllm::AIClient {
  int calls = 0;

  axllm::Value complete(axllm::Value) override {
    calls += 1;
    if (calls == 1) {
      return axllm::object({
        {"content", ""},
        {"function_calls", axllm::array({
          axllm::object({{"id", "call_1"}, {"name", "search"}, {"params", axllm::object({{"query", "ax docs"}})}})
        })}
      });
    }
    return axllm::object({{"content", "Answer: Found Ax docs"}});
  }
};

int main() {
  axllm::Value parameters = axllm::object({
    {"type", "object"},
    {"properties", axllm::object({{"query", axllm::object({{"type", "string"}})}})},
    {"required", axllm::array({"query"})}
  });
  axllm::Value searches = axllm::array({});
  axllm::Tool search("search", "Search docs", parameters, [&searches](axllm::Value args) {
    axllm::Core::append(searches, args);
    return axllm::object({{"title", "Ax docs"}});
  });
  auto qa = axllm::ax("query:string -> answer:string")
      .add_tool(search)
      .add_assert(axllm::object({{"field", "answer"}, {"contains", "Ax"}, {"message", "answer should mention Ax"}}))
      .add_field_transform("answer", "trim");
  ScriptedClient client;
  axllm::Value out = qa.forward(client, axllm::object({{"query", "ax docs"}}));
  if (!axllm::equal(axllm::Core::get(out, "answer"), "Found Ax docs")) return 1;
  // The tool ran once, with the model's arguments.
  if (!axllm::equal(searches, axllm::array({axllm::object({{"query", "ax docs"}})}))) {
    std::cerr << "search did not run once: " << axllm::stringify(searches) << "\n";
    return 1;
  }
  if (axllm::Core::truthy(axllm::Core::is_none(axllm::Core::get(qa.get_traces(), 0)))) return 1;
  std::cout << "cpp-axgen-ok\n";
}
`

const cppAxGenStreamingNoKeyExample = `#include "axllm/axllm.hpp"
#include <cctype>
#include <iostream>
#include <map>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

// Streams one scripted answer per request as OpenAI SSE chunks of a few
// characters, the way a provider streams text.
struct ScriptedStream : axllm::Transport {
  std::vector<std::string> answers;
  std::vector<axllm::Value> requests;

  explicit ScriptedStream(std::vector<std::string> scripted) : answers(std::move(scripted)) {}

  axllm::Value call(axllm::Value) override { return axllm::Value::object(); }

  void stream(axllm::Value request, axllm::AxTransportStreamHandler handler) override {
    requests.push_back(request);
    const std::string answer = answers.at(requests.size() - 1);
    for (std::size_t at = 0; at < answer.size(); at += 5) {
      if (!handler(chunk(axllm::object({{"content", answer.substr(at, 5)}}), axllm::Value()))) return;
    }
    if (!handler(chunk(axllm::Value::object(), "stop"))) return;
    handler(std::string("data: [DONE]\n\n"));
  }

  static std::string chunk(axllm::Value delta, axllm::Value finish_reason) {
    axllm::Value choice = axllm::object({{"index", 0}, {"delta", delta}, {"finish_reason", finish_reason}});
    axllm::Value event = axllm::object({{"id", "chatcmpl_story"}, {"model", "gpt-5.4-mini"}, {"choices", axllm::array({choice})}});
    return "data: " + axllm::stringify(event) + "\n\n";
  }

  bool sent(std::size_t index, const std::string& text) const {
    return index < requests.size() && axllm::stringify(requests[index]).find(text) != std::string::npos;
  }
};

struct Interrupted {};

int main() {
  ScriptedStream transport({
      "Title: night watch\nStory: A dragon guards the lighthouse.",
      "Title: night watch\nStory: The cat keeps the lamp lit through every storm while the keeper sleeps.",
      "Title: night watch\nStory: The cat keeps the lamp lit.",
      "Title: cut short\nStory: This run stops early.",
      "Title: cut short\nStory: This handler gives up.",
      "Title: calm sea\nStory: The sea rests under a quiet moon.",
      "Title: still water\nStory: The pond holds the sky.",
      "Title: still water\nStory: The reeds stay quiet.",
      "Title: paper boat\nStory: The boat sails the gutter.",
      "Title: paper boat\nStory: The boat carries a letter.",
      "Title: paper boat\nStory: Rain folds the boat flat.",
  });
  axllm::OpenAICompatibleClient client(axllm::object({{"api_key", "test-key"}, {"model", "gpt-5.4-mini"}}), &transport);
  auto story = axllm::ax("topic:string -> title:string, story:string");

  // A callable streaming assertion checks the story as it streams; a failure
  // retries the attempt with the message as the correction.
  story.add_streaming_assert("story", [](const std::string& text, bool) -> axllm::Value {
    if (text.find("dragon") == std::string::npos) return true;
    return "Keep dragons out of the story.";
  });
  // A Feedback processor sends its note back to the model for another step,
  // whose answer replaces this one, as TypeScript's addFieldProcessor does.
  story.add_field_processor(
      "story",
      [](const axllm::Value& value, const axllm::AxFieldProcessorContext&) -> axllm::Value {
        std::istringstream words(axllm::display(value));
        int count = 0;
        for (std::string word; words >> word;) ++count;
        if (count <= 8) return nullptr;
        return "Answer again in at most 8 words.";
      },
      axllm::AxFieldProcessorMode::Feedback);
  // A streaming field processor sees the story's text so far as it streams.
  std::vector<std::string> seen;
  bool saw_done = false;
  story.add_streaming_field_processor("story", [&](const axllm::Value& text, const axllm::AxFieldProcessorContext& context) -> axllm::Value {
    seen.push_back(axllm::display(text));
    saw_done = saw_done || context.done;
    return nullptr;
  });
  // A Transform processor rewrites the final title, with the output at hand;
  // streaming holds the title back and sends it once, rewritten.
  bool title_saw_story = false;
  story.add_field_processor(
      "title",
      [&](const axllm::Value& value, const axllm::AxFieldProcessorContext& context) -> axllm::Value {
        title_saw_story = context.done && axllm::Core::get(context.values, "story").is_string();
        std::string title = axllm::display(value);
        bool word_start = true;
        for (char& c : title) {
          if (word_start) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
          word_start = c == ' ';
        }
        return title;
      },
      axllm::AxFieldProcessorMode::Transform);

  // Merge each index's deltas (strings append, other values replace) and
  // start over when the version changes: the assertion's retry and the
  // feedback step each start a new version.
  axllm::Value merged = axllm::Value::object();
  int64_t version = 0;
  axllm::Value output = story.streaming_forward(
      client, axllm::object({{"topic", "a lighthouse keeper's cat"}}), axllm::Value::object(),
      [&](const axllm::AxGenDelta& delta) {
        if (delta.version != version) {
          merged = axllm::Value::object();
          version = delta.version;
        }
        for (const auto& key : axllm::Core::iter(delta.delta)) {
          std::string field = axllm::display(key);
          axllm::Value value = axllm::Core::get(delta.delta, field);
          axllm::Value previous = axllm::Core::get(merged, field);
          bool append = value.is_string() && (previous.is_null() || previous.is_string());
          axllm::Core::set(merged, field, append ? axllm::Value(axllm::display(previous) + axllm::display(value)) : value);
        }
        return true;
      });
  const std::string title = axllm::display(axllm::Core::get(output, "title"));
  const std::string text = axllm::display(axllm::Core::get(output, "story"));
  if (title != "Night Watch" || text != "The cat keeps the lamp lit.") return 1;
  if (axllm::display(axllm::Core::get(merged, "title")) != title || axllm::display(axllm::Core::get(merged, "story")) != text) return 2;
  if (version != 2 || transport.requests.size() != 3) return 3;
  if (!transport.sent(1, "Keep dragons out of the story.") || !transport.sent(2, "Answer again in at most 8 words.")) return 4;
  if (seen.empty() || !saw_done || !title_saw_story) return 5;

  // Returning false stops the run: the stream closes, nothing is thrown, and
  // the result is what was merged so far.
  axllm::Value partial = story.streaming_forward(
      client, axllm::object({{"topic", "a short one"}}), axllm::Value::object(),
      [](const axllm::AxGenDelta&) { return false; });
  const std::string partial_story = axllm::display(axllm::Core::get(partial, "story"));
  if (transport.requests.size() != 4 || partial_story.empty() || std::string("This run stops early.").rfind(partial_story, 0) != 0) return 6;

  // An exception from the handler stops the run and reaches the caller as is.
  try {
    story.streaming_forward(client, axllm::object({{"topic", "a short one"}}), axllm::Value::object(),
                            [](const axllm::AxGenDelta&) -> bool { throw Interrupted{}; });
    return 7;
  } catch (const Interrupted&) {
  }
  if (transport.requests.size() != 5) return 8;

  // A cancelled token stops the run before a request goes out.
  axllm::AxCancellationToken token;
  token.cancel("user left");
  try {
    story.streaming_forward(client, axllm::object({{"topic", "a short one"}}), axllm::Value::object(),
                            [](const axllm::AxGenDelta&) { return true; }, &token);
    return 9;
  } catch (const axllm::AxAIServiceAbortedError&) {
  }
  if (transport.requests.size() != 5) return 10;

  // Under run control the model call streams through the run's response
  // boundary, where queued steering joins the request, and the control hears
  // the run's lifecycle.
  std::vector<std::string> lifecycle;
  auto listen = [&lifecycle](const axllm::AxRunControl& run) {
    run.on_event([&lifecycle](axllm::Value event) {
      std::string type = axllm::display(axllm::Core::get(event, "type"));
      if (type == "started" || type == "completed" || type == "failed" || type == "aborted") lifecycle.push_back(type);
    });
  };
  auto control = axllm::run_control();
  listen(control);
  control.steer("Keep it gentle.");
  int steered_deltas = 0;
  axllm::Value calm = story.streaming_forward(
      client, axllm::object({{"topic", "a calm sea"}}), axllm::object({{"control", control.value()}}),
      [&](const axllm::AxGenDelta&) {
        ++steered_deltas;
        return true;
      });
  if (!transport.sent(5, "Keep it gentle.") || steered_deltas < 2) return 11;
  if (axllm::display(axllm::Core::get(calm, "story")) != "The sea rests under a quiet moon.") return 12;
  if (lifecycle != std::vector<std::string>{"started", "completed"}) return 13;

  // A handler that stops a controlled run early, by returning false or by
  // throwing, ends the run with an aborted event rather than failed.
  lifecycle.clear();
  auto stopped = axllm::run_control();
  listen(stopped);
  story.streaming_forward(client, axllm::object({{"topic", "still water"}}), axllm::object({{"control", stopped.value()}}),
                          [](const axllm::AxGenDelta&) { return false; });
  if (lifecycle != std::vector<std::string>{"started", "aborted"}) return 14;
  lifecycle.clear();
  auto interrupted = axllm::run_control();
  listen(interrupted);
  try {
    story.streaming_forward(client, axllm::object({{"topic", "still water"}}), axllm::object({{"control", interrupted.value()}}),
                            [](const axllm::AxGenDelta&) -> bool { throw Interrupted{}; });
    return 15;
  } catch (const Interrupted&) {
  }
  if (lifecycle != std::vector<std::string>{"started", "aborted"} || transport.requests.size() != 8) return 16;

  // A caching function, as TypeScript's cachingFunction: fn(key, nullptr)
  // returns a stored output (std::nullopt is a miss) and fn(key, &output)
  // stores one. A stored output comes back without a request, and
  // streaming_forward sends it as one delta.
  std::map<std::string, axllm::Value> shelf;
  int shelf_reads = 0;
  axllm::AxCachingFunction shelf_cache = [&](const std::string& key, const axllm::Value* output) -> std::optional<axllm::Value> {
    if (output != nullptr) {
      shelf[key] = *output;
      return std::nullopt;
    }
    ++shelf_reads;
    auto stored = shelf.find(key);
    if (stored == shelf.end()) return std::nullopt;
    return stored->second;
  };
  auto boat = axllm::ax("topic:string -> title:string, story:string");
  boat.set_caching_function(shelf_cache);
  const axllm::Value paper_boat = axllm::object({{"topic", "a paper boat"}});
  axllm::Value fresh = boat.streaming_forward(client, paper_boat, axllm::Value::object(), [](const axllm::AxGenDelta&) { return true; });
  if (transport.requests.size() != 9 || shelf.size() != 1) return 17;
  std::vector<axllm::AxGenDelta> replayed;
  axllm::Value replay = boat.streaming_forward(client, paper_boat, axllm::Value::object(), [&](const axllm::AxGenDelta& delta) {
    replayed.push_back(delta);
    return true;
  });
  if (replayed.size() != 1 || !axllm::equal(replayed[0].delta, fresh) || !axllm::equal(replay, fresh)) return 18;
  if (!axllm::equal(boat.forward(client, paper_boat), fresh) || transport.requests.size() != 9 || shelf_reads != 3) return 19;

  // A call's own caching function comes first. It is passed as a run control
  // is: a handle's value() in the call options.
  std::map<std::string, axllm::Value> drawer;
  auto drawer_cache = axllm::caching_function([&](const std::string& key, const axllm::Value* output) -> std::optional<axllm::Value> {
    if (output != nullptr) {
      drawer[key] = *output;
      return std::nullopt;
    }
    auto stored = drawer.find(key);
    if (stored == drawer.end()) return std::nullopt;
    return stored->second;
  });
  axllm::Value drawn = boat.forward(client, paper_boat, axllm::object({{"caching_function", drawer_cache.value()}, {"stream", true}}));
  if (transport.requests.size() != 10 || drawer.size() != 1 || shelf_reads != 3 || axllm::equal(drawn, fresh)) return 20;

  // The process-wide caching function applies when neither the call nor the
  // AxGen sets one, and an empty function clears it.
  auto plain = axllm::ax("topic:string -> title:string, story:string");
  axllm::set_caching_function(shelf_cache);
  axllm::Value shelved = plain.forward(client, paper_boat, axllm::object({{"stream", true}}));
  axllm::set_caching_function({});
  if (!axllm::equal(shelved, fresh) || transport.requests.size() != 10 || shelf_reads != 4) return 21;
  plain.forward(client, paper_boat, axllm::object({{"stream", true}}));
  if (transport.requests.size() != 11 || shelf_reads != 4) return 22;
  std::cout << "cpp-axgen-streaming-ok " << title << ": " << text << "\n";
}
`

const cppAxGenOpenAIExample = `#include "axllm/axllm.hpp"
#include <cstdlib>
#include <iostream>

int main() {
  const char* key = std::getenv("OPENAI_API_KEY");
  if (key == nullptr || std::string(key).empty()) key = std::getenv("OPENAI_APIKEY");
  if (key == nullptr || std::string(key).empty()) {
    std::cerr << "Set OPENAI_API_KEY to run this provider API example.\n";
    return 2;
  }

  auto client = axllm::ai("openai", axllm::object({
    {"api_key", key},
    {"model", std::getenv("AX_OPENAI_MODEL") ? std::getenv("AX_OPENAI_MODEL") : "gpt-5.6-luna"}
  }));
  auto program = axllm::ax("question:string -> answer:string");
  axllm::Value out = program.forward(*client, axllm::object({
    {"question", "In one sentence, explain Ax as a language-agnostic LLM programming library."}
  }), axllm::object({
    {"promptCacheKey", "ax-openai-example"},
    {"contextCache", axllm::object({})}
  }));
  std::cout << axllm::stringify(out) << "\n";
}
`

const cppVertexGeminiExample = `#include "axllm/axllm.hpp"
#include <cstdlib>
#include <iostream>
#include <string>

const char* required(const char* name) {
  const char* value = std::getenv(name);
  if (value == nullptr || std::string(value).empty()) {
    std::cerr << "Set " << name << " to run this Vertex provider API example.\n";
    std::exit(2);
  }
  return value;
}

int main() {
  const char* model = std::getenv("AX_VERTEX_MODEL");
  axllm::GoogleGeminiClient client(axllm::object({
    {"api_key", required("GOOGLE_VERTEX_ACCESS_TOKEN")},
    {"project_id", required("GOOGLE_PROJECT_ID")},
    {"region", required("GOOGLE_REGION")},
    {"model", model == nullptr || std::string(model).empty() ? "gemini-3.5-flash" : model}
  }));
  axllm::Value out = client.chat(axllm::object({
    {"chat_prompt", axllm::array({
      axllm::object({{"role", "user"}, {"content", "Reply with the word ready."}})
    })}
  }));
  std::cout << axllm::stringify(out) << "\n";
}
`

const cppProviderMappingNoKeyExample = `#include "axllm/axllm.hpp"
#include <iostream>

struct ScriptedTransport : axllm::Transport {
  axllm::Value call(axllm::Value) override {
    return axllm::object({
      {"status", 200},
      {"json", axllm::object({
        {"id", "chatcmpl_example"},
        {"model", "gpt-5.4-mini"},
        {"choices", axllm::array({
          axllm::object({
            {"index", 0},
            {"finish_reason", "stop"},
            {"message", axllm::object({{"content", "hello from scripted transport"}})}
          })
        })},
        {"usage", axllm::object({{"prompt_tokens", 1}, {"completion_tokens", 2}, {"total_tokens", 3}})}
      })}
    });
  }
};

int main() {
  ScriptedTransport transport;
  std::vector<axllm::AxUsageEvent> events;
  axllm::set_usage_observer([&events](axllm::AxUsageEvent event) {
    events.push_back(std::move(event));
  });
  axllm::OpenAICompatibleClient service(axllm::object({
    {"model", "gpt-5.4-mini"},
    {"api_key", "test-key"},
    {"usageContext", axllm::object({{"tenantId", "tenant-1"}, {"feature", "no-key-example"}})}
  }), &transport);
  axllm::Value response = service.chat(axllm::object({
    {"chat_prompt", axllm::array({axllm::object({{"role", "user"}, {"content", "hello"}})})}
  }), axllm::object({
    {"usageContext", axllm::object({{"userId", "user-1"}, {"requestId", "request-1"}})}
  }));
  axllm::set_usage_observer({});
  axllm::Value first = axllm::Core::get(axllm::Core::get(response, "results"), 0);
  if (!axllm::equal(axllm::Core::get(first, "content"), "hello from scripted transport")) return 1;
  if (events.size() != 1 || !axllm::equal(
      axllm::Core::get(axllm::Core::get(events[0], "context"), "tenantId"), "tenant-1")) return 2;
  std::cout << "cpp-axai-ok\n";
}
`

const cppAxFlowProgramGraphExample = `#include "axllm/axllm.hpp"
#include <iostream>

struct ScriptedClient : axllm::AIClient {
  axllm::Value complete(axllm::Value) override {
    return axllm::object({{"content", "Answer: Paris"}});
  }
};

int main() {
  axllm::AxGen qa = axllm::ax("question:string -> answer:string");
  axllm::AxFlow program = axllm::flow(axllm::object({{"id", "example.flow"}})).execute("qa", qa).returns(axllm::object({{"answer", "answer"}}));
  ScriptedClient client;
  axllm::Value out = program.forward(client, axllm::object({{"question", "Capital of France?"}}));
  if (!axllm::equal(axllm::Core::get(out, "answer"), "Paris")) return 1;
  if (!axllm::equal(axllm::Core::get(axllm::Core::get(axllm::Core::get(program.get_plan(), "steps"), 0), "name"), "qa")) return 2;
  std::cout << "cpp-axflow-ok\n";
}
`

const cppFlowMermaidExample = `#include "axllm/axllm.hpp"
#include <iostream>

int main() {
  const std::string source = R"(flowchart TD
  %%ax classify: requestText:string -> route:class "support, sales"
  %%ax reply: requestText:string -> replyText:string(max 300)
  classify{route} -->|support| reply)";
  auto program = axllm::flow(source);
  const std::string rendered = program.str();
  if (rendered.find("%%ax reply: requestText:string -> replyText:string(max 300)") == std::string::npos) return 1;
  if (rendered.find("classify -->|support| reply") == std::string::npos) return 2;
  if (axllm::flow(rendered).str() != rendered) return 3;
  std::cout << "cpp-flow-mermaid-ok\n";
}
`

const cppRuntimeAdapterExample = `#include "axllm/axllm.hpp"
#include <iostream>

struct DemoSession : axllm::AxCodeSession {
  axllm::Value globals;
  axllm::Value create_options;
  bool closed = false;

  DemoSession(axllm::Value globals_, axllm::Value options_) : globals(std::move(globals_)), create_options(std::move(options_)) {}

  axllm::Value execute(axllm::Value code, axllm::Value options = axllm::Value::object()) override {
    if (!axllm::Core::truthy(axllm::Core::map_contains(options, "reservedNames"))) throw axllm::AxError("fixture", "missing reservedNames");
    if (axllm::equal(code, "timeout()")) return axllm::RuntimeEnvelope::timeout("demo timeout");
    axllm::Core::set(globals, "answer", "runtime");
    return axllm::RuntimeEnvelope::final_payload({axllm::object({{"answer", axllm::Core::get(globals, "answer")}})});
  }

  axllm::Value inspect(axllm::Value = axllm::Value::object()) override { return globals; }
  axllm::Value snapshot_globals(axllm::Value = axllm::Value::object()) override {
    return axllm::object({{"version", 1}, {"bindings", globals}, {"globals", globals}, {"closed", closed}});
  }
  axllm::Value patch_globals(axllm::Value snapshot, axllm::Value options = axllm::Value::object()) override {
    globals = axllm::Core::get(snapshot, "bindings", axllm::Value::object());
    return snapshot_globals(options);
  }
  axllm::Value close() override {
    closed = true;
    return axllm::object({{"closed", true}});
  }
};

struct DemoRuntime : axllm::AxCodeRuntime {
  axllm::RuntimeCapabilities capabilities;
  std::vector<std::unique_ptr<DemoSession>> sessions;

  DemoRuntime() {
    capabilities.language = "Python";
    capabilities.snapshot = true;
    capabilities.patch = true;
  }

  std::string language() const override { return "Python"; }
  axllm::AxCodeSession* create_session(axllm::Value globals, axllm::Value options = axllm::Value::object()) override {
    sessions.push_back(std::make_unique<DemoSession>(std::move(globals), std::move(options)));
    return sessions.back().get();
  }
};

int main() {
  DemoRuntime runtime;
  auto qa = axllm::agent("question:string -> answer:string", axllm::object({{"runtime", axllm::object({{"language", "Python"}})}}));
  axllm::Value out = qa.test(runtime, "final()", axllm::object({{"question", "adapter"}}));
  if (!axllm::equal(axllm::Core::get(out, "kind"), "final")) return 1;
  if (!runtime.sessions.back()->closed) return 2;

  auto runner = axllm::agent("question:string -> answer:string", axllm::object({{"runtime", axllm::object({{"language", "Python"}})}}));
  axllm::Value step = runner.execute_actor_step(runtime, "final()", axllm::object({{"question", "adapter"}}));
  if (!axllm::equal(axllm::Core::get(step, "kind"), "final")) return 3;
  axllm::Value snapshot = runner.export_session_state();
  runner.restore_session_state(snapshot);
  axllm::Value timeout = runner.execute_actor_step(runtime, "timeout()", axllm::object({{"question", "adapter"}}));
  if (!axllm::equal(axllm::Core::get(timeout, "error_category"), "timeout")) return 4;
  std::cout << "cpp-runtime-adapter-ok\n";
}
`

const cppRuntimeProtocolExample = `#include "axllm/axllm.hpp"
#include <iostream>

struct ScriptedRuntimeTransport : axllm::RuntimeTransport {
  int next_session = 0;

  axllm::Value call(axllm::Value message) override {
    axllm::Value id = axllm::Core::get(message, "id");
    axllm::Value op = axllm::Core::get(message, "op");
    if (axllm::equal(op, "capabilities")) {
      return axllm::object({{"id", id}, {"ok", true}, {"result", axllm::object({{"language", "JavaScript"}, {"usage_instructions", "scripted protocol"}})}});
    }
    if (axllm::equal(op, "create_session")) {
      std::string session_id = "s" + std::to_string(++next_session);
      return axllm::object({{"id", id}, {"ok", true}, {"session_id", session_id}, {"result", axllm::object({{"session_id", session_id}})}});
    }
    if (axllm::equal(op, "execute")) {
      return axllm::object({{"id", id}, {"ok", true}, {"result", axllm::object({{"type", "final"}, {"args", axllm::array({axllm::object({{"answer", "protocol"}})})}})}});
    }
    if (axllm::equal(op, "snapshot_globals")) {
      return axllm::object({{"id", id}, {"ok", true}, {"result", axllm::object({{"version", 1}, {"bindings", axllm::object({{"answer", "protocol"}})}, {"globals", axllm::object({{"answer", "protocol"}})}})}});
    }
    if (axllm::equal(op, "patch_globals")) {
      axllm::Value payload = axllm::Core::get(message, "payload", axllm::Value::object());
      return axllm::object({{"id", id}, {"ok", true}, {"result", axllm::Core::get(payload, "globals", axllm::Value::object())}});
    }
    if (axllm::equal(op, "inspect_globals")) {
      return axllm::object({{"id", id}, {"ok", true}, {"result", axllm::object({{"answer", "protocol"}})}});
    }
    if (axllm::equal(op, "close")) {
      return axllm::object({{"id", id}, {"ok", true}, {"result", axllm::object({{"closed", true}})}});
    }
    if (axllm::equal(op, "shutdown")) {
      return axllm::object({{"id", id}, {"ok", true}, {"result", axllm::object({{"shutdown", true}})}});
    }
    return axllm::object({{"id", id}, {"ok", false}, {"error", axllm::object({{"category", "protocol"}, {"message", "unknown op"}})}});
  }
};

int main() {
  ScriptedRuntimeTransport transport;
  axllm::RuntimeProtocolClient runtime(transport);
  auto qa = axllm::agent("question:string -> answer:string", axllm::object({{"runtime", axllm::object({{"language", "JavaScript"}})}}));
  axllm::Value out = qa.test(runtime, "final()", axllm::object({{"question", "protocol"}}));
  if (!axllm::equal(axllm::Core::get(out, "kind"), "final")) return 1;
  auto runner = axllm::agent("question:string -> answer:string", axllm::object({{"runtime", axllm::object({{"language", "JavaScript"}})}}));
  axllm::Value step = runner.execute_actor_step(runtime, "final()", axllm::object({{"question", "protocol"}}));
  if (!axllm::equal(axllm::Core::get(step, "kind"), "final")) return 2;
  axllm::Value snapshot = runner.export_session_state();
  runner.restore_session_state(snapshot);
  axllm::Value inspected = runner.inspect_runtime();
  if (!axllm::equal(axllm::Core::get(inspected, "answer"), "protocol")) return 3;
  axllm::Value closed = runner.close_runtime_session();
  if (!axllm::equal(axllm::Core::get(closed, "closed"), true)) return 4;
  runtime.shutdown();
  std::cout << "cpp-runtime-protocol-ok\n";
}
`

const cppOptimizerArtifactExample = `#include "axllm/axllm.hpp"
#include <iostream>

struct ScriptedOptimizer : axllm::OptimizerEngine {
  std::string name() const override { return "fixture"; }
  std::string version() const override { return "1"; }
  axllm::Value optimize(axllm::Value) override {
    return axllm::object({
      {"componentMap", axllm::object({{"qa::instruction", "Prefer artifact-backed answers."}})},
      {"metadata", axllm::object({
        {"evidence", axllm::object({{"avg", 1}})},
        {"provenance", axllm::object({{"sourceProgramKind", "axgen"}})}
      })}
    });
  }
};

static bool has_instruction(const axllm::AxGen& gen, const std::string& value) {
  axllm::Value components = gen.get_optimizable_components();
  for (int i = 0; ; ++i) {
    axllm::Value item = axllm::Core::get(components, i);
    if (axllm::Core::truthy(axllm::Core::is_none(item))) break;
    if (axllm::equal(axllm::Core::get(item, "id"), "qa::instruction") &&
        axllm::equal(axllm::Core::get(item, "current"), value)) return true;
  }
  return false;
}

int main() {
  axllm::AxGen qa = axllm::ax("question:string -> answer:string", axllm::object({{"id", "qa"}, {"instruction", "Base."}}));
  ScriptedOptimizer engine;
  axllm::Value artifact = qa.optimize_with(engine, axllm::Value::array(), axllm::object({{"apply", false}}));
  if (!has_instruction(qa, "Base.")) return 1;
  qa.apply_optimization(axllm::Value(axllm::stringify(artifact)));
  if (!has_instruction(qa, "Prefer artifact-backed answers.")) return 2;
  std::cout << "cpp-optimizer-artifact-ok\n";
}
`

const pyProviderStreamNoKeyExample = `from axllm import AxAIServiceNetworkError, OpenAICompatibleClient, set_usage_observer


def scripted_transport(request):
    return {
        "status": 200,
        "body": (
            'data: {"id":"chatcmpl_stream","model":"gpt-5.4-mini","choices":[{"index":0,"delta":{"content":"hel"}}]}' + "\n\n"
            'data: {"id":"chatcmpl_stream","model":"gpt-5.4-mini","choices":[{"index":0,"delta":{"content":"lo"},"finish_reason":"stop"}]}' + "\n\n"
            'data: {"id":"chatcmpl_stream","model":"gpt-5.4-mini","choices":[],"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":3}}' + "\n\n"
            "data: [DONE]\n\n"
        ),
    }


client = OpenAICompatibleClient(api_key="test-key", model="gpt-5.4-mini", transport=scripted_transport)
usage_events = []
set_usage_observer(usage_events.append)
events = list(client.stream({"chat_prompt": [{"role": "user", "content": "stream"}]}))
set_usage_observer(None)
text = "".join((result.get("content") or "") for event in events for result in event["results"][:1])
assert text == "hello", events
assert len(usage_events) == 1, usage_events

closed = False
def incremental_transport(request):
    body = (
        'data: {"id":"chatcmpl_cancel","model":"gpt-5.4-mini","choices":[{"index":0,"delta":{"content":"first 🌍"}}]}\r\n\r\n'
        'data: {"id":"chatcmpl_cancel","model":"gpt-5.4-mini","choices":[{"index":0,"delta":{"content":"second"}}]}\r\n\r\n'
    ).encode()
    def chunks():
        global closed
        try:
            for byte in body:
                yield bytes([byte])
        finally:
            closed = True
    return chunks()

cancel_client = OpenAICompatibleClient(api_key="test-key", model="gpt-5.4-mini", transport=incremental_transport)
cancel_stream = cancel_client.stream({"chat_prompt": [{"role": "user", "content": "cancel"}]})
assert next(cancel_stream)["results"][0]["content"] == "first 🌍"
cancel_stream.close()
assert closed, "consumer cancellation did not close the upstream stream"

attempts = 0
def failing_transport(request):
    global attempts
    attempts += 1
    def chunks():
        yield b'data: {"id":"chatcmpl_failure","model":"gpt-5.4-mini","choices":[{"index":0,"delta":{"content":"delivered"}}]}\n\n'
        raise AxAIServiceNetworkError("upstream closed", retryable=True)
    return chunks()

failure_client = OpenAICompatibleClient(api_key="test-key", model="gpt-5.4-mini", transport=failing_transport)
failure_stream = failure_client.stream({"chat_prompt": [{"role": "user", "content": "fail"}]})
assert next(failure_stream)["results"][0]["content"] == "delivered"
try:
    next(failure_stream)
    raise AssertionError("mid-stream failure was not surfaced")
except AxAIServiceNetworkError:
    pass
assert attempts == 1, "mid-stream failure replayed the request"
print("python-provider-stream-no-key", text)
`

const pyAxFlowOpenAIExample = `import json
import os

from axllm import ai, ax, flow


api_key = os.getenv("OPENAI_API_KEY") or os.getenv("OPENAI_APIKEY")
if not api_key:
    raise SystemExit("Set OPENAI_API_KEY or OPENAI_APIKEY to run this provider API example.")

client = ai(
    "openai",
    api_key=api_key,
    model=os.getenv("AX_OPENAI_MODEL", "gpt-5.4-mini"),
    model_config={"temperature": 0},
)
outline = ax("topic:string -> outline:string")
program = (
    flow({"id": "examples.openaiApiFlow"})
    .execute("outline", outline)
    .map("summary", lambda state: {"summary": "Generated outline with typed Ax program steps."})
    .returns({"outline": "outline", "summary": "summary"})
)
output = program.forward(client, {"topic": "how Ax composes typed LLM programs"})

assert all(output.get(key) for key in ("outline", "summary")), output
print(json.dumps(output, indent=2, sort_keys=True))
`

const pyAudioResponsesMappingExample = `import json

from axllm import OpenAIResponsesClient


transport_requests = []


def scripted_transport(request):
    transport_requests.append(request)
    if request["url"].endswith("/chat/completions"):
        return {"status": 200, "json": {"choices": [{"message": {"audio": {"data": "base64-speech"}}}]}}
    if request["url"].endswith("/audio/transcriptions"):
        return {
            "status": 200,
            "json": {"text": "hello world", "language": "en", "duration": 1.25},
        }
    raise RuntimeError(f"unexpected request: {request}")


client = OpenAIResponsesClient(api_key="test-key", transport=scripted_transport)
speech = client.speak({"text": "hello", "voice": "alloy", "format": "mp3"})
transcript = client.transcribe(
    {"audio": "base64-audio", "language": "en", "format": "json"}
)
assert speech["data"] == "base64-speech", speech
assert transcript["text"] == "hello world", transcript

print("normalized output:")
print(json.dumps({"speak": speech, "transcribe": transcript}, indent=2, sort_keys=True))
print("transport requests:")
print(json.dumps(transport_requests, indent=2, sort_keys=True))
`

const pyAudioHTTPRoundtripExample = `"""Drive transcribe()/speak() through the REAL urllib transport against an
in-process loopback server, exercising the wire-level encoders the conformance
ScriptedTransport bypasses: the multipart/form-data request body (transcribe)
and binary (non-UTF8) response handling (speak). Exits non-zero on any mismatch
so ` + "`axir verify`" + ` fails if either regresses."""

import base64
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

from axllm import OpenAIResponsesClient

# Deliberately non-UTF8 bytes so a UTF-8/JSON decode regression on the binary
# path corrupts them detectably.
audio_bytes = bytes([0, 1, 2, 255, 254, 16, 127])
audio_b64 = base64.b64encode(audio_bytes).decode()
speech_bytes = bytes([255, 216, 255, 0, 17, 34, 254])
want_audio = base64.b64encode(speech_bytes).decode()

state = {"saw_multipart": False, "file_bytes": b""}


def extract_file_bytes(body, content_type):
    boundary = content_type.split("boundary=", 1)[1].encode()
    delimiter = b"--" + boundary
    for segment in body.split(delimiter):
        if b'name="file"' in segment:
            sep = segment.find(b"\r\n\r\n")
            if sep >= 0:
                content = segment[sep + 4 :]
                if content.endswith(b"\r\n"):
                    content = content[:-2]
                return content
    return b""


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length)
        if "transcriptions" in self.path:
            content_type = self.headers.get("Content-Type", "")
            if not content_type.startswith("multipart/form-data; boundary="):
                raise RuntimeError(f"transcribe request was not multipart: {content_type}")
            state["saw_multipart"] = True
            state["file_bytes"] = extract_file_bytes(body, content_type)
            payload = json.dumps(
                {"text": "hello world", "language": "en", "duration": 1.25}
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        elif "speech" in self.path:
            self.send_response(200)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Content-Length", str(len(speech_bytes)))
            self.end_headers()
            self.wfile.write(speech_bytes)
        else:
            self.send_response(404)
            self.end_headers()


server = HTTPServer(("127.0.0.1", 0), Handler)
port = server.server_address[1]
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()

try:
    client = OpenAIResponsesClient(api_key="test-key", base_url=f"http://127.0.0.1:{port}")
    transcript = client.transcribe(
        {"audio": audio_b64, "language": "en", "model": "gpt-4o-mini-transcribe", "format": "json"}
    )
    assert state["saw_multipart"], "loopback server never received a multipart transcribe request"
    assert base64.b64encode(state["file_bytes"]).decode() == audio_b64, (
        f"multipart file bytes mismatch: {state['file_bytes']!r}"
    )
    assert transcript["text"] == "hello world", transcript

    speech = client.speak(
        {"text": "hello", "voice": "alloy", "format": "mp3", "model": "gpt-4o-mini-tts"}
    )
    assert speech["data"] == want_audio, f"speak binary base64 mismatch: {speech}"
finally:
    server.shutdown()

print("audio-http-roundtrip-ok")
`

const pyMCPModernRoundtripExample = `"""Exercise the modern MCP client through a real in-process HTTP loopback."""

import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

from axllm import AxMCPClient, AxMCPStreamableHTTPTransport


class Handler(BaseHTTPRequestHandler):
    calls = 0
    tool_lists = 0
    failures = []

    def log_message(self, *args):
        pass

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        request = json.loads(self.rfile.read(length) or b"{}")
        method = request.get("method")
        params = request.get("params") or {}
        if method == "initialize":
            self.failures.append("modern client sent initialize")
        if method != "server/discover" and "_meta" not in params:
            self.failures.append(f"{method} omitted request _meta")
        Handler.calls += 1
        meta = {"io.modelcontextprotocol/serverInfo": {"name": "modern-loopback", "version": f"1.0.{self.calls}"}}
        result = {"resultType": "complete", "_meta": meta}
        if method == "server/discover":
            result = {"resultType": "complete", "supportedVersions": ["2026-07-28"], "capabilities": {"tools": {}, "extensions": {"io.modelcontextprotocol/tasks": {}}}, "ttlMs": 60000, "cacheScope": "public", "_meta": meta}
        elif method == "tools/list":
            Handler.tool_lists += 1
            result.update({
                "tools": [
                    {"name": "start_reindex", "inputSchema": {"type": "object", "properties": {"scope": {"type": "string", "x-mcp-header": "Scope"}}}},
                    {"name": "mrtr_roots_round", "inputSchema": {"type": "object", "properties": {}}},
                ],
                "ttlMs": 60000,
                "cacheScope": "public",
            })
        elif method == "tools/call" and params.get("name") == "start_reindex":
            if self.headers.get("Mcp-Param-Scope") != "all":
                self.failures.append("Mcp-Param-Scope was not propagated")
            result = {"resultType": "task", "taskId": "task-1", "status": "working", "createdAt": "2026-07-29T00:00:00Z", "lastUpdatedAt": "2026-07-29T00:00:00Z", "ttlMs": None, "_meta": meta}
        elif method == "tasks/get":
            result = {"taskId": "task-1", "status": "completed", "createdAt": "2026-07-29T00:00:00Z", "lastUpdatedAt": "2026-07-29T00:00:01Z", "ttlMs": None, "result": {"resultType": "complete", "structuredContent": {"indexed": 42}, "_meta": meta}, "_meta": meta}
        elif method == "tools/call" and "requestState" not in params:
            result = {"resultType": "input_required", "inputRequests": {"roots": {"method": "roots/list"}}, "requestState": "opaque-roots-state", "_meta": meta}
        elif method == "tools/call":
            if params.get("requestState") != "opaque-roots-state" or params.get("inputResponses", {}).get("roots", {}).get("roots", [{}])[0].get("uri") != "file:///workspace":
                self.failures.append("roots MRTR response was not echoed")
            result.update({"structuredContent": {"roots": 1}})
        payload = json.dumps({"jsonrpc": "2.0", "id": request.get("id"), "result": result}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


server = HTTPServer(("127.0.0.1", 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    transport = AxMCPStreamableHTTPTransport(
        f"http://127.0.0.1:{server.server_address[1]}/mcp",
        {"ssrfProtection": {"requireHttps": False, "allowLocalhost": True, "allowPrivateNetworks": True}},
    )
    client = AxMCPClient(transport, {"era": "modern", "roots": [{"uri": "file:///workspace", "name": "workspace"}]})
    client.init()
    assert client.get_era() == "modern"
    client.refresh(force=False)
    task = client.call_tool("start_reindex", {"scope": "all"})
    assert task.get("structuredContent", {}).get("indexed") == 42, task
    roots = client.call_tool("mrtr_roots_round", {})
    assert roots.get("structuredContent", {}).get("roots") == 1, roots
    catalog = client.inspect_catalog()
    assert Handler.tool_lists == 1, "cacheable tools/list was fetched again"
    assert not Handler.failures, Handler.failures
    assert catalog.get("serverInfo", {}).get("version") != "1.0.1", catalog.get("serverInfo")
    client.close()
finally:
    server.shutdown()

print("mcp-modern-roundtrip-ok")
`

const pyMCPSseRoundtripExample = `"""Drive AxMCPStreamableHTTPTransport.send() through the REAL urllib transport
against an in-process loopback server that answers the JSON-RPC POST with
Content-Type: text/event-stream -- the MCP Streamable HTTP SSE path the
ScriptedTransport conformance fixtures bypass. The SSE body interleaves a
notification ahead of the id-matched response, so a transport that ignored the
Content-Type (json.loads on the raw stream) or returned the first data frame
would fail. Exits non-zero on any mismatch so axir verify fails if the SSE
branch regresses."""

import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

from axllm import AxMCPClient, AxMCPStreamableHTTPTransport

SSE_BODY = (
    ": keepalive\n"
    "event: message\n"
    'data: {"jsonrpc":"2.0","method":"notifications/message","params":{"level":"info"}}\n'
    "\n"
    "event: message\n"
    'data: {"jsonrpc":"2.0","id":"ax-sse-1","result":{"ok":true,"protocolVersion":"2025-11-25"}}\n'
    "\n"
)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        request = json.loads(self.rfile.read(length) or b"{}")
        method = request.get("method")
        if method == "server/discover":
            payload = json.dumps({"jsonrpc": "2.0", "id": request.get("id"), "error": {"code": -32601, "message": "Method not found"}}).encode()
            content_type = "application/json"
        elif method == "initialize":
            payload = json.dumps({"jsonrpc": "2.0", "id": request.get("id"), "result": {"protocolVersion": "2025-11-25", "capabilities": {}, "serverInfo": {"name": "legacy-loopback", "version": "1.0.0"}}}).encode()
            content_type = "application/json"
        elif method == "notifications/initialized":
            payload = b""
            content_type = "application/json"
        else:
            payload = SSE_BODY.replace('"ax-sse-1"', json.dumps(request.get("id"))).encode()
            content_type = "text/event-stream"
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        self.send_response(405)
        self.send_header("Content-Length", "0")
        self.end_headers()


server = HTTPServer(("127.0.0.1", 0), Handler)
port = server.server_address[1]
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()

try:
    transport = AxMCPStreamableHTTPTransport(
        f"http://127.0.0.1:{port}/mcp",
        {"ssrfProtection": {"requireHttps": False, "allowLocalhost": True, "allowPrivateNetworks": True}},
    )
    client = AxMCPClient(transport)
    client.init()
    assert client.get_era() == "legacy", f"auto discovery did not fall back: {client.get_era()}"
    response = client.call_tool("noop", {})
    assert response.get("ok") is True, f"SSE result not decoded: {response}"
    client.close()
finally:
    server.shutdown()

print("mcp-sse-roundtrip-ok")
`

const pyStreamHTTPRoundtripExample = `"""Drive a streaming chat through the REAL urllib transport against an
in-process loopback server that returns a spec-legal text/event-stream body
with a MULTI-LINE data: event and CRLF line endings. The conformance
ScriptedTransport only ever feeds single-line data: JSON, so this is the only
end-to-end coverage for the SSE line-folding that src/ax/util/sse.ts performs.
Exits non-zero on any mismatch so ` + "`axir verify`" + ` fails if it regresses."""

import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

from axllm import OpenAICompatibleClient

# One logical chat-completion delta whose JSON is split across two data: lines
# (folded with "\n" into ...,"delta":\n{"content":"Hello "}}), then a normal
# single-line delta accepted at EOF without a trailing delimiter.
EVENT1A = '{"id":"chatcmpl_stream","model":"gpt-5.4-mini","choices":[{"index":0,"delta":'
EVENT1B = '{"content":"Hello 🌍 "}}]}'
EVENT2 = '{"id":"chatcmpl_stream","model":"gpt-5.4-mini","choices":[{"index":0,"delta":{"content":"world"},"finish_reason":"stop"}]}'
SSE_FIRST = (
    "\ufeffdatabase: ignored\r\n"
    + "data: " + EVENT1A + "\r\n"
    + "data: " + EVENT1B + "\r\n"
    + "\r\n"
).encode()
SSE_REST = ("data: " + EVENT2).encode()

# The server holds the rest of the body back until the client has taken the
# first event, and records whether the client did: the order proves incremental
# delivery, so a slow machine cannot fail it. The 30 s bound only runs out when
# the client yields nothing before the body ends.
FIRST_TAKEN = threading.Event()
HELD = {}

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        self.rfile.read(length)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(SSE_FIRST) + len(SSE_REST)))
        self.end_headers()
        for byte in SSE_FIRST:
            self.wfile.write(bytes([byte]))
            self.wfile.flush()
        HELD["incremental"] = FIRST_TAKEN.wait(timeout=30)
        self.wfile.write(SSE_REST)
        self.wfile.flush()


server = HTTPServer(("127.0.0.1", 0), Handler)
port = server.server_address[1]
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()

try:
    client = OpenAICompatibleClient(
        api_key="test-key", base_url=f"http://127.0.0.1:{port}", model="gpt-5.4-mini"
    )
    stream = client.stream({"chat_prompt": [{"role": "user", "content": "stream"}]})
    first = next(stream)
    FIRST_TAKEN.set()
    events = [first, *stream]
    assert HELD.get("incremental"), (
        "first event was not incremental: the client yielded it only after the server sent the rest of the body"
    )
    deltas = [(event.get("results") or [{}])[0].get("content") for event in events]
    deltas = [delta for delta in deltas if delta]
    assert deltas[:1] == ["Hello 🌍 "], (
        f"multi-line data: event was not folded into one JSON value: {deltas}"
    )
    assert "".join(deltas) == "Hello 🌍 world", f"bad stream fold: {deltas}"
finally:
    server.shutdown()

print("stream-http-roundtrip-ok")
`

const pyRealtimeAudioEventsExample = `import json

from axllm import GoogleGeminiClient, ai


grok = ai("grok", model="grok-voice-think-fast-1.0", api_key="test-key")
grok_request = {
    "model": "grok-voice-think-fast-1.0",
    "chat_prompt": [
        {"role": "system", "content": "You are a concise voice agent."},
        {"role": "user", "content": "Say hello."},
    ],
    "audio": {"input": {"sampleRate": 24000}, "output": {"sampleRate": 24000, "voice": "eve"}},
}
grok_events = [
    {"type": "response.output_audio_transcript.delta", "response_id": "grok_rt", "delta": "hello "},
    {"type": "response.output_audio.delta", "response_id": "grok_rt", "delta": "AQI="},
    {
        "type": "response.done",
        "response": {
            "id": "grok_rt",
            "usage": {"input_tokens": 3, "output_tokens": 2, "total_tokens": 5},
        },
    },
]

gemini = GoogleGeminiClient(
    model="gemini-2.5-flash-native-audio-preview-12-2025",
    api_key="test-key",
)
gemini_request = {
    "model": "gemini-2.5-flash-native-audio-preview-12-2025",
    "chat_prompt": [
        {"role": "system", "content": "Answer with audio."},
        {
            "role": "user",
            "content": [
                {"type": "text", "text": "Realtime question"},
                {"type": "audio", "data": "AAAA", "format": "pcm16", "sampleRate": 16000},
            ],
        },
    ],
    "audio": {"output": {"transcript": True, "voice": "Kore"}},
}
gemini_events = [
    {"id": "gemini_live_1", "serverContent": {"outputTranscription": {"text": "spoken "}}},
    {
        "id": "gemini_live_2",
        "serverContent": {
            "modelTurn": {
                "parts": [{"inlineData": {"data": "AQI=", "mimeType": "audio/pcm"}}]
            }
        },
    },
    {
        "id": "gemini_live_3",
        "toolCall": {"functionCalls": [{"name": "lookup", "args": {"q": "ax"}}]},
    },
    {
        "id": "gemini_live_done",
        "serverContent": {"turnComplete": True},
        "usageMetadata": {"promptTokenCount": 3, "candidatesTokenCount": 4, "totalTokenCount": 7},
    },
]

grok_normalized = list(grok.realtime(grok_events))
gemini_normalized = list(gemini.realtime(gemini_events))
assert grok_normalized[-1]["results"][0]["finish_reason"] == "stop", grok_normalized
assert gemini_normalized[-1]["results"][0]["finish_reason"] == "stop", gemini_normalized

print("grok setup:")
print(json.dumps(grok.realtime_audio_setup(grok_request), indent=2, sort_keys=True))
print("grok normalized events:")
print(json.dumps(grok_normalized, indent=2, sort_keys=True))

print("gemini setup:")
print(json.dumps(gemini.realtime_audio_setup(gemini_request), indent=2, sort_keys=True))
print("gemini input messages:")
print(json.dumps(gemini.realtime_audio_input(gemini_request), indent=2, sort_keys=True))
print("gemini normalized events:")
print(json.dumps(gemini_normalized, indent=2, sort_keys=True))
`

const pyRealtimeAudioTurnExample = `"""Drive a realtime audio TURN through the productized realtime_chat() driver
using ScriptedRealtimeTransport: the deterministic, credential-free path that
exercises the full send-setup -> send-input -> fold-events -> merge loop without
a live socket (the live socket path is verified separately against the real API).
Exits non-zero on any mismatch so ` + "`axir verify`" + ` fails if the driver regresses."""

import json

from axllm import OpenAIResponsesClient
from axllm.ai import ScriptedRealtimeTransport

client = OpenAIResponsesClient(model="gpt-realtime-2", api_key="test-key")
request = {
    "model": "gpt-realtime-2",
    "chat_prompt": [
        {"role": "system", "content": "You are a concise voice agent."},
        {"role": "user", "content": "Say hello."},
    ],
    "audio": {"output": {"voice": "alloy"}},
}

# Canned server frames: session handshake, two transcript deltas, an audio delta,
# then the terminal response.done.
inbound = [
    {"type": "session.created"},
    {"type": "session.updated"},
    {"type": "response.output_audio_transcript.delta", "response_id": "rt", "delta": "hel"},
    {"type": "response.output_audio_transcript.delta", "response_id": "rt", "delta": "lo"},
    {"type": "response.output_audio.delta", "response_id": "rt", "delta": "AQI="},
    {
        "type": "response.done",
        "response": {"id": "rt", "usage": {"input_tokens": 3, "output_tokens": 2, "total_tokens": 5}},
    },
]

transport = ScriptedRealtimeTransport(inbound)
final = client.realtime_chat(request, transport=transport)
result = final["results"][0]

sent_types = [event.get("type") for event in transport.sent]
print("driver sent:", json.dumps(sent_types))
print("merged result:", json.dumps(result, sort_keys=True))

# The driver must send the Core-built session.update first, then the input events.
assert sent_types == ["session.update", "conversation.item.create", "response.create"], sent_types
# Transcript deltas concatenated, audio chunk surfaced, turn finished.
assert result["content"] == "hello", result
assert result["finish_reason"] == "stop", result
assert result.get("audio", {}).get("data") == "AQI=", result
from axllm import ai
meta = ai("meta", model="muse-voice-transcribe-1.0", api_key="test-key")
assert meta.realtime_audio_setup({"model": "muse-voice-transcribe-1.0"})["authorization"]["accessToken"] == "Bearer test-key"
custom_meta = ai("meta", model="muse-voice-transcribe-1.0", api_key="test-key", base_url="https://proxy.example/v1")
assert custom_meta._realtime_ws_target("muse-voice-transcribe-1.0")[0] == "wss://proxy.example/v1/asr/realtime"
meta_request = {
    "model": "muse-voice-transcribe-1.0",
    "chat_prompt": [{"role": "user", "content": [{"type": "audio", "data": "AAE=", "format": "pcm16"}]}],
    "audio": {"input": {"sampleRate": 16000, "channels": 1}},
    "model_config": {"realtimeTranscription": {"partialMode": "delta"}},
}
meta_transport = ScriptedRealtimeTransport([
    {"sessionId": "meta-session"},
    {"type": "speechStart", "turnId": "one"},
    {"type": "transcript", "transcript": "Hello"},
    {"type": "transcript", "transcript": " world"},
    {"type": "speaker", "speaker": "A"},
    {"type": "speechStart", "turnId": "two"},
    {"type": "transcript", "transcript": "Second"},
    {"type": "speechComplete", "turnId": "one", "transcript": "Hello world!"},
    {"type": "speechComplete", "turnId": "two", "transcript": "Second turn"},
])
meta_final = meta.realtime_chat(meta_request, transport=meta_transport)
assert meta_final["remote_session_id"] == "meta-session", meta_final
assert [r["content"] for r in meta_final["results"]] == ["Hello world!", "Second turn"], meta_final
assert meta_transport.sent[0]["authorization"]["accessToken"] == "Bearer test-key", meta_transport.sent
assert [e.get("type") for e in meta_transport.sent] == [None, "binary", "endStream"], meta_transport.sent
import base64
import queue
import importlib
wire = importlib.import_module('axllm.ai')

class DuplexProbe:
    instance = None
    def __init__(self, *args):
        DuplexProbe.instance = self
        self.inbound = queue.Queue()
        self.sent = []
        self.closed = False
    def send(self, event):
        self.sent.append(event)
        if 'authorization' in event:
            self.inbound.put({'sessionId': 'duplex'})
        elif event.get('type') == 'binary' and len(self.sent) == 2:
            self.inbound.put({'type': 'transcript', 'transcript': 'wrong hypothesis'})
        elif event.get('type') == 'endStream':
            self.inbound.put({'type': 'transcript', 'transcript': 'Correct final.', 'final': True})
            self.inbound.put(None)
    def recv(self):
        return self.inbound.get(timeout=3)
    def close(self):
        self.closed = True
        self.inbound.put(None)

original_socket = wire._WebSocketRealtimeTransport
wire._WebSocketRealtimeTransport = DuplexProbe
try:
    duplex_request = {**meta_request, 'model_config': {}, 'chat_prompt': [{'role': 'user', 'content': [{'type': 'audio', 'data': base64.b64encode(bytes(9600)).decode(), 'format': 'pcm16'}]}]}
    stream = meta.stream(duplex_request)
    partial = next(stream)
    assert partial['results'][0]['transcript']['text'] == 'wrong hypothesis', partial
    assert not any(x.get('type') == 'endStream' for x in DuplexProbe.instance.sent)
    content = ''.join(r.get('content', '') for chunk in stream for r in chunk['results'])
    assert content == 'Correct final.', content
    assert DuplexProbe.instance.closed
    stream = meta.stream(duplex_request)
    next(stream)
    stream.close()
    assert DuplexProbe.instance.closed
    assert not any(x.get('type') == 'endStream' for x in DuplexProbe.instance.sent)
finally:
    wire._WebSocketRealtimeTransport = original_socket
class EarlyCloseProbe(DuplexProbe):
    def send(self, event):
        super().send(event)
        if event.get('type') == 'binary':
            self.inbound.put(None)

wire._WebSocketRealtimeTransport = EarlyCloseProbe
try:
    for streaming in (False, True):
        try:
            if streaming:
                list(meta.stream(duplex_request))
            else:
                meta.realtime_chat(duplex_request)
        except Exception as error:
            assert 'closed before audio upload completed' in str(error), error
        else:
            raise AssertionError('early close accepted an incomplete upload')
finally:
    wire._WebSocketRealtimeTransport = original_socket
# Gemini Live extended thinking: an acknowledgement turn ends IN_PROGRESS and the
# answer follows in a second turn, so the driver must keep reading past it.
gemini = ai("google-gemini", model="gemini-3.8-live-extended-thinking", api_key="test-key")
gemini_transport = ScriptedRealtimeTransport([
    {"setupComplete": {}},
    {"serverContent": {"outputTranscription": {"text": "Let me think."}}},
    {"serverContent": {"turnComplete": True, "interactionStatus": "IN_PROGRESS"}},
    {"serverContent": {"outputTranscription": {"text": "Hello there."}}},
    {"serverContent": {"modelTurn": {"parts": [{"inlineData": {"mimeType": "audio/pcm", "data": "AQI="}}]}}},
    {"serverContent": {"turnComplete": True, "interactionStatus": "IDLE"}},
])
gemini_final = gemini.realtime_chat(
    {"model": "gemini-3.8-live-extended-thinking", "chat_prompt": [{"role": "user", "content": "Say hello."}]},
    transport=gemini_transport,
)
gemini_result = gemini_final["results"][0]
assert gemini_result["content"] == "Let me think. Hello there.", gemini_result
assert gemini_result["finish_reason"] == "stop", gemini_result
assert gemini_result.get("audio", {}).get("data") == "AQI=", gemini_result
from axllm import AxMemory
memory = AxMemory()
memory.update_result({"thought_blocks": [{"id": "r", "data": "Plan"}], "images": [{"id": "image", "data": "partial"}]})
memory.update_result({"thought_blocks": [{"id": "r", "data": "Plan.", "summary": "Plan.", "encrypted_content": "opaque"}]})
assert memory.get_last()["response"]["thought_blocks"] == [{"id": "r", "data": "Plan.", "summary": "Plan.", "encrypted_content": "opaque"}]
assert memory.get_last()["response"]["images"][0]["id"] == "image"
print("realtime-audio-turn-ok")
`

const pyGEPALocalOptimizerExample = `import json

from axllm import AxGEPA, OptimizerEvaluator


class LocalEvaluator(OptimizerEvaluator):
    def evaluate(self, candidate_map, options=None):
        rows = []
        examples = ((options or {}).get("dataset") or {}).get("train") or []
        instruction = candidate_map.get("qa::instruction", "")
        for example in examples:
            quality = 0.9 if "concise" in instruction.lower() else 0.65
            brevity = 0.8
            scalar = (quality + brevity) / 2
            rows.append(
                {
                    "input": example,
                    "prediction": {"answer": "Ax composes typed LLM programs."},
                    "scores": {"quality": quality, "brevity": brevity},
                    "scalar": scalar,
                }
            )
        total = sum(row["scalar"] for row in rows)
        return {"rows": rows, "avg": total / len(rows), "sum": total, "count": len(rows)}


request = {
    "programKind": "axgen",
    "components": [
        {
            "id": "qa::instruction",
            "owner": "qa",
            "kind": "instruction",
            "current": "Answer clearly and concisely.",
        }
    ],
    "dataset": {
        "train": [{"question": "What is Ax?"}, {"question": "Why use typed signatures?"}],
        "validation": [{"question": "Summarize Ax."}],
    },
    "options": {"numTrials": 0, "maxMetricCalls": 8, "seed": 7},
}

artifact = AxGEPA(seed=7).optimize(request, LocalEvaluator())
assert "qa::instruction" in artifact["componentMap"], artifact
print(json.dumps({"componentMap": artifact["componentMap"], "metadata": artifact["metadata"]}, indent=2, sort_keys=True))
`

const javaProviderStreamNoKeyExample = `import dev.axllm.ax.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.*;

public final class ProviderStreamNoKeyExample {
  public static void main(String[] args) throws Exception {
    OpenAICompatibleClient.Transport transport = request -> Map.of(
      "status", 200,
      "body", "data: {\"id\":\"chatcmpl_stream\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"hel\"}}]}\n\n"
        + "data: {\"id\":\"chatcmpl_stream\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"lo\"},\"finish_reason\":\"stop\"}]}\n\n"
        + "data: {\"id\":\"chatcmpl_stream\",\"model\":\"gpt-5.4-mini\",\"choices\":[],\"usage\":{\"prompt_tokens\":1,\"completion_tokens\":2,\"total_tokens\":3}}\n\n"
        + "data: [DONE]\n\n"
    );
    OpenAICompatibleClient client = new OpenAICompatibleClient(Map.of(
      "api_key", "test-key",
      "model", "gpt-5.4-mini",
      "transport", transport
    ));
    StringBuilder text = new StringBuilder();
    List<AxUsageEvent> usageEvents = new ArrayList<>();
    AxGlobals.setUsageObserver(usageEvents::add);
    for (Map<String, Object> event : client.stream(Map.of("chat_prompt", List.of(Map.of("role", "user", "content", "stream"))))) {
      List<?> results = (List<?>) event.get("results");
      if (!results.isEmpty()) {
        Object content = ((Map<?, ?>) results.get(0)).get("content");
        if (content != null) text.append(content);
      }
    }
    AxGlobals.setUsageObserver(null);
    if (!"hello".contentEquals(text)) throw new RuntimeException("bad stream: " + text);
    if (usageEvents.size() != 1) throw new RuntimeException("usage was not delivered after completion: " + usageEvents);

    AtomicInteger opened = new AtomicInteger();
    AtomicBoolean closed = new AtomicBoolean();
    OpenAICompatibleClient.Transport incremental = new OpenAICompatibleClient.Transport() {
      @Override public Object call(Map<String, Object> request) { return Map.of("status", 200, "body", ""); }
      @Override public Object stream(Map<String, Object> request) {
        opened.incrementAndGet();
        byte[] bytes = ("data: {\"id\":\"chatcmpl_cancel\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"first 🌍\"}}]}\\r\\n\\r\\n"
          + "data: {\"id\":\"chatcmpl_cancel\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"second\"}}]}\\r\\n\\r\\n").getBytes(StandardCharsets.UTF_8);
        return new ByteArrayInputStream(bytes) {
          @Override public int read(byte[] target, int offset, int length) {
            return super.read(target, offset, Math.min(length, 1));
          }
          @Override public void close() throws IOException { closed.set(true); super.close(); }
        };
      }
    };
    OpenAICompatibleClient cancelClient = new OpenAICompatibleClient(Map.of("api_key", "test-key", "model", "gpt-5.4-mini", "transport", incremental));
    AxChatStream lazy = cancelClient.stream(Map.of("chat_prompt", List.of(Map.of("role", "user", "content", "cancel"))));
    if (opened.get() != 0) throw new RuntimeException("stream() opened eagerly");
    Iterator<Map<String, Object>> iterator = lazy.iterator();
    if (!iterator.hasNext() || opened.get() != 1) throw new RuntimeException("lazy stream did not open on first pull");
    lazy.close();
    if (!closed.get()) throw new RuntimeException("consumer cancellation did not close the upstream stream");

    AtomicInteger attempts = new AtomicInteger();
    OpenAICompatibleClient.Transport failing = new OpenAICompatibleClient.Transport() {
      @Override public Object call(Map<String, Object> request) { return Map.of("status", 200, "body", ""); }
      @Override public Object stream(Map<String, Object> request) {
        attempts.incrementAndGet();
        byte[] prefix = "data: {\"id\":\"chatcmpl_failure\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"delivered\"}}]}\n\n".getBytes(StandardCharsets.UTF_8);
        return new InputStream() {
          int index;
          @Override public int read() throws IOException {
            if (index < prefix.length) return prefix[index++] & 0xff;
            throw new IOException("upstream closed");
          }
        };
      }
    };
    OpenAICompatibleClient failureClient = new OpenAICompatibleClient(Map.of("api_key", "test-key", "model", "gpt-5.4-mini", "transport", failing));
    try (AxChatStream failureStream = failureClient.openStream(Map.of("chat_prompt", List.of(Map.of("role", "user", "content", "fail"))))) {
      Iterator<Map<String, Object>> failureIterator = failureStream.iterator();
      if (!failureIterator.hasNext()) throw new RuntimeException("missing first event");
      failureIterator.next();
      try {
        failureIterator.hasNext();
        throw new RuntimeException("mid-stream failure was not surfaced");
      } catch (RuntimeException expected) {
        if (expected.getMessage() != null && expected.getMessage().contains("was not surfaced")) throw expected;
      }
    }
    if (attempts.get() != 1) throw new RuntimeException("mid-stream failure replayed the request");
    System.out.println("java-provider-stream-no-key " + text);
  }
}
`

const javaFlowOpenAIExample = `import dev.axllm.ax.*;
import java.util.*;

public final class FlowOpenAIExample {
  public static void main(String[] args) throws Exception {
    String apiKey = System.getenv("OPENAI_API_KEY");
    if (apiKey == null || apiKey.isBlank()) apiKey = System.getenv("OPENAI_APIKEY");
    if (apiKey == null || apiKey.isBlank()) {
      throw new IllegalStateException("Set OPENAI_API_KEY or OPENAI_APIKEY to run this provider API example.");
    }
    String model = System.getenv().getOrDefault("AX_OPENAI_MODEL", "gpt-5.4-mini");
    AxAIService client =
        Ax.ai(
            "openai",
            Map.of("api_key", apiKey, "model", model, "model_config", Map.of("temperature", 0.0)));

    AxGen outline = Ax.ax("topic:string -> outline:string");
    AxFlow program =
        Ax.flow(Map.of("id", "examples.openaiApiFlow"))
            .execute("outline", outline)
            .map(
                "summary",
                state -> Map.of("summary", "Generated outline with typed Ax program steps."))
            .returns(Map.of("outline", "outline", "summary", "summary"));
    Map<String, Object> output =
        program.forward(client, Map.of("topic", "how Ax composes typed LLM programs"));
    for (String key : List.of("outline", "summary")) {
      if (List.of("null", "\"\"", "[]").contains(Json.stringify(output.get(key)))) {
        throw new AssertionError("flow output field " + key + " is empty: " + Json.stringify(output));
      }
    }
    System.out.println(Json.stringify(output));
  }
}
`

const javaAudioResponsesMappingExample = `import dev.axllm.ax.*;
import java.util.*;

public final class AudioResponsesMappingExample {
  public static void main(String[] args) throws Exception {
    List<Map<String, Object>> transportRequests = new ArrayList<>();
    OpenAICompatibleClient.Transport transport =
        request -> {
          transportRequests.add(new LinkedHashMap<>(request));
          String url = String.valueOf(request.get("url"));
          if (url.endsWith("/chat/completions")) {
            var audio = Map.of("data", "base64-speech");
            var choice = Map.of("message", Map.of("audio", audio));
            return Map.of("status", 200, "json", Map.of("choices", List.of(choice)));
          }
          if (url.endsWith("/audio/transcriptions")) {
            return Map.of(
                "status",
                200,
                "json",
                Map.of("text", "hello world", "language", "en", "duration", 1.25));
          }
          throw new RuntimeException("unexpected request: " + request);
        };

    OpenAIResponsesClient client =
        new OpenAIResponsesClient(Map.of("api_key", "test-key", "transport", transport));
    Map<String, Object> speech =
        client.speak(Map.of("text", "hello", "voice", "alloy", "format", "mp3"));
    Map<String, Object> transcript =
        client.transcribe(
            Map.of("audio", "base64-audio", "language", "en", "format", "json"));
    if (!"base64-speech".equals(speech.get("data"))) throw new RuntimeException("bad speech: " + speech);
    if (!"hello world".equals(transcript.get("text"))) throw new RuntimeException("bad transcript: " + transcript);

    System.out.println("normalized output:");
    System.out.println(Json.stringify(Map.of("speak", speech, "transcribe", transcript)));
    System.out.println("transport requests:");
    System.out.println(Json.stringify(transportRequests));
  }
}
`

const javaAudioHTTPRoundtripExample = `import com.sun.net.httpserver.HttpServer;
import dev.axllm.ax.*;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

// Drive transcribe()/speak() through the REAL HttpClient transport against an
// in-process com.sun.net.httpserver loopback, exercising the wire-level encoders
// the conformance ScriptedTransport bypasses: the multipart/form-data request
// body (transcribe) and binary (non-UTF8) response handling (speak). Exits
// non-zero on any mismatch so ` + "`axir verify`" + ` fails if either regresses.
public final class AudioHTTPRoundtripExample {
  public static void main(String[] args) throws Exception {
    // Deliberately non-UTF8 bytes so a UTF-8/JSON decode regression corrupts them.
    byte[] audioBytes = {0, 1, 2, (byte) 0xff, (byte) 0xfe, 16, 127};
    String audioB64 = Base64.getEncoder().encodeToString(audioBytes);
    byte[] speechBytes = {(byte) 0xff, (byte) 0xd8, (byte) 0xff, 0, 17, 34, (byte) 0xfe};
    String wantAudio = Base64.getEncoder().encodeToString(speechBytes);

    AtomicBoolean sawMultipart = new AtomicBoolean(false);
    AtomicBoolean fileBytesPresent = new AtomicBoolean(false);

    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext(
        "/",
        exchange -> {
          String path = exchange.getRequestURI().getPath();
          byte[] body = exchange.getRequestBody().readAllBytes();
          if (path.contains("transcriptions")) {
            String contentType = exchange.getRequestHeaders().getFirst("Content-Type");
            sawMultipart.set(
                contentType != null && contentType.startsWith("multipart/form-data; boundary="));
            fileBytesPresent.set(containsBytes(body, audioBytes));
            byte[] resp =
                "{\"text\":\"hello world\",\"language\":\"en\",\"duration\":1.25}"
                    .getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, resp.length);
            try (OutputStream os = exchange.getResponseBody()) {
              os.write(resp);
            }
          } else if (path.contains("speech")) {
            exchange.getResponseHeaders().set("Content-Type", "audio/mpeg");
            exchange.sendResponseHeaders(200, speechBytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
              os.write(speechBytes);
            }
          } else {
            exchange.sendResponseHeaders(404, -1);
            exchange.close();
          }
        });
    server.start();
    int port = server.getAddress().getPort();

    try {
      OpenAIResponsesClient client =
          new OpenAIResponsesClient(
              Map.of("api_key", "test-key", "base_url", "http://127.0.0.1:" + port));
      Map<String, Object> transcript =
          client.transcribe(
              Map.of(
                  "audio", audioB64, "language", "en", "model", "gpt-4o-mini-transcribe", "format",
                  "json"));
      if (!sawMultipart.get())
        throw new RuntimeException("loopback server never received a multipart transcribe request");
      if (!fileBytesPresent.get())
        throw new RuntimeException("multipart body did not contain the decoded file bytes");
      if (!"hello world".equals(transcript.get("text")))
        throw new RuntimeException("transcribe response not normalized: " + transcript);

      Map<String, Object> speech =
          client.speak(
              Map.of("text", "hello", "voice", "alloy", "format", "mp3", "model", "gpt-4o-mini-tts"));
      if (!wantAudio.equals(speech.get("data")))
        throw new RuntimeException("speak binary response not base64-encoded as expected: " + speech);
    } finally {
      server.stop(0);
    }
    System.out.println("audio-http-roundtrip-ok");
  }

  private static boolean containsBytes(byte[] haystack, byte[] needle) {
    if (needle.length == 0) return true;
    outer:
    for (int i = 0; i + needle.length <= haystack.length; i++) {
      for (int j = 0; j < needle.length; j++) {
        if (haystack[i + j] != needle[j]) continue outer;
      }
      return true;
    }
    return false;
  }
}
`

const javaMCPModernRoundtripExample = `import com.sun.net.httpserver.HttpServer;
import dev.axllm.ax.*;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.*;

public final class AxMCPModernRoundtripExample {
  @SuppressWarnings("unchecked")
  private static Map<String,Object> object(Object value) { return (Map<String,Object>) value; }

  public static void main(String[] args) throws Exception {
    AtomicInteger calls = new AtomicInteger();
    AtomicInteger toolLists = new AtomicInteger();
    List<String> failures = Collections.synchronizedList(new ArrayList<>());
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/mcp", exchange -> {
      String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
      int call = calls.incrementAndGet();
      Matcher matcher = Pattern.compile("\\\"id\\\"\\s*:\\s*(\\\"[^\\\"]*\\\"|[0-9]+)").matcher(body);
      String id = matcher.find() ? matcher.group(1) : "null";
      String method;
      if (body.contains("server/discover")) method = "server/discover";
      else if (body.contains("tools/list")) method = "tools/list";
      else if (body.contains("tasks/get")) method = "tasks/get";
      else if (body.contains("start_reindex")) method = "start_reindex";
      else if (body.contains("mrtr_roots_round")) method = "mrtr_roots_round";
      else if (body.contains("initialize")) method = "initialize";
      else method = "unknown";
      if (method.equals("initialize")) failures.add("modern client sent initialize");
      if (!method.equals("server/discover") && !body.contains("io.modelcontextprotocol")) failures.add(method + " omitted request _meta");
      String meta = "\\\"_meta\\\":{\\\"io.modelcontextprotocol/serverInfo\\\":{\\\"name\\\":\\\"modern-loopback\\\",\\\"version\\\":\\\"1.0." + call + "\\\"}}";
      String result;
      if (method.equals("server/discover")) {
        result = "{\\\"resultType\\\":\\\"complete\\\",\\\"supportedVersions\\\":[\\\"2026-07-28\\\"],\\\"capabilities\\\":{\\\"tools\\\":{},\\\"extensions\\\":{\\\"io.modelcontextprotocol/tasks\\\":{}}},\\\"ttlMs\\\":60000,\\\"cacheScope\\\":\\\"public\\\"," + meta + "}";
      } else if (method.equals("tools/list")) {
        toolLists.incrementAndGet();
        result = "{\\\"resultType\\\":\\\"complete\\\",\\\"tools\\\":[{\\\"name\\\":\\\"start_reindex\\\",\\\"inputSchema\\\":{\\\"type\\\":\\\"object\\\",\\\"properties\\\":{\\\"scope\\\":{\\\"type\\\":\\\"string\\\",\\\"x-mcp-header\\\":\\\"Scope\\\"}}}},{\\\"name\\\":\\\"mrtr_roots_round\\\",\\\"inputSchema\\\":{\\\"type\\\":\\\"object\\\",\\\"properties\\\":{}}}],\\\"ttlMs\\\":60000,\\\"cacheScope\\\":\\\"public\\\"," + meta + "}";
      } else if (method.equals("start_reindex")) {
        if (!"all".equals(exchange.getRequestHeaders().getFirst("Mcp-Param-Scope"))) failures.add("Mcp-Param-Scope was not propagated");
        result = "{\\\"resultType\\\":\\\"task\\\",\\\"taskId\\\":\\\"task-1\\\",\\\"status\\\":\\\"working\\\",\\\"createdAt\\\":\\\"2026-07-29T00:00:00Z\\\",\\\"lastUpdatedAt\\\":\\\"2026-07-29T00:00:00Z\\\",\\\"ttlMs\\\":null," + meta + "}";
      } else if (method.equals("tasks/get")) {
        result = "{\\\"taskId\\\":\\\"task-1\\\",\\\"status\\\":\\\"completed\\\",\\\"createdAt\\\":\\\"2026-07-29T00:00:00Z\\\",\\\"lastUpdatedAt\\\":\\\"2026-07-29T00:00:01Z\\\",\\\"ttlMs\\\":null,\\\"result\\\":{\\\"resultType\\\":\\\"complete\\\",\\\"structuredContent\\\":{\\\"indexed\\\":42}," + meta + "}," + meta + "}";
      } else if (!body.contains("requestState")) {
        result = "{\\\"resultType\\\":\\\"input_required\\\",\\\"inputRequests\\\":{\\\"roots\\\":{\\\"method\\\":\\\"roots/list\\\"}},\\\"requestState\\\":\\\"opaque-roots-state\\\"," + meta + "}";
      } else {
        if (!body.contains("opaque-roots-state") || !body.contains("file:///workspace")) failures.add("roots MRTR response was not echoed");
        result = "{\\\"resultType\\\":\\\"complete\\\",\\\"structuredContent\\\":{\\\"roots\\\":1}," + meta + "}";
      }
      result = result.replace("\\\"", "\"");
      byte[] response = ("{\"jsonrpc\":\"2.0\",\"id\":" + id + ",\"result\":" + result + "}").getBytes(StandardCharsets.UTF_8);
      exchange.getResponseHeaders().set("Content-Type", "application/json");
      exchange.sendResponseHeaders(200, response.length);
      try (OutputStream output = exchange.getResponseBody()) { output.write(response); }
    });
    server.start();
    try {
      AxMCPStreamableHTTPTransport transport = new AxMCPStreamableHTTPTransport(
          "http://127.0.0.1:" + server.getAddress().getPort() + "/mcp",
          Map.of("ssrfProtection", Map.of("requireHttps", false, "allowLocalhost", true, "allowPrivateNetworks", true)));
      AxMCPClient client = new AxMCPClient(transport, Map.of("era", "modern", "roots", List.of(Map.of("uri", "file:///workspace", "name", "workspace"))));
      client.init();
      if (!"modern".equals(client.getEra())) throw new IllegalStateException("modern discovery failed");
      client.refresh(false);
      Map<String,Object> task = client.callTool("start_reindex", Map.of("scope", "all"));
      if (((Number)object(task.get("structuredContent")).get("indexed")).intValue() != 42) throw new IllegalStateException("task was not flattened: " + task);
      Map<String,Object> roots = client.callTool("mrtr_roots_round", Map.of());
      if (((Number)object(roots.get("structuredContent")).get("roots")).intValue() != 1) throw new IllegalStateException("roots MRTR failed: " + roots);
      AxMCPClient.CatalogSnapshot catalog = client.inspectCatalog();
      if (toolLists.get() != 1 || !failures.isEmpty() || "1.0.1".equals(catalog.serverInfo().get("version"))) throw new IllegalStateException("modern roundtrip failed: toolLists=" + toolLists + " failures=" + failures + " serverInfo=" + catalog.serverInfo());
      client.close();
    } finally { server.stop(0); }
    System.out.println("mcp-modern-roundtrip-ok");
  }
}
`

const javaMCPSseRoundtripExample = `import com.sun.net.httpserver.HttpServer;
import dev.axllm.ax.*;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Map;

// Drive AxMCPStreamableHTTPTransport.send() through the REAL HttpClient transport
// against an in-process com.sun.net.httpserver loopback that answers the JSON-RPC
// POST with Content-Type: text/event-stream -- the MCP Streamable HTTP SSE path
// the ScriptedTransport conformance fixtures bypass. The SSE body interleaves a
// notification ahead of the id-matched response, so a transport that ignored the
// Content-Type (JSON-decoding the raw stream) or returned the first data frame
// would fail. Exits non-zero on any mismatch so axir verify fails if the SSE
// branch regresses.
public final class AxMCPSseRoundtripExample {
  public static void main(String[] args) throws Exception {
    String sseBody =
        ": keepalive\n"
            + "event: message\n"
            + "data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/message\",\"params\":{\"level\":\"info\"}}\n"
            + "\n"
            + "event: message\n"
            + "data: {\"jsonrpc\":\"2.0\",\"id\":\"ax-sse-1\",\"result\":{\"ok\":true,\"protocolVersion\":\"2025-11-25\"}}\n"
            + "\n";

    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext(
        "/",
        exchange -> {
          if ("GET".equals(exchange.getRequestMethod())) {
            exchange.sendResponseHeaders(405, -1);
            exchange.close();
            return;
          }
          String requestBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
          String responseBody;
          String contentType = "application/json";
          if (requestBody.contains("server/discover")) {
            responseBody = "{\"jsonrpc\":\"2.0\",\"id\":1,\"error\":{\"code\":-32601,\"message\":\"Method not found\"}}";
          } else if (requestBody.contains("\"method\":\"initialize\"")) {
            responseBody = "{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"protocolVersion\":\"2025-11-25\",\"capabilities\":{},\"serverInfo\":{\"name\":\"legacy-loopback\",\"version\":\"1.0.0\"}}}";
          } else if (requestBody.contains("notifications/initialized")) {
            responseBody = "";
          } else {
            responseBody = sseBody.replace("\"ax-sse-1\"", "3");
            contentType = "text/event-stream";
          }
          byte[] resp = responseBody.getBytes(StandardCharsets.UTF_8);
          exchange.getResponseHeaders().set("Content-Type", contentType);
          exchange.sendResponseHeaders(200, resp.length);
          try (OutputStream os = exchange.getResponseBody()) {
            os.write(resp);
          }
        });
    server.start();
    int port = server.getAddress().getPort();

    try {
      AxMCPStreamableHTTPTransport transport =
          new AxMCPStreamableHTTPTransport(
              "http://127.0.0.1:" + port + "/mcp",
              Map.of(
                  "ssrfProtection",
                  Map.of(
                      "requireHttps", false, "allowLocalhost", true, "allowPrivateNetworks", true)));
      AxMCPClient client = new AxMCPClient(transport);
      client.init();
      if (!"legacy".equals(client.getEra()))
        throw new RuntimeException("auto discovery did not fall back to legacy");
      Map<String, Object> result = client.callTool("noop", Map.of());
      boolean ok = Boolean.TRUE.equals(result.get("ok"));
      if (!ok)
        throw new RuntimeException(
            "SSE result not decoded from text/event-stream body: " + result);
      client.close();
    } finally {
      server.stop(0);
    }
    System.out.println("mcp-sse-roundtrip-ok");
  }
}
`

const javaStreamHTTPRoundtripExample = `import com.sun.net.httpserver.HttpServer;
import dev.axllm.ax.*;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

// Drive a streaming stream() through the REAL HttpClient transport against an
// in-process com.sun.net.httpserver loopback that returns a spec-legal
// text/event-stream body with a MULTI-LINE data: event and CRLF line endings.
// The conformance ScriptedTransport only ever feeds single-line data: JSON, so
// this is the only end-to-end coverage for the SSE line-folding that
// src/ax/util/sse.ts performs. Exits non-zero on any mismatch so ` + "`axir verify`" + `
// fails if the folding regresses.
public final class StreamHTTPRoundtripExample {
  public static void main(String[] args) throws Exception {
    // One logical delta whose JSON is split across two data: lines (folded with
    // "\n"), then a single-line delta accepted at EOF without a delimiter.
    String event1a = "{\"id\":\"chatcmpl_stream\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":";
    String event1b = "{\"content\":\"Hello 🌍 \"}}]}";
    String event2 = "{\"id\":\"chatcmpl_stream\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"world\"},\"finish_reason\":\"stop\"}]}";
    String sseFirst =
        "\uFEFFdatabase: ignored\r\n"
            + "data: " + event1a + "\r\n"
            + "data: " + event1b + "\r\n"
            + "\r\n";
    String sseRest = "data: " + event2;
    byte[] firstBytes = sseFirst.getBytes(StandardCharsets.UTF_8);
    byte[] restBytes = sseRest.getBytes(StandardCharsets.UTF_8);
    // Both requests hold the rest of the body back and record whether the
    // client got there first: the order proves incremental delivery and prompt
    // cancellation, so a slow machine cannot fail either check. The 30 s
    // bounds only run out when the client never gets there.
    CountDownLatch releaseRest = new CountDownLatch(1);
    CountDownLatch releaseCancelledRest = new CountDownLatch(1);
    AtomicBoolean firstHoldExpired = new AtomicBoolean(false);
    AtomicBoolean cancelHoldExpired = new AtomicBoolean(false);
    AtomicInteger requests = new AtomicInteger();

    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext(
        "/",
        exchange -> {
          exchange.getRequestBody().readAllBytes();
          exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
          exchange.sendResponseHeaders(200, firstBytes.length + restBytes.length);
          try (OutputStream os = exchange.getResponseBody()) {
            for (byte value : firstBytes) { os.write(value); os.flush(); }
            boolean cancelled = requests.incrementAndGet() == 2;
            AtomicBoolean expired = cancelled ? cancelHoldExpired : firstHoldExpired;
            try {
              if (!(cancelled ? releaseCancelledRest : releaseRest).await(30, TimeUnit.SECONDS)) expired.set(true);
            } catch (InterruptedException error) {
              Thread.currentThread().interrupt();
              expired.set(true);
            }
            os.write(restBytes);
            os.flush();
          }
        });
    server.start();
    int port = server.getAddress().getPort();

    try {
      OpenAICompatibleClient client =
          new OpenAICompatibleClient(
              Map.of("api_key", "test-key", "base_url", "http://127.0.0.1:" + port, "model", "gpt-5.4-mini"));
      List<String> deltas = new ArrayList<>();
      try (AxChatStream stream = client.openStream(Map.of("chat_prompt", List.of(Map.of("role", "user", "content", "stream"))))) {
        Iterator<Map<String, Object>> iterator = stream.iterator();
        if (!iterator.hasNext()) throw new RuntimeException("stream ended before first event");
        Map<String, Object> firstEvent = iterator.next();
        releaseRest.countDown();
        List<Map<String, Object>> events = new ArrayList<>();
        events.add(firstEvent);
        iterator.forEachRemaining(events::add);
        if (firstHoldExpired.get())
          throw new RuntimeException("first event was not incremental: the client yielded it only after the server sent the rest of the body");
        for (Map<String, Object> event : events) {
        Object results = event.get("results");
        if (results instanceof List<?> list && !list.isEmpty() && list.get(0) instanceof Map<?, ?> first) {
          Object content = first.get("content");
          if (content instanceof String s && !s.isEmpty()) deltas.add(s);
        }
        }
      }
      if (deltas.isEmpty() || !"Hello 🌍 ".equals(deltas.get(0)))
        throw new RuntimeException("multi-line data: event was not folded into one JSON value: " + deltas);
      if (!"Hello 🌍 world".equals(String.join("", deltas)))
        throw new RuntimeException("bad stream fold: " + deltas);

      AxCancellationToken token = new AxCancellationToken();
      try (AxChatStream cancelled = client.openStream(
          Map.of("chat_prompt", List.of(Map.of("role", "user", "content", "cancel stream"))), token)) {
        Iterator<Map<String, Object>> iterator = cancelled.iterator();
        if (!iterator.hasNext()) throw new RuntimeException("cancel stream ended before first event");
        iterator.next();
        token.cancel("loopback stopped");
        try {
          iterator.hasNext();
          throw new RuntimeException("cancelled stream did not raise an aborted error");
        } catch (AxAIServiceAbortedError error) {
          if (!"loopback stopped".equals(error.reason()) || error.retryable)
            throw new RuntimeException("wrong cancellation error", error);
        }
        if (cancelHoldExpired.get())
          throw new RuntimeException("cancelled stream did not return promptly: it waited for the server to end the body");
        if (token.subscriptionCount() != 0)
          throw new RuntimeException("cancelled stream retained a body-close subscription");
      } finally {
        releaseCancelledRest.countDown();
      }
    } finally {
      releaseRest.countDown();
      releaseCancelledRest.countDown();
      server.stop(0);
    }
    System.out.println("stream-http-roundtrip-ok");
  }
}
`

const javaRealtimeAudioEventsExample = `import dev.axllm.ax.*;
import java.util.*;

public final class RealtimeAudioEventsExample {
  public static void main(String[] args) {
    OpenAICompatibleClient grok =
        (OpenAICompatibleClient) Ax.ai("grok", Map.of("model", "grok-voice-think-fast-1.0", "api_key", "test-key"));
    Map<String, Object> grokRequest =
        Map.of(
            "model",
            "grok-voice-think-fast-1.0",
            "chat_prompt",
            List.of(
                Map.of("role", "system", "content", "You are a concise voice agent."),
                Map.of("role", "user", "content", "Say hello.")),
            "audio",
            Map.of(
                "input",
                Map.of("sampleRate", 24000),
                "output",
                Map.of("sampleRate", 24000, "voice", "eve")));
    List<Object> grokEvents =
        List.of(
            Map.of("type", "response.output_audio_transcript.delta", "response_id", "grok_rt", "delta", "hello "),
            Map.of("type", "response.output_audio.delta", "response_id", "grok_rt", "delta", "AQI="),
            Map.of(
                "type",
                "response.done",
                "response",
                Map.of(
                    "id",
                    "grok_rt",
                    "usage",
                    Map.of("input_tokens", 3, "output_tokens", 2, "total_tokens", 5))));

    GoogleGeminiClient gemini =
        new GoogleGeminiClient(
            Map.of("model", "gemini-2.5-flash-native-audio-preview-12-2025", "api_key", "test-key"));
    Map<String, Object> geminiRequest =
        Map.of(
            "model",
            "gemini-2.5-flash-native-audio-preview-12-2025",
            "chat_prompt",
            List.of(
                Map.of("role", "system", "content", "Answer with audio."),
                Map.of(
                    "role",
                    "user",
                    "content",
                    List.of(
                        Map.of("type", "text", "text", "Realtime question"),
                        Map.of("type", "audio", "data", "AAAA", "format", "pcm16", "sampleRate", 16000)))),
            "audio",
            Map.of("output", Map.of("transcript", true, "voice", "Kore")));
    List<Object> geminiEvents =
        List.of(
            Map.of("id", "gemini_live_1", "serverContent", Map.of("outputTranscription", Map.of("text", "spoken "))),
            Map.of(
                "id",
                "gemini_live_2",
                "serverContent",
                Map.of(
                    "modelTurn",
                    Map.of("parts", List.of(Map.of("inlineData", Map.of("data", "AQI=", "mimeType", "audio/pcm")))))),
            Map.of(
                "id",
                "gemini_live_3",
                "toolCall",
                Map.of("functionCalls", List.of(Map.of("name", "lookup", "args", Map.of("q", "ax"))))),
            Map.of(
                "id",
                "gemini_live_done",
                "serverContent",
                Map.of("turnComplete", true),
                "usageMetadata",
                Map.of("promptTokenCount", 3, "candidatesTokenCount", 4, "totalTokenCount", 7)));

    System.out.println("grok setup:");
    System.out.println(Json.stringify(grok.realtimeAudioSetup(grokRequest)));
    System.out.println("grok normalized events:");
    System.out.println(Json.stringify(grok.realtime(grokEvents)));
    System.out.println("gemini setup:");
    System.out.println(Json.stringify(gemini.realtimeAudioSetup(geminiRequest)));
    System.out.println("gemini input messages:");
    System.out.println(Json.stringify(gemini.realtimeAudioInput(geminiRequest)));
    System.out.println("gemini normalized events:");
    System.out.println(Json.stringify(gemini.realtime(geminiEvents)));
  }
}
`

const javaRealtimeAudioTurnExample = `import dev.axllm.ax.*;
import java.util.*;

// Drive a realtime audio TURN through the productized realtimeChat driver using
// ScriptedRealtimeTransport: the deterministic, credential-free path that
// exercises the full send-setup -> send-input -> fold -> merge loop without a
// live socket (the live socket path is verified separately against the real
// API). Exits non-zero on any mismatch so ` + "`axir verify`" + ` fails if it regresses.
public final class RealtimeAudioTurnExample {
  public static void main(String[] args) {
    OpenAICompatibleClient client =
        (OpenAICompatibleClient) Ax.ai("grok", Map.of("model", "grok-voice-think-fast-1.0", "api_key", "test-key"));
    Map<String, Object> request =
        Map.of(
            "model", "grok-voice-think-fast-1.0",
            "chat_prompt",
            List.of(
                Map.of("role", "system", "content", "You are a concise voice agent."),
                Map.of("role", "user", "content", "Say hello.")),
            "audio", Map.of("output", Map.of("voice", "eve")));
    // Canned server frames: session handshake, two transcript deltas, an audio
    // delta, then the terminal response.done.
    List<Object> inbound =
        List.of(
            Map.of("type", "session.created"),
            Map.of("type", "session.updated"),
            Map.of("type", "response.output_audio_transcript.delta", "response_id", "rt", "delta", "hel"),
            Map.of("type", "response.output_audio_transcript.delta", "response_id", "rt", "delta", "lo"),
            Map.of("type", "response.output_audio.delta", "response_id", "rt", "delta", "AQI="),
            Map.of("type", "response.done", "response", Map.of("id", "rt", "usage", Map.of("input_tokens", 3, "output_tokens", 2, "total_tokens", 5))));

    OpenAICompatibleClient.ScriptedRealtimeTransport transport =
        new OpenAICompatibleClient.ScriptedRealtimeTransport(inbound);
    Map<String, Object> finalResponse = client.realtimeChat(request, transport);
    @SuppressWarnings("unchecked")
    List<Object> results = (List<Object>) finalResponse.get("results");
    @SuppressWarnings("unchecked")
    Map<String, Object> result = (Map<String, Object>) results.get(0);

    List<Object> sentTypes = new ArrayList<>();
    for (Map<String, Object> event : transport.sent) sentTypes.add(event.get("type"));
    System.out.println("driver sent: " + sentTypes);
    System.out.println("merged result: " + finalResponse);

    // The driver must send the Core-built session.update first, then the inputs.
    if (!List.of("session.update", "conversation.item.create", "response.create").equals(sentTypes)) {
      fail("unexpected sent event order", finalResponse);
    }
    // Transcript deltas concatenated, audio chunk surfaced, turn finished.
    if (!"hello".equals(result.get("content"))) fail("transcript not concatenated", finalResponse);
    if (!"stop".equals(result.get("finish_reason"))) fail("turn did not finish", finalResponse);
    Object audio = result.get("audio");
    if (!(audio instanceof Map) || !"AQI=".equals(((Map<?, ?>) audio).get("data"))) {
      fail("audio chunk not surfaced", finalResponse);
    }
    OpenAICompatibleClient meta = (OpenAICompatibleClient) Ax.ai("meta", Map.of("model", "muse-voice-transcribe-1.0", "api_key", "test-key"));
    Map<String, Object> metaRequest = Map.of(
        "model", "muse-voice-transcribe-1.0",
        "chat_prompt", List.of(Map.of("role", "user", "content", List.of(Map.of("type", "audio", "data", "AAE=", "format", "pcm16")))),
        "audio", Map.of("input", Map.of("sampleRate", 16000, "channels", 1)),
        "model_config", Map.of("realtimeTranscription", Map.of("partialMode", "delta")));
    OpenAICompatibleClient.ScriptedRealtimeTransport metaTransport = new OpenAICompatibleClient.ScriptedRealtimeTransport(List.of(
        Map.of("sessionId", "meta-session"),
        Map.of("type", "speechStart", "turnId", "one"),
        Map.of("type", "transcript", "transcript", "Hello"),
        Map.of("type", "transcript", "transcript", " world"),
        Map.of("type", "speaker", "speaker", "A"),
        Map.of("type", "speechStart", "turnId", "two"),
        Map.of("type", "transcript", "transcript", "Second"),
        Map.of("type", "speechComplete", "turnId", "one", "transcript", "Hello world!"),
        Map.of("type", "speechComplete", "turnId", "two", "transcript", "Second turn")));
    Map<String, Object> metaFinal = meta.realtimeChat(metaRequest, metaTransport);
    List<?> metaResults = (List<?>) metaFinal.get("results");
    if (!"meta-session".equals(metaFinal.get("remote_session_id")) || metaResults.size() != 2 || !"Hello world!".equals(((Map<?, ?>) metaResults.get(0)).get("content")) || !"Second turn".equals(((Map<?, ?>) metaResults.get(1)).get("content"))) fail("Meta overlapping turns or session lost", metaFinal);
    if (metaTransport.sent.size() != 3 || !"binary".equals(metaTransport.sent.get(1).get("type")) || !"endStream".equals(metaTransport.sent.get(2).get("type"))) fail("Meta input order", metaTransport.sent);
    OpenAICompatibleClient.RealtimeTransport duplex = new OpenAICompatibleClient.RealtimeTransport() {
      final java.util.concurrent.BlockingQueue<Map<String, Object>> frames = new java.util.concurrent.LinkedBlockingQueue<>();
      volatile boolean ended = false;
      int chunks = 0;
      public void send(Map<String, Object> event) {
        if (event.containsKey("authorization")) frames.offer(Map.of("sessionId", "duplex"));
        else if ("binary".equals(event.get("type")) && ++chunks == 1) frames.offer(Map.of("type", "transcript", "transcript", "wrong hypothesis"));
        else if ("endStream".equals(event.get("type"))) { ended = true; frames.offer(Map.of("type", "transcript", "transcript", "Correct final.", "final", true)); frames.offer(Map.of()); }
      }
      public Map<String, Object> recv() {
        try {
          Map<String, Object> event = frames.poll(3, java.util.concurrent.TimeUnit.SECONDS);
          if (event == null) throw new IllegalStateException("duplex receiver timed out");
          if ("wrong hypothesis".equals(event.get("transcript")) && ended) throw new IllegalStateException("partial delayed until endStream");
          return event.isEmpty() ? null : event;
        } catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new IllegalStateException(error); }
      }
      public void close() { frames.offer(Map.of()); }
    };
    Map<String, Object> duplexRequest = new LinkedHashMap<>(metaRequest);
    duplexRequest.put("model_config", Map.of());
    duplexRequest.put("chat_prompt", List.of(Map.of("role", "user", "content", List.of(Map.of("type", "audio", "format", "pcm16", "data", Base64.getEncoder().encodeToString(new byte[9600]))))));
    Map<String, Object> duplexResult = meta.realtimeChat(duplexRequest, duplex);
    if (!"Correct final.".equals(((Map<?, ?>)((List<?>)duplexResult.get("results")).get(0)).get("content"))) fail("duplex final lost", duplexResult);
    OpenAICompatibleClient.RealtimeTransport earlyClose = new OpenAICompatibleClient.RealtimeTransport() {
      final java.util.concurrent.BlockingQueue<Map<String, Object>> frames = new java.util.concurrent.LinkedBlockingQueue<>();
      public void send(Map<String, Object> event) {
        if (event.containsKey("authorization")) frames.offer(Map.of("sessionId", "early"));
        else if ("binary".equals(event.get("type"))) frames.offer(Map.of());
      }
      public Map<String, Object> recv() {
        try {
          Map<String, Object> event = frames.poll(3, java.util.concurrent.TimeUnit.SECONDS);
          if (event == null) throw new IllegalStateException("early-close receiver timed out");
          return event.isEmpty() ? null : event;
        } catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new IllegalStateException(error); }
      }
      public void close() { frames.offer(Map.of()); }
    };
    try {
      meta.realtimeChat(duplexRequest, earlyClose);
      fail("early close accepted an incomplete upload", Map.of());
    } catch (RuntimeException error) {
      if (!error.getMessage().contains("closed before audio upload completed")) throw error;
    }
    // Gemini Live extended thinking: an acknowledgement turn ends IN_PROGRESS and the
    // answer follows in a second turn, so the driver must keep reading past it.
    OpenAICompatibleClient gemini = (OpenAICompatibleClient) Ax.ai("google-gemini", Map.of("model", "gemini-3.8-live-extended-thinking", "api_key", "test-key"));
    OpenAICompatibleClient.ScriptedRealtimeTransport geminiTransport = new OpenAICompatibleClient.ScriptedRealtimeTransport(List.of(
        Map.of("setupComplete", Map.of()),
        Map.of("serverContent", Map.of("outputTranscription", Map.of("text", "Let me think."))),
        Map.of("serverContent", Map.of("turnComplete", true, "interactionStatus", "IN_PROGRESS")),
        Map.of("serverContent", Map.of("outputTranscription", Map.of("text", "Hello there."))),
        Map.of("serverContent", Map.of("modelTurn", Map.of("parts", List.of(Map.of("inlineData", Map.of("mimeType", "audio/pcm", "data", "AQI=")))))),
        Map.of("serverContent", Map.of("turnComplete", true, "interactionStatus", "IDLE"))));
    Map<String, Object> geminiFinal = gemini.realtimeChat(
        Map.of("model", "gemini-3.8-live-extended-thinking", "chat_prompt", List.of(Map.of("role", "user", "content", "Say hello."))),
        geminiTransport);
    Map<?, ?> geminiResult = (Map<?, ?>) ((List<?>) geminiFinal.get("results")).get(0);
    Object geminiAudio = geminiResult.get("audio");
    if (!"Let me think. Hello there.".equals(geminiResult.get("content")) || !"stop".equals(geminiResult.get("finish_reason"))
        || !(geminiAudio instanceof Map) || !"AQI=".equals(((Map<?, ?>) geminiAudio).get("data"))) {
      fail("Gemini extended-thinking turn cut short", geminiFinal);
    }
    AxMemory memory = new AxMemory();
    memory.updateResult(Map.of("thought_blocks", List.of(Map.of("id", "r", "data", "Plan")), "images", List.of(Map.of("id", "image", "data", "partial"))));
    memory.updateResult(Map.of("thought_blocks", List.of(Map.of("id", "r", "data", "Plan.", "summary", "Plan.", "encrypted_content", "opaque"))));
    String replay = Json.stringify(memory.getLast());
    if (!replay.contains("opaque") || !replay.contains("image") || replay.contains("PlanPlan")) fail("replay metadata lost", replay);
    System.out.println("realtime-audio-turn-ok");
  }

  private static void fail(String message, Object detail) {
    System.out.println("realtime-audio-turn FAIL: " + message + " " + detail);
    System.exit(1);
  }
}
`

const javaGEPALocalOptimizerExample = `import dev.axllm.ax.*;
import java.util.*;

public final class GEPALocalOptimizerExample {
  static final class LocalEvaluator implements OptimizerEvaluator {
    public Map<String, Object> evaluate(Map<String, Object> candidateMap, Map<String, Object> options) {
      String instruction = String.valueOf(candidateMap.getOrDefault("qa::instruction", ""));
      List<?> examples = (List<?>) ((Map<?, ?>) options.get("dataset")).get("train");
      List<Map<String, Object>> rows = new ArrayList<>();
      double total = 0;
      for (Object example : examples) {
        double quality = instruction.toLowerCase(Locale.ROOT).contains("concise") ? 0.9 : 0.65;
        double brevity = 0.8;
        double scalar = (quality + brevity) / 2.0;
        total += scalar;
        rows.add(
            Map.of(
                "input",
                example,
                "prediction",
                Map.of("answer", "Ax composes typed LLM programs."),
                "scores",
                Map.of("quality", quality, "brevity", brevity),
                "scalar",
                scalar));
      }
      return Map.of("rows", rows, "avg", total / rows.size(), "sum", total, "count", rows.size());
    }
  }

  public static void main(String[] args) {
    Map<String, Object> request =
        Map.of(
            "programKind",
            "axgen",
            "components",
            List.of(
                Map.of(
                    "id",
                    "qa::instruction",
                    "owner",
                    "qa",
                    "kind",
                    "instruction",
                    "current",
                    "Answer clearly and concisely.")),
            "dataset",
            Map.of(
                "train",
                List.of(Map.of("question", "What is Ax?"), Map.of("question", "Why use typed signatures?")),
                "validation",
                List.of(Map.of("question", "Summarize Ax."))),
            "options",
            Map.of("numTrials", 0, "maxMetricCalls", 8, "seed", 7));

    Map<String, Object> artifact = new AxGEPA(null, Map.of("seed", 7)).optimize(request, new LocalEvaluator());
    System.out.println(
        Json.stringify(
            Map.of("componentMap", artifact.get("componentMap"), "metadata", artifact.get("metadata"))));
  }
}
`

const javaACEPlaybookExample = `import dev.axllm.ax.*;
import java.util.*;
import java.util.function.Function;

public final class ACEPlaybookExample {
  // A scripted client stands in for a real provider so this example runs without
  // a key. Swap it for Ax.ai("openai", ...) to grow a playbook against a live
  // model. Each program answers in its own output format, chosen by the output
  // wire keys in its prompt: the bound program, then the playbook's reflector and
  // curator, so the full ACE loop is exercised offline.
  static final class ScriptedClient implements AiClient {
    static boolean outputs(Map<String, Object> request, String key) {
      return Json.stringify(request.get("chat_prompt")).contains("(wire key: " + (char) 96 + key + (char) 96 + ")");
    }

    public Map<String, Object> complete(Map<String, Object> request) {
      String content;
      if (outputs(request, "errorIdentification")) {
        content = "Reasoning: The playbook lacked a brevity rule.\n"
            + "Error Identification: Answer was too verbose.\n"
            + "Root Cause Analysis: No guidance on conciseness.\n"
            + "Correct Approach: Add a concise-answer guideline.\n"
            + "Key Insight: Prefer one-sentence answers.\n"
            + "Bullet Tags: []";
      } else if (outputs(request, "operations")) {
        content = "Reasoning: The playbook lacked a brevity rule.\n"
            + "Operations: [{\"type\":\"ADD\",\"section\":\"Guidelines\",\"content\":\"Answer in one concise sentence.\"}]";
      } else {
        content = "Answer: Ax composes typed LLM programs.";
      }
      return Map.of("content", content);
    }
  }

  public static void main(String[] args) {
    ScriptedClient client = new ScriptedClient();
    AxGen program = Ax.ax("question:string -> answer:string");
    program.setInstruction("Answer the question.");

    AxPlaybook pb = Ax.playbook(program, Map.of("studentAI", client, "maxEpochs", 1));

    Function<Map<String, Object>, Object> metric = a -> {
      Object prediction = a.get("prediction");
      if (prediction instanceof Map<?, ?> map) {
        Object answer = map.get("answer");
        if (answer instanceof String s && !s.isEmpty()) return 1.0;
      }
      return 0.0;
    };

    List<Object> examples = List.of(Map.of("question", "What is Ax?"), Map.of("question", "Why typed signatures?"));
    Map<String, Object> result = pb.evolve(examples, metric, Map.of());
    String rendered = pb.render();
    Map<String, Object> state = pb.toJson();
    if (!result.containsKey("bestScore")) throw new RuntimeException("missing bestScore: " + result);
    if (!state.containsKey("playbook")) throw new RuntimeException("missing playbook: " + state);
    if (!rendered.contains("Answer in one concise sentence.")) throw new RuntimeException("playbook did not grow: " + rendered);
    System.out.println("rendered: " + rendered);
    System.out.println("java-ace-playbook-ok");
  }
}
`

const javaAgentPlaybookExample = `import dev.axllm.ax.*;
import java.util.*;

public final class AgentPlaybookExample {
  // The actor returns model-authored Python code and a real runtime executes it.
  // Each stage answers in its own output format: the actor's code as JSON, and
  // the responder, weakness miner, reflector and curator as field lines.
  static final class ScriptedClient implements AiClient {
    static boolean outputs(Map<String, Object> request, String key) {
      return Json.stringify(request.get("chat_prompt")).contains("(wire key: " + (char) 96 + key + (char) 96 + ")");
    }

    public Map<String, Object> complete(Map<String, Object> request) {
      String content;
      if (outputs(request, "pythonCode")) {
        content = "{\"pythonCode\":\"final('Answer', {'answer': 'Ax composes typed LLM programs.'})\"}";
      } else if (outputs(request, "weaknessDescription")) {
        content = "Weakness Description: The agent does not verify its final step.\n"
            + "Root Cause: The final step is accepted without a check.\n"
            + "Proposed Guidance: Verify the final step before completing the task.\n"
            + "Evidence Quotes: [\"final\", \"snapshot\", \"Answer\"]\n"
            + "Config Recommendations: []";
      } else if (outputs(request, "errorIdentification")) {
        content = "Reasoning: The playbook lacked a brevity rule.\n"
            + "Error Identification: Answer was too verbose.\n"
            + "Root Cause Analysis: No guidance on conciseness.\n"
            + "Correct Approach: Add a concise-answer guideline.\n"
            + "Key Insight: Prefer one-sentence answers.\n"
            + "Bullet Tags: []";
      } else if (outputs(request, "operations")) {
        content = "Reasoning: The playbook lacked a brevity rule.\n"
            + "Operations: [{\"type\":\"ADD\",\"section\":\"Guidelines\",\"content\":\"Answer in one concise sentence.\"}]";
      } else {
        content = "Answer: Ax composes typed LLM programs.";
      }
      return Map.of("content", content);
    }
  }

  static final class Runtime implements AxCodeRuntime {
    public String language() { return "Python"; }
    public AxCodeSession createSession(Map<String, Object> globals, Map<String, Object> options) {
      return new AxCodeSession() {
        public Object execute(String code, Map<String, Object> executeOptions) {
          if (code.contains("pythonCode")) throw new RuntimeException("runtime received a response wrapper instead of code");
          return AxRuntimeEnvelope.finalPayload(Map.of("answer", "Ax composes typed LLM programs."));
        }
        public Object snapshotGlobals(Map<String, Object> options) {
          return Map.of("version", 1, "bindings", Map.of(), "globals", Map.of(), "closed", false);
        }
        public Object patchGlobals(Object snapshot, Map<String, Object> options) { return snapshot; }
        public Object close() { return Map.of("closed", true); }
      };
    }
  }

  public static void main(String[] args) {
    ScriptedClient client = new ScriptedClient();
    Runtime runtime = new Runtime();
    // agent.playbook() binds an evolving context playbook to an agent stage. The
    // "responder" target grows the user-facing answer stage; ACE remains an
    // implementation detail behind playbook(), just as optimize() hides GEPA.
    AxAgent agent = Ax.agent("question:string -> answer:string", Map.of(
        "name", "qa", "description", "Answer the question.", "ai", client, "runtime", runtime));

    AxPlaybook pb = agent.playbook(Map.of("target", "responder", "studentAI", client, "maxEpochs", 1));
    Map<String, Object> dataset = Map.of(
        "train", List.of(Map.of("input", Map.of("question", "Answer briefly."), "score", 0)));

    // A zero minimum gain exercises verified acceptance. A positive minimum gain
    // rejects the same flat score and must restore the exact pre-proposal snapshot.
    Map<String, Object> accepted = pb.evolve(dataset, Map.of(
        "verify", true, "minHeldInGain", 0, "maxProposals", 1, "maxMetricCalls", 2));
    String beforeRejection = Json.stringify(pb.toJson());
    Map<String, Object> rejected = pb.evolve(dataset, Map.of(
        "verify", true, "minHeldInGain", 0.1, "maxProposals", 1, "maxMetricCalls", 2));
    String afterRejection = Json.stringify(pb.toJson());

    Map<?, ?> acceptedOutcome = (Map<?, ?>) ((List<?>) accepted.get("outcomes")).get(0);
    Map<?, ?> rejectedOutcome = (Map<?, ?>) ((List<?>) rejected.get("outcomes")).get(0);
    if (((Number) accepted.get("metricCallsUsed")).intValue() != 2 || !Boolean.TRUE.equals(acceptedOutcome.get("accepted"))) {
      throw new RuntimeException("verified acceptance failed: " + accepted);
    }
    if (((Number) rejected.get("metricCallsUsed")).intValue() != 2 || !Boolean.FALSE.equals(rejectedOutcome.get("accepted"))) {
      throw new RuntimeException("verified rejection failed: " + rejected);
    }
    if (!afterRejection.equals(beforeRejection)) throw new RuntimeException("rejected proposal was not rolled back exactly");
    if (!pb.toJson().containsKey("playbook")) throw new RuntimeException("missing playbook: " + pb.toJson());
    System.out.println("accepted: " + acceptedOutcome);
    System.out.println("rejected: " + rejectedOutcome);
    System.out.println("java-agent-playbook-ok");
  }
}
`

const cppProviderStreamNoKeyExample = `#include "axllm/axllm.hpp"
#include <iostream>
#include <string>

struct LegacyTransport : axllm::Transport {
  axllm::Value call(axllm::Value) override {
    return axllm::object({
      {"status", 200},
      {"body",
       "data: {\"id\":\"chatcmpl_stream\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"hel\"}}]}\n\n"
       "data: {\"id\":\"chatcmpl_stream\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"lo\"},\"finish_reason\":\"stop\"}]}\n\n"
       "data: {\"id\":\"chatcmpl_stream\",\"model\":\"gpt-5.4-mini\",\"choices\":[],\"usage\":{\"prompt_tokens\":1,\"completion_tokens\":2,\"total_tokens\":3}}\n\n"
       "data: [DONE]\n\n"}
    });
  }

};

struct IncrementalTransport : axllm::Transport {
  bool cancelled = false;
  axllm::Value call(axllm::Value) override { return axllm::Value::object(); }
  void stream(axllm::Value, axllm::AxTransportStreamHandler handler) override {
    const std::string body =
      "data: {\"id\":\"chatcmpl_cancel\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"hel 🌍\"}}]}\r\n\r\n"
      "data: {\"id\":\"chatcmpl_cancel\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"lo\"}}]}\r\n\r\n";
    for (char byte : body) {
      if (!handler(std::string(1, byte))) {
        cancelled = true;
        return;
      }
    }
  }
};

struct FailingTransport : axllm::Transport {
  int attempts = 0;
  axllm::Value call(axllm::Value) override { return axllm::Value::object(); }
  void stream(axllm::Value, axllm::AxTransportStreamHandler handler) override {
    ++attempts;
    handler("data: {\"id\":\"chatcmpl_failure\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"delivered\"}}]}\n\n");
    throw axllm::AxError("network", "upstream closed", "AxAIServiceNetworkError", 0, "", true);
  }
};

int main() {
  LegacyTransport legacy;
  axllm::OpenAICompatibleClient client(axllm::object({{"api_key", "test-key"}, {"model", "gpt-5.4-mini"}}), &legacy);
  std::string text;
  std::vector<axllm::AxUsageEvent> usage_events;
  axllm::set_usage_observer([&](axllm::AxUsageEvent event) { usage_events.push_back(event); });
  for (const auto& event : client.stream(axllm::object({
         {"chat_prompt", axllm::array({axllm::object({{"role", "user"}, {"content", "stream"}})})}
       }))) {
    text += axllm::display(axllm::Core::get(axllm::Core::get(axllm::Core::get(event, "results"), 0), "content", ""));
  }
  axllm::set_usage_observer({});
  if (text != "hello") return 1;
  if (usage_events.size() != 1) return 4;
  IncrementalTransport incremental;
  axllm::OpenAICompatibleClient cancel_client(axllm::object({{"api_key", "test-key"}, {"model", "gpt-5.4-mini"}}), &incremental);
  cancel_client.stream_each(axllm::object({
      {"chat_prompt", axllm::array({axllm::object({{"role", "user"}, {"content", "cancel"}})})}
    }), [](const axllm::Value&) { return false; });
  if (!incremental.cancelled) return 2;
  FailingTransport failing;
  axllm::OpenAICompatibleClient failure_client(axllm::object({{"api_key", "test-key"}, {"model", "gpt-5.4-mini"}}), &failing);
  bool delivered = false;
  bool failed = false;
  try {
    failure_client.stream_each(axllm::object({
        {"chat_prompt", axllm::array({axllm::object({{"role", "user"}, {"content", "fail"}})})}
      }), [&](const axllm::Value&) { delivered = true; return true; });
  } catch (const axllm::AxError&) {
    failed = true;
  }
  if (!delivered || !failed || failing.attempts != 1) return 3;
  std::cout << "cpp-provider-stream-no-key " << text << "\n";
}
`

const cppAudioHTTPRoundtripExample = `#include "axllm/axllm.hpp"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <cctype>
#include <cstring>
#include <iostream>
#include <string>
#include <thread>

// Drive transcribe()/speak() through the REAL libcurl HttpTransport against an
// in-process loopback server, exercising the wire-level encoders the conformance
// ScriptedTransport bypasses: the multipart/form-data request body (transcribe)
// and binary (non-UTF8) response handling (speak). Returns non-zero on any
// mismatch so axir verify fails if either regresses. Requires libcurl
// (AXLLM_ENABLE_CURL); axir verify skips it when libcurl is unavailable.

namespace {

struct Request {
  std::string line;
  std::string content_type;
  std::string body;
};

Request read_request(int fd) {
  Request req;
  std::string buf;
  char tmp[4096];
  size_t header_end = 0;
  while (true) {
    size_t pos = buf.find("\r\n\r\n");
    if (pos != std::string::npos) {
      header_end = pos + 4;
      break;
    }
    ssize_t n = recv(fd, tmp, sizeof(tmp), 0);
    if (n <= 0) {
      header_end = buf.size();
      break;
    }
    buf.append(tmp, static_cast<size_t>(n));
  }
  std::string headers = buf.substr(0, header_end);
  size_t eol = headers.find("\r\n");
  req.line = headers.substr(0, eol == std::string::npos ? headers.size() : eol);
  size_t content_length = 0;
  size_t start = (eol == std::string::npos) ? headers.size() : eol + 2;
  while (start < headers.size()) {
    size_t next = headers.find("\r\n", start);
    std::string line =
        headers.substr(start, (next == std::string::npos ? headers.size() : next) - start);
    std::string lower = line;
    for (char& c : lower) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    if (lower.rfind("content-type:", 0) == 0) {
      req.content_type = line.substr(line.find(':') + 1);
      while (!req.content_type.empty() && req.content_type.front() == ' ') {
        req.content_type.erase(req.content_type.begin());
      }
    } else if (lower.rfind("content-length:", 0) == 0) {
      content_length = std::stoul(line.substr(line.find(':') + 1));
    }
    if (next == std::string::npos) break;
    start = next + 2;
  }
  req.body = buf.substr(header_end);
  while (req.body.size() < content_length) {
    ssize_t n = recv(fd, tmp, sizeof(tmp), 0);
    if (n <= 0) break;
    req.body.append(tmp, static_cast<size_t>(n));
  }
  return req;
}

void write_response(int fd, const std::string& content_type, const std::string& body) {
  std::string out = "HTTP/1.1 200 OK\r\nContent-Type: " + content_type +
                    "\r\nContent-Length: " + std::to_string(body.size()) +
                    "\r\nConnection: close\r\n\r\n" + body;
  size_t off = 0;
  while (off < out.size()) {
    ssize_t n = send(fd, out.data() + off, out.size() - off, 0);
    if (n <= 0) break;
    off += static_cast<size_t>(n);
  }
}

}  // namespace

int main() {
  // Deliberately non-UTF8 bytes so a UTF-8/JSON decode regression corrupts them.
  const char audio_raw[] = {0x00, 0x01, 0x02, static_cast<char>(0xff),
                            static_cast<char>(0xfe), 0x10, 0x7f};
  const std::string audio_bytes(audio_raw, sizeof(audio_raw));
  const std::string audio_b64 = "AAEC//4Qfw==";
  const char speech_raw[] = {static_cast<char>(0xff), static_cast<char>(0xd8),
                             static_cast<char>(0xff), 0x00, 0x11, 0x22, static_cast<char>(0xfe)};
  const std::string speech_bytes(speech_raw, sizeof(speech_raw));
  const std::string want_audio = "/9j/ABEi/g==";

  int server_fd = socket(AF_INET, SOCK_STREAM, 0);
  if (server_fd < 0) {
    std::cerr << "socket failed\n";
    return 1;
  }
  int opt = 1;
  setsockopt(server_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  addr.sin_port = 0;
  if (bind(server_fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) < 0) {
    std::cerr << "bind failed\n";
    return 1;
  }
  if (listen(server_fd, 4) < 0) {
    std::cerr << "listen failed\n";
    return 1;
  }
  socklen_t alen = sizeof(addr);
  getsockname(server_fd, reinterpret_cast<sockaddr*>(&addr), &alen);
  int port = ntohs(addr.sin_port);

  bool saw_multipart = false;
  bool file_present = false;
  std::thread server([&]() {
    for (int handled = 0; handled < 2; ++handled) {
      int fd = accept(server_fd, nullptr, nullptr);
      if (fd < 0) break;
      Request req = read_request(fd);
      if (req.line.find("/audio/transcriptions") != std::string::npos) {
        saw_multipart = req.content_type.rfind("multipart/form-data; boundary=", 0) == 0;
        file_present = req.body.find(audio_bytes) != std::string::npos;
        write_response(fd, "application/json",
                       "{\"text\":\"hello world\",\"language\":\"en\",\"duration\":1.25}");
      } else if (req.line.find("/audio/speech") != std::string::npos) {
        write_response(fd, "audio/mpeg", speech_bytes);
      } else {
        write_response(fd, "text/plain", "");
      }
      close(fd);
    }
  });

  axllm::OpenAIResponsesClient client(
      axllm::object({{"api_key", "test-key"},
                     {"base_url", std::string("http://127.0.0.1:") + std::to_string(port)}}),
      nullptr);
  axllm::Value transcript = client.transcribe(axllm::object({{"audio", audio_b64},
                                                             {"language", "en"},
                                                             {"model", "gpt-4o-mini-transcribe"},
                                                             {"format", "json"}}));
  axllm::Value speech = client.speak(axllm::object(
      {{"text", "hello"}, {"voice", "alloy"}, {"format", "mp3"}, {"model", "gpt-4o-mini-tts"}}));

  server.join();
  close(server_fd);

  if (!saw_multipart) {
    std::cerr << "loopback server never received a multipart transcribe request\n";
    return 1;
  }
  if (!file_present) {
    std::cerr << "multipart body did not contain the decoded file bytes\n";
    return 1;
  }
  if (!axllm::equal(axllm::Core::get(transcript, "text"), "hello world")) {
    std::cerr << "transcribe response not normalized: " << axllm::stringify(transcript) << "\n";
    return 1;
  }
  if (!axllm::equal(axllm::Core::get(speech, "data"), want_audio)) {
    std::cerr << "speak binary response not base64-encoded as expected: "
              << axllm::stringify(speech) << "\n";
    return 1;
  }
  std::cout << "audio-http-roundtrip-ok\n";
  return 0;
}
`

const cppMCPModernRoundtripExample = `#include "axllm/axllm.hpp"
#include "axllm/mcp.hpp"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <cctype>
#include <iostream>
#include <memory>
#include <string>
#include <thread>
#include <vector>

namespace {
std::string read_request(int fd) {
  std::string buf; char tmp[4096]; size_t end=std::string::npos, length=0;
  while (true) {
    if (end==std::string::npos) { auto pos=buf.find("\r\n\r\n"); if(pos!=std::string::npos){end=pos+4;std::string headers=buf.substr(0,end);std::string lower=headers;for(char& c:lower)c=static_cast<char>(std::tolower(static_cast<unsigned char>(c)));auto at=lower.find("content-length:");if(at!=std::string::npos)length=std::stoul(lower.substr(at+15));} }
    if(end!=std::string::npos&&buf.size()>=end+length)break;
    auto count=recv(fd,tmp,sizeof(tmp),0);if(count<=0)break;buf.append(tmp,static_cast<size_t>(count));
  }
  return buf;
}
void respond(int fd,const std::string& body){std::string out="HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: "+std::to_string(body.size())+"\r\nConnection: close\r\n\r\n"+body;size_t offset=0;while(offset<out.size()){auto count=send(fd,out.data()+offset,out.size()-offset,0);if(count<=0)break;offset+=static_cast<size_t>(count);}}
}

int main() {
  int server_fd=socket(AF_INET,SOCK_STREAM,0);int opt=1;setsockopt(server_fd,SOL_SOCKET,SO_REUSEADDR,&opt,sizeof(opt));
  sockaddr_in address{};address.sin_family=AF_INET;address.sin_addr.s_addr=htonl(INADDR_LOOPBACK);address.sin_port=0;
  if(bind(server_fd,reinterpret_cast<sockaddr*>(&address),sizeof(address))<0||listen(server_fd,8)<0)return 1;
  socklen_t size=sizeof(address);getsockname(server_fd,reinterpret_cast<sockaddr*>(&address),&size);int port=ntohs(address.sin_port);
  int calls=0,tool_lists=0;std::vector<std::string> failures;
  std::thread server([&]{
    bool done=false;while(!done){int fd=accept(server_fd,nullptr,nullptr);if(fd<0)return;std::string request=read_request(fd);++calls;
      std::string method=request.find("server/discover")!=std::string::npos?"server/discover":request.find("tools/list")!=std::string::npos?"tools/list":request.find("tasks/get")!=std::string::npos?"tasks/get":request.find("start_reindex")!=std::string::npos?"start_reindex":request.find("mrtr_roots_round")!=std::string::npos?"mrtr_roots_round":request.find("initialize")!=std::string::npos?"initialize":"unknown";
      if(method=="initialize")failures.push_back("modern client sent initialize");if(method!="server/discover"&&request.find("io.modelcontextprotocol")==std::string::npos)failures.push_back(method+" omitted request _meta");
      std::string meta="\"_meta\":{\"io.modelcontextprotocol/serverInfo\":{\"name\":\"modern-loopback\",\"version\":\"1.0."+std::to_string(calls)+"\"}}";
      std::string result;
      if(method=="server/discover")result="{\"resultType\":\"complete\",\"supportedVersions\":[\"2026-07-28\"],\"capabilities\":{\"tools\":{},\"extensions\":{\"io.modelcontextprotocol/tasks\":{}}},\"ttlMs\":60000,\"cacheScope\":\"public\","+meta+"}";
      else if(method=="tools/list"){++tool_lists;result="{\"resultType\":\"complete\",\"tools\":[{\"name\":\"start_reindex\",\"inputSchema\":{\"type\":\"object\",\"properties\":{\"scope\":{\"type\":\"string\",\"x-mcp-header\":\"Scope\"}}}},{\"name\":\"mrtr_roots_round\",\"inputSchema\":{\"type\":\"object\",\"properties\":{}}}],\"ttlMs\":60000,\"cacheScope\":\"public\","+meta+"}";}
      else if(method=="start_reindex"){std::string lower=request;for(char& c:lower)c=static_cast<char>(std::tolower(static_cast<unsigned char>(c)));if(lower.find("mcp-param-scope: all")==std::string::npos)failures.push_back("Mcp-Param-Scope was not propagated");result="{\"resultType\":\"task\",\"taskId\":\"task-1\",\"status\":\"working\",\"createdAt\":\"2026-07-29T00:00:00Z\",\"lastUpdatedAt\":\"2026-07-29T00:00:00Z\",\"ttlMs\":null,"+meta+"}";}
      else if(method=="tasks/get")result="{\"taskId\":\"task-1\",\"status\":\"completed\",\"createdAt\":\"2026-07-29T00:00:00Z\",\"lastUpdatedAt\":\"2026-07-29T00:00:01Z\",\"ttlMs\":null,\"result\":{\"resultType\":\"complete\",\"structuredContent\":{\"indexed\":42},"+meta+"},"+meta+"}";
      else if(request.find("requestState")==std::string::npos)result="{\"resultType\":\"input_required\",\"inputRequests\":{\"roots\":{\"method\":\"roots/list\"}},\"requestState\":\"opaque-roots-state\","+meta+"}";
      else {if(request.find("opaque-roots-state")==std::string::npos||request.find("file:///workspace")==std::string::npos)failures.push_back("roots MRTR response was not echoed");result="{\"resultType\":\"complete\",\"structuredContent\":{\"roots\":1},"+meta+"}";done=true;}
      respond(fd,"{\"jsonrpc\":\"2.0\",\"id\":"+std::to_string(calls)+",\"result\":"+result+"}");close(fd);
    }
  });

  auto transport=std::make_shared<axllm::AxMCPStreamableHTTPTransport>("http://127.0.0.1:"+std::to_string(port)+"/mcp",axllm::object({{"ssrfProtection",axllm::object({{"requireHttps",false},{"allowLocalhost",true},{"allowPrivateNetworks",true}})}}));
  axllm::AxMCPClient client(transport,axllm::object({{"era","modern"},{"roots",axllm::array({axllm::object({{"uri","file:///workspace"},{"name","workspace"}})})}}));
  client.init();if(client.get_era()!="modern")return 1;client.refresh(false);
  auto task=client.call_tool("start_reindex",axllm::object({{"scope","all"}}));if(axllm::Core::number(axllm::Core::get(axllm::Core::get(task,"structuredContent",axllm::Value::object()),"indexed",0))!=42)return 1;
  auto roots=client.call_tool("mrtr_roots_round",axllm::Value::object());if(axllm::Core::number(axllm::Core::get(axllm::Core::get(roots,"structuredContent",axllm::Value::object()),"roots",0))!=1)return 1;
  auto catalog=client.inspect_catalog(false);client.close();server.join();close(server_fd);
  if(tool_lists!=1||!failures.empty()||axllm::display(axllm::Core::get(catalog.server_info,"version",""))=="1.0.1"){std::cerr<<"modern roundtrip failed\n";return 1;}
  std::cout<<"mcp-modern-roundtrip-ok\n";return 0;
}
`

const cppMCPSseRoundtripExample = `#include "axllm/axllm.hpp"
#include "axllm/mcp.hpp"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <cctype>
#include <iostream>
#include <memory>
#include <string>
#include <thread>

// Drive AxMCPStreamableHTTPTransport::send() through the REAL libcurl
// HttpTransport against an in-process loopback server that answers the JSON-RPC
// POST with Content-Type: text/event-stream -- the MCP Streamable HTTP SSE path
// the ScriptedTransport conformance fixtures bypass. The SSE body interleaves a
// notification ahead of the id-matched response, so a transport that ignored the
// Content-Type (JSON-decoding the raw stream) or returned the first data frame
// would fail. Returns non-zero on any mismatch so axir verify fails if the SSE
// branch regresses. Requires libcurl (AXLLM_ENABLE_CURL); axir verify skips it
// when libcurl is unavailable.

namespace {

std::string drain_request(int fd) {
  std::string buf;
  char tmp[4096];
  size_t header_end = std::string::npos;
  size_t content_length = 0;
  while (true) {
    size_t pos = buf.find("\r\n\r\n");
    if (pos != std::string::npos) {
      header_end = pos + 4;
      break;
    }
    ssize_t n = recv(fd, tmp, sizeof(tmp), 0);
    if (n <= 0) return buf;
    buf.append(tmp, static_cast<size_t>(n));
  }
  std::string lower = buf.substr(0, header_end);
  for (char& c : lower) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  size_t cl = lower.find("content-length:");
  if (cl != std::string::npos) content_length = std::stoul(lower.substr(cl + 15));
  while (buf.size() - header_end < content_length) {
    ssize_t n = recv(fd, tmp, sizeof(tmp), 0);
    if (n <= 0) break;
    buf.append(tmp, static_cast<size_t>(n));
  }
  return buf;
}

void write_response(int fd, const std::string& content_type, const std::string& body) {
  std::string out = "HTTP/1.1 200 OK\r\nContent-Type: " + content_type +
                    "\r\nContent-Length: " + std::to_string(body.size()) +
                    "\r\nConnection: close\r\n\r\n" + body;
  size_t off = 0;
  while (off < out.size()) {
    ssize_t n = send(fd, out.data() + off, out.size() - off, 0);
    if (n <= 0) break;
    off += static_cast<size_t>(n);
  }
}

}  // namespace

int main() {
  const std::string sse_body =
      ": keepalive\n"
      "event: message\n"
      "data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/message\",\"params\":{\"level\":\"info\"}}\n"
      "\n"
      "event: message\n"
      "data: {\"jsonrpc\":\"2.0\",\"id\":\"ax-sse-1\",\"result\":{\"ok\":true,\"protocolVersion\":\"2025-11-25\"}}\n"
      "\n";

  int server_fd = socket(AF_INET, SOCK_STREAM, 0);
  if (server_fd < 0) {
    std::cerr << "socket failed\n";
    return 1;
  }
  int opt = 1;
  setsockopt(server_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  addr.sin_port = 0;
  if (bind(server_fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) < 0) {
    std::cerr << "bind failed\n";
    return 1;
  }
  if (listen(server_fd, 4) < 0) {
    std::cerr << "listen failed\n";
    return 1;
  }
  socklen_t alen = sizeof(addr);
  getsockname(server_fd, reinterpret_cast<sockaddr*>(&addr), &alen);
  int port = ntohs(addr.sin_port);

  std::thread server([&]() {
    bool done = false;
    while (!done) {
      int fd = accept(server_fd, nullptr, nullptr);
      if (fd < 0) return;
      std::string request = drain_request(fd);
      if (request.find("server/discover") != std::string::npos) {
        write_response(fd, "application/json", "{\"jsonrpc\":\"2.0\",\"id\":1,\"error\":{\"code\":-32601,\"message\":\"Method not found\"}}");
      } else if (request.find("\"method\":\"initialize\"") != std::string::npos) {
        write_response(fd, "application/json", "{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"protocolVersion\":\"2025-11-25\",\"capabilities\":{},\"serverInfo\":{\"name\":\"legacy-loopback\",\"version\":\"1.0.0\"}}}");
      } else if (request.find("notifications/initialized") != std::string::npos || request.rfind("GET ", 0) == 0) {
        write_response(fd, "application/json", "");
      } else {
        std::string response = sse_body;
        size_t id = response.find("\"ax-sse-1\"");
        if (id != std::string::npos) response.replace(id, 10, "3");
        write_response(fd, "text/event-stream", response);
        done = true;
      }
      close(fd);
    }
  });

  auto transport = std::make_shared<axllm::AxMCPStreamableHTTPTransport>(
      std::string("http://127.0.0.1:") + std::to_string(port) + "/mcp",
      axllm::object({{"ssrfProtection", axllm::object({{"requireHttps", false}, {"allowLocalhost", true}, {"allowPrivateNetworks", true}})}}));
  axllm::AxMCPClient client(transport);
  client.init();
  if (client.get_era() != "legacy") {
    std::cerr << "auto discovery did not fall back to legacy\n";
    return 1;
  }
  axllm::Value result = client.call_tool("noop", axllm::Value::object());
  client.close();

  server.join();
  close(server_fd);

  if (!axllm::Core::truthy(axllm::Core::get(result, "ok"))) {
    std::cerr << "SSE result not decoded from text/event-stream body: " << axllm::stringify(result)
              << "\n";
    return 1;
  }
  std::cout << "mcp-sse-roundtrip-ok\n";
  return 0;
}
`

const cppStreamHTTPRoundtripExample = `#include "axllm/axllm.hpp"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <chrono>
#include <condition_variable>
#include <mutex>
#include <iostream>
#include <string>
#include <thread>
#include <vector>

// Drive a streaming stream() through the REAL libcurl HttpTransport against an
// in-process loopback server that returns a spec-legal text/event-stream body
// with a MULTI-LINE data: event and CRLF line endings. The conformance
// ScriptedTransport only ever feeds single-line data: JSON, so this is the only
// end-to-end coverage for the SSE line-folding that src/ax/util/sse.ts performs.
// Returns non-zero on any mismatch so axir verify fails if the folding
// regresses. Requires libcurl (AXLLM_ENABLE_CURL); axir verify skips it when
// libcurl is unavailable.

namespace {

// Read the full request (headers + Content-Length body) so libcurl can then
// read the response without the connection being reset mid-write.
void drain_request(int fd) {
  std::string buf;
  char tmp[4096];
  size_t header_end = std::string::npos;
  size_t content_length = 0;
  while (true) {
    if (header_end == std::string::npos) {
      size_t pos = buf.find("\r\n\r\n");
      if (pos != std::string::npos) {
        header_end = pos + 4;
        std::string headers = buf.substr(0, pos);
        size_t start = 0;
        while (start < headers.size()) {
          size_t next = headers.find("\r\n", start);
          std::string line =
              headers.substr(start, (next == std::string::npos ? headers.size() : next) - start);
          std::string lower = line;
          for (char& c : lower) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
          if (lower.rfind("content-length:", 0) == 0) {
            content_length = std::stoul(line.substr(line.find(':') + 1));
          }
          if (next == std::string::npos) break;
          start = next + 2;
        }
      }
    }
    if (header_end != std::string::npos && buf.size() >= header_end + content_length) break;
    ssize_t n = recv(fd, tmp, sizeof(tmp), 0);
    if (n <= 0) break;
    buf.append(tmp, static_cast<size_t>(n));
  }
}

void write_response(int fd, const std::string& content_type, const std::string& first, const std::string& rest,
                    std::chrono::milliseconds delay, const std::function<void()>& release = {}) {
  std::string out = "HTTP/1.1 200 OK\r\nContent-Type: " + content_type +
                    "\r\nContent-Length: " + std::to_string(first.size() + rest.size()) +
                    "\r\nConnection: close\r\n\r\n";
  size_t off = 0;
  while (off < out.size()) {
    ssize_t n = send(fd, out.data() + off, out.size() - off, 0);
    if (n <= 0) break;
    off += static_cast<size_t>(n);
  }
  for (char byte : first) send(fd, &byte, 1, 0);
  if (release) release();
  else std::this_thread::sleep_for(delay);
  send(fd, rest.data(), rest.size(), 0);
}


// The server waits for the client to close the connection once the run is
// aborted. The 30 s receive timeout only runs out when the client keeps the
// connection; it is generous so that a slow machine cannot trip it.
void stalled_http_cancellation() {
  using namespace axllm;
  int listener=socket(AF_INET,SOCK_STREAM,0);
  if(listener<0)throw std::runtime_error("socket failed");
  sockaddr_in address{};address.sin_family=AF_INET;address.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
  if(bind(listener,reinterpret_cast<sockaddr*>(&address),sizeof(address))<0||listen(listener,1)<0)throw std::runtime_error("listen failed");
  socklen_t size=sizeof(address);getsockname(listener,reinterpret_cast<sockaddr*>(&address),&size);
  std::atomic<bool> closed{false};
  std::thread server([&]{
    int connection=accept(listener,nullptr,nullptr);if(connection<0)return;
    drain_request(connection);timeval timeout{30,0};setsockopt(connection,SOL_SOCKET,SO_RCVTIMEO,&timeout,sizeof(timeout));
    const std::string event="data: {\"type\":\"response.output_item.done\",\"item\":{\"type\":\"function_call\",\"id\":\"item\",\"call_id\":\"http-pending\",\"name\":\"lookup\",\"arguments\":\"{}\"}}\n\n";
    const std::string response="HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: 100000\r\n\r\n"+event;
    size_t offset=0;while(offset<response.size()){auto written=send(connection,response.data()+offset,response.size()-offset,0);if(written<=0)break;offset+=written;}
    char byte;auto count=recv(connection,&byte,1,0);closed.store(count==0||(count<0&&(errno==ECONNRESET||errno==ECONNABORTED)));close(connection);
  });
  auto control=run_control();Tool lookup("lookup","Lookup");lookup.execution("background").context_handler([control](Value,const AxToolContext&){control.abort();return Value("LATE");});
  auto program=ax("question -> answer");program.add_tool(lookup);
  auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"},{"base_url","http://127.0.0.1:"+std::to_string(ntohs(address.sin_port))}}));
  std::string failure;
  try{program.forward(*client,object({{"question","Lookup"}}),object({{"control",control.value()}}));}catch(const std::exception& error){failure=error.what();}
  server.join();close(listener);
  if(failure.find("http-pending")==std::string::npos||!closed.load())throw std::runtime_error("Cancelled HTTP run retained its connection: "+failure);
  std::cout<<"cpp cancellation closes a stalled native HTTP connection\n";
}

}  // namespace

int main() {
  ::signal(SIGPIPE, SIG_IGN);
  // One logical delta whose JSON is split across two data: lines (folded with
  // "\n"), then a single-line delta accepted at EOF without a delimiter.
  const std::string event1a =
      "{\"id\":\"chatcmpl_stream\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":";
  const std::string event1b = "{\"content\":\"Hello 🌍 \"}}]}";
  const std::string event2 =
      "{\"id\":\"chatcmpl_stream\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"world\"},\"finish_reason\":\"stop\"}]}";
  const std::string sse_first = "\xef\xbb\xbf" "database: ignored\r\n" + std::string("data: ") + event1a + "\r\n" + "data: " + event1b + "\r\n" + "\r\n";
  const std::string sse_rest = "data: " + event2;

  int server_fd = socket(AF_INET, SOCK_STREAM, 0);
  if (server_fd < 0) {
    std::cerr << "socket failed\n";
    return 1;
  }
  int opt = 1;
  setsockopt(server_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  addr.sin_port = 0;
  if (bind(server_fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) < 0) {
    std::cerr << "bind failed\n";
    return 1;
  }
  if (listen(server_fd, 4) < 0) {
    std::cerr << "listen failed\n";
    return 1;
  }
  socklen_t alen = sizeof(addr);
  getsockname(server_fd, reinterpret_cast<sockaddr*>(&addr), &alen);
  int port = ntohs(addr.sin_port);

  // Both requests hold the rest of the body back and record whether the
  // client got there first: the order proves incremental delivery and prompt
  // cancellation, so a slow machine cannot fail either check. The 30 s bounds
  // only run out when the client never gets there.
  std::mutex release_mutex;
  std::condition_variable release_rest;
  bool first_received = false;
  bool cancel_returned = false;
  std::atomic<bool> release_timed_out{false};
  std::atomic<bool> cancel_hold_expired{false};
  std::thread server([&]() {
    for (int request = 0; request < 2; ++request) {
      int fd = accept(server_fd, nullptr, nullptr);
      if (fd < 0) return;
      drain_request(fd);
      if (request == 0) {
        write_response(fd, "text/event-stream", sse_first, sse_rest,
                       std::chrono::milliseconds(0), [&] {
          std::unique_lock<std::mutex> lock(release_mutex);
          if (!release_rest.wait_for(lock, std::chrono::seconds(30), [&] { return first_received; }))
            release_timed_out.store(true);
        });
      } else {
        write_response(fd, "text/event-stream", sse_first, sse_rest,
                       std::chrono::milliseconds(0), [&] {
          std::unique_lock<std::mutex> lock(release_mutex);
          if (!release_rest.wait_for(lock, std::chrono::seconds(30), [&] { return cancel_returned; }))
            cancel_hold_expired.store(true);
        });
      }
      close(fd);
    }
  });

  axllm::OpenAICompatibleClient client(
      axllm::object({{"api_key", "test-key"},
                     {"base_url", std::string("http://127.0.0.1:") + std::to_string(port)},
                     {"model", "gpt-5.4-mini"}}),
      nullptr);
  std::vector<std::string> deltas;
  client.stream_each(axllm::object({{"chat_prompt", axllm::array({axllm::object({{"role", "user"}, {"content", "stream"}})})}}), [&](const axllm::Value& event) {
    {
      std::lock_guard<std::mutex> lock(release_mutex);
      first_received = true;
    }
    release_rest.notify_one();
    std::string content = axllm::display(
        axllm::Core::get(axllm::Core::get(axllm::Core::get(event, "results"), 0), "content", ""));
    if (!content.empty()) deltas.push_back(content);
    return true;
  });
  if (release_timed_out.load()) { std::cerr << "first event was not incremental\n"; return 1; }

  if (deltas.empty() || deltas.front() != "Hello 🌍 ") {
    std::cerr << "multi-line data: event was not folded into one JSON value\n";
    return 1;
  }
  std::string text;
  for (const auto& d : deltas) text += d;
  if (text != "Hello 🌍 world") {
    std::cerr << "bad stream fold: " << text << "\n";
    return 1;
  }
  stalled_http_cancellation();

  axllm::AxCancellationToken token;
  bool aborted = false;
  bool cancelled = false;
  try {
    client.stream_each(
        axllm::object({{"chat_prompt", axllm::array({axllm::object({
            {"role", "user"}, {"content", "cancel stream"}})})}}),
        [&](const axllm::Value&) {
          cancelled = true;
          token.cancel("loopback stopped");
          return true;
        },
        &token);
  } catch (const axllm::AxAIServiceAbortedError& error) {
    aborted = true;
    if (error.retryable || std::string(error.what()).find("loopback stopped") == std::string::npos) {
      std::cerr << "wrong cancellation error: " << error.what() << "\n";
      return 1;
    }
  }
  bool held = !cancel_hold_expired.load();
  {
    std::lock_guard<std::mutex> lock(release_mutex);
    cancel_returned = true;
  }
  release_rest.notify_one();
  if (!aborted || !cancelled || !held) {
    std::cerr << "real HTTP stream cancellation was not prompt\n";
    server.join();
    return 1;
  }

  server.join();
  close(server_fd);
  std::cout << "stream-http-roundtrip-ok\n";
  return 0;
}
`

const cppFlowOpenAIExample = `#include "axllm/axllm.hpp"

#include <cstdlib>
#include <iostream>

int main() {
  const char* key = std::getenv("OPENAI_API_KEY");
  if (key == nullptr || std::string(key).empty()) key = std::getenv("OPENAI_APIKEY");
  if (key == nullptr || std::string(key).empty()) {
    std::cerr << "Set OPENAI_API_KEY or OPENAI_APIKEY to run this provider API example.\n";
    return 2;
  }

  const char* model = std::getenv("AX_OPENAI_MODEL");
  auto client = axllm::ai("openai", axllm::object({
      {"api_key", key},
      {"model", model == nullptr || std::string(model).empty() ? "gpt-5.4-mini" : model},
      {"model_config", axllm::object({{"temperature", 0}})},
  }));
  axllm::AxGen outline = axllm::ax("topic:string -> outline:string");
  axllm::AxFlow program = axllm::flow(axllm::object({{"id", "examples.openaiApiFlow"}}))
      .execute("outline", outline)
      .map("summary",
           [](axllm::Value) {
             return axllm::object({{"summary", "Generated outline with typed Ax program steps."}});
           })
      .returns(axllm::object({{"outline", "outline"}, {"summary", "summary"}}));
  axllm::Value output = program.forward(
      *client,
      axllm::object({{"topic", "how Ax composes typed LLM programs"}}));
  for (const char* key : {"outline", "summary"}) {
    std::string text = axllm::stringify(axllm::Core::get(output, key));
    if (text == "null" || text == "\"\"" || text == "[]") throw std::runtime_error(std::string("flow output field ") + key + " is empty: " + axllm::stringify(output));
  }
  std::cout << axllm::stringify(output) << "\n";
}
`

const cppAudioResponsesMappingExample = `#include "axllm/axllm.hpp"

#include <iostream>
#include <string>

struct ScriptedTransport : axllm::Transport {
  axllm::Array requests;

  axllm::Value call(axllm::Value request) override {
    requests.push_back(request);
    std::string url = axllm::stringify(axllm::Core::get(request, "url"));
    if (url.find("/chat/completions") != std::string::npos) {
      auto audio = axllm::object({{"data", "base64-speech"}});
      auto choice = axllm::object({{"message", axllm::object({{"audio", audio}})}});
      return axllm::object({{"status", 200}, {"json", axllm::object({{"choices", axllm::Value(axllm::Array{choice})}})}});
    }
    if (url.find("/audio/transcriptions") != std::string::npos) {
      return axllm::object({
          {"status", 200},
          {"json", axllm::object({{"text", "hello world"}, {"language", "en"}, {"duration", 1.25}})},
      });
    }
    throw axllm::AxError("fixture", "unexpected audio request");
  }
};

int main() {
  ScriptedTransport transport;
  axllm::OpenAIResponsesClient client(axllm::object({{"api_key", "test-key"}}), &transport);
  axllm::Value speech =
      client.speak(axllm::object({{"text", "hello"}, {"voice", "alloy"}, {"format", "mp3"}}));
  axllm::Value transcript = client.transcribe(axllm::object({
      {"audio", "base64-audio"},
      {"language", "en"},
      {"format", "json"},
  }));
  if (!axllm::equal(axllm::Core::get(speech, "data"), "base64-speech")) return 1;
  if (!axllm::equal(axllm::Core::get(transcript, "text"), "hello world")) return 2;

  std::cout << "normalized output:\n"
            << axllm::stringify(axllm::object({{"speak", speech}, {"transcribe", transcript}})) << "\n";
  std::cout << "transport requests:\n" << axllm::stringify(axllm::Value(transport.requests)) << "\n";
}
`

const cppRealtimeAudioEventsExample = `#include "axllm/axllm.hpp"

#include <iostream>

int main() {
  auto grok = std::dynamic_pointer_cast<axllm::OpenAICompatibleClient>(axllm::ai("grok", axllm::object({
      {"model", "grok-voice-think-fast-1.0"},
      {"api_key", "test-key"},
  })));
  axllm::Value grok_request = axllm::object({
      {"model", "grok-voice-think-fast-1.0"},
      {"chat_prompt",
       axllm::array({
           axllm::object({{"role", "system"}, {"content", "You are a concise voice agent."}}),
           axllm::object({{"role", "user"}, {"content", "Say hello."}}),
       })},
      {"audio",
       axllm::object({
           {"input", axllm::object({{"sampleRate", 24000}})},
           {"output", axllm::object({{"sampleRate", 24000}, {"voice", "eve"}})},
       })},
  });
  axllm::Value grok_events = axllm::array({
      axllm::object({{"type", "response.output_audio_transcript.delta"}, {"response_id", "grok_rt"}, {"delta", "hello "}}),
      axllm::object({{"type", "response.output_audio.delta"}, {"response_id", "grok_rt"}, {"delta", "AQI="}}),
      axllm::object({
          {"type", "response.done"},
          {"response",
           axllm::object({
               {"id", "grok_rt"},
               {"usage", axllm::object({{"input_tokens", 3}, {"output_tokens", 2}, {"total_tokens", 5}})},
           })},
      }),
  });

  axllm::GoogleGeminiClient gemini(axllm::object({
      {"model", "gemini-2.5-flash-native-audio-preview-12-2025"},
      {"api_key", "test-key"},
  }));
  axllm::Value gemini_request = axllm::object({
      {"model", "gemini-2.5-flash-native-audio-preview-12-2025"},
      {"chat_prompt",
       axllm::array({
           axllm::object({{"role", "system"}, {"content", "Answer with audio."}}),
           axllm::object({
               {"role", "user"},
               {"content",
                axllm::array({
                    axllm::object({{"type", "text"}, {"text", "Realtime question"}}),
                    axllm::object({{"type", "audio"}, {"data", "AAAA"}, {"format", "pcm16"}, {"sampleRate", 16000}}),
                })},
           }),
       })},
      {"audio", axllm::object({{"output", axllm::object({{"transcript", true}, {"voice", "Kore"}})}})},
  });
  axllm::Value gemini_audio_part = axllm::object({
      {"inlineData", axllm::object({{"data", "AQI="}, {"mimeType", "audio/pcm"}})},
  });
  axllm::Value gemini_turn_event = axllm::object({
      {"id", "gemini_live_2"},
      {"serverContent",
       axllm::object({
           {"modelTurn", axllm::object({{"parts", axllm::array({gemini_audio_part})}})},
       })},
  });
  axllm::Value gemini_tool_event = axllm::object({
      {"id", "gemini_live_3"},
      {"toolCall",
       axllm::object({
           {"functionCalls",
            axllm::array({axllm::object({{"name", "lookup"}, {"args", axllm::object({{"q", "ax"}})}})})},
       })},
  });
  axllm::Value gemini_events = axllm::array({
      axllm::object({{"id", "gemini_live_1"}, {"serverContent", axllm::object({{"outputTranscription", axllm::object({{"text", "spoken "}})}})}}),
      gemini_turn_event,
      gemini_tool_event,
      axllm::object({
          {"id", "gemini_live_done"},
          {"serverContent", axllm::object({{"turnComplete", true}})},
          {"usageMetadata", axllm::object({{"promptTokenCount", 3}, {"candidatesTokenCount", 4}, {"totalTokenCount", 7}})},
      }),
  });

  std::cout << "grok setup:\n" << axllm::stringify(grok->realtime_audio_setup(grok_request)) << "\n";
  std::cout << "grok normalized events:\n" << axllm::stringify(axllm::Value(grok->realtime(grok_events))) << "\n";
  std::cout << "gemini setup:\n" << axllm::stringify(gemini.realtime_audio_setup(gemini_request)) << "\n";
  std::cout << "gemini input messages:\n" << axllm::stringify(gemini.realtime_audio_input(gemini_request)) << "\n";
  std::cout << "gemini normalized events:\n" << axllm::stringify(axllm::Value(gemini.realtime(gemini_events))) << "\n";
}
`

const cppRealtimeAudioTurnExample = `#include "axllm/axllm.hpp"

#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

// Drive a realtime audio TURN through the productized realtime_chat driver using
// ScriptedRealtimeTransport: the deterministic, credential-free path that
// exercises the full send-setup -> send-input -> fold -> merge loop without a
// live socket (the live socket path is verified separately against the real
// API). Exits non-zero on any mismatch so ` + "`axir verify`" + ` fails if it regresses.
namespace {
[[noreturn]] void fail(const std::string& message, const axllm::Value& detail) {
  std::cout << "realtime-audio-turn FAIL: " << message << " " << axllm::stringify(detail) << "\n";
  std::exit(1);
}
}  // namespace

int main() {
  auto client = std::dynamic_pointer_cast<axllm::OpenAICompatibleClient>(axllm::ai("grok", axllm::object({
      {"model", "grok-voice-think-fast-1.0"},
      {"api_key", "test-key"},
  })));
  axllm::Value request = axllm::object({
      {"model", "grok-voice-think-fast-1.0"},
      {"chat_prompt",
       axllm::array({
           axllm::object({{"role", "system"}, {"content", "You are a concise voice agent."}}),
           axllm::object({{"role", "user"}, {"content", "Say hello."}}),
       })},
      {"audio", axllm::object({{"output", axllm::object({{"voice", "eve"}})}})},
  });
  // Canned server frames: session handshake, two transcript deltas, an audio
  // delta, then the terminal response.done.
  std::vector<axllm::Value> inbound = {
      axllm::object({{"type", "session.created"}}),
      axllm::object({{"type", "session.updated"}}),
      axllm::object({{"type", "response.output_audio_transcript.delta"}, {"response_id", "rt"}, {"delta", "hel"}}),
      axllm::object({{"type", "response.output_audio_transcript.delta"}, {"response_id", "rt"}, {"delta", "lo"}}),
      axllm::object({{"type", "response.output_audio.delta"}, {"response_id", "rt"}, {"delta", "AQI="}}),
      axllm::object({{"type", "response.done"}, {"response", axllm::object({{"id", "rt"}, {"usage", axllm::object({{"input_tokens", 3}, {"output_tokens", 2}, {"total_tokens", 5}})}})}}),
  };

  axllm::ScriptedRealtimeTransport transport(inbound);
  axllm::Value final_response = client->realtime_chat(request, &transport);

  std::string sent;
  for (const auto& event : transport.sent) sent += axllm::stringify(axllm::Core::get(event, "type")) + " ";
  std::cout << "driver sent: " << sent << "\n";
  std::cout << "merged result: " << axllm::stringify(final_response) << "\n";

  axllm::Value result;
  for (const auto& entry : axllm::Core::iter(axllm::Core::get(final_response, "results"))) {
    result = entry;
    break;
  }

  // The driver must send the Core-built session.update first, then the inputs.
  if (sent != "\"session.update\" \"conversation.item.create\" \"response.create\" ") {
    fail("unexpected sent event order", final_response);
  }
  // Transcript deltas concatenated, audio chunk surfaced, turn finished.
  if (axllm::stringify(axllm::Core::get(result, "content")) != "\"hello\"") fail("transcript not concatenated", final_response);
  if (axllm::stringify(axllm::Core::get(result, "finish_reason")) != "\"stop\"") fail("turn did not finish", final_response);
  if (axllm::stringify(axllm::Core::get(axllm::Core::get(result, "audio"), "data")) != "\"AQI=\"") {
    fail("audio chunk not surfaced", final_response);
  }
  auto meta = std::dynamic_pointer_cast<axllm::OpenAICompatibleClient>(axllm::ai("meta", axllm::parse_json(R"({"model":"muse-voice-transcribe-1.0","api_key":"test-key"})")));
  auto meta_request = axllm::parse_json(R"({"model":"muse-voice-transcribe-1.0","chat_prompt":[{"role":"user","content":[{"type":"audio","data":"AAE=","format":"pcm16"}]}],"audio":{"input":{"sampleRate":16000,"channels":1}},"model_config":{"realtimeTranscription":{"partialMode":"delta"}}})");
  std::vector<axllm::Value> meta_inbound = {
    axllm::parse_json(R"({"sessionId":"meta-session"})"),
    axllm::parse_json(R"({"type":"speechStart","turnId":"one"})"),
    axllm::parse_json(R"({"type":"transcript","transcript":"Hello"})"),
    axllm::parse_json(R"({"type":"transcript","transcript":" world"})"),
    axllm::parse_json(R"({"type":"speaker","speaker":"A"})"),
    axllm::parse_json(R"({"type":"speechStart","turnId":"two"})"),
    axllm::parse_json(R"({"type":"transcript","transcript":"Second"})"),
    axllm::parse_json(R"({"type":"speechComplete","turnId":"one","transcript":"Hello world!"})"),
    axllm::parse_json(R"({"type":"speechComplete","turnId":"two","transcript":"Second turn"})"),
  };
  axllm::ScriptedRealtimeTransport meta_transport(meta_inbound);
  auto meta_final = meta->realtime_chat(meta_request, &meta_transport);
  auto meta_results = axllm::Core::iter(axllm::Core::get(meta_final, "results"));
  if (axllm::stringify(axllm::Core::get(meta_final, "remote_session_id")) != "\"meta-session\"" || meta_results.size() != 2 || axllm::stringify(axllm::Core::get(meta_results[0], "content")) != "\"Hello world!\"" || axllm::stringify(axllm::Core::get(meta_results[1], "content")) != "\"Second turn\"") fail("Meta overlapping turns or session lost", meta_final);
  if (meta_transport.sent.size() != 3) fail("Meta setup/audio/shutdown order", meta_final);
  class DuplexProbe : public axllm::RealtimeTransport {
   public:
    std::mutex mutex;
    std::condition_variable ready;
    std::vector<axllm::Value> frames;
    bool ended = false;
    int chunks = 0;
    void send(const axllm::Value& event) override {
      std::lock_guard<std::mutex> lock(mutex);
      auto type = axllm::stringify(axllm::Core::get(event, "type"));
      if (!axllm::Core::get(event, "authorization").is_null()) frames.push_back(axllm::object({{"sessionId", "duplex"}}));
      else if (type == "\"binary\"" && ++chunks == 1) frames.push_back(axllm::object({{"type", "transcript"}, {"transcript", "wrong hypothesis"}}));
      else if (type == "\"endStream\"") { ended = true; frames.push_back(axllm::object({{"type", "transcript"}, {"transcript", "Correct final."}, {"final", true}})); frames.push_back(axllm::Value()); }
      ready.notify_all();
    }
    bool recv(axllm::Value& event) override {
      std::unique_lock<std::mutex> lock(mutex);
      if (!ready.wait_for(lock, std::chrono::seconds(3), [&] { return !frames.empty(); })) throw std::runtime_error("duplex receiver timed out");
      event = frames.front(); frames.erase(frames.begin());
      if (axllm::stringify(axllm::Core::get(event, "transcript")) == "\"wrong hypothesis\"" && ended) throw std::runtime_error("partial delayed until endStream");
      return !event.is_null();
    }
    void close() override { std::lock_guard<std::mutex> lock(mutex); frames.push_back(axllm::Value()); ready.notify_all(); }
  } duplex;
  auto duplex_request = axllm::parse_json(R"({"model":"muse-voice-transcribe-1.0","chat_prompt":[{"role":"user","content":[{"type":"audio","data":"","format":"pcm16"}]}],"audio":{"input":{"sampleRate":16000,"channels":1}}})");
  axllm::Core::set(duplex_request, "chat_prompt", axllm::array({axllm::object({{"role", "user"}, {"content", axllm::array({axllm::object({{"type", "audio"}, {"format", "pcm16"}, {"data", std::string(12800, 'A')}})})}})}));
  auto duplex_final = meta->realtime_chat(duplex_request, &duplex);
  if (axllm::stringify(axllm::Core::get(axllm::Core::iter(axllm::Core::get(duplex_final, "results"))[0], "content")) != "\"Correct final.\"") fail("duplex final lost", duplex_final);
  class EarlyCloseProbe : public DuplexProbe {
   public:
    void send(const axllm::Value& event) override {
      DuplexProbe::send(event);
      if (axllm::stringify(axllm::Core::get(event, "type")) == "\"binary\"") {
        std::lock_guard<std::mutex> lock(mutex);
        frames.push_back(axllm::Value());
        ready.notify_all();
      }
    }
  } early_close;
  try {
    meta->realtime_chat(duplex_request, &early_close);
    fail("early close accepted an incomplete upload", axllm::Value());
  } catch (const std::exception& error) {
    if (std::string(error.what()).find("closed before audio upload completed") == std::string::npos) throw;
  }
  // Gemini Live extended thinking: an acknowledgement turn ends IN_PROGRESS and the
  // answer follows in a second turn, so the driver must keep reading past it.
  auto gemini = std::dynamic_pointer_cast<axllm::OpenAICompatibleClient>(axllm::ai("google-gemini", axllm::parse_json(R"({"model":"gemini-3.8-live-extended-thinking","api_key":"test-key"})")));
  std::vector<axllm::Value> gemini_inbound = {
      axllm::parse_json(R"({"setupComplete":{}})"),
      axllm::parse_json(R"({"serverContent":{"outputTranscription":{"text":"Let me think."}}})"),
      axllm::parse_json(R"({"serverContent":{"turnComplete":true,"interactionStatus":"IN_PROGRESS"}})"),
      axllm::parse_json(R"({"serverContent":{"outputTranscription":{"text":"Hello there."}}})"),
      axllm::parse_json(R"({"serverContent":{"modelTurn":{"parts":[{"inlineData":{"mimeType":"audio/pcm","data":"AQI="}}]}}})"),
      axllm::parse_json(R"({"serverContent":{"turnComplete":true,"interactionStatus":"IDLE"}})"),
  };
  axllm::ScriptedRealtimeTransport gemini_transport(gemini_inbound);
  axllm::Value gemini_final = gemini->realtime_chat(
      axllm::parse_json(R"({"model":"gemini-3.8-live-extended-thinking","chat_prompt":[{"role":"user","content":"Say hello."}]})"),
      &gemini_transport);
  axllm::Value gemini_result;
  for (const auto& entry : axllm::Core::iter(axllm::Core::get(gemini_final, "results"))) {
    gemini_result = entry;
    break;
  }
  if (axllm::stringify(axllm::Core::get(gemini_result, "content")) != "\"Let me think. Hello there.\"" ||
      axllm::stringify(axllm::Core::get(gemini_result, "finish_reason")) != "\"stop\"" ||
      axllm::stringify(axllm::Core::get(axllm::Core::get(gemini_result, "audio"), "data")) != "\"AQI=\"") {
    fail("Gemini extended-thinking turn cut short", gemini_final);
  }
  axllm::AxMemory memory;
  memory.update_result(axllm::parse_json(R"({"thought_blocks":[{"id":"r","data":"Plan"}],"images":[{"id":"image","data":"partial"}]})"));
  memory.update_result(axllm::parse_json(R"({"thought_blocks":[{"id":"r","data":"Plan.","summary":"Plan.","encrypted_content":"opaque"}]})"));
  auto replay = axllm::stringify(memory.history());
  if (replay.find("opaque") == std::string::npos || replay.find("image") == std::string::npos || replay.find("PlanPlan") != std::string::npos) fail("replay metadata lost", replay);
  std::cout << "realtime-audio-turn-ok\n";
  return 0;
}
`

const cppGEPALocalOptimizerExample = `#include "axllm/axllm.hpp"

#include <iostream>

struct LocalEvaluator : axllm::OptimizerEvaluator {
  axllm::Value evaluate(axllm::Value candidate_map, axllm::Value options = axllm::Value::object()) override {
    axllm::Value rows = axllm::Value::array();
    double total = 0.0;
    axllm::Value examples = axllm::Core::get(axllm::Core::get(options, "dataset"), "train", axllm::Value::array());
    std::string instruction = axllm::stringify(axllm::Core::get(candidate_map, "qa::instruction"));
    for (const auto& example : axllm::Core::iter(examples)) {
      double quality = instruction.find("concise") != std::string::npos ? 0.9 : 0.65;
      double brevity = 0.8;
      double scalar = (quality + brevity) / 2.0;
      total += scalar;
      axllm::Core::append(
          rows,
          axllm::object({
              {"input", example},
              {"prediction", axllm::object({{"answer", "Ax composes typed LLM programs."}})},
              {"scores", axllm::object({{"quality", quality}, {"brevity", brevity}})},
              {"scalar", scalar},
          }));
    }
    double count = axllm::Core::iter(rows).size();
    return axllm::object({{"rows", rows}, {"avg", total / count}, {"sum", total}, {"count", count}});
  }
};

int main() {
  axllm::Value request = axllm::object({
      {"programKind", "axgen"},
      {"components",
       axllm::array({
           axllm::object({
               {"id", "qa::instruction"},
               {"owner", "qa"},
               {"kind", "instruction"},
               {"current", "Answer clearly and concisely."},
           }),
       })},
      {"dataset",
       axllm::object({
           {"train",
            axllm::array({
                axllm::object({{"question", "What is Ax?"}}),
                axllm::object({{"question", "Why use typed signatures?"}}),
            })},
           {"validation", axllm::array({axllm::object({{"question", "Summarize Ax."}})})},
       })},
      {"options", axllm::object({{"numTrials", 0}, {"maxMetricCalls", 8}, {"seed", 7}})},
  });

  LocalEvaluator evaluator;
  axllm::AxGEPA gepa(nullptr, axllm::object({{"seed", 7}}));
  axllm::Value artifact = gepa.optimize(request, &evaluator);
  std::cout << axllm::stringify(axllm::object({
                   {"componentMap", axllm::Core::get(artifact, "componentMap")},
                   {"metadata", axllm::Core::get(artifact, "metadata")},
               }))
            << "\n";
}
`

const cppACEPlaybookExample = `#include "axllm/axllm.hpp"

#include <iostream>
#include <string>

// A scripted client stands in for a real provider so this example runs without a
// key. Swap it for axllm::ai("openai", ...) to grow a playbook against a live
// model. Each program answers in its own output format, chosen by the output
// wire keys in its prompt: the bound program, then the playbook's reflector and
// curator, so the full ACE loop is exercised offline.
struct ScriptedClient : axllm::AIClient {
  axllm::Value complete(axllm::Value request) override {
    const std::string prompt = axllm::stringify(axllm::Core::get(request, "chat_prompt"));
    const std::string tick(1, static_cast<char>(96));
    auto outputs = [&](const std::string& key) {
      return prompt.find("(wire key: " + tick + key + tick + ")") != std::string::npos;
    };
    std::string content = "Answer: Ax composes typed LLM programs.";
    if (outputs("errorIdentification")) {
      content =
          "Reasoning: The playbook lacked a brevity rule.\n"
          "Error Identification: Answer was too verbose.\n"
          "Root Cause Analysis: No guidance on conciseness.\n"
          "Correct Approach: Add a concise-answer guideline.\n"
          "Key Insight: Prefer one-sentence answers.\n"
          "Bullet Tags: []";
    } else if (outputs("operations")) {
      content =
          "Reasoning: The playbook lacked a brevity rule.\n"
          "Operations: [{\"type\": \"ADD\", \"section\": \"Guidelines\", \"content\": \"Answer in one concise sentence.\"}]";
    }
    return axllm::object({{"content", content}});
  }
};

int main() {
  ScriptedClient client;
  auto program = axllm::ax("question:string -> answer:string", axllm::object({{"id", "qa"}, {"instruction", "Answer the question."}}));

  axllm::AxPlaybook pb = axllm::playbook(program, client, axllm::object({{"maxEpochs", 1}}));

  axllm::AxPlaybook::MetricFn metric = [](const axllm::Value& args) -> axllm::Value {
    axllm::Value prediction = axllm::Core::get(args, "prediction");
    std::string answer = axllm::display(axllm::Core::get(prediction, "answer"));
    return answer.empty() ? axllm::Value(0.0) : axllm::Value(1.0);
  };

  std::vector<axllm::Value> examples = {
      axllm::object({{"question", "What is Ax?"}}),
      axllm::object({{"question", "Why typed signatures?"}}),
  };
  axllm::Value result = pb.evolve(examples, metric);
  std::string rendered = pb.render();
  axllm::Value state = pb.to_json();
  if (axllm::Core::get(result, "bestScore", axllm::Value()).is_null()) return 1;
  if (axllm::Core::get(state, "playbook", axllm::Value()).is_null()) return 1;
  if (rendered.find("Answer in one concise sentence.") == std::string::npos) {
    std::cerr << "the playbook did not grow: " << rendered << "\n";
    return 1;
  }
  std::cout << "rendered: " << rendered << "\n";
  std::cout << "cpp-ace-playbook-ok\n";
}
`

const cppAgentPlaybookExample = `#include "axllm/axllm.hpp"

#include <iostream>
#include <string>

// An offline model: each stage answers in its own output contract, found by
// the output wire keys its prompt asks for. The actor returns model-authored
// Python code that a real runtime executes; the evolve weakness miner and the
// playbook reflector and curator answer with "Label: value" lines.
struct ScriptedClient : axllm::AIClient {
  axllm::Value complete(axllm::Value request) override {
    const std::string prompt = axllm::stringify(request);
    const std::string tick(1, static_cast<char>(96));
    auto asks = [&](const std::string& key) {
      return prompt.find("(wire key: " + tick + key + tick + ")") != std::string::npos;
    };
    std::string content = "Answer: Ax composes typed LLM programs.";
    if (asks("pythonCode")) {
      content = "{\"pythonCode\":\"final('Answer', {'answer': 'Ax composes typed LLM programs.'})\"}";
    } else if (asks("weaknessDescription")) {
      content =
          "Weakness Description: The agent does not verify its final step.\n"
          "Root Cause: The final step is accepted without a check.\n"
          "Proposed Guidance: Verify the final step before completing the task.\n"
          "Evidence Quotes: [\"final\", \"snapshot\", \"Answer\"]\n"
          "Config Recommendations: []";
    } else if (asks("errorIdentification")) {
      content =
          "Reasoning: The playbook lacked a brevity rule.\n"
          "Error Identification: Answer was too verbose.\n"
          "Root Cause Analysis: No guidance on conciseness.\n"
          "Correct Approach: Add a concise-answer guideline.\n"
          "Key Insight: Prefer one-sentence answers.\n"
          "Bullet Tags: []";
    } else if (asks("operations")) {
      content =
          "Reasoning: The playbook lacked a brevity rule.\n"
          "Operations: [{\"type\":\"ADD\",\"section\":\"Guidelines\",\"content\":\"Answer in one concise sentence.\"}]";
    }
    return axllm::object({{"content", content}});
  }
};

struct RuntimeSession : axllm::AxCodeSession {
  axllm::Value execute(axllm::Value code, axllm::Value = axllm::Value::object()) override {
    if (axllm::display(code).find("pythonCode") != std::string::npos) {
      throw axllm::AxError("runtime", "runtime received a response wrapper instead of code");
    }
    return axllm::RuntimeEnvelope::final_payload({
        axllm::object({{"answer", "Ax composes typed LLM programs."}}),
    });
  }
  axllm::Value snapshot_globals(axllm::Value = axllm::Value::object()) override {
    return axllm::object({{"version", 1}, {"bindings", axllm::Value::object()}, {"globals", axllm::Value::object()}, {"closed", false}});
  }
  axllm::Value patch_globals(axllm::Value snapshot, axllm::Value = axllm::Value::object()) override { return snapshot; }
  axllm::Value close() override { return axllm::object({{"closed", true}}); }
};

struct Runtime : axllm::AxCodeRuntime {
  std::vector<std::unique_ptr<RuntimeSession>> sessions;
  std::string language() const override { return "Python"; }
  axllm::AxCodeSession* create_session(axllm::Value, axllm::Value = axllm::Value::object()) override {
    sessions.push_back(std::make_unique<RuntimeSession>());
    return sessions.back().get();
  }
};

int main() {
  ScriptedClient client;
  Runtime runtime;
  // agent.playbook() binds an evolving context playbook to an agent stage. The
  // "responder" target grows the user-facing answer stage; ACE remains an
  // implementation detail behind playbook(), just as optimize() hides GEPA.
  auto agent = axllm::agent("question:string -> answer:string", axllm::object({
      {"name", "qa"},
      {"description", "Answer the question."},
      {"runtime", axllm::Core::code_runtime_ref(runtime)},
  }));

  axllm::AxPlaybook& pb = agent.playbook(client, axllm::object({{"target", "responder"}, {"maxEpochs", 1}}));
  axllm::Value dataset = axllm::object({{"train", axllm::array({axllm::object({
      {"input", axllm::object({{"question", "Answer briefly."}})}, {"score", 0},
  })})}});

  // A zero minimum gain exercises verified acceptance. A positive minimum gain
  // rejects the same flat score and must restore the exact pre-proposal snapshot.
  axllm::Value accepted = pb.evolve(dataset, axllm::object({
      {"verify", true}, {"minHeldInGain", 0.0}, {"maxProposals", 1}, {"maxMetricCalls", 2},
  }));
  std::string before_rejection = axllm::stringify(pb.to_json());
  axllm::Value rejected = pb.evolve(dataset, axllm::object({
      {"verify", true}, {"minHeldInGain", 0.1}, {"maxProposals", 1}, {"maxMetricCalls", 2},
  }));
  std::string after_rejection = axllm::stringify(pb.to_json());

  axllm::Value accepted_outcome = axllm::Core::get(axllm::Core::get(accepted, "outcomes"), 0);
  axllm::Value rejected_outcome = axllm::Core::get(axllm::Core::get(rejected, "outcomes"), 0);
  if (std::stoul(axllm::display(axllm::Core::get(accepted, "metricCallsUsed", 0))) != 2 ||
      !axllm::Core::truthy(axllm::Core::get(accepted_outcome, "accepted", false))) return 1;
  if (std::stoul(axllm::display(axllm::Core::get(rejected, "metricCallsUsed", 0))) != 2 ||
      axllm::Core::truthy(axllm::Core::get(rejected_outcome, "accepted", true))) return 2;
  if (after_rejection != before_rejection) return 3;
  if (axllm::Core::get(pb.to_json(), "playbook", axllm::Value()).is_null()) return 4;
  std::cout << "accepted: " << axllm::stringify(accepted_outcome) << "\n";
  std::cout << "rejected: " << axllm::stringify(rejected_outcome) << "\n";
  std::cout << "cpp-agent-playbook-ok\n";
}
`

const pyTimeoutHTTPRoundtripExample = `"""Time requests out through the REAL urllib transport against in-process
loopback servers. A call's timeout (TypeScript's per-call timeout, in
milliseconds) ends a chat or a stream whose response has not started, and the
request layer does not retry it. A stream whose response has started runs past
it, because the timer stops at the response headers, as in TypeScript's
apiCall. Exits non-zero on any mismatch so ` + "`axir verify`" + ` fails if it regresses."""

import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from axllm import AxAIServiceTimeoutError, OpenAICompatibleClient

# A server that accepts connections and never answers.
silent = socket.socket()
silent.bind(("127.0.0.1", 0))
silent.listen(16)
accepted = []


def hold():
    while True:
        try:
            connection, _ = silent.accept()
        except OSError:
            return
        accepted.append(connection)


threading.Thread(target=hold, daemon=True).start()
request = {"chat_prompt": [{"role": "user", "content": "hi"}]}
client = OpenAICompatibleClient(
    api_key="test-key", base_url=f"http://127.0.0.1:{silent.getsockname()[1]}", model="gpt-5.4-mini"
)


def expect_timeout(label, run):
    started = time.monotonic()
    try:
        run()
    except AxAIServiceTimeoutError as error:
        assert "Request timed out after 200ms" in str(error), f"{label}: {error}"
        elapsed = time.monotonic() - started
        assert elapsed < 5, f"{label}: timed out after {elapsed:.2f} s"
        return
    raise AssertionError(f"{label}: the request did not time out")


expect_timeout("chat", lambda: client.chat(request, {"timeout": 200}))
expect_timeout("stream", lambda: list(client.stream(request, {"timeout": 200})))
assert len(accepted) == 2, f"a timed-out request was retried: {len(accepted)} connections"


# A stream whose headers arrive at once and whose second event comes after more
# than the timeout.
def event(content, finish):
    return (
        '{"id":"chatcmpl_slow","model":"gpt-5.4-mini","choices":[{"index":0,"delta":{"content":"'
        + content
        + '"},"finish_reason":'
        + finish
        + "}]}"
    )


class Slow(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", "0")))
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        self.wfile.write(("data: " + event("Hel", "null") + "\n\n").encode())
        self.wfile.flush()
        time.sleep(1.5)
        self.wfile.write(("data: " + event("lo", '"stop"') + "\n\ndata: [DONE]\n\n").encode())
        self.wfile.flush()


server = ThreadingHTTPServer(("127.0.0.1", 0), Slow)
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    slow = OpenAICompatibleClient(
        api_key="test-key", base_url=f"http://127.0.0.1:{server.server_address[1]}", model="gpt-5.4-mini"
    )
    events = list(slow.stream(request, {"timeout": 1000}))
    text = "".join((event.get("results") or [{}])[0].get("content") or "" for event in events)
    assert text == "Hello", f"a started stream was cut off: {text!r}"
finally:
    server.shutdown()
    silent.close()

print("timeout-http-roundtrip-ok")
`

const javaTimeoutHTTPRoundtripExample = `import com.sun.net.httpserver.HttpServer;
import dev.axllm.ax.*;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicInteger;

// Time requests out through the REAL HttpClient transport against in-process
// loopback servers. A call's timeout (TypeScript's per-call timeout, in
// milliseconds) ends a chat or a stream whose response has not started, and
// the request layer does not retry it. A stream whose response has started
// runs past it, because the timer stops at the response headers, as in
// TypeScript's apiCall. Exits non-zero on any mismatch so ` + "`axir verify`" + `
// fails if it regresses.
public final class TimeoutHTTPRoundtripExample {
  public static void main(String[] args) throws Exception {
    // A server that accepts connections and never answers.
    ServerSocket silent = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
    AtomicInteger accepted = new AtomicInteger();
    List<Socket> held = Collections.synchronizedList(new ArrayList<>());
    Thread acceptor = new Thread(() -> {
      while (true) {
        try {
          held.add(silent.accept());
          accepted.incrementAndGet();
        } catch (Exception error) {
          return;
        }
      }
    });
    acceptor.setDaemon(true);
    acceptor.start();
    Map<String, Object> request = Map.of("chat_prompt", List.of(Map.of("role", "user", "content", "hi")));
    OpenAICompatibleClient client = new OpenAICompatibleClient(
        Map.of("api_key", "test-key", "base_url", "http://127.0.0.1:" + silent.getLocalPort(), "model", "gpt-5.4-mini"));
    expectTimeout("chat", () -> client.chat(request, new LinkedHashMap<>(Map.of("timeout", 200))));
    expectTimeout("stream", () -> {
      try (AxChatStream stream = client.openStream(request, new LinkedHashMap<>(Map.of("timeout", 200)), null)) {
        for (Object ignored : stream) {}
      }
      return null;
    });
    if (accepted.get() != 2) throw new RuntimeException("a timed-out request was retried: " + accepted.get() + " connections");

    // A stream whose headers arrive at once and whose second event comes after
    // more than the timeout.
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext(
        "/",
        exchange -> {
          exchange.getRequestBody().readAllBytes();
          exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
          exchange.sendResponseHeaders(200, 0);
          try (OutputStream os = exchange.getResponseBody()) {
            os.write(("data: " + event("Hel", "null") + "\n\n").getBytes(StandardCharsets.UTF_8));
            os.flush();
            try {
              Thread.sleep(1500);
            } catch (InterruptedException error) {
              Thread.currentThread().interrupt();
            }
            os.write(("data: " + event("lo", "\"stop\"") + "\n\ndata: [DONE]\n\n").getBytes(StandardCharsets.UTF_8));
            os.flush();
          }
        });
    server.start();
    try {
      OpenAICompatibleClient slow = new OpenAICompatibleClient(
          Map.of("api_key", "test-key", "base_url", "http://127.0.0.1:" + server.getAddress().getPort(), "model", "gpt-5.4-mini"));
      StringBuilder text = new StringBuilder();
      try (AxChatStream stream = slow.openStream(request, new LinkedHashMap<>(Map.of("timeout", 1000)), null)) {
        for (Map<String, Object> event : stream) {
          Object results = event.get("results");
          if (results instanceof List<?> list && !list.isEmpty() && list.get(0) instanceof Map<?, ?> first && first.get("content") instanceof String content) text.append(content);
        }
      }
      if (!"Hello".equals(text.toString())) throw new RuntimeException("a started stream was cut off: " + text);
    } finally {
      server.stop(0);
      silent.close();
    }
    System.out.println("timeout-http-roundtrip-ok");
  }

  static String event(String content, String finish) {
    return "{\"id\":\"chatcmpl_slow\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"" + content + "\"},\"finish_reason\":" + finish + "}]}";
  }

  static void expectTimeout(String label, Callable<Object> run) throws Exception {
    long started = System.nanoTime();
    try {
      run.call();
    } catch (AxAIServiceError error) {
      if (!"AxAIServiceTimeoutError".equals(error.getClass().getSimpleName()) || !String.valueOf(error.getMessage()).contains("Request timed out after 200ms"))
        throw new RuntimeException(label + ": " + error, error);
      double elapsed = (System.nanoTime() - started) / 1e9;
      if (elapsed >= 5) throw new RuntimeException(label + ": timed out after " + elapsed + " s");
      return;
    }
    throw new RuntimeException(label + ": the request did not time out");
  }
}
`

const cppTimeoutHTTPRoundtripExample = `#include "axllm/axllm.hpp"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <atomic>
#include <chrono>
#include <csignal>
#include <functional>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

// Time requests out through the REAL libcurl HttpTransport against in-process
// loopback servers. A call's timeout (TypeScript's per-call timeout, in
// milliseconds) ends a chat or a stream whose response has not started, and
// the request layer does not retry it. A stream whose response has started
// runs past it, because the timer stops at the response headers, as in
// TypeScript's apiCall. Returns non-zero on any mismatch so axir verify fails
// if it regresses. Requires libcurl (AXLLM_ENABLE_CURL); axir verify skips it
// when libcurl is unavailable.

namespace {

int listen_loopback() {
  int fd = socket(AF_INET, SOCK_STREAM, 0);
  if (fd < 0) throw std::runtime_error("socket failed");
  sockaddr_in address{};
  address.sin_family = AF_INET;
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  if (bind(fd, reinterpret_cast<sockaddr*>(&address), sizeof(address)) < 0 || listen(fd, 16) < 0)
    throw std::runtime_error("listen failed");
  return fd;
}

int port_of(int fd) {
  sockaddr_in address{};
  socklen_t size = sizeof(address);
  getsockname(fd, reinterpret_cast<sockaddr*>(&address), &size);
  return ntohs(address.sin_port);
}

// Read the request headers and its Content-Length body.
void drain_request(int fd) {
  std::string buf;
  char tmp[4096];
  size_t header_end = std::string::npos;
  size_t content_length = 0;
  while (true) {
    if (header_end == std::string::npos) {
      size_t pos = buf.find("\r\n\r\n");
      if (pos != std::string::npos) {
        header_end = pos + 4;
        std::string lower = buf.substr(0, pos);
        for (char& c : lower) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        size_t at = lower.find("content-length:");
        if (at != std::string::npos) content_length = std::stoul(lower.substr(at + 15));
      }
    }
    if (header_end != std::string::npos && buf.size() >= header_end + content_length) break;
    ssize_t n = recv(fd, tmp, sizeof(tmp), 0);
    if (n <= 0) break;
    buf.append(tmp, static_cast<size_t>(n));
  }
}

void send_all(int fd, const std::string& text) {
  size_t offset = 0;
  while (offset < text.size()) {
    ssize_t n = send(fd, text.data() + offset, text.size() - offset, 0);
    if (n <= 0) break;
    offset += static_cast<size_t>(n);
  }
}

std::string event(const std::string& content, const std::string& finish) {
  return "{\"id\":\"chatcmpl_slow\",\"model\":\"gpt-5.4-mini\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"" + content + "\"},\"finish_reason\":" + finish + "}]}";
}

void expect_timeout(const std::string& label, const std::function<void()>& run) {
  auto started = std::chrono::steady_clock::now();
  try {
    run();
  } catch (const axllm::AxError& error) {
    if (error.type != "AxAIServiceTimeoutError" || std::string(error.what()).find("Request timed out after 200ms") == std::string::npos)
      throw std::runtime_error(label + ": " + error.type + ": " + error.what());
    if (std::chrono::steady_clock::now() - started >= std::chrono::seconds(5)) throw std::runtime_error(label + ": timed out too late");
    return;
  }
  throw std::runtime_error(label + ": the request did not time out");
}

}  // namespace

int main() {
  ::signal(SIGPIPE, SIG_IGN);
  using namespace axllm;
  // A server that accepts connections and never answers.
  int silent = listen_loopback();
  std::atomic<int> accepted{0};
  std::thread([silent, &accepted] {
    std::vector<int> held;
    while (true) {
      int fd = accept(silent, nullptr, nullptr);
      if (fd < 0) return;
      accepted.fetch_add(1);
      held.push_back(fd);
    }
  }).detach();
  Value request = object({{"chat_prompt", array({object({{"role", "user"}, {"content", "hi"}})})}});
  OpenAICompatibleClient client(
      object({{"api_key", "test-key"}, {"base_url", "http://127.0.0.1:" + std::to_string(port_of(silent))}, {"model", "gpt-5.4-mini"}}),
      nullptr);
  expect_timeout("chat", [&] { client.chat(request, object({{"timeout", 200}})); });
  expect_timeout("stream", [&] { client.stream(request, object({{"timeout", 200}})); });
  if (accepted.load() != 2) throw std::runtime_error("a timed-out request was retried: " + std::to_string(accepted.load()) + " connections");

  // A stream whose headers arrive at once and whose second event comes after
  // more than the timeout.
  int slow = listen_loopback();
  std::thread server([slow] {
    int fd = accept(slow, nullptr, nullptr);
    if (fd < 0) return;
    drain_request(fd);
    send_all(fd, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n");
    send_all(fd, "data: " + event("Hel", "null") + "\n\n");
    std::this_thread::sleep_for(std::chrono::milliseconds(1500));
    send_all(fd, "data: " + event("lo", "\"stop\"") + "\n\ndata: [DONE]\n\n");
    close(fd);
  });
  OpenAICompatibleClient slow_client(
      object({{"api_key", "test-key"}, {"base_url", "http://127.0.0.1:" + std::to_string(port_of(slow))}, {"model", "gpt-5.4-mini"}}),
      nullptr);
  std::string text;
  for (const auto& event : slow_client.stream(request, object({{"timeout", 1000}}))) {
    text += display(Core::get(Core::get(Core::get(event, "results"), 0), "content", ""));
  }
  server.join();
  close(slow);
  close(silent);
  if (text != "Hello") {
    std::cerr << "a started stream was cut off: " << text << "\n";
    return 1;
  }
  std::cout << "timeout-http-roundtrip-ok\n";
  return 0;
}
`

const pyTransportErrorsHTTPRoundtripExample = `"""Send requests through the REAL urllib transport to in-process loopback
servers that fail the way networks do, and check that the failures surface as
TypeScript's apiCall reports fetch's: a refused or dropped connection is
AxAIServiceNetworkError ("Network Error: ..."), which the request layer
retries under the call's retry options; a timeout is AxAIServiceTimeoutError
("Request timed out after <ms>ms", the client's timeout in milliseconds), which
the request layer never retries; and AxGen retries both as infrastructure
errors. A stream whose response began is not retried: TS reads its first event
after apiCall returns. Exits non-zero on any mismatch so ` + "`" + `axir verify` + "`" + ` fails if
it regresses."""

import http.client
import socket
import threading
import time

from axllm import (
    AxAIServiceError,
    AxAIServiceNetworkError,
    AxAIServiceTimeoutError,
    OpenAICompatibleClient,
    ax,
    typesafe,
)

GATEWAY_BODY = b'{"error":{"message":"upstream timed out","type":"server_error"}}'
GATEWAY_RESPONSE = (
    b"HTTP/1.1 504 Gateway Timeout\r\nContent-Type: application/json\r\n"
    + f"Content-Length: {len(GATEWAY_BODY)}\r\nConnection: close\r\n\r\n".encode()
    + GATEWAY_BODY
)
DROP_EVENT = (
    b'data: {"id":"chatcmpl_drop","object":"chat.completion.chunk","created":0,"model":"gpt-6-luna",'
    b'"choices":[{"index":0,"delta":{"content":"Hel"},"finish_reason":null}]}\n\n'
)


def read_request(connection):
    """Read the request headers and its Content-Length body."""
    data = b""
    while b"\r\n\r\n" not in data:
        chunk = connection.recv(65536)
        if not chunk:
            return
        data += chunk
    head, _, body = data.partition(b"\r\n\r\n")
    length = 0
    for line in head.split(b"\r\n")[1:]:
        name, _, value = line.partition(b":")
        if name.strip().lower() == b"content-length":
            length = int(value.strip())
    while len(body) < length:
        chunk = connection.recv(65536)
        if not chunk:
            return
        body += chunk


def serve(mode):
    """Accept connections and count them: "close" closes each one without a
    response, "drop" sends one stream event and drops it, "headers" sends the
    response headers and drops it, "gateway" answers 504, "hold" never
    answers."""
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    listener.listen(16)
    state = {"connections": 0, "held": []}

    def run():
        while True:
            try:
                connection, _ = listener.accept()
            except OSError:
                return
            state["connections"] += 1
            if mode == "hold":
                state["held"].append(connection)
                continue
            try:
                read_request(connection)
                if mode == "drop":
                    head = b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n"
                    connection.sendall(head + f"{len(DROP_EVENT):x}\r\n".encode() + DROP_EVENT + b"\r\n")
                    time.sleep(0.05)
                elif mode == "gateway":
                    connection.sendall(GATEWAY_RESPONSE)
                elif mode == "headers":
                    connection.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n")
                    time.sleep(0.05)
            except OSError:
                pass
            connection.close()

    threading.Thread(target=run, daemon=True).start()
    return listener.getsockname()[1], state


def closed_port():
    probe = socket.socket()
    probe.bind(("127.0.0.1", 0))
    port = probe.getsockname()[1]
    probe.close()
    return port


def client(port, **options):
    return OpenAICompatibleClient(api_key="test-key", base_url=f"http://127.0.0.1:{port}", model="gpt-6-luna", **options)


def expect(label, error_type, prefix, run):
    try:
        run()
    except Exception as error:  # noqa: BLE001
        current = error
        while current is not None and not isinstance(current, error_type):
            current = current.__cause__
        assert current is not None, f"{label}: want {error_type.__name__}, got {type(error).__name__}: {error}"
        assert str(current).startswith(prefix), f"{label}: {str(current)!r} does not start with {prefix!r}"
        return current
    raise AssertionError(f"{label}: no error")


request = {"chat_prompt": [{"role": "user", "content": "hi"}]}
fast_retry = {"maxRetries": 2, "initialDelayMs": 10, "maxDelayMs": 20}

# A refused connection.
refused = client(closed_port())
expect("refused chat", AxAIServiceNetworkError, "Network Error: ", lambda: refused.chat(request, {"stream": False, "retry": fast_retry}))
expect("refused stream", AxAIServiceNetworkError, "Network Error: ", lambda: list(refused.stream(request, {"retry": fast_retry})))

# A server that closes each connection without a response. The request layer
# retries it: the first request and two retries.
closing, closed = serve("close")
before = closed["connections"]
expect("closed chat", AxAIServiceNetworkError, "Network Error: ", lambda: client(closing).chat(request, {"stream": False, "retry": fast_retry}))
assert closed["connections"] - before == 3, f"closed chat: {closed['connections'] - before} requests"
before = closed["connections"]
expect("closed stream", AxAIServiceNetworkError, "Network Error: ", lambda: list(client(closing).stream(request, {"retry": fast_retry})))
assert closed["connections"] - before == 3, f"closed stream: {closed['connections'] - before} requests"

# A stream whose response began and dropped before its first event is not
# retried: TS reads the first event after apiCall returns.
started, began = serve("headers")
try:
    list(client(started).stream(request, {"retry": fast_retry}))
except AxAIServiceError:
    pass
else:
    raise AssertionError("started stream: no error")
assert began["connections"] == 1, f"started stream: {began['connections']} requests"

# A 504 response is retried by its status, as TS apiCall retries it: it is not a
# timeout the request ran out of.
gateway, answered = serve("gateway")
try:
    list(client(gateway).stream(request, {"retry": fast_retry}))
except AxAIServiceError:
    pass
else:
    raise AssertionError("gateway stream: no error")
assert answered["connections"] == 3, f"gateway stream: {answered['connections']} requests"

# The client's own timeout (seconds) ends a chat or a stream whose response has
# not started, in TS's words, and the request layer does not retry it.
silent, held = serve("hold")
before = held["connections"]
timeout_error = expect("timed-out chat", AxAIServiceTimeoutError, "Request timed out after 300ms", lambda: client(silent, timeout=0.3).chat(request, {"stream": False}))
assert not isinstance(timeout_error, AxAIServiceNetworkError)
expect("timed-out stream", AxAIServiceTimeoutError, "Request timed out after 300ms", lambda: list(client(silent, timeout=0.3).stream(request, {"retry": fast_retry})))
assert held["connections"] - before == 2, f"a timed-out request was retried: {held['connections'] - before} requests"

# A server that sends one event and drops the connection: the stream ends in a
# network error after the event, and is not retried.
dropping, dropped = serve("drop")
delivered = []


def consume():
    for event in client(dropping).stream(request, {"retry": fast_retry}):
        delivered.append(event)


dropped_error = expect("dropped stream", AxAIServiceNetworkError, "Network Error: ", consume)
# Ax25 exposes the Ax error type and preserves the native exception as its cause.
assert not isinstance(dropped_error, http.client.IncompleteRead), f"dropped stream: {type(dropped_error).__mro__}"
assert isinstance(dropped_error.__cause__, http.client.IncompleteRead)
assert len(delivered) == 1 and dropped["connections"] == 1, f"dropped stream: {len(delivered)} events, {dropped['connections']} requests"

# The Typesafe client types the same failures, and does not retry a timeout.
expect("Typesafe refused", AxAIServiceNetworkError, "Network Error: ", lambda: typesafe(api_key="test-key", base_url=f"http://127.0.0.1:{closed_port()}", retry=fast_retry).list_models())
before = held["connections"]
expect("Typesafe timeout", AxAIServiceTimeoutError, "Request timed out after 300ms", lambda: typesafe(api_key="test-key", base_url=f"http://127.0.0.1:{silent}", timeout=0.3, retry=fast_retry).list_models())
assert held["connections"] - before == 1, f"a timed-out Typesafe request was retried: {held['connections'] - before} requests"

# AxGen retries a network error and a timeout as infrastructure errors. The
# client's own retries are off, so each request is one AxGen attempt:
# maxRetries 1 is the first attempt and one retry.
for stream in (False, True):
    before = closed["connections"]
    expect(
        f"AxGen network (stream {stream})",
        AxAIServiceNetworkError,
        "Network Error: ",
        lambda: ax("question:string -> answer:string").forward(client(closing, retry={"maxRetries": 0}), {"question": "hi"}, {"maxRetries": 1, "stream": stream}),
    )
    assert closed["connections"] - before == 2, f"AxGen network (stream {stream}): {closed['connections'] - before} requests"
    before = held["connections"]
    expect(
        f"AxGen timeout (stream {stream})",
        AxAIServiceTimeoutError,
        "Request timed out after 200ms",
        lambda: ax("question:string -> answer:string").forward(client(silent, retry={"maxRetries": 0}), {"question": "hi"}, {"maxRetries": 1, "stream": stream, "timeoutMs": 200}),
    )
    assert held["connections"] - before == 2, f"AxGen timeout (stream {stream}): {held['connections'] - before} requests"

print("transport-errors-http-roundtrip-ok")
`

const javaTransportErrorsHTTPRoundtripExample = `import dev.axllm.ax.*;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicInteger;

// Send requests through the REAL HttpClient transport to in-process loopback
// servers that fail the way networks do, and check that the failures surface
// as TypeScript's apiCall reports fetch's: a refused or dropped connection is
// AxAIServiceNetworkError ("Network Error: ..."), which the request layer
// retries under the call's retry options; a timeout is
// AxAIServiceTimeoutError ("Request timed out after <ms>ms", the client's
// timeout in milliseconds), which the request layer never retries; and AxGen
// retries both as infrastructure errors. Chat, embed and streams throw typed
// errors by default and preserve their JDK causes. Exits non-zero on any
// mismatch so ` + "`" + `axir verify` + "`" + ` fails if it regresses.
public final class TransportErrorsHTTPRoundtripExample {
  static final String GATEWAY_BODY = "{\"error\":{\"message\":\"upstream timed out\",\"type\":\"server_error\"}}";
  static final String DROP_EVENT = "data: {\"id\":\"chatcmpl_drop\",\"object\":\"chat.completion.chunk\",\"created\":0,\"model\":\"gpt-6-luna\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Hel\"},\"finish_reason\":null}]}\n\n";
  static final Map<String, Object> REQUEST = Map.of("chat_prompt", List.of(Map.of("role", "user", "content", "hi")));
  static final Map<String, Object> FAST_RETRY = Map.of("maxRetries", 2, "initialDelayMs", 10, "maxDelayMs", 20);
  static final Map<String, Object> TYPED = Map.of();

  public static void main(String[] args) throws Exception {
    // A refused connection.
    int refused = closedPort();
    expect("refused chat", "AxAIServiceNetworkError", "Network Error: ", () -> client(refused, TYPED).chat(REQUEST, new LinkedHashMap<>(Map.of("stream", false, "retry", FAST_RETRY))));
    expect("refused stream", "AxAIServiceNetworkError", "Network Error: ", () -> drain(client(refused, Map.of()), new LinkedHashMap<>(Map.of("retry", FAST_RETRY)), null));
    // Explicit false preserves the legacy exception contract.
    expect("refused chat, legacy", "ConnectException", "", () -> client(refused, Map.of("typedTransportErrors", false)).chat(REQUEST, new LinkedHashMap<>(Map.of("stream", false, "retry", FAST_RETRY))));

    // A server that closes each connection without a response. The stream's
    // request layer retries it under the call's retry options: the first
    // request and two retries.
    AtomicInteger closed = new AtomicInteger();
    int closing = serve("close", closed);
    int before = closed.get();
    expect("closed chat", "AxAIServiceNetworkError", "Network Error: ", () -> client(closing, TYPED).chat(REQUEST, new LinkedHashMap<>(Map.of("stream", false, "retry", FAST_RETRY))));
    expectCount("closed chat", closed.get() - before, 3);
    before = closed.get();
    expect("closed stream", "AxAIServiceNetworkError", "Network Error: ", () -> drain(client(closing, Map.of()), new LinkedHashMap<>(Map.of("retry", FAST_RETRY)), null));
    expectCount("closed stream", closed.get() - before, 3);

    // A stream whose response began and dropped before its first event is not
    // retried: TS reads the first event after apiCall returns.
    AtomicInteger began = new AtomicInteger();
    int started = serve("headers", began);
    try {
      drain(client(started, Map.of()), new LinkedHashMap<>(Map.of("retry", FAST_RETRY)), null);
      throw new RuntimeException("started stream: no error");
    } catch (AxAIServiceError error) {
      expectCount("started stream", began.get(), 1);
    }

    // A 504 response is retried by its status, as TS apiCall retries it: it is
    // not a timeout the request ran out of.
    AtomicInteger answered = new AtomicInteger();
    int gateway = serve("gateway", answered);
    try {
      drain(client(gateway, Map.of()), new LinkedHashMap<>(Map.of("retry", FAST_RETRY)), null);
      throw new RuntimeException("gateway stream: no error");
    } catch (AxAIServiceError error) {
      expectCount("gateway stream", answered.get(), 3);
    }

    // The client's own timeout (seconds) ends a chat or a stream whose
    // response has not started, in TS's words, and the request layer does not
    // retry it.
    AtomicInteger held = new AtomicInteger();
    int silent = serve("hold", held);
    before = held.get();
    expect("timed-out chat", "AxAIServiceTimeoutError", "Request timed out after 300ms", () -> client(silent, with(TYPED, Map.of("timeout", 0.3))).chat(REQUEST, new LinkedHashMap<>(Map.of("stream", false))));
    expect("timed-out stream", "AxAIServiceTimeoutError", "Request timed out after 300ms", () -> drain(client(silent, Map.of("timeout", 0.3)), new LinkedHashMap<>(Map.of("retry", FAST_RETRY)), null));
    expectCount("timed-out requests", held.get() - before, 2);

    // A server that sends one event and drops the connection: the stream ends
    // in an infrastructure error after the event, and is not retried.
    AtomicInteger dropped = new AtomicInteger();
    int dropping = serve("drop", dropped);
    int[] delivered = {0};
    expect("dropped stream", "AxAIServiceStreamTerminatedError", "", () -> drain(client(dropping, Map.of()), new LinkedHashMap<>(Map.of("retry", FAST_RETRY)), delivered));
    expectCount("dropped stream events", delivered[0], 1);
    expectCount("dropped stream", dropped.get(), 1);

    // The Typesafe client types the same failures, and does not retry a
    // timeout.
    expect("Typesafe refused", "AxAIServiceNetworkError", "Network Error: ", () -> new AxAITypesafeClient(with(TYPED, Map.of("api_key", "test-key", "base_url", "http://127.0.0.1:" + closedPort(), "retry", FAST_RETRY))).listModels());
    before = held.get();
    expect("Typesafe timeout", "AxAIServiceTimeoutError", "Request timed out after 300ms", () -> new AxAITypesafeClient(with(TYPED, Map.of("api_key", "test-key", "base_url", "http://127.0.0.1:" + silent, "timeout", 0.3, "retry", FAST_RETRY))).listModels());
    expectCount("Typesafe timeout", held.get() - before, 1);

    // AxGen retries a network error and a timeout as infrastructure errors.
    // The client's own retries are off, so each request is one AxGen attempt:
    // maxRetries 1 is the first attempt and one retry.
    Map<String, Object> noRequestRetry = Map.of("retry", Map.of("maxRetries", 0));
    for (boolean stream : new boolean[] {false, true}) {
      before = closed.get();
      expect("AxGen network (stream " + stream + ")", "AxAIServiceNetworkError", "Network Error: ", () -> Ax.ax("question:string -> answer:string").forward(client(closing, with(TYPED, noRequestRetry)), Map.of("question", "hi"), new LinkedHashMap<>(Map.of("maxRetries", 1, "stream", stream))));
      expectCount("AxGen network (stream " + stream + ")", closed.get() - before, 2);
      before = held.get();
      expect("AxGen timeout (stream " + stream + ")", "AxAIServiceTimeoutError", "Request timed out after 200ms", () -> Ax.ax("question:string -> answer:string").forward(client(silent, noRequestRetry), Map.of("question", "hi"), new LinkedHashMap<>(Map.of("maxRetries", 1, "stream", stream, "timeoutMs", 200))));
      expectCount("AxGen timeout (stream " + stream + ")", held.get() - before, 2);
    }
    // AxGen retries the typed default as an infrastructure error.
    before = closed.get();
    expect("AxGen network, default", "AxAIServiceNetworkError", "Network Error: ", () -> Ax.ax("question:string -> answer:string").forward(client(closing, noRequestRetry), Map.of("question", "hi"), new LinkedHashMap<>(Map.of("maxRetries", 1))));
    expectCount("AxGen network, default", closed.get() - before, 2);
    System.out.println("transport-errors-http-roundtrip-ok");
    System.exit(0);
  }

  static Map<String, Object> with(Map<String, Object> first, Map<String, Object> second) {
    Map<String, Object> merged = new LinkedHashMap<>(first);
    merged.putAll(second);
    return merged;
  }

  static OpenAICompatibleClient client(int port, Map<String, Object> options) {
    Map<String, Object> config = new LinkedHashMap<>(Map.of("api_key", "test-key", "base_url", "http://127.0.0.1:" + port, "model", "gpt-6-luna"));
    config.putAll(options);
    return new OpenAICompatibleClient(config);
  }

  static Object drain(OpenAICompatibleClient client, Map<String, Object> options, int[] delivered) throws Exception {
    try (AxChatStream stream = client.openStream(REQUEST, options, null)) {
      for (Object ignored : stream) if (delivered != null) delivered[0]++;
    }
    return null;
  }

  // The error, or an error it wraps, must be of the named type with
  // a message that starts with prefix.
  static void expect(String label, String type, String prefix, Callable<Object> run) {
    try {
      run.call();
    } catch (Throwable error) {
      for (Throwable current = error; current != null; current = current.getCause()) {
        if (type.equals(current.getClass().getSimpleName())) {
          if (!String.valueOf(current.getMessage()).startsWith(prefix)) throw new RuntimeException(label + ": " + current.getMessage() + " does not start with " + prefix, error);
          return;
        }
      }
      throw new RuntimeException(label + ": want " + type + ", got " + error, error);
    }
    throw new RuntimeException(label + ": no error");
  }

  static void expectCount(String label, int got, int want) {
    if (got != want) throw new RuntimeException(label + ": " + got + " requests, want " + want);
  }

  // A loopback port nothing listens on.
  static int closedPort() throws Exception {
    try (ServerSocket probe = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
      return probe.getLocalPort();
    }
  }

  // Read the request headers and its Content-Length body.
  static void readRequest(Socket socket) throws Exception {
    java.io.InputStream in = socket.getInputStream();
    java.io.ByteArrayOutputStream head = new java.io.ByteArrayOutputStream();
    int matched = 0;
    while (matched < 4) {
      int next = in.read();
      if (next < 0) return;
      head.write(next);
      matched = next == "\r\n\r\n".charAt(matched) ? matched + 1 : next == '\r' ? 1 : 0;
    }
    int length = 0;
    for (String line : head.toString(StandardCharsets.ISO_8859_1).split("\r\n")) {
      int colon = line.indexOf(':');
      if (colon > 0 && line.substring(0, colon).trim().equalsIgnoreCase("content-length")) length = Integer.parseInt(line.substring(colon + 1).trim());
    }
    in.readNBytes(length);
  }

  // Accept connections and count them: "close" closes each one without a
  // response, "drop" sends one stream event and drops it, "headers" sends the
  // response headers and drops it, "gateway" answers 504, "hold" never
  // answers.
  static int serve(String mode, AtomicInteger connections) throws Exception {
    ServerSocket listener = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
    List<Socket> held = Collections.synchronizedList(new ArrayList<>());
    Thread thread = new Thread(() -> {
      while (true) {
        try {
          Socket socket = listener.accept();
          connections.incrementAndGet();
          if ("hold".equals(mode)) {
            held.add(socket);
            continue;
          }
          readRequest(socket);
          if ("drop".equals(mode)) {
            String response = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n"
                + Integer.toHexString(DROP_EVENT.length()) + "\r\n" + DROP_EVENT + "\r\n";
            socket.getOutputStream().write(response.getBytes(StandardCharsets.UTF_8));
            socket.getOutputStream().flush();
            Thread.sleep(50);
          } else if ("headers".equals(mode)) {
            socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n".getBytes(StandardCharsets.UTF_8));
            socket.getOutputStream().flush();
            Thread.sleep(50);
          } else if ("gateway".equals(mode)) {
            String response = "HTTP/1.1 504 Gateway Timeout\r\nContent-Type: application/json\r\nContent-Length: "
                + GATEWAY_BODY.length() + "\r\nConnection: close\r\n\r\n" + GATEWAY_BODY;
            socket.getOutputStream().write(response.getBytes(StandardCharsets.UTF_8));
            socket.getOutputStream().flush();
          }
          socket.close();
        } catch (Exception error) {
          return;
        }
      }
    });
    thread.setDaemon(true);
    thread.start();
    return listener.getLocalPort();
  }
}
`

const cppTransportErrorsHTTPRoundtripExample = `#include "axllm/axllm.hpp"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <atomic>
#include <cctype>
#include <chrono>
#include <csignal>
#include <cstdio>
#include <functional>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

// Send requests through the REAL libcurl HttpTransport to in-process loopback
// servers that fail the way networks do, and check that the failures surface
// as TypeScript's apiCall reports fetch's: a refused or dropped connection is
// AxAIServiceNetworkError ("Network Error: ..."), which the request layer
// retries under the call's retry options; a timeout is
// AxAIServiceTimeoutError ("Request timed out after <ms>ms", the client's
// timeout in milliseconds), which the request layer never retries; and AxGen
// retries both as infrastructure errors. Returns non-zero on any mismatch so
// axir verify fails if it regresses. Requires libcurl (AXLLM_ENABLE_CURL);
// axir verify skips it when libcurl is unavailable.

namespace {

const std::string kGatewayBody = R"({"error":{"message":"upstream timed out","type":"server_error"}})";
const std::string kDropEvent =
    "data: {\"id\":\"chatcmpl_drop\",\"object\":\"chat.completion.chunk\",\"created\":0,\"model\":\"gpt-5.4-mini\","
    "\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Hel\"},\"finish_reason\":null}]}\n\n";

int listen_loopback(int* port) {
  int fd = socket(AF_INET, SOCK_STREAM, 0);
  if (fd < 0) throw std::runtime_error("socket failed");
  sockaddr_in address{};
  address.sin_family = AF_INET;
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  if (bind(fd, reinterpret_cast<sockaddr*>(&address), sizeof(address)) < 0 || listen(fd, 16) < 0)
    throw std::runtime_error("listen failed");
  socklen_t size = sizeof(address);
  getsockname(fd, reinterpret_cast<sockaddr*>(&address), &size);
  *port = ntohs(address.sin_port);
  return fd;
}

// A loopback port nothing listens on.
int closed_port() {
  int port = 0;
  close(listen_loopback(&port));
  return port;
}

// Read the request headers and its Content-Length body.
void drain_request(int fd) {
  std::string buf;
  char tmp[4096];
  size_t header_end = std::string::npos;
  size_t content_length = 0;
  while (true) {
    if (header_end == std::string::npos) {
      size_t pos = buf.find("\r\n\r\n");
      if (pos != std::string::npos) {
        header_end = pos + 4;
        std::string lower = buf.substr(0, pos);
        for (char& c : lower) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        size_t at = lower.find("content-length:");
        if (at != std::string::npos) content_length = std::stoul(lower.substr(at + 15));
      }
    }
    if (header_end != std::string::npos && buf.size() >= header_end + content_length) break;
    ssize_t n = recv(fd, tmp, sizeof(tmp), 0);
    if (n <= 0) break;
    buf.append(tmp, static_cast<size_t>(n));
  }
}

// Accept connections and count them: "close" closes each one without a
// response, "drop" sends one stream event and drops it, "headers" sends the
// response headers and drops it, "gateway" answers 504, "hold" never answers.
std::shared_ptr<std::atomic<int>> serve(const std::string& mode, int* port) {
  int listener = listen_loopback(port);
  auto connections = std::make_shared<std::atomic<int>>(0);
  std::thread([listener, mode, connections] {
    std::vector<int> held;
    while (true) {
      int fd = accept(listener, nullptr, nullptr);
      if (fd < 0) return;
      connections->fetch_add(1);
      if (mode == "hold") {
        held.push_back(fd);
        continue;
      }
      drain_request(fd);
      if (mode == "drop") {
        char size[16];
        std::snprintf(size, sizeof(size), "%zx", kDropEvent.size());
        std::string response = std::string("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n") + size + "\r\n" + kDropEvent + "\r\n";
        (void)send(fd, response.data(), response.size(), 0);
        std::this_thread::sleep_for(std::chrono::milliseconds(50));
      } else if (mode == "headers") {
        std::string head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n";
        (void)send(fd, head.data(), head.size(), 0);
        std::this_thread::sleep_for(std::chrono::milliseconds(50));
      } else if (mode == "gateway") {
        std::string response = "HTTP/1.1 504 Gateway Timeout\r\nContent-Type: application/json\r\nContent-Length: " +
                               std::to_string(kGatewayBody.size()) + "\r\nConnection: close\r\n\r\n" + kGatewayBody;
        (void)send(fd, response.data(), response.size(), 0);
      }
      close(fd);
    }
  }).detach();
  return connections;
}

std::unique_ptr<axllm::OpenAICompatibleClient> client(int port, axllm::Value options = axllm::Value::object()) {
  axllm::Value config = axllm::object({{"api_key", "test-key"}, {"base_url", "http://127.0.0.1:" + std::to_string(port)}, {"model", "gpt-5.4-mini"}});
  for (const char* key : {"timeout", "retry"}) {
    if (!axllm::Core::get(options, key).is_null()) axllm::Core::set(config, key, axllm::Core::get(options, key));
  }
  return std::make_unique<axllm::OpenAICompatibleClient>(config, nullptr);
}

// The error, or an error it wraps, must be of the Ax error type with a
// message that starts with prefix.
void expect(const std::string& label, const std::string& type, const std::string& prefix, const std::function<void()>& run) {
  try {
    run();
  } catch (const axllm::AxError& error) {
    for (const axllm::AxError* current = &error; current != nullptr; current = current->cause()) {
      if (current->type == type) {
        if (std::string(current->what()).rfind(prefix, 0) != 0) throw std::runtime_error(label + ": " + current->what() + " does not start with " + prefix);
        return;
      }
    }
    throw std::runtime_error(label + ": want " + type + ", got " + error.type + ": " + error.what());
  }
  throw std::runtime_error(label + ": no error");
}

void expect_count(const std::string& label, int got, int want) {
  if (got != want) throw std::runtime_error(label + ": " + std::to_string(got) + " requests, want " + std::to_string(want));
}

}  // namespace

int main() {
  ::signal(SIGPIPE, SIG_IGN);
  using namespace axllm;
  Value request = object({{"chat_prompt", array({object({{"role", "user"}, {"content", "hi"}})})}});
  Value fast_retry = object({{"maxRetries", 2}, {"initialDelayMs", 10}, {"maxDelayMs", 20}});
  auto ignore = [](const Value&) { return true; };

  // A refused connection.
  int refused = closed_port();
  expect("refused chat", "AxAIServiceNetworkError", "Network Error: ", [&] { client(refused)->chat(request, object({{"stream", false}, {"retry", fast_retry}})); });
  expect("refused stream", "AxAIServiceNetworkError", "Network Error: ", [&] { client(refused)->stream_each(request, ignore, object({{"retry", fast_retry}})); });

  // A server that closes each connection without a response. The stream's
  // request layer retries it under the call's retry options: the first
  // request and two retries.
  int closing = 0;
  auto closed = serve("close", &closing);
  int before = closed->load();
  expect("closed chat", "AxAIServiceNetworkError", "Network Error: ", [&] { client(closing)->chat(request, object({{"stream", false}, {"retry", fast_retry}})); });
  expect_count("closed chat", closed->load() - before, 3);
  before = closed->load();
  expect("closed stream", "AxAIServiceNetworkError", "Network Error: ", [&] { client(closing)->stream_each(request, ignore, object({{"retry", fast_retry}})); });
  expect_count("closed stream", closed->load() - before, 3);

  // A stream whose response began and dropped before its first event is not
  // retried: TS reads the first event after apiCall returns.
  int started = 0;
  auto began = serve("headers", &started);
  bool started_failed = false;
  try {
    client(started)->stream_each(request, ignore, object({{"retry", fast_retry}}));
  } catch (const AxError&) {
    started_failed = true;
  }
  if (!started_failed) throw std::runtime_error("started stream: no error");
  expect_count("started stream", began->load(), 1);

  // A 504 response is retried by its status, as TS apiCall retries it: it is
  // not a timeout the request ran out of.
  int gateway = 0;
  auto answered = serve("gateway", &gateway);
  bool gateway_failed = false;
  try {
    client(gateway)->stream_each(request, ignore, object({{"retry", fast_retry}}));
  } catch (const AxError&) {
    gateway_failed = true;
  }
  if (!gateway_failed) throw std::runtime_error("gateway stream: no error");
  expect_count("gateway stream", answered->load(), 3);

  // The client's own timeout (seconds) ends a chat or a stream whose response
  // has not started, in TS's words, and the request layer does not retry it.
  int silent = 0;
  auto held = serve("hold", &silent);
  before = held->load();
  expect("timed-out chat", "AxAIServiceTimeoutError", "Request timed out after 300ms", [&] { client(silent, object({{"timeout", 0.3}}))->chat(request, object({{"stream", false}})); });
  expect("timed-out stream", "AxAIServiceTimeoutError", "Request timed out after 300ms", [&] { client(silent, object({{"timeout", 0.3}}))->stream_each(request, ignore, object({{"retry", fast_retry}})); });
  expect_count("timed-out requests", held->load() - before, 2);

  // A server that sends one event and drops the connection: the stream ends
  // in an infrastructure error after the event, and is not retried.
  int dropping = 0;
  auto dropped = serve("drop", &dropping);
  int delivered = 0;
  expect("dropped stream", "AxAIServiceStreamTerminatedError", "", [&] {
    client(dropping)->stream_each(request, [&delivered](const Value&) { delivered++; return true; }, object({{"retry", fast_retry}}));
  });
  expect_count("dropped stream events", delivered, 1);
  expect_count("dropped stream", dropped->load(), 1);

  // The Typesafe client types the same failures, and does not retry a timeout.
  expect("Typesafe refused", "AxAIServiceNetworkError", "Network Error: ", [&] {
    typesafe(object({{"api_key", "test-key"}, {"base_url", "http://127.0.0.1:" + std::to_string(closed_port())}, {"retry", fast_retry}})).list_models();
  });
  before = held->load();
  expect("Typesafe timeout", "AxAIServiceTimeoutError", "Request timed out after 300ms", [&] {
    typesafe(object({{"api_key", "test-key"}, {"base_url", "http://127.0.0.1:" + std::to_string(silent)}, {"timeout", 0.3}, {"retry", fast_retry}})).list_models();
  });
  expect_count("Typesafe timeout", held->load() - before, 1);

  // AxGen retries a network error and a timeout as infrastructure errors. The
  // client's own retries are off, so each request is one AxGen attempt:
  // maxRetries 1 is the first attempt and one retry.
  Value no_request_retry = object({{"retry", object({{"maxRetries", 0}})}});
  for (bool stream : {false, true}) {
    std::string mode = stream ? " (stream)" : "";
    before = closed->load();
    expect("AxGen network" + mode, "AxAIServiceNetworkError", "Network Error: ", [&] {
      ax("question:string -> answer:string").forward(*client(closing, no_request_retry), object({{"question", "hi"}}), object({{"maxRetries", 1}, {"stream", stream}}));
    });
    expect_count("AxGen network" + mode, closed->load() - before, 2);
    before = held->load();
    expect("AxGen timeout" + mode, "AxAIServiceTimeoutError", "Request timed out after 200ms", [&] {
      ax("question:string -> answer:string").forward(*client(silent, no_request_retry), object({{"question", "hi"}}), object({{"maxRetries", 1}, {"stream", stream}, {"timeoutMs", 200}}));
    });
    expect_count("AxGen timeout" + mode, held->load() - before, 2);
  }
  std::cout << "transport-errors-http-roundtrip-ok" << std::endl;
  std::_Exit(0);
}
`
