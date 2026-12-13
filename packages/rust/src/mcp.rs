use crate::{
    js_json_string, tool, AxCancellationToken, AxError, AxResult, AxToolContext, JsJsonBody, Tool,
};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const AX_MCP_PROTOCOL_VERSION: &str = "2025-11-25";
pub const AX_MCP_SUPPORTED_PROTOCOL_VERSIONS: &[&str] = &[
    "2026-07-28",
    AX_MCP_PROTOCOL_VERSION,
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
];

#[derive(Debug, Clone)]
pub struct AxMCPTokenSet {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_at: Option<i64>,
    pub issuer: Option<String>,
    pub token_type: Option<String>,
    pub scope: Option<String>,
}

#[derive(Clone, Default)]
pub struct AxMCPOAuthOptions {
    pub client_id: Option<String>,
    pub client_secret: Option<String>,
    pub redirect_uri: Option<String>,
    pub scopes: Vec<String>,
    pub on_auth_code: Option<Arc<dyn Fn(String) -> AxResult<Map<String, Value>> + Send + Sync>>,
    pub token_store: Option<Arc<Mutex<dyn AxMCPTokenStore + Send + Sync>>>,
    pub ssrf_protection: Value,
    pub require_iss: bool,
    pub grant_type: Option<String>,
    pub resource: Option<String>,
    pub authorization_server_metadata: Option<Value>,
}

pub trait AxMCPTokenStore {
    fn get_token(&mut self, key: &str) -> AxResult<Option<AxMCPTokenSet>>;
    fn set_token(&mut self, key: &str, token: AxMCPTokenSet) -> AxResult<()>;
    fn clear_token(&mut self, _key: &str) -> AxResult<()> {
        Ok(())
    }
}

struct AxMCPFixtureTokenStore {
    tokens: HashMap<String, AxMCPTokenSet>,
}
impl AxMCPTokenStore for AxMCPFixtureTokenStore {
    fn get_token(&mut self, key: &str) -> AxResult<Option<AxMCPTokenSet>> {
        Ok(self.tokens.get(key).cloned())
    }
    fn set_token(&mut self, key: &str, token: AxMCPTokenSet) -> AxResult<()> {
        self.tokens.insert(key.to_string(), token);
        Ok(())
    }
    fn clear_token(&mut self, key: &str) -> AxResult<()> {
        self.tokens.remove(key);
        Ok(())
    }
}

pub type AxMCPToolAuthorizer =
    Arc<dyn Fn(&AxMCPClient, Value) -> AxResult<Option<bool>> + Send + Sync>;
pub type AxMCPElicitationHandler = Arc<dyn Fn(Value, Value) -> AxResult<Value> + Send + Sync>;
pub type AxMCPRequestHandler = Arc<dyn Fn(Value) -> Value + Send + Sync>;

pub trait AxMCPTransport: Send {
    fn send(&mut self, message: Value) -> AxResult<Value>;
    fn send_with_headers(
        &mut self,
        message: Value,
        _headers: Map<String, Value>,
    ) -> AxResult<Value> {
        self.send(message)
    }
    fn send_with_context(
        &mut self,
        message: Value,
        headers: Map<String, Value>,
        context: &AxToolContext,
    ) -> AxResult<Value> {
        mcp_check_cancelled(context)?;
        let result = self.send_with_headers(message, headers)?;
        mcp_check_cancelled(context)?;
        Ok(result)
    }
    fn send_notification(&mut self, message: Value) -> AxResult<()>;
    fn send_response(&mut self, message: Value) -> AxResult<()> {
        self.send_notification(message)
    }
    fn set_protocol_version(&mut self, _protocol_version: &str) {}
    fn set_era(&mut self, _era: &str) {}
    fn era_hint(&self) -> Option<String> {
        None
    }
    fn era_cache_key(&self) -> Option<String> {
        None
    }
    fn set_message_handler(&mut self, _handler: Arc<dyn Fn(Value) + Send + Sync>) {}
    fn set_request_handler(&mut self, _handler: AxMCPRequestHandler) {}
    fn set_lifecycle_handler(&mut self, _handler: Arc<dyn Fn(String) + Send + Sync>) {}
    fn connect(&mut self) -> AxResult<()> {
        Ok(())
    }
    fn start_listening(&mut self) -> AxResult<()> {
        Ok(())
    }
    fn open_request_stream(&mut self, _message: Value) -> AxResult<()> {
        Err(AxError::new(
            "mcp",
            "Request streams are only available for modern MCP",
        ))
    }
    fn close_request_stream(&mut self) -> AxResult<()> {
        Ok(())
    }
    fn close(&mut self) -> AxResult<()> {
        Ok(())
    }
    fn sent_notifications(&self) -> Vec<Value> {
        Vec::new()
    }
    fn sent_requests(&self) -> Vec<Value> {
        Vec::new()
    }
    fn sent_request_headers(&self) -> Vec<Map<String, Value>> {
        Vec::new()
    }
    fn sent_request_streams(&self) -> Vec<Value> {
        Vec::new()
    }
}

fn mcp_check_cancelled(context: &AxToolContext) -> AxResult<()> {
    if context.is_cancelled() {
        return Err(AxError::new("aborted", "MCP invocation cancelled"));
    }
    Ok(())
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct AxMCPCatalogSnapshot {
    pub namespace: String,
    pub protocol_version: Option<String>,
    pub revision: u64,
    pub server_info: Value,
    pub server_capabilities: Value,
    pub tools: Vec<Value>,
    pub prompts: Vec<Value>,
    pub resources: Vec<Value>,
    pub resource_templates: Vec<Value>,
    pub subscriptions: Vec<String>,
}

/// How `call_tool_with_task_handling` treats a modern server's task, as
/// TypeScript's callTool `taskHandling`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum AxMCPTaskHandling {
    /// Wait for the task and return its result (the default).
    #[default]
    Await,
    /// Return the task as its flattened CreateTaskResult, with its top-level taskId.
    Expose,
}

/// What `call_tool_outcome` returns, as TypeScript's AxMCPToolCallOutcome.
#[derive(Clone, Debug, PartialEq)]
pub enum AxMCPToolCallOutcome {
    /// The tool's result. A legacy server's task-shaped result is a complete result.
    Complete(Value),
    /// A modern server's CreateTaskResult, with its top-level taskId.
    Task(Value),
}

#[derive(Clone)]
pub struct AxMCPClient {
    invocation_context: AxToolContext,
    transport: Arc<Mutex<Box<dyn AxMCPTransport>>>,
    options: Value,
    server_capabilities: Value,
    server_info: Arc<Mutex<Value>>,
    negotiated_protocol_version: Arc<Mutex<Option<String>>>,
    era: Option<String>,
    discover_result: Value,
    negotiated_extensions: Value,
    tools: Vec<Value>,
    prompts: Vec<Value>,
    resources: Vec<Value>,
    resource_templates: Vec<Value>,
    catalog_cache: HashMap<String, Value>,
    resource_read_cache: HashMap<String, Value>,
    next_id: Arc<Mutex<u64>>,
    notification_listeners: Arc<Mutex<HashMap<usize, Arc<dyn Fn(Value)>>>>,
    lifecycle_listeners: Arc<Mutex<HashMap<usize, Arc<dyn Fn(String)>>>>,
    inbound_messages: Arc<Mutex<Vec<Value>>>,
    inbound_lifecycle: Arc<Mutex<Vec<String>>>,
    next_listener_id: Arc<Mutex<usize>>,
    subscription_owners: Arc<Mutex<HashMap<String, HashSet<String>>>>,
    active_subscription_id: Option<String>,
    subscription_ready: bool,
    catalog_revision: u64,
    elicitation_handler: Option<AxMCPElicitationHandler>,
    tool_authorizer: Option<AxMCPToolAuthorizer>,
    initialized: bool,
    // Latest snapshot of each task this client has seen, by task id.
    tasks: Arc<Mutex<BTreeMap<String, Value>>>,
}

impl AxMCPClient {
    pub fn new(transport: Box<dyn AxMCPTransport>, options: Value) -> Self {
        Self::from_shared_transport(Arc::new(Mutex::new(transport)), options)
    }

    pub(crate) fn from_shared_transport(
        transport: Arc<Mutex<Box<dyn AxMCPTransport>>>,
        options: Value,
    ) -> Self {
        Self {
            invocation_context: AxToolContext::default(),
            transport,
            options,
            server_capabilities: json!({}),
            server_info: Arc::new(Mutex::new(json!({}))),
            negotiated_protocol_version: Arc::new(Mutex::new(None)),
            era: None,
            discover_result: json!({}),
            negotiated_extensions: json!({}),
            tools: Vec::new(),
            prompts: Vec::new(),
            resources: Vec::new(),
            resource_templates: Vec::new(),
            catalog_cache: HashMap::new(),
            resource_read_cache: HashMap::new(),
            next_id: Arc::new(Mutex::new(1)),
            notification_listeners: Arc::new(Mutex::new(HashMap::new())),
            lifecycle_listeners: Arc::new(Mutex::new(HashMap::new())),
            inbound_messages: Arc::new(Mutex::new(Vec::new())),
            inbound_lifecycle: Arc::new(Mutex::new(Vec::new())),
            next_listener_id: Arc::new(Mutex::new(1)),
            subscription_owners: Arc::new(Mutex::new(HashMap::new())),
            active_subscription_id: None,
            subscription_ready: false,
            catalog_revision: 0,
            elicitation_handler: None,
            tool_authorizer: None,
            initialized: false,
            tasks: Arc::new(Mutex::new(BTreeMap::new())),
        }
    }

    pub fn set_tool_authorizer(
        &mut self,
        handler: impl Fn(&AxMCPClient, Value) -> AxResult<Option<bool>> + Send + Sync + 'static,
    ) {
        self.tool_authorizer = Some(Arc::new(handler));
    }
    pub fn set_elicitation_handler(
        &mut self,
        handler: impl Fn(Value, Value) -> AxResult<Value> + Send + Sync + 'static,
    ) {
        self.elicitation_handler = Some(Arc::new(handler));
    }

    pub fn init(&mut self) -> AxResult<()> {
        if self.initialized {
            return Ok(());
        }
        if self
            .options
            .get("sampling")
            .is_some_and(|value| !value.is_null() && value != &Value::Bool(false))
        {
            return Err(AxError::new(
                "mcp",
                "MCP sampling is not supported by the generated Rust client",
            ));
        }
        self.transport.lock().unwrap().connect()?;
        let request_options = self.options.clone();
        let request_elicitation = self.elicitation_handler.clone();
        let request_server_info = self.server_info.clone();
        self.transport
            .lock()
            .unwrap()
            .set_request_handler(Arc::new(move |request| {
                ax_mcp_handle_server_request(
                    &request_options,
                    request_elicitation.as_ref(),
                    &request_server_info,
                    request,
                )
            }));
        let inbound_messages = self.inbound_messages.clone();
        self.transport
            .lock()
            .unwrap()
            .set_message_handler(Arc::new(move |message| {
                inbound_messages.lock().unwrap().push(message)
            }));
        let inbound_lifecycle = self.inbound_lifecycle.clone();
        self.transport
            .lock()
            .unwrap()
            .set_lifecycle_handler(Arc::new(move |state| {
                inbound_lifecycle.lock().unwrap().push(state)
            }));
        let configured = self
            .options
            .get("era")
            .and_then(Value::as_str)
            .unwrap_or("auto");
        let key = self
            .transport
            .lock()
            .unwrap()
            .era_cache_key()
            .unwrap_or_default();
        let cache = ax_mcp_era_cache();
        let cached = cache.lock().unwrap().get(&key).cloned();
        let stored = self
            .options
            .get("eraStore")
            .and_then(Value::as_object)
            .and_then(|store| store.get(&key))
            .and_then(Value::as_str);
        let resolution = core_mcp(
            &crate::mcp_resolve_known_era,
            &[
                json!(configured),
                json!(self.transport.lock().unwrap().era_hint()),
                json!(cached),
                json!(stored),
            ],
        )?;
        let resolved = resolution
            .get("era")
            .and_then(Value::as_str)
            .unwrap_or("modern");
        if !resolution
            .get("probe")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            if resolved == "legacy" {
                self.initialize_legacy()?
            } else {
                self.apply_era("modern");
                let discovery = self.request_discovery()?;
                self.apply_discovery(discovery)?;
                self.refresh()?
            }
            self.remember_era(resolved);
            self.initialized = true;
            if resolved == "legacy" {
                return self.transport.lock().unwrap().start_listening();
            }
            return Ok(());
        }
        self.apply_era("modern");
        match self.request_discovery().and_then(|value| {
            self.apply_discovery(value.clone())?;
            Ok(value)
        }) {
            Ok(_) => {
                self.remember_era("modern");
                self.refresh()?;
                self.initialized = true;
                Ok(())
            }
            Err(error) => {
                if error.code.as_deref() == Some("-32022") {
                    return Err(error);
                }
                self.initialize_legacy()?;
                self.remember_era("legacy");
                self.initialized = true;
                self.transport.lock().unwrap().start_listening()
            }
        }
    }

    fn initialize_legacy(&mut self) -> AxResult<()> {
        self.apply_era("legacy");
        let protocol = self
            .options
            .get("protocolVersion")
            .and_then(Value::as_str)
            .unwrap_or(AX_MCP_PROTOCOL_VERSION);
        let result = self.request(
            "initialize",
            json!({
                "protocolVersion": protocol,
                "capabilities": self.client_capabilities(),
                "clientInfo": {"name": "AxMCPClient", "title": "Ax MCP Client", "version": "1.0.0"}
            }),
        )?;
        let negotiated = result
            .get("protocolVersion")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let supported = self
            .options
            .get("supportedProtocolVersions")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect::<Vec<_>>()
            })
            .unwrap_or_else(|| {
                AX_MCP_SUPPORTED_PROTOCOL_VERSIONS
                    .iter()
                    .map(|s| s.to_string())
                    .collect()
            });
        if !supported.iter().any(|item| item == &negotiated) {
            return Err(AxError::new(
                "mcp",
                format!("Unsupported MCP protocol version {negotiated}"),
            ));
        }
        *self.negotiated_protocol_version.lock().unwrap() = Some(negotiated.clone());
        self.transport
            .lock()
            .unwrap()
            .set_protocol_version(&negotiated);
        self.server_capabilities = result
            .get("capabilities")
            .cloned()
            .unwrap_or_else(|| json!({}));
        *self.server_info.lock().unwrap() = result
            .get("serverInfo")
            .cloned()
            .unwrap_or_else(|| json!({}));
        self.negotiate_extensions()?;
        self.notify("notifications/initialized", Value::Null)?;
        self.refresh()?;
        let inbound_messages = self.inbound_messages.clone();
        self.transport
            .lock()
            .unwrap()
            .set_message_handler(Arc::new(move |message| {
                inbound_messages.lock().unwrap().push(message)
            }));
        let inbound_lifecycle = self.inbound_lifecycle.clone();
        self.transport
            .lock()
            .unwrap()
            .set_lifecycle_handler(Arc::new(move |state| {
                inbound_lifecycle.lock().unwrap().push(state)
            }));
        Ok(())
    }

    fn apply_era(&mut self, era: &str) {
        self.era = Some(era.into());
        self.transport.lock().unwrap().set_era(era);
        if era == "modern" {
            *self.negotiated_protocol_version.lock().unwrap() = Some("2026-07-28".into());
            self.transport
                .lock()
                .unwrap()
                .set_protocol_version("2026-07-28")
        } else {
            *self.negotiated_protocol_version.lock().unwrap() = None
        }
    }
    fn remember_era(&self, era: &str) {
        let key = self
            .transport
            .lock()
            .unwrap()
            .era_cache_key()
            .unwrap_or_default();
        if !key.is_empty() {
            ax_mcp_era_cache().lock().unwrap().insert(key, era.into());
        }
    }
    fn request_discovery(&self) -> AxResult<Value> {
        self.request("server/discover", json!({}))
    }
    fn apply_discovery(&mut self, result: Value) -> AxResult<()> {
        let classified = core_mcp(&crate::mcp_classify_discovery_result, &[result.clone()])?;
        if classified.get("valid").and_then(Value::as_bool) != Some(true) {
            return Err(AxError::new("mcp", "Invalid MCP server/discover result"));
        }
        self.discover_result = result.clone();
        self.server_capabilities = classified
            .get("capabilities")
            .cloned()
            .unwrap_or_else(|| json!({}));
        if let Some(info) = classified
            .get("serverInfo")
            .filter(|v| v.is_object() && !v.as_object().unwrap().is_empty())
        {
            *self.server_info.lock().unwrap() = info.clone()
        }
        self.negotiate_extensions()
    }
    fn negotiate_extensions(&mut self) -> AxResult<()> {
        let client = self.client_capabilities();
        self.negotiated_extensions = core_mcp(
            &crate::mcp_negotiate_extensions,
            &[
                client
                    .get("extensions")
                    .cloned()
                    .unwrap_or_else(|| json!({})),
                self.server_capabilities
                    .get("extensions")
                    .cloned()
                    .unwrap_or_else(|| json!({})),
            ],
        )?;
        Ok(())
    }
    pub fn get_era(&self) -> Option<&str> {
        self.era.as_deref()
    }
    pub fn discover(&mut self) -> AxResult<Value> {
        self.init()?;
        if self.era.as_deref() != Some("modern") {
            return Err(AxError::new(
                "mcp",
                "server/discover is only available for modern MCP",
            ));
        }
        let result = self.request_discovery()?;
        self.apply_discovery(result.clone())?;
        Ok(result)
    }

    pub fn close(&mut self) -> AxResult<()> {
        self.initialized = false;
        self.active_subscription_id = None;
        let _ = self.transport.lock().unwrap().close_request_stream();
        self.subscription_owners.lock().unwrap().clear();
        self.catalog_cache.clear();
        self.resource_read_cache.clear();
        self.transport.lock().unwrap().close()
    }

    pub fn refresh(&mut self) -> AxResult<()> {
        self.refresh_with_force(true)
    }
    pub fn refresh_with_force(&mut self, force: bool) -> AxResult<()> {
        let mut changed = false;
        if self.capability("tools") && (force || !self.catalog_cache_fresh("tools")?) {
            self.tools = self
                .collect_catalog("tools/list", "tools")?
                .into_iter()
                .filter(|tool| {
                    core_mcp(
                        &crate::mcp_param_header_bindings,
                        &[tool
                            .get("inputSchema")
                            .cloned()
                            .unwrap_or_else(|| json!({}))],
                    )
                    .is_ok()
                })
                .collect();
            changed = true;
        }
        if self.capability("prompts") && (force || !self.catalog_cache_fresh("prompts")?) {
            self.prompts = self.collect_catalog("prompts/list", "prompts")?;
            changed = true;
        }
        if self.capability("resources") {
            if force || !self.catalog_cache_fresh("resources")? {
                self.resources = self.collect_catalog("resources/list", "resources")?;
                changed = true;
            }
            if force || !self.catalog_cache_fresh("resourceTemplates")? {
                self.resource_templates =
                    self.collect_catalog("resources/templates/list", "resourceTemplates")?;
                changed = true;
            }
        }
        if changed {
            self.catalog_revision += 1;
        }
        Ok(())
    }

    fn collect_catalog(&mut self, method: &str, field: &str) -> AxResult<Vec<Value>> {
        let mut out = Vec::new();
        let mut pages = Vec::new();
        let mut cursor: Option<String> = None;
        let mut seen = HashSet::new();
        let max = self
            .options
            .get("maxPaginationPages")
            .and_then(Value::as_u64)
            .unwrap_or(1000);
        for _ in 0..max {
            let result = self.request(
                method,
                cursor
                    .as_deref()
                    .map(|value| json!({"cursor":value}))
                    .unwrap_or_else(|| json!({})),
            )?;
            pages.push(result.clone());
            out.extend(
                result
                    .get(field)
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default(),
            );
            cursor = result
                .get("nextCursor")
                .and_then(Value::as_str)
                .map(str::to_string);
            let Some(value) = cursor.as_ref() else {
                if let Some(name) = match method {
                    "tools/list" => Some("tools"),
                    "prompts/list" => Some("prompts"),
                    "resources/list" => Some("resources"),
                    "resources/templates/list" => Some("resourceTemplates"),
                    _ => None,
                } {
                    let cache = core_mcp(
                        &crate::mcp_fold_cache_info,
                        &[json!(pages), json!(mcp_now_ms())],
                    )?;
                    self.catalog_cache.insert(name.into(), cache);
                }
                return Ok(out);
            };
            if !seen.insert(value.clone()) {
                return Err(AxError::new(
                    "mcp",
                    format!("MCP {method} repeated pagination cursor {value}"),
                ));
            }
        }
        Err(AxError::new(
            "mcp",
            format!("MCP {method} exceeded {max} pagination pages"),
        ))
    }
    fn catalog_cache_fresh(&self, name: &str) -> AxResult<bool> {
        Ok(core_mcp(
            &crate::mcp_cache_freshness,
            &[
                self.catalog_cache.get(name).cloned().unwrap_or(Value::Null),
                json!(mcp_now_ms()),
            ],
        )?
        .as_bool()
            == Some(true))
    }

    pub fn inspect_catalog(&mut self, refresh: bool) -> AxResult<AxMCPCatalogSnapshot> {
        self.init()?;
        if refresh {
            self.refresh()?
        }
        let mut subscriptions = self
            .subscription_owners
            .lock()
            .unwrap()
            .keys()
            .cloned()
            .collect::<Vec<_>>();
        subscriptions.sort();
        Ok(AxMCPCatalogSnapshot {
            namespace: self.namespace(),
            protocol_version: self.negotiated_protocol_version.lock().unwrap().clone(),
            revision: self.catalog_revision,
            server_info: self.server_info.lock().unwrap().clone(),
            server_capabilities: self.server_capabilities.clone(),
            tools: self.tools.clone(),
            prompts: self.prompts.clone(),
            resources: self.resources.clone(),
            resource_templates: self.resource_templates.clone(),
            subscriptions,
        })
    }

    pub fn protocol_version(&self) -> Option<String> {
        self.negotiated_protocol_version.lock().unwrap().clone()
    }
    pub fn ping(&mut self) -> AxResult<Value> {
        self.request("ping", json!({}))
    }
    pub fn list_tools(&mut self, cursor: Option<&str>) -> AxResult<Value> {
        self.request("tools/list", cursor_params(cursor))
    }
    pub fn call_tool_with_context(
        &mut self,
        name: &str,
        arguments: Value,
        context: AxToolContext,
    ) -> AxResult<Value> {
        mcp_check_cancelled(&context)?;
        let previous = std::mem::replace(&mut self.invocation_context, context);
        let result = self.call_tool(name, arguments);
        self.invocation_context = previous;
        result
    }
    pub fn call_tool(&mut self, name: &str, arguments: Value) -> AxResult<Value> {
        self.call_tool_with_task_handling(name, arguments, AxMCPTaskHandling::Await)
    }
    /// Calls a tool, as TypeScript's callTool with `taskHandling`: a modern
    /// server's task is awaited, or returned as its flattened CreateTaskResult
    /// (with its top-level taskId) with `AxMCPTaskHandling::Expose`.
    pub fn call_tool_with_task_handling(
        &mut self,
        name: &str,
        arguments: Value,
        task_handling: AxMCPTaskHandling,
    ) -> AxResult<Value> {
        match self.call_tool_outcome(name, arguments)? {
            AxMCPToolCallOutcome::Complete(result) => Ok(result),
            AxMCPToolCallOutcome::Task(task) => match task_handling {
                AxMCPTaskHandling::Expose => Ok(task),
                AxMCPTaskHandling::Await => self.await_modern_task(
                    task.get("taskId")
                        .and_then(Value::as_str)
                        .unwrap_or_default(),
                ),
            },
        }
    }
    /// Calls a tool without waiting on a task, as TypeScript's callToolOutcome.
    /// A legacy server's task-shaped result is a complete result.
    pub fn call_tool_outcome(
        &mut self,
        name: &str,
        arguments: Value,
    ) -> AxResult<AxMCPToolCallOutcome> {
        if let Some(authorize) = &self.tool_authorizer {
            let context = core_mcp(
                &crate::_mcp_tool_authorization_context,
                &[
                    json!(self.tools),
                    json!(self.namespace()),
                    json!(name),
                    arguments.clone(),
                ],
            )?;
            let decision = authorize(self, context)?;
            core_mcp(
                &crate::_mcp_tool_authorization_result,
                &[json!(name), json!(decision)],
            )?;
        }
        let args = if arguments.is_null() {
            json!({})
        } else {
            arguments
        };
        let params = json!({"name":name,"arguments":args});
        let headers = self.tool_headers(name, &args)?;
        let result = match self.request_with_input_rounds("tools/call", params.clone(), headers) {
            Ok(value) => value,
            Err(error)
                if self.era.as_deref() == Some("modern")
                    && error.code.as_deref() == Some("-32020") =>
            {
                self.tools = self
                    .collect_catalog("tools/list", "tools")?
                    .into_iter()
                    .filter(|tool| {
                        core_mcp(
                            &crate::mcp_param_header_bindings,
                            &[tool
                                .get("inputSchema")
                                .cloned()
                                .unwrap_or_else(|| json!({}))],
                        )
                        .is_ok()
                    })
                    .collect();
                self.request_with_input_rounds(
                    "tools/call",
                    params,
                    self.tool_headers(name, &args)?,
                )?
            }
            Err(error) => return Err(error),
        };
        let outcome = core_mcp(
            &crate::mcp_tool_call_outcome,
            &[result.clone(), json!(self.has_tasks_capability())],
        )?;
        match outcome
            .get("kind")
            .and_then(Value::as_str)
            .unwrap_or_default()
        {
            "violation" => Err(AxError::new(
                "mcp",
                outcome
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or_default(),
            )),
            "task" => {
                self.record_task(&result);
                Ok(AxMCPToolCallOutcome::Task(result))
            }
            _ => Ok(AxMCPToolCallOutcome::Complete(result)),
        }
    }
    // As TypeScript's recordTask: keeps a task's latest snapshot and asks a
    // running modern listener for a new task's updates.
    fn record_task(&mut self, task: &Value) {
        if self.store_task(task)
            && self.era.as_deref() == Some("modern")
            && self.active_subscription_id.is_some()
        {
            let _ = self.restart_modern_listener();
        }
    }
    // Stores a task snapshot; true when the task is new to this client.
    fn store_task(&self, task: &Value) -> bool {
        match task.get("taskId").and_then(Value::as_str) {
            Some(id) if !id.is_empty() => self
                .tasks
                .lock()
                .unwrap()
                .insert(id.to_string(), task.clone())
                .is_none(),
            _ => false,
        }
    }
    // The recorded tasks a modern listener asks updates for, as TypeScript's
    // listener does when something listens for them.
    fn listen_task_ids(&self) -> Vec<String> {
        if self.notification_listeners.lock().unwrap().is_empty() || !self.has_tasks_capability() {
            return Vec::new();
        }
        self.tasks.lock().unwrap().keys().cloned().collect()
    }
    fn await_modern_task(&mut self, task_id: &str) -> AxResult<Value> {
        let max = self
            .options
            .get("maxTaskPolls")
            .and_then(Value::as_u64)
            .unwrap_or(1000);
        for _ in 0..max {
            let task = self.get_task(task_id)?;
            let outcome = core_mcp(&crate::mcp_task_terminal_outcome, &[task])?;
            match outcome
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or_default()
            {
                "result" => return Ok(outcome.get("result").cloned().unwrap_or(Value::Null)),
                "protocol_error" => {
                    let mut error = AxError::new(
                        "mcp",
                        outcome
                            .get("message")
                            .and_then(Value::as_str)
                            .unwrap_or("MCP task failed"),
                    );
                    error.code = Some(
                        outcome
                            .get("code")
                            .map(ToString::to_string)
                            .unwrap_or_default(),
                    );
                    return Err(error);
                }
                "violation" | "failure" | "cancelled" => {
                    return Err(AxError::new(
                        "mcp",
                        outcome
                            .get("message")
                            .and_then(Value::as_str)
                            .unwrap_or("MCP task failed"),
                    ))
                }
                "input_required" => {
                    let fulfillment = core_mcp(
                        &crate::mcp_mrtr_plan_fulfillment,
                        &[
                            outcome
                                .get("inputRequests")
                                .cloned()
                                .unwrap_or_else(|| json!({})),
                            self.options.get("roots").cloned().unwrap_or(Value::Null),
                            json!(self.elicitation_handler.is_some()),
                            json!(false),
                        ],
                    )?;
                    if fulfillment.get("ok").and_then(Value::as_bool) != Some(true) {
                        return Err(AxError::new(
                            "mcp",
                            fulfillment
                                .get("message")
                                .and_then(Value::as_str)
                                .unwrap_or("MCP protocol violation"),
                        ));
                    }
                    let mut responses = fulfillment
                        .get("responses")
                        .and_then(Value::as_object)
                        .cloned()
                        .unwrap_or_default();
                    for (key, pending) in fulfillment
                        .get("pending")
                        .and_then(Value::as_object)
                        .cloned()
                        .unwrap_or_default()
                    {
                        let method = pending
                            .get("method")
                            .and_then(Value::as_str)
                            .unwrap_or_default();
                        let handler=self.elicitation_handler.as_ref().ok_or_else(||AxError::new("mcp",format!("MCP protocol violation: unsupported pending task input request method {method}")))?;
                        if method != "elicitation/create" {
                            return Err(AxError::new("mcp",format!("MCP protocol violation: unsupported pending task input request method {method}")));
                        }
                        responses.insert(
                            key,
                            handler(
                                pending.get("params").cloned().unwrap_or_else(|| json!({})),
                                json!({"client":"AxMCPClient","namespace":self.namespace()}),
                            )?,
                        );
                    }
                    self.provide_task_input(task_id, Value::Object(responses))?
                }
                _ => {}
            }
        }
        Err(AxError::new(
            "mcp",
            format!("MCP task {task_id} exceeded {max} polls"),
        ))
    }
    fn tool_headers(&self, name: &str, args: &Value) -> AxResult<Map<String, Value>> {
        let mut out = Map::new();
        if self.era.as_deref() != Some("modern") {
            return Ok(out);
        }
        if let Some(tool) = self
            .tools
            .iter()
            .find(|tool| tool.get("name").and_then(Value::as_str) == Some(name))
        {
            let bindings = core_mcp(
                &crate::mcp_param_header_bindings,
                &[tool
                    .get("inputSchema")
                    .cloned()
                    .unwrap_or_else(|| json!({}))],
            )?;
            if let Some(values) =
                core_mcp(&crate::mcp_param_header_values, &[bindings, args.clone()])?.as_object()
            {
                out = values.clone()
            }
        }
        Ok(out)
    }
    pub fn list_prompts(&mut self, cursor: Option<&str>) -> AxResult<Value> {
        self.request("prompts/list", cursor_params(cursor))
    }
    pub fn get_prompt(&mut self, name: &str, arguments: Value) -> AxResult<Value> {
        self.request_with_input_rounds("prompts/get", json!({"name": name, "arguments": if arguments.is_null() { json!({}) } else { arguments }}),Map::new())
    }
    pub fn list_resources(&mut self, cursor: Option<&str>) -> AxResult<Value> {
        self.request("resources/list", cursor_params(cursor))
    }
    pub fn read_resource(&mut self, uri: &str) -> AxResult<Value> {
        let enabled = self.era.as_deref() == Some("modern")
            && self.options.get("readCache").and_then(Value::as_bool) == Some(true);
        if enabled {
            if let Some(cached) = self.resource_read_cache.get(uri) {
                if core_mcp(
                    &crate::mcp_cache_freshness,
                    &[
                        cached.get("cache").cloned().unwrap_or(Value::Null),
                        json!(mcp_now_ms()),
                    ],
                )?
                .as_bool()
                    == Some(true)
                {
                    return Ok(cached.get("result").cloned().unwrap_or_else(|| json!({})));
                }
            }
            self.resource_read_cache.remove(uri);
        }
        let result =
            self.request_with_input_rounds("resources/read", json!({"uri":uri}), Map::new())?;
        if enabled {
            let cache = core_mcp(
                &crate::mcp_fold_cache_info,
                &[json!([result.clone()]), json!(mcp_now_ms())],
            )?;
            if core_mcp(
                &crate::mcp_cache_freshness,
                &[cache.clone(), json!(mcp_now_ms())],
            )?
            .as_bool()
                == Some(true)
            {
                self.resource_read_cache
                    .insert(uri.into(), json!({"result":result.clone(),"cache":cache}));
            }
        }
        Ok(result)
    }
    fn assert_resource_subscriptions(&self) -> AxResult<()> {
        if self
            .server_capabilities
            .get("resources")
            .and_then(|value| value.get("subscribe"))
            .and_then(Value::as_bool)
            != Some(true)
        {
            return Err(AxError::new(
                "mcp",
                "Resource subscriptions are not supported",
            ));
        }
        Ok(())
    }
    pub fn acquire_resource_subscription(&mut self, uri: &str, owner: &str) -> AxResult<Value> {
        self.assert_resource_subscriptions()?;
        let mut current = self
            .subscription_owners
            .lock()
            .unwrap()
            .get(uri)
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .collect::<Vec<_>>();
        current.sort();
        let transition = crate::mcp_resource_subscription_ownership(&[
            crate::core_value_from_json(&json!(current)),
            crate::core_value_from_json(&json!(owner)),
            crate::core_value_from_json(&json!("acquire")),
        ])?;
        let transition = crate::core_value_to_json(&transition);
        let owners = transition
            .get("owners")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect::<HashSet<_>>();
        self.subscription_owners
            .lock()
            .unwrap()
            .insert(uri.into(), owners);
        if self.era.as_deref() == Some("modern") {
            if transition.get("changed").and_then(Value::as_bool) == Some(true)
                && self.active_subscription_id.is_some()
            {
                self.restart_modern_listener()?;
            }
            return Ok(json!({}));
        }
        if transition.get("wireAction").and_then(Value::as_str) == Some("subscribe") {
            self.request("resources/subscribe", json!({"uri":uri}))
        } else {
            Ok(json!({}))
        }
    }
    pub fn release_resource_subscription(&mut self, uri: &str, owner: &str) -> AxResult<Value> {
        self.assert_resource_subscriptions()?;
        let mut current = self
            .subscription_owners
            .lock()
            .unwrap()
            .get(uri)
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .collect::<Vec<_>>();
        current.sort();
        let transition = crate::mcp_resource_subscription_ownership(&[
            crate::core_value_from_json(&json!(current)),
            crate::core_value_from_json(&json!(owner)),
            crate::core_value_from_json(&json!("release")),
        ])?;
        let transition = crate::core_value_to_json(&transition);
        let owners = transition
            .get("owners")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect::<HashSet<_>>();
        if owners.is_empty() {
            self.subscription_owners.lock().unwrap().remove(uri);
        } else {
            self.subscription_owners
                .lock()
                .unwrap()
                .insert(uri.into(), owners);
        }
        if self.era.as_deref() == Some("modern") {
            if transition.get("changed").and_then(Value::as_bool) == Some(true)
                && self.active_subscription_id.is_some()
            {
                self.restart_modern_listener()?;
            }
            return Ok(json!({}));
        }
        if transition.get("wireAction").and_then(Value::as_str) == Some("unsubscribe") {
            self.request("resources/unsubscribe", json!({"uri":uri}))
        } else {
            Ok(json!({}))
        }
    }
    pub fn restore_resource_subscriptions(&mut self) -> AxResult<()> {
        if self.era.as_deref() == Some("modern") {
            if self.active_subscription_id.is_some() {
                return self.restart_modern_listener();
            }
            return Ok(());
        }
        let mut uris = self
            .subscription_owners
            .lock()
            .unwrap()
            .keys()
            .cloned()
            .collect::<Vec<_>>();
        uris.sort();
        for uri in uris {
            self.request("resources/subscribe", json!({"uri":uri}))?;
        }
        Ok(())
    }
    pub fn start_listening(&mut self) -> AxResult<()> {
        self.init()?;
        if self.era.as_deref() != Some("modern") {
            return self.transport.lock().unwrap().start_listening();
        }
        let _ = self.transport.lock().unwrap().close_request_stream();
        let id = {
            let mut next = self.next_id.lock().unwrap();
            let id = format!("listen-{}", *next);
            *next += 1;
            id
        };
        let mut uris = self
            .subscription_owners
            .lock()
            .unwrap()
            .keys()
            .cloned()
            .collect::<Vec<_>>();
        uris.sort();
        let notifications = core_mcp(
            &crate::mcp_listen_interests,
            &[
                json!(uris),
                self.options
                    .get("subscriptionFilters")
                    .cloned()
                    .unwrap_or_else(|| json!({})),
                json!(self.listen_task_ids()),
            ],
        )?;
        let version = self
            .negotiated_protocol_version
            .lock()
            .unwrap()
            .clone()
            .unwrap_or_else(|| "2026-07-28".into());
        let meta = core_mcp(
            &crate::mcp_build_request_meta,
            &[
                json!({}),
                json!(version),
                self.client_capabilities(),
                json!({"name":"AxMCPClient","title":"Ax MCP Client","version":"1.0.0"}),
                self.options.get("logLevel").cloned().unwrap_or(Value::Null),
                Value::Null,
                Value::Null,
            ],
        )?;
        self.active_subscription_id = Some(id.clone());
        self.subscription_ready = false;
        self.transport.lock().unwrap().open_request_stream(json!({"jsonrpc":"2.0","id":id,"method":"subscriptions/listen","params":{"notifications":notifications,"_meta":meta}}))?;
        let deadline = std::time::Instant::now()
            + Duration::from_millis(
                self.options
                    .get("listenAckTimeoutMs")
                    .and_then(Value::as_u64)
                    .unwrap_or(2000),
            );
        while !self.subscription_ready && std::time::Instant::now() < deadline {
            self.subscription_ready = self.inbound_messages.lock().unwrap().iter().any(|message| {
                core_mcp(
                    &crate::mcp_notification_subscription_filter,
                    &[message.clone(), json!(self.active_subscription_id)],
                )
                .ok()
                .and_then(|value| value.get("acknowledged").and_then(Value::as_bool))
                    == Some(true)
            });
            if !self.subscription_ready {
                thread::sleep(Duration::from_millis(5))
            }
        }
        if !self.subscription_ready {
            return Err(AxError::new(
                "mcp",
                "subscriptions/listen acknowledgement timed out",
            ));
        }
        Ok(())
    }
    fn restart_modern_listener(&mut self) -> AxResult<()> {
        if self.era.as_deref() == Some("modern") && self.active_subscription_id.is_some() {
            self.start_listening()
        } else {
            Ok(())
        }
    }
    pub fn subscribe_resource(&mut self, uri: &str) -> AxResult<Value> {
        self.acquire_resource_subscription(uri, "manual")
    }
    pub fn unsubscribe_resource(&mut self, uri: &str) -> AxResult<Value> {
        self.release_resource_subscription(uri, "manual")
    }
    fn has_tasks_capability(&self) -> bool {
        if self.era.as_deref() == Some("modern") {
            self.negotiated_extensions
                .get("io.modelcontextprotocol/tasks")
                .is_some()
        } else {
            self.capability("tasks")
        }
    }
    pub fn get_task(&mut self, task_id: &str) -> AxResult<Value> {
        if !self.has_tasks_capability() {
            return Err(AxError::new("mcp", "Tasks are not supported"));
        }
        let result = self.request("tasks/get", json!({"taskId":task_id}))?;
        if self.era.as_deref() == Some("modern")
            && core_mcp(&crate::mcp_validate_modern_task, &[result.clone()])?.as_bool()
                != Some(true)
        {
            return Err(AxError::new(
                "mcp",
                "MCP protocol violation: invalid tasks/get result",
            ));
        }
        self.record_task(&result);
        Ok(result)
    }
    pub fn cancel_task(&mut self, task_id: &str) -> AxResult<Value> {
        if !self.has_tasks_capability() {
            return Err(AxError::new("mcp", "Tasks are not supported"));
        }
        let result = self.request("tasks/cancel", json!({"taskId":task_id}))?;
        Ok(if self.era.as_deref() == Some("modern") {
            json!({})
        } else {
            result
        })
    }
    pub fn list_tasks(&mut self, cursor: Option<&str>) -> AxResult<Value> {
        if self.era.as_deref() == Some("modern") {
            return Err(AxError::new(
                "mcp",
                "tasks/list is only available for legacy MCP tasks",
            ));
        }
        if !self.has_tasks_capability() {
            return Err(AxError::new("mcp", "Tasks are not supported"));
        }
        self.request("tasks/list", cursor_params(cursor))
    }
    pub fn get_task_result(&mut self, task_id: &str) -> AxResult<Value> {
        if self.era.as_deref() == Some("modern") {
            return Err(AxError::new("mcp","tasks/result is only available for legacy MCP tasks; modern results are embedded in tasks/get"));
        }
        if !self.has_tasks_capability() {
            return Err(AxError::new("mcp", "Tasks are not supported"));
        }
        self.request("tasks/result", json!({"taskId":task_id}))
    }
    pub fn provide_task_input(&mut self, task_id: &str, input_responses: Value) -> AxResult<()> {
        if self.era.as_deref() != Some("modern") || !self.has_tasks_capability() {
            return Err(AxError::new(
                "mcp",
                "tasks/update is only available for modern MCP Tasks v2",
            ));
        }
        self.request(
            "tasks/update",
            json!({"taskId":task_id,"inputResponses":input_responses}),
        )
        .map(|_| ())
    }
    pub fn list_resource_templates(&mut self, cursor: Option<&str>) -> AxResult<Value> {
        self.request("resources/templates/list", cursor_params(cursor))
    }

    pub fn notify(&self, method: &str, params: Value) -> AxResult<()> {
        if self.era.as_deref() == Some("modern")
            && matches!(
                method,
                "notifications/initialized"
                    | "notifications/roots/list_changed"
                    | "notifications/cancelled"
            )
        {
            return Ok(());
        }
        let mut message = json!({"jsonrpc":"2.0", "method": method});
        if !params.is_null() {
            message["params"] = params;
        }
        self.transport.lock().unwrap().send_notification(message)
    }

    pub fn cancel_request(&self, request_id: Value, reason: Option<&str>) -> AxResult<()> {
        let mut params = json!({"requestId": request_id});
        if let Some(reason) = reason {
            params["reason"] = json!(reason);
        }
        self.notify("notifications/cancelled", params)
    }
    pub fn add_notification_listener(&self, listener: impl Fn(Value) + 'static) -> usize {
        let mut next = self.next_listener_id.lock().unwrap();
        let id = *next;
        *next += 1;
        self.notification_listeners
            .lock()
            .unwrap()
            .insert(id, Arc::new(listener));
        id
    }
    pub fn remove_notification_listener(&self, id: usize) {
        self.notification_listeners.lock().unwrap().remove(&id);
    }
    pub fn emit_notification(&self, message: Value) {
        let listeners = self
            .notification_listeners
            .lock()
            .unwrap()
            .values()
            .cloned()
            .collect::<Vec<_>>();
        for listener in listeners {
            listener(message.clone())
        }
    }
    pub fn add_lifecycle_listener(&self, listener: impl Fn(String) + 'static) -> usize {
        let mut next = self.next_listener_id.lock().unwrap();
        let id = *next;
        *next += 1;
        self.lifecycle_listeners
            .lock()
            .unwrap()
            .insert(id, Arc::new(listener));
        id
    }
    pub fn remove_lifecycle_listener(&self, id: usize) {
        self.lifecycle_listeners.lock().unwrap().remove(&id);
    }
    pub fn emit_lifecycle(&self, state: &str) {
        let listeners = self
            .lifecycle_listeners
            .lock()
            .unwrap()
            .values()
            .cloned()
            .collect::<Vec<_>>();
        for listener in listeners {
            listener(state.into())
        }
    }
    fn apply_cache_notification(&mut self, message: &Value) {
        if message.get("method").and_then(Value::as_str) == Some("notifications/resources/updated")
        {
            if let Some(uri) = message
                .get("params")
                .and_then(|params| params.get("uri"))
                .and_then(Value::as_str)
            {
                self.resource_read_cache.remove(uri);
            }
        }
    }
    pub fn drain_inbound(&mut self) -> usize {
        let messages = std::mem::take(&mut *self.inbound_messages.lock().unwrap());
        let states = std::mem::take(&mut *self.inbound_lifecycle.lock().unwrap());
        let count = messages.len() + states.len();
        let restart = self.era.as_deref() == Some("modern")
            && self.active_subscription_id.is_some()
            && states.iter().any(|state| state == "disconnected");
        for state in states {
            self.emit_lifecycle(&state)
        }
        let mut new_task = false;
        for message in messages {
            let message = if self.era.as_deref() == Some("modern") {
                let filtered = core_mcp(
                    &crate::mcp_notification_subscription_filter,
                    &[message.clone(), json!(self.active_subscription_id)],
                )
                .unwrap_or_else(|_| json!({"deliver":false}));
                if filtered.get("deliver").and_then(Value::as_bool) != Some(true) {
                    continue;
                }
                if filtered.get("acknowledged").and_then(Value::as_bool) == Some(true) {
                    self.subscription_ready = true
                }
                filtered.get("message").cloned().unwrap_or(Value::Null)
            } else {
                message
            };
            self.apply_cache_notification(&message);
            if matches!(
                message.get("method").and_then(Value::as_str),
                Some("notifications/tasks" | "notifications/tasks/status")
            ) {
                let params = message.get("params").cloned().unwrap_or(Value::Null);
                let task = params
                    .get("task")
                    .filter(|value| value.is_object())
                    .cloned()
                    .unwrap_or(params);
                new_task |= self.store_task(&task);
            }
            self.emit_notification(message)
        }
        if restart
            || (new_task
                && self.era.as_deref() == Some("modern")
                && self.active_subscription_id.is_some())
        {
            let _ = self.restart_modern_listener();
        }
        count
    }

    pub fn to_function(&self) -> Vec<Tool> {
        let mut out = Vec::new();
        for item in &self.tools {
            out.push(self.tool_to_function(item.clone()));
        }
        for item in &self.prompts {
            out.push(self.prompt_to_function(item.clone()));
        }
        for item in &self.resources {
            out.push(self.resource_to_function(item.clone()));
        }
        for item in &self.resource_templates {
            out.push(self.resource_template_to_function(item.clone()));
        }
        out
    }

    // Invocation views retain transport ownership and negotiated protocol state.
    // Non-Send listener callbacks remain on the owning client; workers leave
    // inbound notifications queued for that client to dispatch.
    fn invocation_factory(&self) -> impl Fn() -> AxMCPClient + Send + Sync + 'static {
        let transport = self.transport.clone();
        let options = self.options.clone();
        let server_capabilities = self.server_capabilities.clone();
        let server_info = self.server_info.clone();
        let negotiated_protocol_version = self.negotiated_protocol_version.clone();
        let era = self.era.clone();
        let discover_result = self.discover_result.clone();
        let negotiated_extensions = self.negotiated_extensions.clone();
        let tools = self.tools.clone();
        let prompts = self.prompts.clone();
        let resources = self.resources.clone();
        let resource_templates = self.resource_templates.clone();
        let catalog_cache = self.catalog_cache.clone();
        let resource_read_cache = self.resource_read_cache.clone();
        let next_id = self.next_id.clone();
        let inbound_messages = self.inbound_messages.clone();
        let inbound_lifecycle = self.inbound_lifecycle.clone();
        let subscription_owners = self.subscription_owners.clone();
        let active_subscription_id = self.active_subscription_id.clone();
        let elicitation_handler = self.elicitation_handler.clone();
        let tool_authorizer = self.tool_authorizer.clone();
        let initialized = self.initialized;
        let subscription_ready = self.subscription_ready;
        let catalog_revision = self.catalog_revision;
        move || {
            let mut client = AxMCPClient::from_shared_transport(transport.clone(), options.clone());
            client.server_capabilities = server_capabilities.clone();
            client.server_info = server_info.clone();
            client.negotiated_protocol_version = negotiated_protocol_version.clone();
            client.era = era.clone();
            client.discover_result = discover_result.clone();
            client.negotiated_extensions = negotiated_extensions.clone();
            client.tools = tools.clone();
            client.prompts = prompts.clone();
            client.resources = resources.clone();
            client.resource_templates = resource_templates.clone();
            client.catalog_cache = catalog_cache.clone();
            client.resource_read_cache = resource_read_cache.clone();
            client.next_id = next_id.clone();
            client.inbound_messages = inbound_messages.clone();
            client.inbound_lifecycle = inbound_lifecycle.clone();
            client.subscription_owners = subscription_owners.clone();
            client.active_subscription_id = active_subscription_id.clone();
            client.elicitation_handler = elicitation_handler.clone();
            client.tool_authorizer = tool_authorizer.clone();
            client.initialized = initialized;
            client.subscription_ready = subscription_ready;
            client.catalog_revision = catalog_revision;
            client
        }
    }

    pub fn native_tools(&self) -> Vec<Tool> {
        let mut out = Vec::new();
        for spec in &self.tools {
            let original = spec
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let name = override_name(&self.options, &original);
            let description = override_description(&self.options, spec);
            let invoke = self.invocation_factory();
            let schema = spec
                .get("inputSchema")
                .cloned()
                .unwrap_or_else(|| json!({}));
            out.push(
                tool(&name)
                    .description(description)
                    .parameters(schema)
                    .context_handler(move |args, context| {
                        invoke().call_tool_with_context(&original, args, context)
                    }),
            );
        }
        out
    }

    pub fn prompts(&self) -> &[Value] {
        &self.prompts
    }
    pub fn resources(&self) -> &[Value] {
        &self.resources
    }
    pub fn resource_templates(&self) -> &[Value] {
        &self.resource_templates
    }

    pub fn namespace(&self) -> String {
        if let Some(value) = self.options.get("namespace").and_then(Value::as_str) {
            return value.into();
        }
        self.server_info
            .lock()
            .unwrap()
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("mcp")
            .to_string()
    }

    pub fn request(&self, method: &str, params: Value) -> AxResult<Value> {
        self.request_with_headers(method, params, Map::new(), true)
    }

    fn request_with_input_rounds(
        &self,
        method: &str,
        base_params: Value,
        headers: Map<String, Value>,
    ) -> AxResult<Value> {
        let mut params = base_params.clone();
        let max_rounds = self
            .options
            .get("maxInputRounds")
            .cloned()
            .unwrap_or(Value::Null);
        for round in 0usize.. {
            let result = self.request_with_headers(method, params, headers.clone(), true)?;
            let plan = core_mcp(
                &crate::mcp_mrtr_plan_round,
                &[
                    result.clone(),
                    json!(self.era.as_deref().unwrap_or("legacy")),
                    json!(method),
                    json!(round),
                    max_rounds.clone(),
                ],
            )?;
            match plan
                .get("action")
                .and_then(Value::as_str)
                .unwrap_or_default()
            {
                "complete" => return Ok(result),
                "violation" => {
                    return Err(AxError::new(
                        "mcp",
                        plan.get("message")
                            .and_then(Value::as_str)
                            .unwrap_or("MCP protocol violation"),
                    ))
                }
                _ => {}
            }
            let mut input_responses = Value::Null;
            if plan.get("hasInputRequests").and_then(Value::as_bool) == Some(true) {
                if let Some(requests) = plan.get("inputRequests").filter(|value| value.is_object())
                {
                    let roots = self.options.get("roots").cloned().unwrap_or(Value::Null);
                    let fulfillment = core_mcp(
                        &crate::mcp_mrtr_plan_fulfillment,
                        &[
                            requests.clone(),
                            roots,
                            json!(self.elicitation_handler.is_some()),
                            json!(false),
                        ],
                    )?;
                    if fulfillment.get("ok").and_then(Value::as_bool) != Some(true) {
                        return Err(AxError::new(
                            "mcp",
                            fulfillment
                                .get("message")
                                .and_then(Value::as_str)
                                .unwrap_or("MCP protocol violation"),
                        ));
                    }
                    let mut responses = fulfillment
                        .get("responses")
                        .and_then(Value::as_object)
                        .cloned()
                        .unwrap_or_default();
                    for (key, pending) in fulfillment
                        .get("pending")
                        .and_then(Value::as_object)
                        .cloned()
                        .unwrap_or_default()
                    {
                        let pending_method = pending
                            .get("method")
                            .and_then(Value::as_str)
                            .unwrap_or_default();
                        if pending_method != "elicitation/create" {
                            return Err(AxError::new("mcp",format!("MCP protocol violation: unsupported pending MRTR input request method {pending_method}")));
                        }
                        let handler=self.elicitation_handler.as_ref().ok_or_else(||AxError::new("mcp","MCP protocol violation: server requested elicitation/create without a matching client handler"))?;
                        responses.insert(
                            key,
                            handler(
                                pending.get("params").cloned().unwrap_or_else(|| json!({})),
                                json!({"namespace":self.namespace()}),
                            )?,
                        );
                    }
                    input_responses = Value::Object(responses);
                }
            }
            let request_state =
                if plan.get("hasRequestState").and_then(Value::as_bool) == Some(true) {
                    plan.get("requestState").cloned().unwrap_or(Value::Null)
                } else {
                    Value::Null
                };
            params = core_mcp(
                &crate::mcp_mrtr_next_params,
                &[base_params.clone(), input_responses, request_state],
            )?;
        }
        unreachable!()
    }

    fn request_with_headers(
        &self,
        method: &str,
        params: Value,
        headers: Map<String, Value>,
        allow_version_retry: bool,
    ) -> AxResult<Value> {
        let mut next = self.next_id.lock().unwrap();
        let id = next.to_string();
        *next += 1;
        drop(next);
        let mut request_params = params.clone();
        if self.era.as_deref() == Some("modern") {
            let version = self
                .negotiated_protocol_version
                .lock()
                .unwrap()
                .clone()
                .unwrap_or_else(|| "2026-07-28".into());
            let meta = core_mcp(
                &crate::mcp_build_request_meta,
                &[
                    request_params
                        .get("_meta")
                        .cloned()
                        .unwrap_or_else(|| json!({})),
                    json!(version),
                    self.client_capabilities(),
                    json!({"name":"AxMCPClient","title":"Ax MCP Client","version":"1.0.0"}),
                    self.options.get("logLevel").cloned().unwrap_or(Value::Null),
                    Value::Null,
                    Value::Null,
                ],
            )?;
            if !request_params.is_object() {
                request_params = json!({})
            }
            request_params["_meta"] = meta
        }
        mcp_check_cancelled(&self.invocation_context)?;
        let mut transport = loop {
            match self.transport.try_lock() {
                Ok(guard) => break guard,
                Err(std::sync::TryLockError::WouldBlock) => {
                    mcp_check_cancelled(&self.invocation_context)?;
                    thread::sleep(Duration::from_millis(10));
                }
                Err(_) => return Err(AxError::new("mcp", "MCP transport lock poisoned")),
            }
        };
        let response = transport.send_with_context(
            json!({"jsonrpc":"2.0","id":id,"method":method,"params":request_params}),
            headers.clone(),
            &self.invocation_context,
        )?;
        drop(transport);
        if let Some(raw) = response.get("error") {
            let code = raw.get("code").and_then(Value::as_i64).unwrap_or_default();
            if self.era.as_deref() == Some("modern") && allow_version_retry && code == -32022 {
                let version = core_mcp(
                    &crate::mcp_select_mutual_version,
                    &[
                        raw.get("data").cloned().unwrap_or(Value::Null),
                        json!(AX_MCP_SUPPORTED_PROTOCOL_VERSIONS),
                    ],
                )?;
                if let Some(version) = version.as_str().filter(|value| !value.is_empty()) {
                    *self.negotiated_protocol_version.lock().unwrap() = Some(version.into());
                    self.transport.lock().unwrap().set_protocol_version(version);
                    return self.request_with_headers(method, params, headers, false);
                }
            }
            let mut error = AxError::new(
                "mcp",
                raw.get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("MCP JSON-RPC error"),
            );
            error.code = Some(code.to_string());
            return Err(error);
        }
        let result = response.get("result").cloned().unwrap_or_else(|| json!({}));
        if self.era.as_deref() == Some("modern") {
            if let Some(info) = result
                .get("_meta")
                .and_then(|meta| meta.get("io.modelcontextprotocol/serverInfo"))
                .filter(|info| {
                    info.get("name").and_then(Value::as_str).is_some()
                        && info.get("version").and_then(Value::as_str).is_some()
                })
            {
                *self.server_info.lock().unwrap() = info.clone()
            }
        }
        Ok(result)
    }

    fn client_capabilities(&self) -> Value {
        let mut out = self
            .options
            .get("capabilities")
            .cloned()
            .unwrap_or_else(|| json!({}));
        let has_elicitation = self.elicitation_handler.is_some();
        let derived = core_mcp(
            &crate::mcp_client_capabilities,
            &[
                json!(self.options.get("roots").is_some()),
                json!(false),
                json!(has_elicitation),
                json!(self.era.as_deref().unwrap_or("legacy")),
                json!(self
                    .options
                    .get("tasksExtension")
                    .and_then(Value::as_bool)
                    .unwrap_or(true)),
            ],
        )
        .unwrap_or_else(|_| json!({}));
        if let (Some(target), Some(source)) = (out.as_object_mut(), derived.as_object()) {
            for (key, value) in source {
                target.entry(key.clone()).or_insert_with(|| value.clone());
            }
            target.remove("sampling");
            if !has_elicitation {
                target.remove("elicitation");
            }
        }
        out
    }

    fn handle_server_request(&self, request: Value) -> Value {
        ax_mcp_handle_server_request(
            &self.options,
            self.elicitation_handler.as_ref(),
            &self.server_info,
            request,
        )
    }

    fn capability(&self, name: &str) -> bool {
        self.server_capabilities
            .get(name)
            .is_some_and(|value| !value.is_null() && value != &Value::Bool(false))
    }

    fn tool_to_function(&self, spec: Value) -> Tool {
        let original = spec
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let name = override_name(&self.options, &original);
        let description = override_description(&self.options, &spec);
        let invoke = self.invocation_factory();
        let schema = spec
            .get("inputSchema")
            .cloned()
            .unwrap_or_else(|| json!({}));
        tool(&name).description(description).parameters(schema).context_handler(move |args, context| {
            let result = invoke().call_tool_with_context(&original, args, context)?;
            if let Some(value) = result.get("structuredContent") { return Ok(value.clone()); }
            Ok(json!({"content": content_text(result.get("content").and_then(Value::as_array).cloned().unwrap_or_default())}))
        })
    }

    fn prompt_to_function(&self, spec: Value) -> Tool {
        let original = spec
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let name = override_name(&self.options, &format!("prompt_{original}"));
        let description = override_description(&self.options, &spec);
        let transport = self.transport.clone();
        let next_id = self.next_id.clone();
        tool(&name).description(description).handler(move |args| {
            mcp_transport_request(
                &transport,
                &next_id,
                "prompts/get",
                json!({"name": original, "arguments": args}),
            )
        })
    }

    fn resource_to_function(&self, spec: Value) -> Tool {
        let uri = spec
            .get("uri")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let raw_name = spec.get("name").and_then(Value::as_str).unwrap_or(&uri);
        let name = override_name(&self.options, &format!("resource_{}", safe_name(raw_name)));
        let description = override_description(&self.options, &spec);
        let transport = self.transport.clone();
        let next_id = self.next_id.clone();
        tool(&name).description(description).handler(move |_| {
            mcp_transport_request(&transport, &next_id, "resources/read", json!({"uri": uri}))
        })
    }

    fn resource_template_to_function(&self, spec: Value) -> Tool {
        let raw_name = spec
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("template");
        let name = override_name(
            &self.options,
            &format!("resource_template_{}", safe_name(raw_name)),
        );
        let description = override_description(&self.options, &spec);
        let transport = self.transport.clone();
        let next_id = self.next_id.clone();
        tool(&name).description(description).handler(move |args| {
            mcp_transport_request(
                &transport,
                &next_id,
                "resources/read",
                json!({"uri": args.get("uri").cloned().unwrap_or(Value::Null)}),
            )
        })
    }
}

pub trait AxUCPBinding: Send + Sync {
    fn call(&self, operation: &str, payload: Value, options: Value) -> AxResult<Value>;
}

impl<F> AxUCPBinding for F
where
    F: Fn(&str, Value, Value) -> AxResult<Value> + Send + Sync,
{
    fn call(&self, operation: &str, payload: Value, options: Value) -> AxResult<Value> {
        self(operation, payload, options)
    }
}

pub const AX_UCP_OPERATIONS: &[&str] = &[
    "catalog.search",
    "catalog.lookup",
    "catalog.product",
    "cart.create",
    "cart.get",
    "cart.update",
    "cart.cancel",
    "checkout.create",
    "checkout.get",
    "checkout.update",
    "checkout.complete",
    "checkout.cancel",
    "fulfillment.quote",
    "discounts.apply",
    "payments.create",
    "payments.confirm",
    "orders.get",
    "identity.link",
    "attribution.record",
    "handoff.create",
];

#[derive(Clone)]
pub struct AxUCPClient {
    pub profile: Value,
    binding: Arc<dyn AxUCPBinding>,
    pub options: Value,
    pub version: String,
}

impl AxUCPClient {
    pub fn new(profile: Value, binding: Arc<dyn AxUCPBinding>, options: Value) -> AxResult<Self> {
        let version = profile
            .get("version")
            .or_else(|| options.get("version"))
            .and_then(Value::as_str)
            .unwrap_or("2026-04-08")
            .to_string();
        let supported = options
            .get("supportedVersions")
            .and_then(Value::as_array)
            .map(|v| v.iter().filter_map(Value::as_str).collect::<Vec<_>>())
            .unwrap_or_else(|| vec!["2026-04-08"]);
        if !supported.iter().any(|candidate| *candidate == version) {
            return Err(AxError::new(
                "ucp",
                format!("Unsupported UCP version {version}"),
            ));
        }
        Ok(Self {
            profile,
            binding,
            options,
            version,
        })
    }

    pub fn namespace(&self) -> String {
        self.options
            .get("namespace")
            .or_else(|| self.profile.get("name"))
            .and_then(Value::as_str)
            .unwrap_or("ucp")
            .to_string()
    }

    pub fn call(
        &self,
        operation: &str,
        payload: Value,
        idempotency_key: Option<&str>,
    ) -> AxResult<Value> {
        if !AX_UCP_OPERATIONS.contains(&operation) {
            return Err(AxError::new(
                "ucp",
                format!("Unsupported UCP operation {operation}"),
            ));
        }
        let key = idempotency_key.map(str::to_string).unwrap_or_else(|| {
            format!(
                "ax-ucp-{}",
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos()
            )
        });
        let value = self.binding.call(
            operation,
            if payload.is_null() {
                json!({})
            } else {
                payload
            },
            json!({"version":self.version,"idempotencyKey":key}),
        )?;
        Ok(
            json!({"operation":operation,"warnings":value.get("warnings"),"partialSuccess":value.get("partial_success").or_else(||value.get("partialSuccess")).cloned().unwrap_or(json!(false)),"continuationUrl":value.get("continuation_url").or_else(||value.get("continuationUrl")),"idempotencyKey":key,"value":value}),
        )
    }

    pub fn native_tools(&self) -> Vec<Tool> {
        AX_UCP_OPERATIONS
            .iter()
            .map(|operation| {
                let op = operation.to_string();
                let client = self.clone();
                tool(&format!("{}_{}", self.namespace(), op.replace('.', "_")))
                    .description(format!("UCP {op} operation"))
                    .handler(move |args| client.call(&op, args, None))
            })
            .collect()
    }

    pub fn runtime_tools(&self) -> Vec<Tool> {
        AX_UCP_OPERATIONS
            .iter()
            .map(|operation| {
                let op = operation.to_string();
                let client = self.clone();
                tool(&op)
                    .description(format!("UCP {op} operation"))
                    .handler(move |args| client.call(&op, args, None))
            })
            .collect()
    }

    pub fn catalog_search(&self, payload: Value) -> AxResult<Value> {
        self.call("catalog.search", payload, None)
    }
    pub fn catalog_lookup(&self, payload: Value) -> AxResult<Value> {
        self.call("catalog.lookup", payload, None)
    }
    pub fn catalog_product(&self, payload: Value) -> AxResult<Value> {
        self.call("catalog.product", payload, None)
    }
    pub fn cart_create(&self, payload: Value) -> AxResult<Value> {
        self.call("cart.create", payload, None)
    }
    pub fn cart_get(&self, payload: Value) -> AxResult<Value> {
        self.call("cart.get", payload, None)
    }
    pub fn cart_update(&self, payload: Value) -> AxResult<Value> {
        self.call("cart.update", payload, None)
    }
    pub fn cart_cancel(&self, payload: Value) -> AxResult<Value> {
        self.call("cart.cancel", payload, None)
    }
    pub fn checkout_create(&self, payload: Value) -> AxResult<Value> {
        self.call("checkout.create", payload, None)
    }
    pub fn checkout_get(&self, payload: Value) -> AxResult<Value> {
        self.call("checkout.get", payload, None)
    }
    pub fn checkout_update(&self, payload: Value) -> AxResult<Value> {
        self.call("checkout.update", payload, None)
    }
    pub fn checkout_complete(&self, payload: Value) -> AxResult<Value> {
        self.call("checkout.complete", payload, None)
    }
    pub fn checkout_cancel(&self, payload: Value) -> AxResult<Value> {
        self.call("checkout.cancel", payload, None)
    }
    pub fn order_get(&self, payload: Value) -> AxResult<Value> {
        self.call("orders.get", payload, None)
    }
    pub fn identity_link(&self, payload: Value) -> AxResult<Value> {
        self.call("identity.link", payload, None)
    }
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct AxMCPContinuationState {
    pub namespaces: Vec<String>,
    pub tasks: Vec<Value>,
    pub subscriptions: Vec<Value>,
    pub catalog_fingerprint: String,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct AxEventEnvelope {
    pub specversion: String,
    pub id: String,
    pub source: String,
    #[serde(rename = "type")]
    pub r#type: String,
    pub subject: Option<String>,
    pub data: Value,
    #[serde(default)]
    pub extensions: Map<String, Value>,
    #[serde(default)]
    pub correlation: Vec<AxEventCorrelationKey>,
}
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct AxEventPath {
    pub root: String,
    #[serde(default)]
    pub segments: Vec<Value>,
    #[serde(default, rename = "correlationKind")]
    pub correlation_kind: Option<String>,
    #[serde(default)]
    pub value: Option<Value>,
}
impl AxEventPath {
    fn new(root: &str, segments: Vec<Value>) -> Self {
        for segment in &segments {
            if segment.as_i64().is_some_and(|value| value < 0)
                || segment.as_str().is_some_and(|value| {
                    value.is_empty() || matches!(value, "__proto__" | "constructor" | "prototype")
                })
            {
                panic!("unsafe event path segment: {segment}")
            }
        }
        Self {
            root: root.into(),
            segments,
            correlation_kind: None,
            value: None,
        }
    }
    pub fn data(segments: Vec<Value>) -> Self {
        Self::new("data", segments)
    }
    pub fn envelope(segments: Vec<Value>) -> Self {
        Self::new("envelope", segments)
    }
    pub fn subject() -> Self {
        Self::envelope(vec![json!("subject")])
    }
    pub fn extension(name: &str) -> Self {
        Self::new("extensions", vec![json!(name)])
    }
    pub fn identity(segments: Vec<Value>) -> Self {
        Self::new("identity", segments)
    }
    pub fn trust() -> Self {
        Self::new("trust", vec![])
    }
    pub fn correlation(kind: &str) -> Self {
        let mut out = Self::new("correlation", vec![]);
        out.correlation_kind = Some(kind.into());
        out
    }
    pub fn continuation(segments: Vec<Value>) -> Self {
        Self::new("continuation", segments)
    }
    pub fn constant(value: Value) -> Self {
        let mut out = Self::new("constant", vec![]);
        out.value = Some(value);
        out
    }
}
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, Default)]
pub struct AxEventInputPlan {
    pub project: Option<AxEventPath>,
    pub fields: Vec<(String, AxEventPath)>,
}
pub struct AxEventInputBuilder {
    plan: AxEventInputPlan,
}
impl AxEventInputBuilder {
    pub fn new() -> Self {
        Self {
            plan: AxEventInputPlan::default(),
        }
    }
    pub fn project(&mut self, path: AxEventPath) -> &mut Self {
        if self.plan.project.is_some() {
            panic!("an event input plan may project only one path")
        }
        self.plan.project = Some(path);
        self
    }
    pub fn field(&mut self, name: &str, path: AxEventPath) -> &mut Self {
        if self.plan.fields.iter().any(|(value, _)| value == name) {
            panic!("event input field {name} is mapped more than once")
        }
        self.plan.fields.push((name.into(), path));
        self
    }
    pub fn build(self) -> AxEventInputPlan {
        self.plan
    }
}
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
pub struct AxEventCorrelationKey {
    pub kind: String,
    pub value: String,
}
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AxEventRoute {
    pub id: String,
    pub action: String,
    pub r#match: Value,
    pub target_id: Option<String>,
    pub require_authenticated: bool,
    pub ordering: String,
    pub debounce_ms: i64,
    #[serde(default)]
    pub instance_key: Option<Value>,
}
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AxEventCommand {
    pub route_id: String,
    pub action: String,
    pub target_id: Option<String>,
    pub instance_key: String,
    pub idempotency_key: String,
}
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct AxEventPublishReceipt {
    pub event_id: String,
    pub accepted: bool,
    pub duplicate: bool,
    pub durability: String,
    pub delivery_ids: Vec<String>,
}
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct AxEventRun {
    pub id: String,
    pub delivery_id: String,
    pub route_id: String,
    pub target_id: Option<String>,
    pub instance_key: String,
    pub status: String,
    pub attempt: usize,
    pub output: Option<Value>,
    pub error: Option<String>,
    pub continuation_ids: Vec<String>,
}
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct AxEventDeadLetter {
    pub id: String,
    pub delivery_id: String,
    pub run_id: Option<String>,
    pub sink_id: Option<String>,
    pub reason: String,
}
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct AxEventContinuation {
    pub id: String,
    pub target_id: String,
    pub instance_key: String,
    pub identity_scope: String,
    pub correlation: Vec<AxEventCorrelationKey>,
    pub metadata: Value,
    pub completed: bool,
    pub expires_at: Option<i64>,
}
pub type AxEventCancellationToken = AxCancellationToken;
#[derive(Debug, Clone)]
pub struct AxEventInvocationContext {
    pub run_id: String,
    pub delivery_id: String,
    pub instance_key: String,
    pub identity_scope: String,
    pub idempotency_key: String,
    pub cancellation: AxEventCancellationToken,
    pub continuation: Option<AxEventContinuation>,
}
pub type AxEventInvoker = Arc<Mutex<dyn FnMut(Value, AxEventInvocationContext) -> AxResult<Value>>>;
pub type AxEventMapper =
    Arc<dyn Fn(&AxEventEnvelope, Option<&AxEventContinuation>) -> AxResult<Value>>;
pub type AxEventSinkFn = Arc<Mutex<dyn FnMut(Value, Value) -> AxResult<()>>>;
#[derive(Clone)]
pub struct AxEventTarget {
    pub id: String,
    pub invoke: AxEventInvoker,
    pub map_input: Option<AxEventMapper>,
    pub sinks: Vec<(String, AxEventSinkFn)>,
    pub retry_safety: String,
    pub wait_for: Vec<Value>,
    pub capture_state: Option<Arc<Mutex<dyn FnMut() -> AxResult<Value>>>>,
    pub restore_state: Option<Arc<Mutex<dyn FnMut(Value) -> AxResult<()>>>>,
    pub signature: Option<crate::AxSignature>,
    pub input: Option<AxEventInputPlan>,
    pub wake_input: Option<AxEventInputPlan>,
    pub resume_input: Option<AxEventInputPlan>,
}
impl AxEventTarget {
    pub fn new(
        id: impl Into<String>,
        invoke: impl FnMut(Value, AxEventInvocationContext) -> AxResult<Value> + 'static,
    ) -> Self {
        Self {
            id: id.into(),
            invoke: Arc::new(Mutex::new(invoke)),
            map_input: None,
            sinks: vec![],
            retry_safety: "unknown".into(),
            wait_for: vec![],
            capture_state: None,
            restore_state: None,
            signature: None,
            input: None,
            wake_input: None,
            resume_input: None,
        }
    }
    pub fn signature(mut self, value: crate::AxSignature) -> Self {
        self.signature = Some(value);
        self
    }
    pub fn map_input(
        mut self,
        value: impl Fn(&AxEventEnvelope, Option<&AxEventContinuation>) -> AxResult<Value> + 'static,
    ) -> Self {
        self.map_input = Some(Arc::new(value));
        self
    }
    pub fn input(mut self, mapping: impl FnOnce(&mut AxEventInputBuilder)) -> Self {
        let mut value = AxEventInputBuilder::new();
        mapping(&mut value);
        self.input = Some(value.build());
        self
    }
    pub fn wake_input(mut self, mapping: impl FnOnce(&mut AxEventInputBuilder)) -> Self {
        let mut value = AxEventInputBuilder::new();
        mapping(&mut value);
        self.wake_input = Some(value.build());
        self
    }
    pub fn resume_input(mut self, mapping: impl FnOnce(&mut AxEventInputBuilder)) -> Self {
        let mut value = AxEventInputBuilder::new();
        mapping(&mut value);
        self.resume_input = Some(value.build());
        self
    }
    pub fn sink(
        mut self,
        id: &str,
        value: impl FnMut(Value, Value) -> AxResult<()> + 'static,
    ) -> Self {
        self.sinks.push((id.into(), Arc::new(Mutex::new(value))));
        self
    }
    pub fn retry_safety(mut self, value: &str) -> Self {
        self.retry_safety = value.into();
        self
    }
    pub fn wait_for(mut self, kind: &str, path: AxEventPath, metadata: Value) -> Self {
        self.wait_for
            .push(json!({"kind":kind,"value":path,"metadata":metadata}));
        self
    }
}
pub fn event_target(
    id: impl Into<String>,
    invoke: impl FnMut(Value, AxEventInvocationContext) -> AxResult<Value> + 'static,
) -> AxEventTarget {
    AxEventTarget::new(id, invoke)
}
pub struct AxEventRouteBuilder {
    route: AxEventRoute,
}
impl AxEventRouteBuilder {
    pub fn new(id: &str) -> Self {
        Self {
            route: AxEventRoute {
                id: id.into(),
                action: String::new(),
                r#match: json!({}),
                target_id: None,
                require_authenticated: false,
                ordering: "strict".into(),
                debounce_ms: 0,
                instance_key: None,
            },
        }
    }
    pub fn types(mut self, values: &[&str]) -> Self {
        self.route.r#match["types"] = json!(values);
        self
    }
    pub fn sources(mut self, values: &[&str]) -> Self {
        self.route.r#match["sources"] = json!(values);
        self
    }
    pub fn authenticated(mut self) -> Self {
        self.route.require_authenticated = true;
        self
    }
    pub fn instance_key(mut self, path: AxEventPath) -> Self {
        self.route.instance_key = Some(serde_json::to_value(path).unwrap());
        self
    }
    pub fn wake(mut self, target: &AxEventTarget) -> Self {
        self.route.action = "wake".into();
        self.route.target_id = Some(target.id.clone());
        self
    }
    pub fn resume(mut self) -> Self {
        self.route.action = "resume".into();
        self
    }
    pub fn observe(mut self) -> Self {
        self.route.action = "observe".into();
        self
    }
    pub fn invalidate(mut self) -> Self {
        self.route.action = "invalidate".into();
        self
    }
    pub fn build(self) -> AxResult<AxEventRoute> {
        if self.route.action.is_empty() {
            return Err(AxError::new("event", "event route requires one action"));
        }
        Ok(self.route)
    }
}
pub fn event_route(id: &str) -> AxEventRouteBuilder {
    AxEventRouteBuilder::new(id)
}
fn event_resolve_path_value(
    path: &AxEventPath,
    event: &AxEventEnvelope,
    identity_scope: &str,
    trust: &str,
    continuation: Option<&AxEventContinuation>,
) -> Value {
    let mut value = match path.root.as_str() {
        "data" => event.data.clone(),
        "envelope" => serde_json::to_value(event).unwrap_or(Value::Null),
        "extensions" => Value::Object(event.extensions.clone()),
        "identity" => json!({"scope":identity_scope}),
        "trust" => json!(trust),
        "continuation" => continuation
            .map(|value| value.metadata.clone())
            .unwrap_or(Value::Null),
        "constant" => path.value.clone().unwrap_or(Value::Null),
        "correlation" => event
            .correlation
            .iter()
            .find(|value| Some(value.kind.as_str()) == path.correlation_kind.as_deref())
            .map(|value| json!(value.value))
            .unwrap_or(Value::Null),
        _ => Value::Null,
    };
    for segment in &path.segments {
        value = match segment {
            Value::String(key) => value.get(key).cloned().unwrap_or(Value::Null),
            Value::Number(index) => index
                .as_u64()
                .and_then(|position| {
                    value
                        .as_array()
                        .and_then(|items| items.get(position as usize).cloned())
                })
                .unwrap_or(Value::Null),
            _ => Value::Null,
        }
    }
    value
}
fn map_event_target_input(
    target: &AxEventTarget,
    event: &AxEventEnvelope,
    continuation: Option<&AxEventContinuation>,
    action: &str,
    identity_scope: &str,
    trust: &str,
) -> AxResult<Value> {
    let plan = if action == "resume" {
        target.resume_input.as_ref()
    } else {
        target.wake_input.as_ref()
    }
    .or(target.input.as_ref());
    let mut input = if let Some(plan) = plan {
        let signature = target.signature.as_ref().ok_or_else(|| {
            AxError::new(
                "event",
                format!(
                    "target {} requires a signature for declarative input mapping",
                    target.id
                ),
            )
        })?;
        let projection = plan
            .project
            .as_ref()
            .map(|path| event_resolve_path_value(path, event, identity_scope, trust, continuation));
        if plan.project.is_some() && !projection.as_ref().is_some_and(Value::is_object) {
            return Err(AxError::new(
                "event",
                "projected event input must be an object",
            ));
        }
        let mut output = Map::new();
        for field in &signature.inputs {
            let explicit = plan
                .fields
                .iter()
                .find(|(name, _)| name == &field.name)
                .map(|(_, path)| path);
            let value = explicit
                .map(|path| {
                    event_resolve_path_value(path, event, identity_scope, trust, continuation)
                })
                .or_else(|| {
                    projection
                        .as_ref()
                        .and_then(|value| value.get(&field.name).cloned())
                })
                .unwrap_or(Value::Null);
            if value.is_null() {
                if !field.is_optional {
                    return Err(AxError::new(
                        "event",
                        format!("required signature input {} was not present", field.name),
                    ));
                }
                continue;
            }
            output.insert(field.name.clone(), value);
        }
        Value::Object(output)
    } else if let Some(mapper) = &target.map_input {
        mapper(event, continuation)?
    } else {
        event.data.clone()
    };
    if let Some(signature) = &target.signature {
        let fields = json!(signature
            .inputs
            .iter()
            .map(|field| json!({"name":field.name,"optional":field.is_optional}))
            .collect::<Vec<_>>());
        let normalized = crate::event_normalize_input(&[
            crate::core_value_from_json(&input),
            crate::core_value_from_json(&fields),
        ])?;
        let normalized = crate::core_value_to_json(&normalized);
        if !normalized
            .get("ok")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            return Err(AxError::new(
                "event",
                normalized
                    .get("error")
                    .and_then(Value::as_str)
                    .unwrap_or("event input normalization failed"),
            ));
        }
        input = normalized.get("value").cloned().unwrap_or(Value::Null);
        crate::validate_fields_native(&signature.inputs, &input)?;
    }
    Ok(input)
}
pub trait AxEventSource {
    fn start(&mut self, publish: &mut dyn FnMut(AxEventEnvelope) -> AxResult<()>) -> AxResult<()>;
}
pub trait AxEventSink {
    fn write(&mut self, output: Value, context: Value) -> AxResult<()>;
}
pub trait AxEventClock: Send + Sync {
    fn now(&self) -> i64;
    fn sleep(&self, milliseconds: i64, cancellation: Option<&AxEventCancellationToken>) -> bool;
}
#[derive(Default)]
pub struct AxSystemEventClock;
impl AxEventClock for AxSystemEventClock {
    fn now(&self) -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64
    }
    fn sleep(&self, milliseconds: i64, cancellation: Option<&AxEventCancellationToken>) -> bool {
        let duration = Duration::from_millis(milliseconds.max(0) as u64);
        match cancellation {
            Some(token) => !token.wait_timeout(duration),
            None => {
                std::thread::sleep(duration);
                true
            }
        }
    }
}
#[derive(Default)]
pub struct AxManualEventClock {
    state: Arc<Mutex<i64>>,
    changed: Arc<Condvar>,
}
impl AxManualEventClock {
    pub fn new(now: i64) -> Self {
        Self {
            state: Arc::new(Mutex::new(now)),
            changed: Arc::new(Condvar::new()),
        }
    }
    pub fn advance(&self, milliseconds: i64) {
        let mut value = self.state.lock().unwrap();
        *value += milliseconds;
        self.changed.notify_all();
    }
}
impl AxEventClock for AxManualEventClock {
    fn now(&self) -> i64 {
        *self.state.lock().unwrap()
    }
    fn sleep(&self, milliseconds: i64, cancellation: Option<&AxEventCancellationToken>) -> bool {
        let target = self.now() + milliseconds.max(0);
        let changed = Arc::clone(&self.changed);
        let state = Arc::clone(&self.state);
        let _subscription = cancellation.map(|token| {
            token.subscribe(move || {
                let _guard = state.lock().unwrap();
                changed.notify_all();
            })
        });
        let mut value = self.state.lock().unwrap();
        while *value < target {
            if cancellation.is_some_and(AxEventCancellationToken::is_cancelled) {
                return false;
            }
            value = self.changed.wait(value).unwrap()
        }
        !cancellation.is_some_and(AxEventCancellationToken::is_cancelled)
    }
}
pub trait AxEventStore {
    fn enqueue(&mut self, event: AxEventEnvelope, commands: Vec<AxEventCommand>) -> AxResult<()>;
}
#[derive(Debug, Clone)]
struct AxEventDelivery {
    event: AxEventEnvelope,
    command: AxEventCommand,
    identity_scope: String,
    trust: String,
    status: String,
    run_id: Option<String>,
    available_at: i64,
    sequence: u64,
    size: usize,
    attempt: usize,
}
pub struct AxInMemoryEventStore {
    deliveries: HashMap<String, AxEventDelivery>,
    pub runs: HashMap<String, AxEventRun>,
    pub dead_letters: HashMap<String, AxEventDeadLetter>,
    pub continuations: HashMap<String, AxEventContinuation>,
    pub program_state: HashMap<String, Value>,
    clock: Arc<dyn AxEventClock>,
    max_pending: usize,
    max_queued_bytes: usize,
    max_envelope_bytes: usize,
    publish_timeout_ms: i64,
    queued_bytes: usize,
    sequence: u64,
}
impl Default for AxInMemoryEventStore {
    fn default() -> Self {
        Self::new(Arc::new(AxSystemEventClock), &json!({}))
    }
}
impl AxInMemoryEventStore {
    fn new(clock: Arc<dyn AxEventClock>, options: &Value) -> Self {
        Self {
            deliveries: HashMap::new(),
            runs: HashMap::new(),
            dead_letters: HashMap::new(),
            continuations: HashMap::new(),
            program_state: HashMap::new(),
            clock,
            max_pending: options
                .get("maxPending")
                .and_then(Value::as_u64)
                .unwrap_or(10_000) as usize,
            max_queued_bytes: options
                .get("maxQueuedBytes")
                .and_then(Value::as_u64)
                .unwrap_or(64 * 1024 * 1024) as usize,
            max_envelope_bytes: options
                .get("maxEnvelopeBytes")
                .and_then(Value::as_u64)
                .unwrap_or(1024 * 1024) as usize,
            publish_timeout_ms: options
                .get("publishTimeoutMs")
                .and_then(Value::as_i64)
                .unwrap_or(5_000),
            queued_bytes: 0,
            sequence: 0,
        }
    }
    fn enqueue_at(
        &mut self,
        event: AxEventEnvelope,
        commands: Vec<AxEventCommand>,
        available_at: i64,
    ) -> AxResult<()> {
        let size = serde_json::to_vec(&event)?.len();
        if size > self.max_envelope_bytes {
            return Err(AxError::new(
                "event",
                format!("event envelope exceeds {} bytes", self.max_envelope_bytes),
            ));
        }
        let fresh = commands
            .into_iter()
            .filter(|command| {
                !self
                    .deliveries
                    .contains_key(&command.idempotency_key.clone())
            })
            .collect::<Vec<_>>();
        let deadline = self.clock.now() + self.publish_timeout_ms;
        while !fresh.is_empty()
            && (self
                .deliveries
                .values()
                .filter(|value| value.status == "queued")
                .count()
                + fresh.len()
                > self.max_pending
                || self.queued_bytes + size * fresh.len() > self.max_queued_bytes)
        {
            let remaining = deadline - self.clock.now();
            if remaining <= 0 {
                return Err(AxError::new(
                    "event",
                    "AxEventBackpressureError: event inbox capacity timed out",
                ));
            }
            self.clock.sleep(remaining.min(50), None);
        }
        for command in fresh {
            self.sequence += 1;
            let id = command.idempotency_key.clone();
            self.deliveries.insert(
                id,
                AxEventDelivery {
                    event: event.clone(),
                    command,
                    identity_scope: "anonymous".into(),
                    trust: "untrusted".into(),
                    status: "queued".into(),
                    run_id: None,
                    available_at,
                    sequence: self.sequence,
                    size,
                    attempt: 0,
                },
            );
            self.queued_bytes += size;
        }
        Ok(())
    }
    fn release(&mut self, id: &str) {
        if let Some(value) = self.deliveries.get_mut(id) {
            self.queued_bytes = self.queued_bytes.saturating_sub(value.size);
            value.size = 0
        }
    }
    fn requeue(&mut self, id: &str, available_at: i64) {
        if let Some(value) = self.deliveries.get_mut(id) {
            value.status = "queued".into();
            value.available_at = available_at;
            value.size = serde_json::to_vec(&value.event)
                .map(|data| data.len())
                .unwrap_or(0);
            self.queued_bytes += value.size
        }
    }
}
impl AxEventStore for AxInMemoryEventStore {
    fn enqueue(&mut self, event: AxEventEnvelope, commands: Vec<AxEventCommand>) -> AxResult<()> {
        let now = self.clock.now();
        self.enqueue_at(event, commands, now)
    }
}
pub struct AxEventRuntime {
    pub routes: Vec<AxEventRoute>,
    pub options: Value,
    pub descriptor: Value,
    pub store: AxInMemoryEventStore,
    clock: Arc<dyn AxEventClock>,
    targets: HashMap<String, AxEventTarget>,
    active: HashMap<String, AxEventCancellationToken>,
    started: bool,
    max_attempts: usize,
    retry_backoff_ms: i64,
}
impl AxEventRuntime {
    pub fn new(routes: Vec<AxEventRoute>, options: Value) -> AxResult<Self> {
        let routes_json = serde_json::to_value(&routes)?;
        let descriptor = crate::core_value_to_json(&crate::event_runtime_descriptor(&[
            crate::core_value_from_json(&routes_json),
            crate::core_value_from_json(&options),
        ])?);
        let clock: Arc<dyn AxEventClock> = Arc::new(AxSystemEventClock);
        let store = AxInMemoryEventStore::new(clock.clone(), &options);
        Ok(Self {
            routes,
            options,
            descriptor,
            store,
            clock,
            targets: HashMap::new(),
            active: HashMap::new(),
            started: false,
            max_attempts: 3,
            retry_backoff_ms: 1_000,
        })
    }
    pub fn set_clock(&mut self, clock: Arc<dyn AxEventClock>) {
        self.clock = clock.clone();
        self.store.clock = clock;
    }
    pub fn register_target(&mut self, target: AxEventTarget) {
        self.targets.insert(target.id.clone(), target);
    }
    pub fn start(&mut self) -> AxResult<()> {
        self.started = true;
        Ok(())
    }
    pub fn start_source(
        &mut self,
        source: &mut dyn AxEventSource,
        identity_scope: &str,
        trust: &str,
    ) -> AxResult<Vec<AxEventPublishReceipt>> {
        let mut events = Vec::new();
        source.start(&mut |event| {
            events.push(event);
            Ok(())
        })?;
        let mut receipts = Vec::new();
        for event in events {
            receipts.push(self.publish(event, identity_scope, trust)?)
        }
        Ok(receipts)
    }
    pub fn plan(
        &self,
        event: &AxEventEnvelope,
        identity_scope: &str,
        trust: &str,
    ) -> AxResult<Vec<AxEventCommand>> {
        let event_json = serde_json::to_value(event)?;
        let routes_json = serde_json::to_value(&self.routes)?;
        let value = crate::event_route_commands(&[
            crate::core_value_from_json(&event_json),
            crate::core_value_from_json(&routes_json),
            crate::core_value_from_json(&json!(identity_scope)),
            crate::core_value_from_json(&json!(trust)),
        ])?;
        let mut command_json = crate::core_value_to_json(&value);
        if let Some(items) = command_json.as_array_mut() {
            for item in items {
                if let Some(object) = item.as_object_mut() {
                    for field in ["instanceKey", "idempotencyKey"] {
                        if object.get(field).map_or(true, Value::is_null) {
                            object.insert(field.into(), json!(""));
                        }
                    }
                }
            }
        }
        let mut commands: Vec<AxEventCommand> = serde_json::from_value(command_json)?;
        for command in &mut commands {
            if let Some(path_value) = self
                .routes
                .iter()
                .find(|route| route.id == command.route_id)
                .and_then(|route| route.instance_key.as_ref())
            {
                let path: AxEventPath = serde_json::from_value(path_value.clone())?;
                let resolved = event_resolve_path_value(&path, event, identity_scope, trust, None);
                if resolved.is_null() {
                    return Err(AxError::new(
                        "event",
                        format!("route {} instance key was not present", command.route_id),
                    ));
                }
                command.instance_key = resolved
                    .as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| resolved.to_string());
            }
        }
        Ok(commands)
    }
    pub fn publish(
        &mut self,
        event: AxEventEnvelope,
        identity_scope: &str,
        trust: &str,
    ) -> AxResult<AxEventPublishReceipt> {
        if !self.started {
            return Err(AxError::new(
                "event",
                "AxEventRuntime must be started first",
            ));
        }
        let commands = self.plan(&event, identity_scope, trust)?;
        let ids: Vec<_> = commands.iter().map(|c| c.idempotency_key.clone()).collect();
        let now = self.clock.now();
        let deadline = now + self.store.publish_timeout_ms;
        let size = serde_json::to_vec(&event)?.len();
        loop {
            let requests: Vec<_> = commands.iter().map(|c| {
                let delay = self.routes.iter().find(|r|r.id==c.route_id).map_or(0,|r|r.debounce_ms);
                json!({"id":c.idempotency_key,"route":c.route_id,"instance":c.instance_key,"scope":identity_scope,
                       "target":c.target_id,"delay":delay,"duplicate":self.store.deliveries.contains_key(&c.idempotency_key)})
            }).collect();
            let queued: Vec<_> = self.store.deliveries.iter().filter(|(_,d)|d.status=="queued").map(|(id,d)|
                json!({"id":id,"route":d.command.route_id,"scope":d.identity_scope,"instance":d.command.instance_key,
                       "target":d.command.target_id,"size":d.size,"availableAt":d.available_at,"attempt":d.attempt})
            ).collect();
            let limits = json!({"size":size,"queuedBytes":self.store.queued_bytes,"maxPending":self.store.max_pending,
                "maxQueuedBytes":self.store.max_queued_bytes,"maxEnvelopeBytes":self.store.max_envelope_bytes,
                "coalesceLatestRoutes":self.options.get("coalesceLatestRoutes").cloned().unwrap_or_else(||json!([]))});
            let plan = crate::core_value_to_json(&crate::_event_publish_plan(&[
                crate::core_value_from_json(&Value::Array(requests)),
                crate::core_value_from_json(&Value::Array(queued)),
                crate::core_value_from_json(&limits),
                crate::core_value_from_json(&json!(now)),
            ])?);
            if plan["accepted"] == true {
                for key in plan["replaced"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                {
                    if let Some(old) = self.store.deliveries.get_mut(key) {
                        old.status = "coalesced".into();
                    }
                    self.store.release(key);
                }
                let mut duplicate = !ids.is_empty();
                for c in &commands {
                    let Some(at) = plan["schedule"][&c.idempotency_key].as_f64() else {
                        continue;
                    };
                    duplicate = false;
                    self.store
                        .enqueue_at(event.clone(), vec![c.clone()], at as i64)?;
                    if let Some(d) = self.store.deliveries.get_mut(&c.idempotency_key) {
                        d.identity_scope = identity_scope.into();
                        d.trust = trust.into();
                    }
                }
                if !duplicate {
                    self.run_due();
                }
                return Ok(AxEventPublishReceipt {
                    event_id: event.id,
                    accepted: true,
                    duplicate,
                    durability: "volatile".into(),
                    delivery_ids: ids,
                });
            }
            if plan["reason"] == "envelope_too_large" {
                return Err(AxError::new(
                    "event",
                    format!(
                        "event envelope exceeds {} bytes",
                        self.store.max_envelope_bytes
                    ),
                ));
            }
            let remaining = deadline - self.clock.now();
            if remaining <= 0 {
                return Err(AxError::new(
                    "event",
                    "AxEventBackpressureError: event inbox capacity timed out",
                ));
            }
            self.clock.sleep(remaining.min(50), None);
        }
    }
    pub fn next_due_at(&self) -> Option<i64> {
        let mut next = None;
        for delivery in self.store.deliveries.values() {
            if delivery.status == "queued"
                && next.map_or(true, |at| delivery.available_at < at)
                && self.strict_delivery_eligible(delivery)
            {
                next = Some(delivery.available_at);
            }
        }
        next
    }
    fn strict_delivery_eligible(&self, candidate: &AxEventDelivery) -> bool {
        let descriptor = |value: &AxEventDelivery| {
            let ordering = self
                .routes
                .iter()
                .find(|route| route.id == value.command.route_id)
                .map(|route| route.ordering.as_str())
                .unwrap_or("strict");
            json!({"scope":value.identity_scope,"sequence":value.sequence,"targetId":value.command.target_id,"instanceKey":value.command.instance_key,"status":value.status,"ordering":ordering})
        };
        let deliveries = Value::Array(self.store.deliveries.values().map(descriptor).collect());
        crate::event_strict_delivery_eligible(&[
            crate::core_value_from_json(&descriptor(candidate)),
            crate::core_value_from_json(&deliveries),
        ])
        .map(|value| crate::core_value_to_json(&value).as_bool().unwrap_or(false))
        .unwrap_or(false)
    }
    pub fn run_due(&mut self) -> usize {
        let mut processed = 0;
        loop {
            let due = self
                .store
                .deliveries
                .iter()
                .filter(|(_, value)| {
                    value.status == "queued"
                        && value.available_at <= self.clock.now()
                        && self.strict_delivery_eligible(value)
                })
                .min_by_key(|(_, value)| (value.available_at, value.sequence))
                .map(|(id, _)| id.clone());
            let Some(id) = due else { return processed };
            let delivery = self.store.deliveries.get(&id).cloned().unwrap();
            if let Some(value) = self.store.deliveries.get_mut(&id) {
                value.status = "running".into()
            }
            self.store.release(&id);
            self.dispatch(
                delivery.event,
                delivery.command,
                &delivery.identity_scope,
                &delivery.trust,
            );
            processed += 1
        }
    }
    fn dispatch(
        &mut self,
        event: AxEventEnvelope,
        command: AxEventCommand,
        identity_scope: &str,
        trust: &str,
    ) {
        let delivery_id = command.idempotency_key.clone();
        let mut target_id = command.target_id.clone();
        let continuation = if command.action == "resume" {
            let found = self.find_continuation(&event.correlation, identity_scope);
            let Some(value) = found else {
                self.dead_letter(&delivery_id, None, "continuation_not_found", None);
                return;
            };
            target_id = Some(value.target_id.clone());
            Some(value)
        } else {
            None
        };
        if command.action == "observe" || command.action == "invalidate" {
            if let Some(d) = self.store.deliveries.get_mut(&delivery_id) {
                d.status = "succeeded".into()
            }
            return;
        }
        let Some(target_id) = target_id else {
            self.dead_letter(&delivery_id, None, "unknown_target", None);
            return;
        };
        let Some(target) = self.targets.get(&target_id).cloned() else {
            self.dead_letter(
                &delivery_id,
                None,
                &format!("unknown_target:{target_id}"),
                None,
            );
            return;
        };
        let run_id = self
            .store
            .deliveries
            .get(&delivery_id)
            .and_then(|value| value.run_id.clone())
            .unwrap_or_else(|| {
                format!(
                    "run:{}:{}:{}",
                    command.route_id,
                    event.id,
                    self.store.runs.len() + 1
                )
            });
        let mut run = self
            .store
            .runs
            .get(&run_id)
            .cloned()
            .unwrap_or_else(|| AxEventRun {
                id: run_id.clone(),
                delivery_id: delivery_id.clone(),
                route_id: command.route_id.clone(),
                target_id: Some(target_id.clone()),
                instance_key: command.instance_key.clone(),
                status: "queued".into(),
                attempt: 0,
                output: None,
                error: None,
                continuation_ids: vec![],
            });
        if let Some(delivery) = self.store.deliveries.get_mut(&delivery_id) {
            delivery.run_id = Some(run_id.clone());
            delivery.attempt += 1;
            run.attempt = delivery.attempt
        }
        let token = AxEventCancellationToken::default();
        self.active.insert(run_id.clone(), token.clone());
        let state_key = format!(
            "{}\n{}\n{}",
            target_id, identity_scope, command.instance_key
        );
        if let (Some(restore), Some(state)) = (
            &target.restore_state,
            self.store.program_state.get(&state_key).cloned(),
        ) {
            if let Err(error) = (restore.lock().unwrap())(state) {
                self.dead_letter(&delivery_id, Some(&run_id), &error.to_string(), None);
                self.active.remove(&run_id);
                return;
            }
        }
        let mapped = map_event_target_input(
            &target,
            &event,
            continuation.as_ref(),
            &command.action,
            identity_scope,
            trust,
        );
        let input = match mapped {
            Ok(value) => value,
            Err(error) => {
                let reason = format!("event_input_invalid:{error}");
                run.status = "failed".into();
                run.error = Some(reason.clone());
                self.store.runs.insert(run_id.clone(), run);
                self.dead_letter(&delivery_id, Some(&run_id), &reason, None);
                self.active.remove(&run_id);
                return;
            }
        };
        {
            let attempt = run.attempt;
            run.status = "running".into();
            let context = AxEventInvocationContext {
                run_id: run_id.clone(),
                delivery_id: delivery_id.clone(),
                instance_key: command.instance_key.clone(),
                identity_scope: identity_scope.into(),
                idempotency_key: command.idempotency_key.clone(),
                cancellation: token.clone(),
                continuation: continuation.clone(),
            };
            let result = (target.invoke.lock().unwrap())(input.clone(), context);
            if token.is_cancelled() {
                run.status = "cancelled".into();
                if let Some(d) = self.store.deliveries.get_mut(&delivery_id) {
                    d.status = "cancelled".into()
                }
                self.store.runs.insert(run_id.clone(), run);
                self.active.remove(&run_id);
                return;
            }
            match result {
                Err(error) => {
                    if attempt < self.max_attempts && target.retry_safety == "idempotent" {
                        run.status = "queued".into();
                        self.store.requeue(
                            &delivery_id,
                            self.clock.now() + self.retry_backoff_ms * (1i64 << (attempt - 1)),
                        );
                    } else {
                        run.status = if target.retry_safety == "idempotent" {
                            "failed".into()
                        } else {
                            "outcome_unknown".into()
                        };
                        run.error = Some(error.to_string());
                        if let Some(d) = self.store.deliveries.get_mut(&delivery_id) {
                            d.status = run.status.clone()
                        }
                        self.dead_letter(&delivery_id, Some(&run_id), &error.to_string(), None);
                    }
                }
                Ok(output) => {
                    if let Some(capture) = &target.capture_state {
                        if let Ok(state) = (capture.lock().unwrap())() {
                            self.store.program_state.insert(state_key.clone(), state);
                        }
                    }
                    run.output = Some(output.clone());
                    match self.register_declared(
                        &target_id,
                        &target.wait_for,
                        &event,
                        &command,
                        identity_scope,
                        trust,
                    ) {
                        Err(error) => {
                            let reason = format!("event_input_invalid:{error}");
                            run.status = "failed".into();
                            run.error = Some(reason.clone());
                            self.dead_letter(&delivery_id, Some(&run_id), &reason, None)
                        }
                        Ok(ids) => {
                            run.continuation_ids = ids.clone();
                            if ids.is_empty() {
                                run.status = "succeeded".into();
                                if let Some(d) = self.store.deliveries.get_mut(&delivery_id) {
                                    d.status = "succeeded".into()
                                }
                                self.store.runs.insert(run_id.clone(), run.clone());
                                for (sink_id, sink) in &target.sinks {
                                    let context = json!({"run":&run,"idempotencyKey":format!("{}:{}",run_id,sink_id)});
                                    if let Err(error) =
                                        (sink.lock().unwrap())(output.clone(), context)
                                    {
                                        self.dead_letter(
                                            &delivery_id,
                                            Some(&run_id),
                                            &error.to_string(),
                                            Some(sink_id),
                                        )
                                    }
                                }
                            } else {
                                run.status = "waiting_event".into();
                                if let Some(d) = self.store.deliveries.get_mut(&delivery_id) {
                                    d.status = "waiting_event".into()
                                }
                            }
                            if let Some(value) = continuation.as_ref() {
                                if let Some(stored) = self.store.continuations.get_mut(&value.id) {
                                    stored.completed = true
                                }
                            }
                        }
                    }
                }
            }
        }
        self.store.runs.insert(run_id.clone(), run);
        self.active.remove(&run_id);
    }
    fn register_declared(
        &mut self,
        target_id: &str,
        declarations: &[Value],
        event: &AxEventEnvelope,
        command: &AxEventCommand,
        scope: &str,
        trust: &str,
    ) -> AxResult<Vec<String>> {
        let mut ids = vec![];
        for declaration in declarations {
            let kind = declaration
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or("");
            let raw = declaration.get("value").cloned().unwrap_or(Value::Null);
            let value = if raw.get("root").is_some() {
                let path: AxEventPath = serde_json::from_value(raw)?;
                event_resolve_path_value(&path, event, scope, trust, None)
            } else if let Some(key) = raw.as_str() {
                event.data.get(key).cloned().unwrap_or(Value::Null)
            } else {
                raw
            };
            if value.is_null() {
                return Err(AxError::new("event", "continuation value is missing"));
            }
            let id = format!(
                "continuation:{}:{}",
                target_id,
                self.store.continuations.len() + 1
            );
            let expires_at = declaration
                .get("expiresInMs")
                .and_then(Value::as_i64)
                .map(|duration| self.clock.now() + duration);
            self.store.continuations.insert(
                id.clone(),
                AxEventContinuation {
                    id: id.clone(),
                    target_id: target_id.into(),
                    instance_key: command.instance_key.clone(),
                    identity_scope: scope.into(),
                    correlation: vec![AxEventCorrelationKey {
                        kind: kind.into(),
                        value: value
                            .as_str()
                            .map(str::to_string)
                            .unwrap_or_else(|| value.to_string()),
                    }],
                    metadata: declaration
                        .get("metadata")
                        .cloned()
                        .unwrap_or_else(|| json!({})),
                    completed: false,
                    expires_at,
                },
            );
            ids.push(id)
        }
        Ok(ids)
    }
    fn find_continuation(
        &self,
        keys: &[AxEventCorrelationKey],
        scope: &str,
    ) -> Option<AxEventContinuation> {
        self.store
            .continuations
            .values()
            .find(|c| {
                !c.completed
                    && c.identity_scope == scope
                    && c.expires_at.map_or(true, |value| value > self.clock.now())
                    && c.correlation.iter().any(|left| keys.contains(left))
            })
            .cloned()
    }
    fn dead_letter(
        &mut self,
        delivery_id: &str,
        run_id: Option<&str>,
        reason: &str,
        sink_id: Option<&str>,
    ) {
        let id = format!("dead:{}", self.store.dead_letters.len() + 1);
        self.store.dead_letters.insert(
            id.clone(),
            AxEventDeadLetter {
                id,
                delivery_id: delivery_id.into(),
                run_id: run_id.map(str::to_string),
                sink_id: sink_id.map(str::to_string),
                reason: reason.into(),
            },
        );
        if sink_id.is_none() {
            if let Some(d) = self.store.deliveries.get_mut(delivery_id) {
                d.status = "dead_lettered".into()
            }
        }
    }
    pub fn cancel_run(&self, run_id: &str, reason: &str) -> bool {
        if let Some(token) = self.active.get(run_id) {
            token.cancel(reason);
            true
        } else {
            false
        }
    }
    pub fn get_run(&self, run_id: &str) -> Option<&AxEventRun> {
        self.store.runs.get(run_id)
    }
    pub fn list_dead_letters(&self) -> Vec<AxEventDeadLetter> {
        self.store.dead_letters.values().cloned().collect()
    }
    pub fn redrive(&mut self, dead_id: &str) -> AxResult<()> {
        let dead = self
            .store
            .dead_letters
            .remove(dead_id)
            .ok_or_else(|| AxError::new("event", "unknown dead letter"))?;
        if let Some(sink_id) = dead.sink_id.as_ref() {
            let run = self
                .store
                .runs
                .get(dead.run_id.as_deref().unwrap_or(""))
                .cloned()
                .ok_or_else(|| AxError::new("event", "sink redrive run is unavailable"))?;
            let target = self
                .targets
                .get(run.target_id.as_deref().unwrap_or(""))
                .cloned()
                .ok_or_else(|| AxError::new("event", "sink redrive target is unavailable"))?;
            let sink = target
                .sinks
                .iter()
                .find(|(id, _)| id == sink_id)
                .map(|(_, value)| value.clone())
                .ok_or_else(|| AxError::new("event", "sink redrive sink is unavailable"))?;
            if let Err(error) = (sink.lock().unwrap())(
                run.output.clone().unwrap_or(Value::Null),
                json!({"run":run,"idempotencyKey":format!("{}:{}",dead.run_id.as_deref().unwrap_or(""),sink_id)}),
            ) {
                self.store.dead_letters.insert(dead.id.clone(), dead);
                return Err(error);
            }
            return Ok(());
        }
        if let Some(value) = self.store.deliveries.get_mut(&dead.delivery_id) {
            value.attempt = 0
        }
        self.store.requeue(&dead.delivery_id, self.clock.now());
        self.run_due();
        Ok(())
    }
    pub fn close(&mut self) -> AxResult<()> {
        self.started = false;
        Ok(())
    }
    pub fn normalize_mcp(namespace: &str, method: &str, params: Value) -> AxResult<Value> {
        let value = crate::event_normalize_mcp(&[
            crate::core_value_from_json(&json!(namespace)),
            crate::core_value_from_json(&json!(method)),
            crate::core_value_from_json(&params),
        ])?;
        Ok(crate::core_value_to_json(&value))
    }
}

#[derive(Clone)]
pub enum AxMCPResourceSubscriptionPolicy {
    None,
    All,
    Uris(Vec<String>),
    Select(Arc<dyn Fn(&Value, &AxMCPCatalogSnapshot) -> bool>),
}
impl Default for AxMCPResourceSubscriptionPolicy {
    fn default() -> Self {
        Self::None
    }
}
static AX_MCP_EVENT_SOURCE_ID: AtomicUsize = AtomicUsize::new(1);
fn reconcile_mcp_subscriptions(
    client: &Arc<Mutex<AxMCPClient>>,
    policy: &AxMCPResourceSubscriptionPolicy,
    subscriptions: &Arc<Mutex<Vec<String>>>,
    owner: &str,
    errors: &Arc<Mutex<Vec<String>>>,
) -> AxResult<()> {
    let mut client = client.lock().unwrap();
    let catalog = client.inspect_catalog(false)?;
    if !matches!(policy, AxMCPResourceSubscriptionPolicy::None)
        && catalog
            .server_capabilities
            .get("resources")
            .and_then(|value| value.get("subscribe"))
            .and_then(Value::as_bool)
            != Some(true)
    {
        return Err(AxError::new(
            "mcp",
            format!(
                "MCP server {} does not advertise resource subscriptions",
                catalog.namespace
            ),
        ));
    }
    let (mode, candidates, explicit) = match policy {
        AxMCPResourceSubscriptionPolicy::None => ("none", Vec::new(), Vec::new()),
        AxMCPResourceSubscriptionPolicy::All => ("all", catalog.resources.clone(), Vec::new()),
        AxMCPResourceSubscriptionPolicy::Uris(values) => ("explicit", Vec::new(), values.clone()),
        AxMCPResourceSubscriptionPolicy::Select(select) => (
            "selector",
            catalog
                .resources
                .iter()
                .filter(|resource| select(resource, &catalog))
                .cloned()
                .collect(),
            Vec::new(),
        ),
    };
    let desired = crate::core_value_to_json(&crate::mcp_resource_subscription_selection(&[
        crate::core_value_from_json(&json!(candidates)),
        crate::core_value_from_json(&json!(mode)),
        crate::core_value_from_json(&json!(explicit)),
    ])?)
    .as_array()
    .cloned()
    .unwrap_or_default()
    .into_iter()
    .filter_map(|value| value.as_str().map(str::to_string))
    .collect::<Vec<_>>();
    let mut desired = desired;
    desired.sort();
    let current = subscriptions.lock().unwrap().clone();
    let planned = crate::mcp_resource_subscription_plan(&[
        crate::core_value_from_json(&json!(desired)),
        crate::core_value_from_json(&json!(current)),
    ])?;
    let planned = crate::core_value_to_json(&planned);
    for uri in planned
        .get("removals")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        match client.release_resource_subscription(uri, owner) {
            Ok(_) => subscriptions.lock().unwrap().retain(|value| value != uri),
            Err(error) => errors.lock().unwrap().push(error.to_string()),
        }
    }
    for uri in planned
        .get("additions")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        match client.acquire_resource_subscription(uri, owner) {
            Ok(_) => {
                let mut selected = subscriptions.lock().unwrap();
                selected.push(uri.into());
                selected.sort();
            }
            Err(error) => errors.lock().unwrap().push(error.to_string()),
        }
    }
    Ok(())
}
pub struct AxMCPEventSource {
    client: Arc<Mutex<AxMCPClient>>,
    runtime: Arc<Mutex<AxEventRuntime>>,
    namespace: String,
    identity_scope: String,
    trust: String,
    policy: AxMCPResourceSubscriptionPolicy,
    subscriptions: Arc<Mutex<Vec<String>>>,
    errors: Arc<Mutex<Vec<String>>>,
    owner: String,
    listener_id: Option<usize>,
    lifecycle_listener_id: Option<usize>,
    next_id: Arc<Mutex<usize>>,
    resubscribe_requested: Arc<Mutex<bool>>,
}
impl AxMCPEventSource {
    pub fn new(
        client: Arc<Mutex<AxMCPClient>>,
        runtime: Arc<Mutex<AxEventRuntime>>,
        namespace: impl Into<String>,
        identity_scope: impl Into<String>,
        trust: impl Into<String>,
        subscriptions: Vec<String>,
    ) -> Self {
        let policy = if subscriptions.is_empty() {
            AxMCPResourceSubscriptionPolicy::None
        } else {
            AxMCPResourceSubscriptionPolicy::Uris(subscriptions)
        };
        Self::with_policy(client, runtime, namespace, identity_scope, trust, policy)
    }
    pub fn with_policy(
        client: Arc<Mutex<AxMCPClient>>,
        runtime: Arc<Mutex<AxEventRuntime>>,
        namespace: impl Into<String>,
        identity_scope: impl Into<String>,
        trust: impl Into<String>,
        policy: AxMCPResourceSubscriptionPolicy,
    ) -> Self {
        let namespace = namespace.into();
        let namespace = if namespace.is_empty() {
            client.lock().unwrap().namespace()
        } else {
            namespace
        };
        let owner = format!(
            "event-source:{}",
            AX_MCP_EVENT_SOURCE_ID.fetch_add(1, Ordering::Relaxed)
        );
        Self {
            client,
            runtime,
            namespace,
            identity_scope: identity_scope.into(),
            trust: trust.into(),
            policy,
            subscriptions: Arc::new(Mutex::new(Vec::new())),
            errors: Arc::new(Mutex::new(Vec::new())),
            owner,
            listener_id: None,
            lifecycle_listener_id: None,
            next_id: Arc::new(Mutex::new(1)),
            resubscribe_requested: Arc::new(Mutex::new(false)),
        }
    }
    pub fn start(&mut self) -> AxResult<()> {
        self.client.lock().unwrap().init()?;
        let runtime = self.runtime.clone();
        let namespace = self.namespace.clone();
        let identity_scope = if self.identity_scope.is_empty() {
            "anonymous".into()
        } else {
            self.identity_scope.clone()
        };
        let trust = if self.trust.is_empty() {
            "untrusted".into()
        } else {
            self.trust.clone()
        };
        let next_id = self.next_id.clone();
        let client = self.client.clone();
        let policy = self.policy.clone();
        let subscriptions = self.subscriptions.clone();
        let errors = self.errors.clone();
        let owner = self.owner.clone();
        let id = self
            .client
            .lock()
            .unwrap()
            .add_notification_listener(move |message| {
                let Some(method) = message.get("method").and_then(Value::as_str) else {
                    return;
                };
                if method == "notifications/resources/list_changed" {
                    let _ = reconcile_mcp_subscriptions(
                        &client,
                        &policy,
                        &subscriptions,
                        &owner,
                        &errors,
                    );
                }
                let Ok(normalized) = AxEventRuntime::normalize_mcp(
                    &namespace,
                    method,
                    message.get("params").cloned().unwrap_or_else(|| json!({})),
                ) else {
                    return;
                };
                let correlation = normalized
                    .get("correlation")
                    .and_then(Value::as_object)
                    .map(|key| {
                        vec![AxEventCorrelationKey {
                            kind: key.get("kind").and_then(Value::as_str).unwrap_or("").into(),
                            value: key
                                .get("value")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .into(),
                        }]
                    })
                    .unwrap_or_default();
                let data = normalized.get("data").cloned().unwrap_or_else(|| json!({}));
                let subject = data
                    .get("uri")
                    .and_then(Value::as_str)
                    .or_else(|| {
                        data.get("task")
                            .and_then(|task| task.get("taskId"))
                            .and_then(Value::as_str)
                    })
                    .map(str::to_string);
                let mut sequence = next_id.lock().unwrap();
                let event = AxEventEnvelope {
                    specversion: "1.0".into(),
                    id: format!("mcp:{namespace}:{}", *sequence),
                    source: normalized
                        .get("source")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .into(),
                    r#type: normalized
                        .get("type")
                        .and_then(Value::as_str)
                        .unwrap_or("mcp.notification")
                        .into(),
                    subject,
                    data,
                    extensions: Map::new(),
                    correlation,
                };
                *sequence += 1;
                let _ = runtime
                    .lock()
                    .unwrap()
                    .publish(event, &identity_scope, &trust);
            });
        self.listener_id = Some(id);
        let resubscribe_requested = self.resubscribe_requested.clone();
        self.lifecycle_listener_id = Some(self.client.lock().unwrap().add_lifecycle_listener(
            move |state| {
                if state == "reconnected" {
                    *resubscribe_requested.lock().unwrap() = true
                }
            },
        ));
        reconcile_mcp_subscriptions(
            &self.client,
            &self.policy,
            &self.subscriptions,
            &self.owner,
            &self.errors,
        )?;
        let mut client = self.client.lock().unwrap();
        if client.era.as_deref() == Some("modern") && client.active_subscription_id.is_none() {
            client.start_listening()?
        }
        Ok(())
    }
    pub fn reconnect(&mut self) -> AxResult<()> {
        self.client
            .lock()
            .unwrap()
            .restore_resource_subscriptions()?;
        reconcile_mcp_subscriptions(
            &self.client,
            &self.policy,
            &self.subscriptions,
            &self.owner,
            &self.errors,
        )
    }
    pub fn poll(&mut self) -> usize {
        let (messages, states, notification_listeners, lifecycle_listeners) = {
            let mut client = self.client.lock().unwrap();
            let raw_messages = {
                let mut queue = client.inbound_messages.lock().unwrap();
                std::mem::take(&mut *queue)
            };
            let mut messages = Vec::new();
            for message in raw_messages {
                let message = if client.era.as_deref() == Some("modern") {
                    let filtered = core_mcp(
                        &crate::mcp_notification_subscription_filter,
                        &[message, json!(client.active_subscription_id)],
                    )
                    .unwrap_or_else(|_| json!({"deliver":false}));
                    if !filtered
                        .get("deliver")
                        .and_then(Value::as_bool)
                        .unwrap_or(false)
                    {
                        continue;
                    }
                    if filtered
                        .get("acknowledged")
                        .and_then(Value::as_bool)
                        .unwrap_or(false)
                    {
                        client.subscription_ready = true;
                    }
                    filtered.get("message").cloned().unwrap_or(Value::Null)
                } else {
                    message
                };
                client.apply_cache_notification(&message);
                messages.push(message);
            }
            if messages.iter().any(|message| {
                matches!(
                    message.get("method").and_then(Value::as_str),
                    Some("notifications/tools/list_changed")
                        | Some("notifications/prompts/list_changed")
                        | Some("notifications/resources/list_changed")
                )
            }) {
                let _ = client.refresh();
            }
            let states = {
                let mut queue = client.inbound_lifecycle.lock().unwrap();
                std::mem::take(&mut *queue)
            };
            if client.era.as_deref() == Some("modern")
                && states.iter().any(|state| state == "disconnected")
            {
                let _ = client.restart_modern_listener();
            } else if states.iter().any(|state| state == "reconnected") {
                let _ = client.restore_resource_subscriptions();
            }
            let notification_listeners = client
                .notification_listeners
                .lock()
                .unwrap()
                .values()
                .cloned()
                .collect::<Vec<_>>();
            let lifecycle_listeners = client
                .lifecycle_listeners
                .lock()
                .unwrap()
                .values()
                .cloned()
                .collect::<Vec<_>>();
            (
                messages,
                states,
                notification_listeners,
                lifecycle_listeners,
            )
        };
        let count = messages.len() + states.len();
        for state in states {
            for listener in &lifecycle_listeners {
                listener(state.clone())
            }
        }
        for message in messages {
            for listener in &notification_listeners {
                listener(message.clone())
            }
        }
        let should_resubscribe = {
            let mut requested = self.resubscribe_requested.lock().unwrap();
            let value = *requested;
            *requested = false;
            value
        };
        if should_resubscribe {
            let _ = reconcile_mcp_subscriptions(
                &self.client,
                &self.policy,
                &self.subscriptions,
                &self.owner,
                &self.errors,
            );
        }
        count
    }
    pub fn errors(&self) -> Vec<String> {
        self.errors.lock().unwrap().clone()
    }
    pub fn close(&mut self) -> AxResult<()> {
        for uri in self.subscriptions.lock().unwrap().clone() {
            let _ = self
                .client
                .lock()
                .unwrap()
                .release_resource_subscription(&uri, &self.owner);
        }
        self.subscriptions.lock().unwrap().clear();
        if let Some(id) = self.listener_id.take() {
            self.client.lock().unwrap().remove_notification_listener(id)
        }
        if let Some(id) = self.lifecycle_listener_id.take() {
            self.client.lock().unwrap().remove_lifecycle_listener(id)
        }
        Ok(())
    }
}

#[derive(Clone, Default)]
pub struct AxExecutionContext {
    pub mcp: Vec<Arc<Mutex<AxMCPClient>>>,
    pub ucp: Vec<AxUCPClient>,
    initialized: Arc<Mutex<Vec<usize>>>,
}

thread_local! { static MCP_RUN_CONTEXT: std::cell::RefCell<Option<AxExecutionContext>> = const { std::cell::RefCell::new(None) }; }
pub(crate) struct MCPRunScope(Option<AxExecutionContext>);
impl MCPRunScope {
    pub(crate) fn current() -> Option<AxExecutionContext> {
        MCP_RUN_CONTEXT.with(|context| context.borrow().clone())
    }
    pub(crate) fn enter(context: Option<AxExecutionContext>) -> Self {
        Self(MCP_RUN_CONTEXT.with(|active| active.replace(context)))
    }
}
impl Drop for MCPRunScope {
    fn drop(&mut self) {
        MCP_RUN_CONTEXT.with(|active| {
            active.replace(self.0.take());
        });
    }
}

impl AxExecutionContext {
    pub fn new(mcp: Vec<Arc<Mutex<AxMCPClient>>>, ucp: Vec<AxUCPClient>) -> AxResult<Self> {
        let out = Self {
            mcp,
            ucp,
            initialized: Arc::new(Mutex::new(Vec::new())),
        };
        let names = out.namespaces();
        let mut unique = names.clone();
        unique.sort();
        unique.dedup();
        if unique.len() != names.len() {
            return Err(AxError::new("mcp", "MCP/UCP namespace collision"));
        }
        Ok(out)
    }
    pub fn initialize(&self) -> AxResult<()> {
        let mut initialized = self.initialized.lock().unwrap();
        for client in &self.mcp {
            let identity = Arc::as_ptr(client) as usize;
            if !initialized.contains(&identity) {
                client.lock().unwrap().init()?;
                initialized.push(identity)
            }
        }
        Ok(())
    }
    pub fn native_tools(&self) -> AxResult<Vec<Tool>> {
        self.initialize()?;
        let mut out = Vec::new();
        for client in &self.mcp {
            out.extend(client.lock().unwrap().native_tools())
        }
        for client in &self.ucp {
            out.extend(client.native_tools())
        }
        let mut names = out.iter().map(|tool| tool.name.clone()).collect::<Vec<_>>();
        let count = names.len();
        names.sort();
        names.dedup();
        if names.len() != count {
            return Err(AxError::new("mcp", "MCP/UCP tool collision"));
        }
        Ok(out)
    }
    pub fn runtime_modules(&self) -> Value {
        Value::Array(self.mcp.iter().map(|client|{let locked=client.lock().unwrap();json!({"name":format!("mcp.{}.tools",locked.namespace()),"functions":locked.native_tools().iter().map(|tool|tool.name.clone()).collect::<Vec<_>>()})}).chain(self.ucp.iter().map(|client|json!({"name":format!("ucp.{}",client.namespace()),"functions":client.runtime_tools().iter().map(|tool|tool.name.clone()).collect::<Vec<_>>() }))).collect())
    }
    pub fn namespaces(&self) -> Vec<String> {
        self.mcp
            .iter()
            .map(|client| client.lock().unwrap().namespace())
            .chain(self.ucp.iter().map(AxUCPClient::namespace))
            .collect()
    }
    pub fn try_derive(&self, inheritance: &Value) -> AxResult<Self> {
        let mcp_names = self
            .mcp
            .iter()
            .map(|client| client.lock().unwrap().namespace())
            .collect::<Vec<_>>();
        let ucp_names = self
            .ucp
            .iter()
            .map(AxUCPClient::namespace)
            .collect::<Vec<_>>();
        let plan = core_mcp(
            &crate::_mcp_inheritance_plan,
            &[json!(mcp_names), json!(ucp_names), inheritance.clone()],
        )?;
        let mut mcp = Vec::new();
        let mut ucp = Vec::new();
        for name in plan["mcp"].as_array().unwrap() {
            let index = mcp_names
                .iter()
                .position(|candidate| Some(candidate.as_str()) == name.as_str())
                .unwrap();
            mcp.push(self.mcp[index].clone());
        }
        for name in plan["ucp"].as_array().unwrap() {
            let index = ucp_names
                .iter()
                .position(|candidate| Some(candidate.as_str()) == name.as_str())
                .unwrap();
            ucp.push(self.ucp[index].clone());
        }
        Ok(Self {
            mcp,
            ucp,
            initialized: self.initialized.clone(),
        })
    }
    pub fn derive(&self, inheritance: &Value) -> Self {
        self.try_derive(inheritance)
            .expect("Invalid MCP inheritance")
    }

    pub fn continuation_state(&self) -> AxMCPContinuationState {
        let namespaces = self.namespaces();
        let digest = ax_mcp_sha256(namespaces.join("\n").as_bytes());
        AxMCPContinuationState {
            namespaces,
            tasks: vec![],
            subscriptions: vec![],
            catalog_fingerprint: digest.iter().map(|b| format!("{b:02x}")).collect(),
        }
    }
}

fn ax_mcp_era_cache() -> &'static Mutex<HashMap<String, String>> {
    static CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}
fn core_mcp(
    function: &dyn Fn(&[crate::CoreValue]) -> AxResult<crate::CoreValue>,
    values: &[Value],
) -> AxResult<Value> {
    let args = values
        .iter()
        .map(crate::core_value_from_json)
        .collect::<Vec<_>>();
    function(&args).map(|value| crate::core_value_to_json(&value))
}
fn mcp_now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
fn ax_mcp_oauth_token_value(token: Option<&AxMCPTokenSet>) -> Value {
    let Some(token) = token else {
        return Value::Null;
    };
    json!({"accessToken":token.access_token,"refreshToken":token.refresh_token,"expiresAt":token.expires_at,"issuer":token.issuer,"tokenType":token.token_type,"scope":token.scope})
}
fn ax_mcp_oauth_token_set(value: &Value) -> AxMCPTokenSet {
    AxMCPTokenSet {
        access_token: value
            .get("accessToken")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        refresh_token: value
            .get("refreshToken")
            .and_then(Value::as_str)
            .map(str::to_string),
        expires_at: value.get("expiresAt").and_then(Value::as_i64),
        issuer: value
            .get("issuer")
            .and_then(Value::as_str)
            .map(str::to_string),
        token_type: value
            .get("tokenType")
            .and_then(Value::as_str)
            .map(str::to_string),
        scope: value
            .get("scope")
            .and_then(Value::as_str)
            .map(str::to_string),
    }
}

fn mcp_transport_request(
    transport: &Arc<Mutex<Box<dyn AxMCPTransport>>>,
    next_id: &Arc<Mutex<u64>>,
    method: &str,
    params: Value,
) -> AxResult<Value> {
    let mut next = next_id.lock().unwrap();
    let id = next.to_string();
    *next += 1;
    drop(next);
    let response = transport
        .lock()
        .unwrap()
        .send(json!({"jsonrpc":"2.0", "id": id, "method": method, "params": params}))?;
    if let Some(error) = response.get("error") {
        return Err(AxError::new(
            "mcp",
            error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("MCP JSON-RPC error"),
        ));
    }
    Ok(response.get("result").cloned().unwrap_or_else(|| json!({})))
}

fn ax_mcp_handle_server_request(
    options: &Value,
    elicitation: Option<&AxMCPElicitationHandler>,
    server_info: &Arc<Mutex<Value>>,
    request: Value,
) -> Value {
    let plan = match core_mcp(
        &crate::mcp_server_request_plan,
        &[
            request,
            options.get("roots").cloned().unwrap_or(Value::Null),
            json!(elicitation.is_some()),
        ],
    ) {
        Ok(value) => value,
        Err(error) => {
            return json!({"jsonrpc":"2.0","id":Value::Null,"error":{"code":-32603,"message":error.to_string()}})
        }
    };
    if plan.get("action").and_then(Value::as_str) == Some("respond") {
        return plan.get("response").cloned().unwrap_or_else(|| json!({}));
    }
    let id = plan.get("id").cloned().unwrap_or(Value::Null);
    let namespace = options
        .get("namespace")
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| {
            server_info
                .lock()
                .ok()
                .and_then(|info| info.get("name").and_then(Value::as_str).map(str::to_string))
        })
        .unwrap_or_else(|| "mcp".into());
    match elicitation {
        Some(handler) => match handler(
            plan.get("params").cloned().unwrap_or_else(|| json!({})),
            json!({"client":"AxMCPClient","namespace":namespace}),
        ) {
            Ok(result) => json!({"jsonrpc":"2.0","id":id,"result":result}),
            Err(error) => {
                json!({"jsonrpc":"2.0","id":id,"error":{"code":-32603,"message":error.to_string()}})
            }
        },
        None => {
            json!({"jsonrpc":"2.0","id":id,"error":{"code":-32603,"message":"MCP elicitation handler unavailable"}})
        }
    }
}

pub struct AxMCPStreamableHTTPTransport {
    endpoint: String,
    options: Value,
    headers: Map<String, Value>,
    session_id: Option<String>,
    protocol_version: Option<String>,
    era: Option<String>,
    era_cache_key: String,
    pub oauth: Option<AxMCPOAuthOptions>,
    client: reqwest::blocking::Client,
    message_handler: Option<Arc<dyn Fn(Value) + Send + Sync>>,
    request_handler: Option<AxMCPRequestHandler>,
    lifecycle_handler: Option<Arc<dyn Fn(String) + Send + Sync>>,
    listen_stop: Arc<AtomicBool>,
    listen_thread: Option<JoinHandle<()>>,
}

impl AxMCPStreamableHTTPTransport {
    pub fn new(endpoint: impl Into<String>, options: Value) -> AxResult<Self> {
        let endpoint = ax_mcp_validate_endpoint(
            &endpoint.into(),
            options.get("ssrfProtection").unwrap_or(&Value::Null),
        )?;
        let parsed = reqwest::Url::parse(&endpoint)
            .map_err(|error| AxError::new("mcp", error.to_string()))?;
        let era_cache_key = format!(
            "{}://{}",
            parsed.scheme(),
            parsed.host_str().unwrap_or_default()
        ) + &parsed
            .port()
            .map(|port| format!(":{port}"))
            .unwrap_or_default();
        Ok(Self {
            endpoint,
            headers: options
                .get("headers")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default(),
            options,
            session_id: None,
            protocol_version: None,
            era: None,
            era_cache_key,
            oauth: None,
            client: reqwest::blocking::Client::builder()
                .timeout(Duration::from_secs(30))
                .build()?,
            message_handler: None,
            request_handler: None,
            lifecycle_handler: None,
            listen_stop: Arc::new(AtomicBool::new(true)),
            listen_thread: None,
        })
    }

    pub fn set_session_id(&mut self, value: impl Into<String>) {
        self.session_id = Some(value.into());
    }
    pub fn build_headers(
        &self,
        base: Map<String, Value>,
        include_protocol: bool,
    ) -> Map<String, Value> {
        self.build_request_headers(base, include_protocol, "", &Value::Null, &Map::new())
    }
    pub fn build_request_headers(
        &self,
        base: Map<String, Value>,
        include_protocol: bool,
        method: &str,
        params: &Value,
        extra: &Map<String, Value>,
    ) -> Map<String, Value> {
        let mut out = self.headers.clone();
        for (key, value) in base {
            out.insert(key, value);
        }
        for (key, value) in extra {
            let encoded = if self.era.as_deref() == Some("modern")
                && key.to_ascii_lowercase().starts_with("mcp-param-")
            {
                value
                    .as_str()
                    .map(ax_mcp_encode_header_value)
                    .map(Value::String)
                    .unwrap_or_else(|| value.clone())
            } else {
                value.clone()
            };
            out.insert(key.clone(), encoded);
        }
        if self.era.as_deref() != Some("modern") {
            if let Some(session) = &self.session_id {
                out.insert("MCP-Session-Id".to_string(), json!(session));
            }
        }
        if self.era.as_deref() == Some("modern") || include_protocol {
            if let Some(version) = &self.protocol_version {
                out.insert("MCP-Protocol-Version".to_string(), json!(version));
            }
        }
        if self.era.as_deref() == Some("modern") && !method.is_empty() {
            out.insert("Mcp-Method".into(), json!(method));
            let name = crate::core_value_to_json(
                &crate::mcp_request_name(&[
                    crate::CoreValue::from(method),
                    crate::core_value_from_json(params),
                ])
                .unwrap_or(crate::CoreValue::Null),
            );
            if let Some(name) = name.as_str().filter(|name| !name.is_empty()) {
                out.insert("Mcp-Name".into(), json!(ax_mcp_encode_header_value(name)));
            }
        }
        out
    }

    fn oauth_get_json(&self, endpoint: &str, oauth: &AxMCPOAuthOptions) -> AxResult<Value> {
        let checked = ax_mcp_validate_endpoint(endpoint, &oauth.ssrf_protection)?;
        let response = self
            .client
            .get(checked)
            .header("Accept", "application/json")
            .send()?;
        if !response.status().is_success() {
            return Err(AxError::new(
                "mcp",
                format!("OAuth discovery HTTP error {}", response.status().as_u16()),
            ));
        }
        Ok(response.json()?)
    }
    fn oauth_post_token(
        &self,
        endpoint: &str,
        body: &Value,
        oauth: &AxMCPOAuthOptions,
    ) -> AxResult<Value> {
        let checked = ax_mcp_validate_endpoint(endpoint, &oauth.ssrf_protection)?;
        let form = body
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(key, _)| key.as_str() != "__order")
            .map(|(key, value)| {
                (
                    key.clone(),
                    value
                        .as_str()
                        .map(str::to_string)
                        .unwrap_or_else(|| value.to_string()),
                )
            })
            .collect::<HashMap<_, _>>();
        let response = self
            .client
            .post(checked)
            .header("Accept", "application/json")
            .form(&form)
            .send()?;
        if !response.status().is_success() {
            let status = response.status().as_u16();
            let detail = response.text().unwrap_or_default();
            return Err(AxError::new(
                "mcp",
                format!("OAuth token HTTP error {status}: {detail}"),
            ));
        }
        Ok(response.json()?)
    }
    pub fn apply_oauth(&mut self) -> AxResult<bool> {
        self.apply_oauth_with_challenge("")
    }
    fn apply_oauth_with_challenge(&mut self, www_authenticate: &str) -> AxResult<bool> {
        let Some(oauth) = self.oauth.clone() else {
            return Ok(false);
        };
        let stored = if let Some(store) = &oauth.token_store {
            store.lock().unwrap().get_token(&self.endpoint)?
        } else {
            None
        };
        let grant_type = oauth
            .grant_type
            .clone()
            .unwrap_or_else(|| "authorization_code".into());
        let plan = core_mcp(
            &crate::mcp_oauth_plan_ensure_token,
            &[
                ax_mcp_oauth_token_value(stored.as_ref()),
                json!(mcp_now_ms()),
                json!(false),
                json!(grant_type),
                json!(oauth.on_auth_code.is_some()),
            ],
        )?;
        if plan.get("ok").and_then(Value::as_bool) != Some(true) {
            return Err(AxError::new(
                "mcp",
                plan.get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("OAuth token planning failed"),
            ));
        }
        let mut action = plan
            .get("action")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        if action == "cached" {
            let token = ax_mcp_oauth_token_set(plan.get("token").unwrap_or(&Value::Null));
            self.headers.insert(
                "Authorization".into(),
                json!(format!("Bearer {}", token.access_token)),
            );
            return Ok(true);
        }
        let parsed_challenge = core_mcp(
            &crate::mcp_oauth_parse_www_authenticate,
            &[json!(www_authenticate)],
        )?;
        let mut resource = oauth.resource.clone().unwrap_or_default();
        let mut as_metadata = oauth.authorization_server_metadata.clone();
        let mut issuer = as_metadata
            .as_ref()
            .and_then(|value| value.get("issuer"))
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        if as_metadata.is_none() {
            let discovery = core_mcp(
                &crate::mcp_oauth_discovery_endpoints,
                &[
                    json!(self.endpoint),
                    json!(""),
                    parsed_challenge
                        .get("resourceMetadata")
                        .cloned()
                        .unwrap_or_else(|| json!("")),
                ],
            )?;
            let mut resource_metadata = None;
            let mut last_error = None;
            for endpoint in discovery
                .get("resourceMetadataEndpoints")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                match self.oauth_get_json(endpoint.as_str().unwrap_or_default(), &oauth) {
                    Ok(value) => {
                        resource_metadata = Some(value);
                        break;
                    }
                    Err(error) => last_error = Some(error),
                }
            }
            let Some(resource_metadata) = resource_metadata else {
                return Err(last_error.unwrap_or_else(|| {
                    AxError::new("mcp", "Failed to resolve protected resource metadata")
                }));
            };
            let coverage = core_mcp(
                &crate::mcp_oauth_validate_resource_coverage,
                &[json!(self.endpoint), resource_metadata],
            )?;
            if coverage.get("ok").and_then(Value::as_bool) != Some(true) {
                return Err(AxError::new(
                    "mcp",
                    coverage
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("OAuth resource coverage validation failed"),
                ));
            }
            if resource.is_empty() {
                resource = coverage
                    .get("resource")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string()
            }
            issuer = coverage
                .get("issuers")
                .and_then(Value::as_array)
                .and_then(|values| values.first())
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let discovery = core_mcp(
                &crate::mcp_oauth_discovery_endpoints,
                &[json!(self.endpoint), json!(issuer), json!("")],
            )?;
            last_error = None;
            let client_auth = if oauth
                .client_secret
                .as_deref()
                .unwrap_or_default()
                .is_empty()
            {
                "none"
            } else {
                "client_secret_post"
            };
            for endpoint in discovery
                .get("authorizationServerMetadataEndpoints")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                match self.oauth_get_json(endpoint.as_str().unwrap_or_default(), &oauth) {
                    Ok(candidate) => {
                        let validation = core_mcp(
                            &crate::mcp_oauth_validate_as_metadata,
                            &[
                                candidate.clone(),
                                json!(issuer),
                                json!(grant_type != "client_credentials"),
                                json!(client_auth),
                            ],
                        )?;
                        if validation.get("ok").and_then(Value::as_bool) == Some(true) {
                            as_metadata = Some(candidate);
                            break;
                        }
                        last_error = Some(AxError::new(
                            "mcp",
                            validation
                                .get("message")
                                .and_then(Value::as_str)
                                .unwrap_or("OAuth AS metadata validation failed"),
                        ))
                    }
                    Err(error) => last_error = Some(error),
                }
            }
            if as_metadata.is_none() {
                return Err(last_error.unwrap_or_else(|| {
                    AxError::new("mcp", "Failed to discover authorization server metadata")
                }));
            }
        }
        let as_metadata = as_metadata.unwrap_or_else(|| json!({}));
        if resource.is_empty() {
            resource = self.endpoint.clone()
        }
        if issuer.is_empty() {
            issuer = as_metadata
                .get("issuer")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string()
        }
        let client_auth = if oauth
            .client_secret
            .as_deref()
            .unwrap_or_default()
            .is_empty()
        {
            "none"
        } else {
            "client_secret_post"
        };
        let metadata_validation = core_mcp(
            &crate::mcp_oauth_validate_as_metadata,
            &[
                as_metadata.clone(),
                json!(issuer),
                json!(grant_type != "client_credentials"),
                json!(client_auth),
            ],
        )?;
        if metadata_validation.get("ok").and_then(Value::as_bool) != Some(true) {
            return Err(AxError::new(
                "mcp",
                metadata_validation
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("OAuth AS metadata validation failed"),
            ));
        }
        if let Some(configured) = self.oauth.as_mut() {
            configured.authorization_server_metadata = Some(as_metadata.clone());
            configured.resource = Some(resource.clone());
        }
        let mut scopes = parsed_challenge
            .get("scopes")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if scopes.is_empty() {
            scopes = oauth.scopes.iter().map(|scope| json!(scope)).collect()
        }
        if scopes.is_empty() {
            scopes = as_metadata
                .get("scopes_supported")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
        }
        let client_id = oauth
            .client_id
            .clone()
            .unwrap_or_else(|| "ax-mcp-client".into());
        let client_secret = oauth.client_secret.clone().unwrap_or_default();
        let redirect_uri = oauth
            .redirect_uri
            .clone()
            .unwrap_or_else(|| "http://localhost:8787/callback".into());
        let exchange = |selected_grant: &str,
                        code: &str,
                        verifier: &str,
                        refresh_token: &str|
         -> AxResult<AxMCPTokenSet> {
            let grant = core_mcp(
                &crate::mcp_oauth_grant_body,
                &[
                    json!(selected_grant),
                    json!(client_id),
                    json!(client_secret),
                    json!(client_auth),
                    json!(resource),
                    Value::Array(scopes.clone()),
                    json!(code),
                    json!(redirect_uri),
                    json!(verifier),
                    json!(refresh_token),
                ],
            )?;
            if grant.get("ok").and_then(Value::as_bool) != Some(true) {
                return Err(AxError::new(
                    "mcp",
                    grant
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("OAuth grant planning failed"),
                ));
            }
            let raw = self.oauth_post_token(
                as_metadata
                    .get("token_endpoint")
                    .and_then(Value::as_str)
                    .unwrap_or_default(),
                grant.get("body").unwrap_or(&Value::Null),
                &oauth,
            )?;
            let parsed = core_mcp(
                &crate::mcp_oauth_parse_token_response,
                &[
                    raw,
                    json!(mcp_now_ms()),
                    json!(refresh_token),
                    json!(issuer),
                ],
            )?;
            if parsed.get("ok").and_then(Value::as_bool) != Some(true) {
                return Err(AxError::new(
                    "mcp",
                    parsed
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("OAuth token response validation failed"),
                ));
            }
            Ok(ax_mcp_oauth_token_set(
                parsed.get("token").unwrap_or(&Value::Null),
            ))
        };
        let mut token = None;
        if action == "refresh" {
            match exchange(
                "refresh_token",
                "",
                "",
                plan.get("refreshToken")
                    .and_then(Value::as_str)
                    .unwrap_or_default(),
            ) {
                Ok(value) => token = Some(value),
                Err(_) => {
                    if let Some(store) = &oauth.token_store {
                        let _ = store.lock().unwrap().clear_token(&self.endpoint);
                    }
                    action = if grant_type == "client_credentials" {
                        "client_credentials".into()
                    } else {
                        "authorize".into()
                    }
                }
            }
        }
        if action == "client_credentials" {
            token = Some(exchange("client_credentials", "", "", "")?)
        } else if action == "authorize" {
            let Some(callback) = &oauth.on_auth_code else {
                return Err(AxError::new(
                    "mcp",
                    "Authorization required. Provide oauth.onAuthCode to complete the flow",
                ));
            };
            let verifier = ax_mcp_pkce_verifier();
            let challenge = ax_mcp_pkce_challenge(&verifier);
            let state = ax_mcp_pkce_verifier();
            let params = core_mcp(
                &crate::mcp_oauth_authorization_request_params,
                &[
                    json!(client_id),
                    json!(redirect_uri),
                    Value::Array(scopes.clone()),
                    json!(resource),
                    json!(state),
                    json!(challenge),
                ],
            )?;
            let checked = ax_mcp_validate_endpoint(
                as_metadata
                    .get("authorization_endpoint")
                    .and_then(Value::as_str)
                    .unwrap_or_default(),
                &oauth.ssrf_protection,
            )?;
            let mut auth_url = reqwest::Url::parse(&checked)
                .map_err(|error| AxError::new("mcp", error.to_string()))?;
            for (key, value) in params
                .as_object()
                .into_iter()
                .flatten()
                .filter(|(key, _)| key.as_str() != "__order")
            {
                auth_url
                    .query_pairs_mut()
                    .append_pair(key, value.as_str().unwrap_or_default());
            }
            let auth = callback(auth_url.to_string())?;
            let Some(code) = auth.get("code").and_then(Value::as_str) else {
                return Ok(false);
            };
            let mut response = auth.clone();
            response.insert("expectedState".into(), json!(state));
            let validation = core_mcp(
                &crate::mcp_oauth_validate_issuer,
                &[
                    Value::Object(response),
                    json!(issuer),
                    json!(
                        oauth.require_iss
                            || metadata_validation
                                .get("requireIss")
                                .and_then(Value::as_bool)
                                .unwrap_or(false)
                    ),
                ],
            )?;
            if validation.get("ok").and_then(Value::as_bool) != Some(true) {
                return Err(AxError::new(
                    "mcp",
                    validation
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("OAuth authorization response validation failed"),
                ));
            }
            token = Some(exchange("authorization_code", code, &verifier, "")?)
        }
        let token = token.ok_or_else(|| AxError::new("mcp", "OAuth flow produced no token"))?;
        if let Some(store) = &oauth.token_store {
            store
                .lock()
                .unwrap()
                .set_token(&self.endpoint, token.clone())?
        }
        self.headers.insert(
            "Authorization".into(),
            json!(format!("Bearer {}", token.access_token)),
        );
        Ok(true)
    }

    pub fn terminate_session(&mut self) {
        if self.era.as_deref() != Some("modern") {
            self.session_id = None;
        }
    }
}

impl AxMCPTransport for AxMCPStreamableHTTPTransport {
    fn send(&mut self, message: Value) -> AxResult<Value> {
        self.send_with_headers(message, Map::new())
    }
    fn send_with_headers(
        &mut self,
        message: Value,
        extra_headers: Map<String, Value>,
    ) -> AxResult<Value> {
        self.send_with_context(message, extra_headers, &AxToolContext::default())
    }
    fn send_with_context(
        &mut self,
        message: Value,
        extra_headers: Map<String, Value>,
        context: &AxToolContext,
    ) -> AxResult<Value> {
        mcp_check_cancelled(context)?;
        // The public call stays synchronous. Dropping the request future on cancellation
        // closes the in-flight transport instead of leaving a detached blocking request.
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()?;
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .build()?;
        let mut request = client
            .post(&self.endpoint)
            .header("Accept", "application/json, text/event-stream")
            .js_json(&message);
        let method = message
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or_default();
        for (key, value) in self.build_request_headers(
            Map::new(),
            method != "initialize",
            method,
            message.get("params").unwrap_or(&Value::Null),
            &extra_headers,
        ) {
            if let Some(text) = value.as_str() {
                request = request.header(key, text);
            }
        }
        let (status, headers, body) = runtime.block_on(async {
            let mut pending = Box::pin(async {
                let response = request.send().await?;
                let status = response.status();
                let headers = response.headers().clone();
                let body = response.text().await?;
                Ok::<_, AxError>((status, headers, body))
            });
            loop {
                mcp_check_cancelled(context)?;
                if let Ok(result) =
                    tokio::time::timeout(Duration::from_millis(10), &mut pending).await
                {
                    mcp_check_cancelled(context)?;
                    return result;
                }
            }
        })?;
        if status.as_u16() == 401 {
            let challenge = headers
                .get("www-authenticate")
                .and_then(|value| value.to_str().ok())
                .unwrap_or_default()
                .to_string();
            if self.apply_oauth_with_challenge(&challenge)? {
                return self.send_with_context(message, extra_headers, context);
            }
        }
        if !status.is_success() {
            return Err(AxError::new(
                "mcp",
                format!("HTTP error {}", status.as_u16()),
            ));
        }
        if self.era.as_deref() != Some("modern") {
            if let Some(session) = headers
                .get("mcp-session-id")
                .and_then(|value| value.to_str().ok())
            {
                self.session_id = Some(session.to_string());
            }
        }
        let content_type = headers
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();
        let request_id = message.get("id").cloned().unwrap_or(Value::Null);
        if body.trim().is_empty() {
            return Ok(json!({"jsonrpc": "2.0", "id": request_id, "result": {}}));
        }
        if content_type.contains("text/event-stream") {
            let mut fallback = None;
            let mut matched = None;
            for inbound in crate::parse_sse_events(&body)? {
                if inbound.get("id") == Some(&request_id) {
                    matched = Some(inbound);
                    continue;
                }
                if inbound.get("id").is_some() && inbound.get("method").is_some() {
                    if let Some(handler) = self.request_handler.clone() {
                        let response = handler(inbound.clone());
                        self.send_response(response)?;
                    }
                } else if let Some(handler) = self.message_handler.clone() {
                    handler(inbound.clone())
                }
                fallback = Some(inbound);
            }
            return Ok(matched
                .or(fallback)
                .unwrap_or_else(|| json!({"jsonrpc":"2.0","id":request_id,"result":{}})));
        }
        Ok(serde_json::from_str(&body)?)
    }

    fn send_notification(&mut self, message: Value) -> AxResult<()> {
        self.send(message).map(|_| ())
    }
    fn set_protocol_version(&mut self, protocol_version: &str) {
        self.protocol_version = Some(protocol_version.to_string());
    }
    fn set_era(&mut self, era: &str) {
        self.era = Some(era.into());
        if era == "modern" {
            self.session_id = None;
            self.protocol_version = Some("2026-07-28".into())
        } else if self.protocol_version.as_deref() == Some("2026-07-28") {
            self.protocol_version = None
        }
    }
    fn era_cache_key(&self) -> Option<String> {
        Some(self.era_cache_key.clone())
    }
    fn set_message_handler(&mut self, handler: Arc<dyn Fn(Value) + Send + Sync>) {
        self.message_handler = Some(handler)
    }
    fn set_request_handler(&mut self, handler: AxMCPRequestHandler) {
        self.request_handler = Some(handler)
    }
    fn set_lifecycle_handler(&mut self, handler: Arc<dyn Fn(String) + Send + Sync>) {
        self.lifecycle_handler = Some(handler)
    }
    fn start_listening(&mut self) -> AxResult<()> {
        if self.era.as_deref() == Some("modern") {
            return Err(AxError::new(
                "mcp",
                "Modern MCP uses subscriptions/listen via openRequestStream, not HTTP GET",
            ));
        }
        if self
            .listen_thread
            .as_ref()
            .is_some_and(|thread| !thread.is_finished())
        {
            return Ok(());
        }
        let stop = Arc::new(AtomicBool::new(false));
        self.listen_stop = stop.clone();
        let endpoint = self.endpoint.clone();
        let headers = self.build_headers(Map::new(), true);
        let handler = self.message_handler.clone();
        let request_handler = self.request_handler.clone();
        let lifecycle = self.lifecycle_handler.clone();
        let delay = self
            .options
            .get("reconnectDelayMs")
            .and_then(Value::as_u64)
            .unwrap_or(100);
        let timeout = self
            .options
            .get("listenTimeoutMs")
            .and_then(Value::as_u64)
            .unwrap_or(1000);
        self.listen_thread = Some(thread::spawn(move || {
            let client = match reqwest::blocking::Client::builder()
                .timeout(Duration::from_millis(timeout))
                .build()
            {
                Ok(value) => value,
                Err(_) => return,
            };
            let mut connected_once = false;
            let mut last_event_id = None::<String>;
            while !stop.load(Ordering::SeqCst) {
                let mut request = client.get(&endpoint).header("Accept", "text/event-stream");
                for (key, value) in &headers {
                    if let Some(text) = value.as_str() {
                        request = request.header(key, text)
                    }
                }
                if let Some(value) = &last_event_id {
                    request = request.header("Last-Event-ID", value)
                }
                match request.send() {
                    Ok(response) if response.status().is_success() => {
                        if connected_once {
                            if let Some(callback) = &lifecycle {
                                callback("reconnected".into())
                            }
                        }
                        connected_once = true;
                        let reader = BufReader::new(response);
                        let mut data = Vec::<String>::new();
                        let mut event_id = None::<String>;
                        for line in reader.lines() {
                            if stop.load(Ordering::SeqCst) {
                                break;
                            }
                            let Ok(line) = line else { break };
                            if line.is_empty() {
                                if let Some(value) = event_id.take() {
                                    last_event_id = Some(value)
                                }
                                if !data.is_empty() {
                                    if let Ok(message) =
                                        serde_json::from_str::<Value>(&data.join("\n"))
                                    {
                                        if message.get("id").is_some()
                                            && message.get("method").is_some()
                                        {
                                            if let Some(callback) = &request_handler {
                                                let response = callback(message);
                                                let mut post = client
                                                    .post(&endpoint)
                                                    .header("Content-Type", "application/json")
                                                    .js_json(&response);
                                                for (key, value) in &headers {
                                                    if let Some(text) = value.as_str() {
                                                        post = post.header(key, text)
                                                    }
                                                }
                                                let _ = post.send();
                                            }
                                        } else if let Some(callback) = &handler {
                                            callback(message)
                                        }
                                    }
                                    data.clear()
                                }
                            } else if let Some(value) = line.strip_prefix("id:") {
                                event_id = Some(value.trim().to_string())
                            } else if let Some(value) = line.strip_prefix("data:") {
                                data.push(value.trim_start().to_string())
                            }
                        }
                        if !stop.load(Ordering::SeqCst) {
                            if let Some(callback) = &lifecycle {
                                callback("disconnected".into())
                            }
                        }
                    }
                    _ => {}
                }
                if !stop.load(Ordering::SeqCst) {
                    thread::park_timeout(Duration::from_millis(delay))
                }
            }
        }));
        Ok(())
    }
    fn open_request_stream(&mut self, message: Value) -> AxResult<()> {
        if self.era.as_deref() != Some("modern") {
            return Err(AxError::new(
                "mcp",
                "Request streams are only available for modern MCP",
            ));
        }
        let _ = self.close_request_stream();
        let stop = Arc::new(AtomicBool::new(false));
        self.listen_stop = stop.clone();
        let endpoint = self.endpoint.clone();
        let client = self.client.clone();
        let method = message
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let headers = self.build_request_headers(
            Map::new(),
            true,
            &method,
            message.get("params").unwrap_or(&Value::Null),
            &Map::new(),
        );
        let handler = self.message_handler.clone();
        let request_handler = self.request_handler.clone();
        let lifecycle = self.lifecycle_handler.clone();
        self.listen_thread = Some(thread::spawn(move || {
            let mut request = client.post(&endpoint).js_json(&message);
            for (key, value) in &headers {
                if let Some(text) = value.as_str() {
                    request = request.header(key, text)
                }
            }
            if let Ok(response) = request.send() {
                if response.status().is_success() {
                    let reader = BufReader::new(response);
                    let mut data = Vec::<String>::new();
                    for line in reader.lines() {
                        if stop.load(Ordering::SeqCst) {
                            break;
                        }
                        let Ok(line) = line else { break };
                        if line.is_empty() {
                            if !data.is_empty() {
                                if let Ok(message) = serde_json::from_str::<Value>(&data.join("\n"))
                                {
                                    if message.get("id").is_some()
                                        && message.get("method").is_some()
                                    {
                                        if let Some(callback) = &request_handler {
                                            let response = callback(message);
                                            let mut post = client
                                                .post(&endpoint)
                                                .header("Content-Type", "application/json")
                                                .js_json(&response);
                                            for (key, value) in &headers {
                                                if let Some(text) = value.as_str() {
                                                    post = post.header(key, text)
                                                }
                                            }
                                            let _ = post.send();
                                        }
                                    } else if let Some(callback) = &handler {
                                        callback(message)
                                    }
                                }
                                data.clear()
                            }
                        } else if let Some(value) = line.strip_prefix("data:") {
                            data.push(value.trim_start().to_string())
                        }
                    }
                }
            }
            if !stop.load(Ordering::SeqCst) {
                if let Some(callback) = lifecycle {
                    callback("disconnected".into())
                }
            }
        }));
        Ok(())
    }
    fn close_request_stream(&mut self) -> AxResult<()> {
        self.listen_stop.store(true, Ordering::SeqCst);
        if let Some(thread) = self.listen_thread.take() {
            thread.thread().unpark();
        }
        Ok(())
    }
    fn close(&mut self) -> AxResult<()> {
        self.listen_stop.store(true, Ordering::SeqCst);
        if let Some(thread) = self.listen_thread.take() {
            thread.thread().unpark();
            if self.era.as_deref() != Some("modern") {
                let _ = thread.join();
            }
        }
        Ok(())
    }
}

fn ax_mcp_encode_header_value(value: &str) -> String {
    let plan = crate::core_value_to_json(
        &crate::mcp_header_value_plan(&[crate::CoreValue::from(value)])
            .unwrap_or(crate::CoreValue::Null),
    );
    if plan.get("mode").and_then(Value::as_str) == Some("plain") {
        value.into()
    } else {
        format!("=?base64?{}?=", crate::encode_base64(value.as_bytes()))
    }
}

// Return the JSON-RPC response whose id matches the request from the `data:`
// frames of an SSE answer. Interleaved server->client notifications on the POST
// stream are not dispatched (the HTTP transport keeps no inbound handler; the
// optional standalone GET stream would be required for that).
fn ax_mcp_select_sse_response(
    messages: Vec<Value>,
    request_id: &Value,
    handler: Option<&Arc<dyn Fn(Value) + Send + Sync>>,
) -> Value {
    let mut fallback: Option<Value> = None;
    let mut response: Option<Value> = None;
    for message in messages.into_iter() {
        if message.get("id") == Some(request_id) {
            response = Some(message);
        } else {
            if let Some(callback) = handler {
                callback(message.clone())
            }
            fallback = Some(message);
        }
    }
    response
        .or(fallback)
        .unwrap_or_else(|| json!({"jsonrpc": "2.0", "id": request_id, "result": {}}))
}

pub struct AxMCPStdioTransport {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<std::process::ChildStdout>,
    protocol_version: Option<String>,
    message_handler: Option<Arc<dyn Fn(Value) + Send + Sync>>,
    request_handler: Option<AxMCPRequestHandler>,
}

impl AxMCPStdioTransport {
    pub fn new(
        command: impl Into<String>,
        args: impl IntoIterator<Item = impl Into<String>>,
    ) -> AxResult<Self> {
        let mut child = Command::new(command.into())
            .args(args.into_iter().map(Into::into))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| AxError::new("mcp", "missing MCP stdio stdin"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| AxError::new("mcp", "missing MCP stdio stdout"))?;
        Ok(Self {
            child,
            stdin,
            stdout: BufReader::new(stdout),
            protocol_version: None,
            message_handler: None,
            request_handler: None,
        })
    }
}

impl Drop for AxMCPStdioTransport {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

impl AxMCPTransport for AxMCPStdioTransport {
    fn send(&mut self, message: Value) -> AxResult<Value> {
        self.stdin
            .write_all(ax_mcp_stdio_encode(&message)?.as_bytes())?;
        self.stdin.flush()?;
        loop {
            let mut line = String::new();
            self.stdout.read_line(&mut line)?;
            let parsed = ax_mcp_stdio_decode(&line)?;
            if parsed.get("id") == message.get("id") {
                return Ok(parsed);
            }
            if parsed.get("id").is_some() && parsed.get("method").is_some() {
                if let Some(handler) = &self.request_handler {
                    let response = handler(parsed);
                    self.send_response(response)?;
                }
            } else if let Some(handler) = &self.message_handler {
                handler(parsed)
            }
        }
    }

    fn send_notification(&mut self, message: Value) -> AxResult<()> {
        self.stdin
            .write_all(ax_mcp_stdio_encode(&message)?.as_bytes())?;
        self.stdin.flush()?;
        Ok(())
    }

    fn set_protocol_version(&mut self, protocol_version: &str) {
        self.protocol_version = Some(protocol_version.to_string());
    }
    fn set_message_handler(&mut self, handler: Arc<dyn Fn(Value) + Send + Sync>) {
        self.message_handler = Some(handler)
    }
    fn set_request_handler(&mut self, handler: AxMCPRequestHandler) {
        self.request_handler = Some(handler)
    }
}

pub struct AxMCPScriptedTransport {
    responses: Vec<Value>,
    pub requests: Vec<Value>,
    pub notifications: Vec<Value>,
    pub sent_responses: Vec<Value>,
    pub request_headers: Vec<Map<String, Value>>,
    pub request_streams: Vec<Value>,
    protocol_version: Option<String>,
    era: Option<String>,
    message_handler: Option<Arc<dyn Fn(Value) + Send + Sync>>,
    request_handler: Option<AxMCPRequestHandler>,
}

impl AxMCPScriptedTransport {
    pub fn new(responses: Vec<Value>) -> Self {
        Self {
            responses,
            requests: Vec::new(),
            notifications: Vec::new(),
            sent_responses: Vec::new(),
            request_headers: Vec::new(),
            request_streams: Vec::new(),
            protocol_version: None,
            era: None,
            message_handler: None,
            request_handler: None,
        }
    }
}

impl AxMCPTransport for AxMCPScriptedTransport {
    fn send(&mut self, message: Value) -> AxResult<Value> {
        self.requests.push(message.clone());
        let method = message
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let index = self.responses.iter().position(|item| {
            item.get("method").and_then(Value::as_str).unwrap_or(method) == method
        });
        let raw = index
            .map(|idx| self.responses.remove(idx))
            .unwrap_or_else(|| json!({"result": {}}));
        if raw.get("error").is_some() {
            Ok(
                json!({"jsonrpc":"2.0", "id": message.get("id").cloned().unwrap_or(Value::Null), "error": raw["error"]}),
            )
        } else {
            Ok(
                json!({"jsonrpc":"2.0", "id": message.get("id").cloned().unwrap_or(Value::Null), "result": raw.get("result").cloned().unwrap_or_else(|| json!({}))}),
            )
        }
    }

    fn send_with_headers(
        &mut self,
        message: Value,
        headers: Map<String, Value>,
    ) -> AxResult<Value> {
        self.request_headers.push(headers);
        self.send(message)
    }

    fn send_notification(&mut self, message: Value) -> AxResult<()> {
        self.notifications.push(message);
        Ok(())
    }
    fn send_response(&mut self, message: Value) -> AxResult<()> {
        self.sent_responses.push(message);
        Ok(())
    }
    fn set_protocol_version(&mut self, protocol_version: &str) {
        self.protocol_version = Some(protocol_version.to_string());
    }
    fn set_era(&mut self, era: &str) {
        self.era = Some(era.into())
    }
    fn set_message_handler(&mut self, handler: Arc<dyn Fn(Value) + Send + Sync>) {
        self.message_handler = Some(handler)
    }
    fn set_request_handler(&mut self, handler: AxMCPRequestHandler) {
        self.request_handler = Some(handler)
    }
    fn open_request_stream(&mut self, message: Value) -> AxResult<()> {
        if self.era.as_deref() != Some("modern") {
            return Err(AxError::new(
                "mcp",
                "Request streams are only available for modern MCP",
            ));
        }
        self.request_streams.push(message.clone());
        if let Some(handler) = &self.message_handler {
            handler(
                json!({"jsonrpc":"2.0","method":"notifications/subscriptions/acknowledged","params":{"notifications":message.get("params").and_then(|params|params.get("notifications")).cloned().unwrap_or_else(||json!({})),"_meta":{"io.modelcontextprotocol/subscriptionId":message.get("id").cloned().unwrap_or(Value::Null)}}}),
            )
        }
        Ok(())
    }
    fn sent_notifications(&self) -> Vec<Value> {
        self.notifications.clone()
    }
    fn sent_requests(&self) -> Vec<Value> {
        self.requests.clone()
    }
    fn sent_request_headers(&self) -> Vec<Map<String, Value>> {
        self.request_headers.clone()
    }
    fn sent_request_streams(&self) -> Vec<Value> {
        self.request_streams.clone()
    }
}

pub fn ax_mcp_stdio_encode(message: &Value) -> AxResult<String> {
    Ok(format!("{}\n", js_json_string(message)))
}
pub fn ax_mcp_stdio_decode(line: &str) -> AxResult<Value> {
    Ok(serde_json::from_str(line.trim())?)
}
pub fn ax_mcp_pkce_verifier() -> String {
    let mut bytes = [0_u8; 32];
    if File::open("/dev/urandom")
        .and_then(|mut file| file.read_exact(&mut bytes))
        .is_err()
    {
        let seed = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|value| value.as_nanos())
            .unwrap_or(0);
        for (index, byte) in bytes.iter_mut().enumerate() {
            *byte = ((seed >> ((index % 16) * 8)) as u8).wrapping_add(index as u8);
        }
    }
    ax_mcp_base64_url_no_pad(&bytes)
}
pub fn ax_mcp_pkce_challenge(verifier: &str) -> String {
    ax_mcp_base64_url_no_pad(&ax_mcp_sha256(verifier.as_bytes()))
}
pub fn ax_mcp_url_encode(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}
fn ax_mcp_base64_url_no_pad(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    let mut index = 0;
    while index + 3 <= bytes.len() {
        let chunk = ((bytes[index] as u32) << 16)
            | ((bytes[index + 1] as u32) << 8)
            | bytes[index + 2] as u32;
        out.push(ALPHABET[((chunk >> 18) & 0x3f) as usize] as char);
        out.push(ALPHABET[((chunk >> 12) & 0x3f) as usize] as char);
        out.push(ALPHABET[((chunk >> 6) & 0x3f) as usize] as char);
        out.push(ALPHABET[(chunk & 0x3f) as usize] as char);
        index += 3;
    }
    match bytes.len() - index {
        1 => {
            let chunk = (bytes[index] as u32) << 16;
            out.push(ALPHABET[((chunk >> 18) & 0x3f) as usize] as char);
            out.push(ALPHABET[((chunk >> 12) & 0x3f) as usize] as char);
        }
        2 => {
            let chunk = ((bytes[index] as u32) << 16) | ((bytes[index + 1] as u32) << 8);
            out.push(ALPHABET[((chunk >> 18) & 0x3f) as usize] as char);
            out.push(ALPHABET[((chunk >> 12) & 0x3f) as usize] as char);
            out.push(ALPHABET[((chunk >> 6) & 0x3f) as usize] as char);
        }
        _ => {}
    }
    out
}
// Also backs intrinsic.crypto.sha256_hex (AxGen cache keys) in lib.rs.
pub(crate) fn ax_mcp_sha256(input: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let bit_len = (input.len() as u64) * 8;
    let mut data = input.to_vec();
    data.push(0x80);
    while data.len() % 64 != 56 {
        data.push(0);
    }
    data.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in data.chunks(64) {
        let mut w = [0_u32; 64];
        for index in 0..16 {
            let offset = index * 4;
            w[index] = u32::from_be_bytes([
                chunk[offset],
                chunk[offset + 1],
                chunk[offset + 2],
                chunk[offset + 3],
            ]);
        }
        for index in 16..64 {
            let s0 = w[index - 15].rotate_right(7)
                ^ w[index - 15].rotate_right(18)
                ^ (w[index - 15] >> 3);
            let s1 = w[index - 2].rotate_right(17)
                ^ w[index - 2].rotate_right(19)
                ^ (w[index - 2] >> 10);
            w[index] = w[index - 16]
                .wrapping_add(s0)
                .wrapping_add(w[index - 7])
                .wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) =
            (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for index in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[index])
                .wrapping_add(w[index]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }
    let mut out = [0_u8; 32];
    for (index, value) in h.iter().enumerate() {
        out[index * 4..index * 4 + 4].copy_from_slice(&value.to_be_bytes());
    }
    out
}

pub fn ax_mcp_validate_endpoint(endpoint: &str, options: &Value) -> AxResult<String> {
    let parsed =
        reqwest::Url::parse(endpoint).map_err(|err| AxError::new("mcp", err.to_string()))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err(AxError::new("mcp", "MCP endpoint must use http or https"));
    }
    let require_https = options
        .get("requireHttps")
        .or_else(|| options.get("require_https"))
        .and_then(Value::as_bool)
        .unwrap_or(true);
    if require_https && parsed.scheme() != "https" {
        return Err(AxError::new("mcp", "MCP endpoint must use https"));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| AxError::new("mcp", "MCP endpoint must include a host"))?;
    let allow_local = options
        .get("allowLocalhost")
        .or_else(|| options.get("allow_localhost"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let allow_private = options
        .get("allowPrivateNetworks")
        .or_else(|| options.get("allow_private_networks"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if (host == "localhost" || host == "localhost.localdomain") && !allow_local {
        return Err(AxError::new("mcp", "MCP endpoint host is local"));
    }
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        if (ip.is_loopback() && !allow_local)
            || (is_private_ip(ip) && !allow_private)
            || ip.is_multicast()
            || ip.is_unspecified()
        {
            return Err(AxError::new(
                "mcp",
                "MCP endpoint host is not allowed by SSRF protection",
            ));
        }
    }
    Ok(endpoint.to_string())
}

pub fn run_mcp_conformance_fixture(fixture: &Value) -> AxResult<()> {
    let operation = fixture
        .get("operation")
        .and_then(Value::as_str)
        .unwrap_or("initialize");
    if operation == "inheritance_context" || operation == "inheritance_agent_context" {
        for test in fixture["cases"].as_array().unwrap() {
            let mut clients = Vec::new();
            let mut transports = Vec::new();
            for spec in fixture["clients"].as_array().unwrap() {
                let name = spec["namespace"].as_str().unwrap().to_string();
                let transport = Arc::new(Mutex::new(Box::new(AxMCPScriptedTransport::new(
                    spec["responses"].as_array().unwrap().clone(),
                )) as Box<dyn AxMCPTransport>));
                clients.push(Arc::new(Mutex::new(AxMCPClient::from_shared_transport(
                    transport.clone(),
                    json!({"namespace":name,"era":"modern"}),
                ))));
                transports.push((name, transport));
            }
            let context = AxExecutionContext::new(clients, vec![])?;
            let mut results = Vec::new();
            let mut selected = Vec::new();
            let outcome = context.try_derive(&test["inheritance"]).and_then(|child| {
                selected = child.namespaces();
                if operation == "inheritance_agent_context" {
                    let mut program = crate::agent_with_execution_context(
                        "question:string -> answer:string",
                        fixture["agent_options"].clone(),
                        child.clone(),
                    )?;
                    assert_eq!(
                        program.invoke_callable("tools.local_echo", json!({}), json!({}))?,
                        fixture["expected_local_result"]
                    );
                    for client in &child.mcp {
                        let (name, tools) = {
                            let client = client.lock().unwrap();
                            (client.namespace(), client.native_tools())
                        };
                        for tool in tools {
                            let result = program.invoke_callable(
                                &format!("mcp.{name}.tools.{}", tool.name),
                                json!({"query":"scope-probe"}),
                                json!({}),
                            )?;
                            assert_eq!(result["status"], "ok");
                            results.push(result["value"].clone());
                        }
                    }
                } else {
                    for tool in child.native_tools()? {
                        results.push(tool.call(json!({"query":"scope-probe"}))?);
                    }
                }
                Ok(())
            });
            if let Some(expected) = test.get("expected_error").and_then(Value::as_str) {
                assert_eq!(
                    outcome.expect_err("Expected inheritance rejection").message,
                    expected
                );
            } else {
                outcome?;
                assert_eq!(json!(selected), test["expected_namespaces"]);
            }
            assert_eq!(json!(results), test["expected_results"]);
            for (name, transport) in &transports {
                let requests = transport.lock().unwrap().sent_requests();
                let methods = requests
                    .iter()
                    .map(|request| request["method"].clone())
                    .collect::<Vec<_>>();
                assert_eq!(json!(methods), test["expected_methods"][name]);
                for request in requests {
                    if request["method"] == "tools/call" {
                        assert_eq!(
                            request["params"]["arguments"],
                            json!({"query":"scope-probe"})
                        );
                    }
                }
            }
            let mut parent_results = Vec::new();
            for tool in context.native_tools()? {
                parent_results.push(tool.call(json!({"query":"parent-probe"}))?);
            }
            assert_eq!(json!(parent_results), test["expected_parent_results"]);
            for (name, transport) in &transports {
                let requests = transport.lock().unwrap().sent_requests();
                let methods = requests
                    .iter()
                    .map(|request| request["method"].clone())
                    .collect::<Vec<_>>();
                let calls=requests.iter().filter(|request|request["method"]=="tools/call").map(|request|json!({"name":request["params"]["name"],"arguments":request["params"]["arguments"]})).collect::<Vec<_>>();
                assert_eq!(json!(methods), test["expected_parent_methods"][name]);
                assert_eq!(json!(calls), test["expected_calls"][name]);
            }
        }
        return Ok(());
    }
    if operation == "inheritance_plan" {
        for test in fixture["cases"].as_array().unwrap() {
            let result = core_mcp(
                &crate::_mcp_inheritance_plan,
                &[
                    fixture["mcp"].clone(),
                    fixture["ucp"].clone(),
                    test["inheritance"].clone(),
                ],
            );
            if let Some(expected) = test.get("expected_error").and_then(Value::as_str) {
                assert_eq!(
                    result.expect_err("Expected inheritance rejection").message,
                    expected
                );
            } else {
                assert_eq!(result?, test["expected"]);
            }
        }
        return Ok(());
    }
    if operation == "sse_response_framing" {
        for test in fixture["cases"].as_array().unwrap() {
            let body: String = test["chunks"]
                .as_array()
                .unwrap()
                .iter()
                .map(|chunk| chunk.as_str().unwrap())
                .collect();
            assert_eq!(
                crate::parse_sse_events(&body)?,
                vec![test["expected"].clone()],
                "{}",
                test["name"]
            );
        }
        return Ok(());
    }
    if operation == "tool_task_handling" {
        let tool = fixture["tool"].as_str().unwrap_or_default();
        let args = fixture
            .get("arguments")
            .cloned()
            .unwrap_or_else(|| json!({}));
        for case in fixture["cases"].as_array().unwrap() {
            let label = case["name"].as_str().unwrap_or_default();
            let transport = Arc::new(Mutex::new(Box::new(AxMCPScriptedTransport::new(
                case["responses"].as_array().unwrap().clone(),
            )) as Box<dyn AxMCPTransport>));
            let mut options = fixture["client_options"].clone();
            options["era"] = case["era"].clone();
            let mut client = AxMCPClient::from_shared_transport(transport.clone(), options);
            client.init()?;
            let before = transport.lock().unwrap().sent_requests().len();
            let result = match case["api"].as_str().unwrap_or_default() {
                "call_tool" => client.call_tool(tool, args.clone()),
                "call_tool_expose" => client.call_tool_with_task_handling(
                    tool,
                    args.clone(),
                    AxMCPTaskHandling::Expose,
                ),
                "call_tool_outcome" => {
                    client
                        .call_tool_outcome(tool, args.clone())
                        .map(|outcome| match outcome {
                            AxMCPToolCallOutcome::Complete(result) => {
                                json!({"kind":"complete","result":result})
                            }
                            AxMCPToolCallOutcome::Task(task) => json!({"kind":"task","task":task}),
                        })
                }
                other => {
                    return Err(AxError::new(
                        "fixture",
                        format!("unknown task-handling api {other}"),
                    ))
                }
            };
            match (result, case.get("expected_error").and_then(Value::as_str)) {
                (Err(error), Some(expected)) => {
                    if error.message != expected {
                        return Err(AxError::new(
                            "fixture",
                            format!("{label}: task-handling error mismatch: {}", error.message),
                        ));
                    }
                }
                (Ok(value), None) => {
                    if value != case["expected"] {
                        return Err(AxError::new(
                            "fixture",
                            format!("{label}: task-handling result mismatch: {value}"),
                        ));
                    }
                }
                (Err(error), None) => {
                    return Err(AxError::new(
                        "fixture",
                        format!("{label}: unexpected task-handling error: {}", error.message),
                    ))
                }
                (Ok(value), Some(expected)) => {
                    return Err(AxError::new(
                        "fixture",
                        format!("{label}: expected error {expected}, got {value}"),
                    ))
                }
            }
            let methods = transport.lock().unwrap().sent_requests()[before..]
                .iter()
                .map(|request| request["method"].clone())
                .collect::<Vec<_>>();
            if json!(methods) != case["expected_methods"] {
                return Err(AxError::new(
                    "fixture",
                    format!(
                        "{label}: task-handling methods mismatch: {}",
                        json!(methods)
                    ),
                ));
            }
        }
        return Ok(());
    }
    if operation == "tool_authorization" {
        for case in fixture["cases"].as_array().unwrap() {
            let transport = Arc::new(Mutex::new(Box::new(AxMCPScriptedTransport::new(
                fixture["responses"].as_array().unwrap().clone(),
            )) as Box<dyn AxMCPTransport>));
            let mut client = AxMCPClient::from_shared_transport(
                transport.clone(),
                fixture["client_options"].clone(),
            );
            client.init()?;
            let observed = Arc::new(Mutex::new(Vec::<Value>::new()));
            let captured = observed.clone();
            let decision = case["decision"].as_bool();
            client.set_tool_authorizer(move |caller, call| {
                assert_eq!(caller.namespace(), call["namespace"].as_str().unwrap());
                captured.lock().unwrap().push(call);
                Ok(decision)
            });
            let result =
                client.call_tool(case["name"].as_str().unwrap(), json!({"query":"REF-42"}));
            if let Some(expected) = case.get("expected_error").and_then(Value::as_str) {
                assert_eq!(result.unwrap_err().message, expected);
            } else {
                assert_eq!(result?, case["expected_result"]);
            }
            let observed = observed.lock().unwrap();
            assert_eq!(
                observed.len(),
                case["expected_authorization_calls"].as_u64().unwrap() as usize
            );
            if !observed.is_empty() {
                assert_eq!(observed[0], case["expected_context"]);
            }
            let sent = transport.lock().unwrap().sent_requests();
            let sent = sent
                .iter()
                .filter(|request| request["method"] == "tools/call")
                .collect::<Vec<_>>();
            assert_eq!(
                sent.len(),
                case["expected_tool_requests"].as_u64().unwrap() as usize
            );
            for request in sent {
                assert_eq!(request["params"]["name"], case["name"]);
                assert_eq!(request["params"]["arguments"], json!({"query":"REF-42"}));
            }
        }
        return Ok(());
    }

    let result = run_mcp_conformance_fixture_inner(fixture, operation);
    if let Some(expected) = fixture
        .get("expected_error_contains")
        .and_then(Value::as_str)
    {
        return match result {
            Ok(()) => Err(AxError::new("fixture", "expected MCP fixture to fail")),
            Err(err) if err.message.contains(expected) => Ok(()),
            Err(err) => Err(err),
        };
    }
    result
}

fn run_mcp_conformance_fixture_inner(fixture: &Value, operation: &str) -> AxResult<()> {
    match operation {
        "ssrf" => ax_mcp_validate_endpoint(
            fixture
                .get("endpoint")
                .and_then(Value::as_str)
                .unwrap_or("https://127.0.0.1/mcp"),
            fixture.get("ssrfProtection").unwrap_or(&Value::Null),
        )
        .map(|_| ()),
        "stdio_framing" => {
            let line = ax_mcp_stdio_encode(fixture.get("message").unwrap_or(&Value::Null))?;
            if let Some(expected) = fixture.get("expected_line").and_then(Value::as_str) {
                if line != expected {
                    return Err(AxError::new("fixture", "stdio line mismatch"));
                }
            }
            expect_subset(
                "stdio decoded",
                &ax_mcp_stdio_decode(&line)?,
                fixture.get("message").unwrap_or(&Value::Null),
            )
        }
        "oauth_discovery" => {
            let actual = core_mcp(
                &crate::mcp_oauth_parse_www_authenticate,
                &[fixture
                    .get("www_authenticate")
                    .cloned()
                    .unwrap_or_else(|| json!(""))],
            )?;
            expect_subset(
                "OAuth WWW-Authenticate parsing",
                &actual,
                fixture.get("expected_parse").unwrap_or(&Value::Null),
            )?;
            let actual = core_mcp(
                &crate::mcp_oauth_discovery_endpoints,
                &[
                    fixture
                        .get("requested_url")
                        .cloned()
                        .unwrap_or_else(|| json!("")),
                    fixture.get("issuer").cloned().unwrap_or_else(|| json!("")),
                    fixture
                        .get("resource_metadata_url")
                        .cloned()
                        .unwrap_or_else(|| json!("")),
                ],
            )?;
            expect_subset(
                "OAuth discovery endpoints",
                &actual,
                fixture.get("expected_endpoints").unwrap_or(&Value::Null),
            )?;
            for case in fixture
                .get("coverage_cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = core_mcp(
                    &crate::mcp_oauth_validate_resource_coverage,
                    &[
                        case.get("requested_url")
                            .cloned()
                            .unwrap_or_else(|| json!("")),
                        case.get("metadata").cloned().unwrap_or_else(|| json!({})),
                    ],
                )?;
                expect_subset(
                    "OAuth resource coverage",
                    &actual,
                    case.get("expected").unwrap_or(&Value::Null),
                )?;
            }
            Ok(())
        }
        "oauth_as_metadata" => {
            for case in fixture
                .get("cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = core_mcp(
                    &crate::mcp_oauth_validate_as_metadata,
                    &[
                        case.get("metadata").cloned().unwrap_or_else(|| json!({})),
                        case.get("expected_issuer")
                            .cloned()
                            .unwrap_or_else(|| json!("")),
                        case.get("require_authorization")
                            .cloned()
                            .unwrap_or_else(|| json!(false)),
                        case.get("client_auth_method")
                            .cloned()
                            .unwrap_or_else(|| json!("none")),
                    ],
                )?;
                expect_subset(
                    "OAuth AS metadata",
                    &actual,
                    case.get("expected").unwrap_or(&Value::Null),
                )?;
            }
            Ok(())
        }
        "oauth_token" => {
            let authorization = fixture
                .get("authorization")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let args = authorization
                .get("args")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let actual = core_mcp(&crate::mcp_oauth_authorization_request_params, &args)?;
            expect_subset(
                "OAuth authorization params",
                &actual,
                authorization.get("expected").unwrap_or(&Value::Null),
            )?;
            for case in fixture
                .get("grant_cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let args = case
                    .get("args")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let actual = core_mcp(&crate::mcp_oauth_grant_body, &args)?;
                expect_subset(
                    "OAuth grant body",
                    &actual,
                    case.get("expected").unwrap_or(&Value::Null),
                )?;
            }
            for case in fixture
                .get("token_cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = core_mcp(
                    &crate::mcp_oauth_parse_token_response,
                    &[
                        case.get("response").cloned().unwrap_or_else(|| json!({})),
                        case.get("now_ms").cloned().unwrap_or_else(|| json!(0)),
                        case.get("previous_refresh_token")
                            .cloned()
                            .unwrap_or_else(|| json!("")),
                        case.get("issuer").cloned().unwrap_or_else(|| json!("")),
                    ],
                )?;
                expect_subset(
                    "OAuth token response",
                    &actual,
                    case.get("expected").unwrap_or(&Value::Null),
                )?;
            }
            for case in fixture
                .get("plan_cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = core_mcp(
                    &crate::mcp_oauth_plan_ensure_token,
                    &[
                        case.get("token").cloned().unwrap_or(Value::Null),
                        case.get("now_ms").cloned().unwrap_or_else(|| json!(0)),
                        case.get("force_refresh")
                            .cloned()
                            .unwrap_or_else(|| json!(false)),
                        case.get("grant_type")
                            .cloned()
                            .unwrap_or_else(|| json!("authorization_code")),
                        case.get("has_on_auth_code")
                            .cloned()
                            .unwrap_or_else(|| json!(false)),
                    ],
                )?;
                expect_subset(
                    "OAuth token plan",
                    &actual,
                    case.get("expected").unwrap_or(&Value::Null),
                )?;
            }
            Ok(())
        }
        "oauth_issuer" => {
            for case in fixture
                .get("cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = core_mcp(
                    &crate::mcp_oauth_validate_issuer,
                    &[
                        case.get("response").cloned().unwrap_or_else(|| json!({})),
                        case.get("expected_issuer")
                            .cloned()
                            .unwrap_or_else(|| json!("")),
                        case.get("require_iss")
                            .cloned()
                            .unwrap_or_else(|| json!(false)),
                    ],
                )?;
                expect_subset(
                    "OAuth issuer validation",
                    &actual,
                    case.get("expected").unwrap_or(&Value::Null),
                )?;
            }
            Ok(())
        }
        "oauth" => {
            let challenge = ax_mcp_pkce_challenge(
                fixture
                    .get("verifier")
                    .and_then(Value::as_str)
                    .unwrap_or("test-verifier"),
            );
            if let Some(expected) = fixture.get("expected_challenge").and_then(Value::as_str) {
                if challenge != expected {
                    return Err(AxError::new("fixture", "PKCE challenge mismatch"));
                }
            }
            let endpoint = fixture
                .get("endpoint")
                .and_then(Value::as_str)
                .unwrap_or("https://example.com/mcp")
                .to_string();
            let stored =
                ax_mcp_oauth_token_set(fixture.get("stored_token").unwrap_or(&Value::Null));
            let store = AxMCPFixtureTokenStore {
                tokens: HashMap::from([(endpoint.clone(), stored)]),
            };
            let mut transport = AxMCPStreamableHTTPTransport::new(&endpoint, Value::Null)?;
            transport.oauth = Some(AxMCPOAuthOptions {
                token_store: Some(Arc::new(Mutex::new(store))),
                ..Default::default()
            });
            if !transport.apply_oauth()?
                || transport.headers.get("Authorization") != fixture.get("expected_authorization")
            {
                return Err(AxError::new(
                    "fixture",
                    "OAuth cached token did not set Authorization",
                ));
            }
            Ok(())
        }
        "discover" => {
            let constants = crate::core_value_to_json(&crate::mcp_protocol_constants(&[])?);
            let version = fixture
                .get("protocol_version")
                .and_then(Value::as_str)
                .unwrap_or("2026-07-28");
            let found = constants
                .get("supportedProtocolVersions")
                .and_then(Value::as_array)
                .map(|values| values.iter().any(|value| value.as_str() == Some(version)))
                .unwrap_or(false);
            if !found {
                return Err(AxError::new(
                    "fixture",
                    format!("missing supported MCP protocol version {version}"),
                ));
            }
            let request_id = fixture
                .get("request_id")
                .cloned()
                .unwrap_or_else(|| json!("discover-1"));
            let params = fixture.get("params").cloned().unwrap_or_else(|| json!({}));
            let request = crate::core_value_to_json(&crate::mcp_jsonrpc_request(&[
                crate::core_value_from_json(&request_id),
                crate::CoreValue::from("server/discover"),
                crate::core_value_from_json(&params),
            ])?);
            expect_subset(
                "discover request",
                &request,
                fixture.get("expected_request").unwrap_or(&Value::Null),
            )
        }
        "modern_headers" => {
            let method = fixture
                .get("method")
                .cloned()
                .unwrap_or_else(|| json!("server/discover"));
            let headers = crate::core_value_to_json(&crate::mcp_modern_request_headers(&[
                crate::core_value_from_json(&method),
                crate::core_value_from_json(fixture.get("resource_name").unwrap_or(&Value::Null)),
                crate::core_value_from_json(
                    fixture.get("protocol_version").unwrap_or(&Value::Null),
                ),
            ])?);
            expect_subset(
                "modern headers",
                &headers,
                fixture.get("expected_headers").unwrap_or(&Value::Null),
            )?;
            for key in fixture
                .get("forbidden_headers")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                if let Some(key) = key.as_str() {
                    if headers.get(key).is_some() {
                        return Err(AxError::new(
                            "fixture",
                            format!("modern headers contain forbidden {key}"),
                        ));
                    }
                }
            }
            Ok(())
        }
        "era_classification" => {
            let classification =
                crate::core_value_to_json(&crate::mcp_classify_discovery_result(&[
                    crate::core_value_from_json(
                        fixture.get("discovery_result").unwrap_or(&Value::Null),
                    ),
                ])?);
            expect_subset(
                "discovery classification",
                &classification,
                fixture
                    .get("expected_classification")
                    .unwrap_or(&Value::Null),
            )?;
            for invalid in fixture
                .get("invalid_discovery_results")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let classified =
                    crate::core_value_to_json(&crate::mcp_classify_discovery_result(&[
                        crate::core_value_from_json(&invalid),
                    ])?);
                if classified.get("valid").and_then(Value::as_bool) != Some(false) {
                    return Err(AxError::new(
                        "fixture",
                        "invalid discovery result classified as valid",
                    ));
                }
            }
            for case in fixture
                .get("era_cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = crate::core_value_to_json(&crate::mcp_resolve_known_era(&[
                    crate::core_value_from_json(
                        &case
                            .get("configured")
                            .cloned()
                            .unwrap_or_else(|| json!("auto")),
                    ),
                    crate::core_value_from_json(case.get("hint").unwrap_or(&Value::Null)),
                    crate::core_value_from_json(case.get("cached").unwrap_or(&Value::Null)),
                    crate::core_value_from_json(case.get("stored").unwrap_or(&Value::Null)),
                ])?);
                expect_subset(
                    "era resolution",
                    &actual,
                    case.get("expected").unwrap_or(&Value::Null),
                )?;
            }
            let capability_case = fixture
                .get("capability_case")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let capabilities = crate::core_value_to_json(&crate::mcp_client_capabilities(&[
                crate::core_value_from_json(
                    &capability_case
                        .get("has_roots")
                        .cloned()
                        .unwrap_or_else(|| json!(false)),
                ),
                crate::core_value_from_json(
                    &capability_case
                        .get("has_sampling")
                        .cloned()
                        .unwrap_or_else(|| json!(false)),
                ),
                crate::core_value_from_json(
                    &capability_case
                        .get("has_elicitation")
                        .cloned()
                        .unwrap_or_else(|| json!(false)),
                ),
                crate::core_value_from_json(
                    &capability_case
                        .get("era")
                        .cloned()
                        .unwrap_or_else(|| json!("legacy")),
                ),
                crate::core_value_from_json(
                    &capability_case
                        .get("tasks_extension")
                        .cloned()
                        .unwrap_or_else(|| json!(false)),
                ),
            ])?);
            expect_subset(
                "client capabilities",
                &capabilities,
                capability_case.get("expected").unwrap_or(&Value::Null),
            )?;
            for case in fixture
                .get("request_name_cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = crate::core_value_to_json(&crate::mcp_request_name(&[
                    crate::core_value_from_json(
                        &case.get("method").cloned().unwrap_or_else(|| json!("")),
                    ),
                    crate::core_value_from_json(
                        &case.get("params").cloned().unwrap_or_else(|| json!({})),
                    ),
                ])?);
                if actual.as_str().unwrap_or_default()
                    != case
                        .get("expected")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                {
                    return Err(AxError::new("fixture", "request name mismatch"));
                }
            }
            Ok(())
        }
        "mutual_version" => {
            for case in fixture
                .get("cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = crate::core_value_to_json(&crate::mcp_select_mutual_version(&[
                    crate::core_value_from_json(case.get("error_data").unwrap_or(&Value::Null)),
                    crate::core_value_from_json(
                        &case
                            .get("client_versions")
                            .cloned()
                            .unwrap_or_else(|| json!([])),
                    ),
                ])?);
                if actual.as_str().unwrap_or_default()
                    != case
                        .get("expected_version")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                {
                    return Err(AxError::new("fixture", "mutual version mismatch"));
                }
            }
            Ok(())
        }
        "request_meta" => {
            let actual = crate::core_value_to_json(&crate::mcp_build_request_meta(&[
                crate::core_value_from_json(fixture.get("existing").unwrap_or(&Value::Null)),
                crate::core_value_from_json(
                    &fixture
                        .get("protocol_version")
                        .cloned()
                        .unwrap_or_else(|| json!("2026-07-28")),
                ),
                crate::core_value_from_json(
                    &fixture
                        .get("client_capabilities")
                        .cloned()
                        .unwrap_or_else(|| json!({})),
                ),
                crate::core_value_from_json(
                    &fixture
                        .get("client_info")
                        .cloned()
                        .unwrap_or_else(|| json!({})),
                ),
                crate::core_value_from_json(fixture.get("log_level").unwrap_or(&Value::Null)),
                crate::core_value_from_json(fixture.get("traceparent").unwrap_or(&Value::Null)),
                crate::core_value_from_json(fixture.get("tracestate").unwrap_or(&Value::Null)),
            ])?);
            expect_subset(
                "request meta",
                &actual,
                fixture.get("expected_meta").unwrap_or(&Value::Null),
            )
        }
        "extension_negotiation" => {
            let actual = crate::core_value_to_json(&crate::mcp_negotiate_extensions(&[
                crate::core_value_from_json(
                    &fixture
                        .get("client_extensions")
                        .cloned()
                        .unwrap_or_else(|| json!({})),
                ),
                crate::core_value_from_json(
                    &fixture
                        .get("server_extensions")
                        .cloned()
                        .unwrap_or_else(|| json!({})),
                ),
            ])?);
            if &actual != fixture.get("expected_extensions").unwrap_or(&Value::Null) {
                return Err(AxError::new("fixture", "extension negotiation mismatch"));
            }
            Ok(())
        }
        "param_headers" => {
            let bindings_core = crate::mcp_param_header_bindings(&[crate::core_value_from_json(
                &fixture
                    .get("input_schema")
                    .cloned()
                    .unwrap_or_else(|| json!({})),
            )])?;
            let bindings = crate::core_value_to_json(&bindings_core);
            if &bindings != fixture.get("expected_bindings").unwrap_or(&Value::Null) {
                return Err(AxError::new(
                    "fixture",
                    "parameter header bindings mismatch",
                ));
            }
            let values = crate::core_value_to_json(&crate::mcp_param_header_values(&[
                bindings_core.clone(),
                crate::core_value_from_json(
                    &fixture
                        .get("arguments")
                        .cloned()
                        .unwrap_or_else(|| json!({})),
                ),
            ])?);
            if &values != fixture.get("expected_values").unwrap_or(&Value::Null) {
                return Err(AxError::new("fixture", "parameter header values mismatch"));
            }
            for invalid in fixture
                .get("invalid_schemas")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                match crate::mcp_param_header_bindings(&[crate::core_value_from_json(
                    &invalid.get("schema").cloned().unwrap_or_else(|| json!({})),
                )]) {
                    Ok(_) => {
                        return Err(AxError::new(
                            "fixture",
                            "invalid parameter header schema was accepted",
                        ))
                    }
                    Err(error) => {
                        let expected = invalid
                            .get("expected_error_contains")
                            .and_then(Value::as_str)
                            .unwrap_or_default();
                        if !error.to_string().contains(expected) {
                            return Err(error);
                        }
                    }
                }
            }
            for invalid in fixture
                .get("invalid_values")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                match crate::mcp_param_header_values(&[
                    bindings_core.clone(),
                    crate::core_value_from_json(
                        &invalid
                            .get("arguments")
                            .cloned()
                            .unwrap_or_else(|| json!({})),
                    ),
                ]) {
                    Ok(_) => {
                        return Err(AxError::new(
                            "fixture",
                            "invalid parameter header value was accepted",
                        ))
                    }
                    Err(error) => {
                        let expected = invalid
                            .get("expected_error_contains")
                            .and_then(Value::as_str)
                            .unwrap_or_default();
                        if !error.to_string().contains(expected) {
                            return Err(error);
                        }
                    }
                }
            }
            Ok(())
        }
        "header_value" => {
            for case in fixture
                .get("cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = crate::core_value_to_json(&crate::mcp_header_value_plan(&[
                    crate::core_value_from_json(
                        &case.get("value").cloned().unwrap_or_else(|| json!("")),
                    ),
                ])?);
                if &actual != case.get("expected_plan").unwrap_or(&Value::Null) {
                    return Err(AxError::new("fixture", "header value plan mismatch"));
                }
            }
            Ok(())
        }
        "cache_fold" => {
            for case in fixture
                .get("cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = core_mcp(
                    &crate::mcp_fold_cache_info,
                    &[
                        case.get("pages").cloned().unwrap_or_else(|| json!([])),
                        case.get("fetched_at").cloned().unwrap_or_else(|| json!(0)),
                    ],
                )?;
                expect_subset(
                    "cache info",
                    &actual,
                    case.get("expected").unwrap_or(&Value::Null),
                )?;
                for field in case
                    .get("forbidden_fields")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default()
                {
                    if actual.get(field.as_str().unwrap_or_default()).is_some() {
                        return Err(AxError::new(
                            "fixture",
                            "cache info contains forbidden field",
                        ));
                    }
                }
                let fresh = core_mcp(
                    &crate::mcp_cache_freshness,
                    &[actual, case.get("now").cloned().unwrap_or_else(|| json!(0))],
                )?
                .as_bool()
                    == Some(true);
                if fresh != (case.get("expected_fresh").and_then(Value::as_bool) == Some(true)) {
                    return Err(AxError::new("fixture", "cache freshness mismatch"));
                }
            }
            Ok(())
        }
        "tasks_v2_violations" => {
            for case in fixture
                .get("validation_cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = core_mcp(
                    &crate::mcp_validate_modern_task,
                    &[case.get("task").cloned().unwrap_or(Value::Null)],
                )?
                .as_bool()
                    == Some(true);
                if actual != (case.get("expected_valid").and_then(Value::as_bool) == Some(true)) {
                    return Err(AxError::new("fixture", "modern task validation mismatch"));
                }
            }
            for case in fixture
                .get("terminal_cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = core_mcp(
                    &crate::mcp_task_terminal_outcome,
                    &[case.get("task").cloned().unwrap_or_else(|| json!({}))],
                )?;
                expect_subset(
                    "task terminal outcome",
                    &actual,
                    case.get("expected").unwrap_or(&Value::Null),
                )?;
            }
            for scenario in fixture
                .get("scenarios")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let responses = scenario
                    .get("responses")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let mut client = AxMCPClient::new(
                    Box::new(AxMCPScriptedTransport::new(responses)),
                    scenario
                        .get("client_options")
                        .cloned()
                        .unwrap_or_else(|| json!({})),
                );
                client.init()?;
                match client.call_tool("slow", json!({})) {
                    Err(error)
                        if error.to_string().contains(
                            scenario
                                .get("expected_error")
                                .and_then(Value::as_str)
                                .unwrap_or_default(),
                        ) => {}
                    _ => {
                        return Err(AxError::new(
                            "fixture",
                            "expected Tasks v2 protocol violation",
                        ))
                    }
                }
            }
            Ok(())
        }
        "mrtr_violations" => {
            for case in fixture
                .get("plan_cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = core_mcp(
                    &crate::mcp_mrtr_plan_round,
                    &[
                        case.get("result").cloned().unwrap_or_else(|| json!({})),
                        case.get("era").cloned().unwrap_or_else(|| json!("legacy")),
                        case.get("method")
                            .cloned()
                            .unwrap_or_else(|| json!("tools/call")),
                        case.get("round").cloned().unwrap_or_else(|| json!(0)),
                        case.get("max_rounds").cloned().unwrap_or(Value::Null),
                    ],
                )?;
                expect_subset(
                    "MRTR round plan",
                    &actual,
                    case.get("expected").unwrap_or(&Value::Null),
                )?;
            }
            for case in fixture
                .get("fulfill_cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = core_mcp(
                    &crate::mcp_mrtr_plan_fulfillment,
                    &[
                        case.get("input_requests")
                            .cloned()
                            .unwrap_or_else(|| json!({})),
                        case.get("roots").cloned().unwrap_or(Value::Null),
                        case.get("has_elicitation")
                            .cloned()
                            .unwrap_or_else(|| json!(false)),
                        case.get("has_sampling")
                            .cloned()
                            .unwrap_or_else(|| json!(false)),
                    ],
                )?;
                expect_subset(
                    "MRTR fulfillment plan",
                    &actual,
                    case.get("expected").unwrap_or(&Value::Null),
                )?;
            }
            for case in fixture
                .get("next_params_cases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let actual = core_mcp(
                    &crate::mcp_mrtr_next_params,
                    &[
                        case.get("base_params")
                            .cloned()
                            .unwrap_or_else(|| json!({})),
                        case.get("input_responses").cloned().unwrap_or(Value::Null),
                        case.get("request_state").cloned().unwrap_or(Value::Null),
                    ],
                )?;
                if &actual != case.get("expected").unwrap_or(&Value::Null) {
                    return Err(AxError::new("fixture", "MRTR next params mismatch"));
                }
            }
            Ok(())
        }
        "http_session_headers" => {
            let mut transport = AxMCPStreamableHTTPTransport::new(
                fixture
                    .get("endpoint")
                    .and_then(Value::as_str)
                    .unwrap_or("https://example.com/mcp"),
                fixture
                    .get("transport_options")
                    .cloned()
                    .unwrap_or(Value::Null),
            )?;
            transport.set_session_id(
                fixture
                    .get("session_id")
                    .and_then(Value::as_str)
                    .unwrap_or("session-1"),
            );
            transport.set_protocol_version(
                fixture
                    .get("protocol_version")
                    .and_then(Value::as_str)
                    .unwrap_or(AX_MCP_PROTOCOL_VERSION),
            );
            let mut base = Map::new();
            base.insert("Accept".to_string(), json!("application/json"));
            expect_subset(
                "headers",
                &Value::Object(transport.build_headers(base, true)),
                fixture.get("expected_headers").unwrap_or(&Value::Null),
            )
        }
        "modern_transport_headers" => {
            let mut transport = AxMCPStreamableHTTPTransport::new(
                fixture
                    .get("endpoint")
                    .and_then(Value::as_str)
                    .unwrap_or("https://example.com/mcp"),
                Value::Null,
            )?;
            transport.set_session_id(
                fixture
                    .get("session_id")
                    .and_then(Value::as_str)
                    .unwrap_or("legacy-session"),
            );
            transport.set_era(
                fixture
                    .get("era")
                    .and_then(Value::as_str)
                    .unwrap_or("modern"),
            );
            transport.set_protocol_version(
                fixture
                    .get("protocol_version")
                    .and_then(Value::as_str)
                    .unwrap_or("2026-07-28"),
            );
            let headers = transport.build_request_headers(
                Map::new(),
                true,
                fixture.get("method").and_then(Value::as_str).unwrap_or(""),
                fixture.get("params").unwrap_or(&Value::Null),
                fixture
                    .get("extra_headers")
                    .and_then(Value::as_object)
                    .unwrap_or(&Map::new()),
            );
            expect_subset(
                "modern headers",
                &Value::Object(headers.clone()),
                fixture.get("expected_headers").unwrap_or(&Value::Null),
            )?;
            for name in fixture
                .get("forbidden_headers")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                if headers.contains_key(name.as_str().unwrap_or_default()) {
                    return Err(AxError::new("fixture", "forbidden modern header present"));
                }
            }
            if transport.era_cache_key()
                != fixture
                    .get("expected_era_cache_key")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            {
                return Err(AxError::new("fixture", "era cache key mismatch"));
            }
            match transport.start_listening() {
                Err(error)
                    if error.to_string().contains(
                        fixture
                            .get("expected_listen_error_contains")
                            .and_then(Value::as_str)
                            .unwrap_or(""),
                    ) =>
                {
                    Ok(())
                }
                _ => Err(AxError::new(
                    "fixture",
                    "modern transport did not reject legacy HTTP GET listening",
                )),
            }
        }
        "execution_context_ucp" => {
            let responses = fixture
                .get("responses")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let mcp = Arc::new(Mutex::new(AxMCPClient::new(
                Box::new(AxMCPScriptedTransport::new(responses)),
                fixture
                    .get("client_options")
                    .cloned()
                    .unwrap_or_else(|| json!({})),
            )));
            let scripted = fixture
                .get("ucp_response")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let binding: Arc<dyn AxUCPBinding> =
                Arc::new(move |_: &str, _: Value, _: Value| Ok(scripted.clone()));
            let ucp = AxUCPClient::new(
                fixture
                    .get("ucp_profile")
                    .cloned()
                    .unwrap_or_else(|| json!({})),
                binding,
                fixture
                    .get("ucp_options")
                    .cloned()
                    .unwrap_or_else(|| json!({})),
            )?;
            let context = AxExecutionContext::new(vec![mcp], vec![ucp.clone()])?;
            context.initialize()?;
            let namespaces = Value::Array(
                context
                    .namespaces()
                    .iter()
                    .map(|name| json!(name))
                    .collect(),
            );
            expect_subset(
                "context namespaces",
                &namespaces,
                fixture.get("expected_namespaces").unwrap_or(&Value::Null),
            )?;
            let tools = context.native_tools()?;
            for expected in fixture
                .get("expected_native_tools")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let name = expected.as_str().unwrap_or_default();
                if !tools.iter().any(|tool| tool.name == name) {
                    return Err(AxError::new(
                        "fixture",
                        format!("missing native context tool {name}"),
                    ));
                }
            }
            let runtime_modules = context.runtime_modules();
            for expected_module in fixture
                .get("expected_runtime_modules")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let expected_name = expected_module
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                let Some(actual_module) = runtime_modules.as_array().and_then(|modules| {
                    modules.iter().find(|module| {
                        module.get("name").and_then(Value::as_str) == Some(expected_name)
                    })
                }) else {
                    return Err(AxError::new(
                        "fixture",
                        format!("missing runtime module {expected_name}"),
                    ));
                };
                for expected_function in expected_module
                    .get("functions")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default()
                {
                    let name = expected_function.as_str().unwrap_or_default();
                    if !actual_module
                        .get("functions")
                        .and_then(Value::as_array)
                        .is_some_and(|functions| {
                            functions
                                .iter()
                                .any(|function| function.as_str() == Some(name))
                        })
                    {
                        return Err(AxError::new(
                            "fixture",
                            format!("missing runtime callable {expected_name}.{name}"),
                        ));
                    }
                }
            }
            let protocol_agent = crate::agent_with_execution_context(
                "question:string -> answer:string",
                json!({}),
                context.clone(),
            )?;
            let inventory = protocol_agent.get_callable_inventory();
            for expected_path in fixture
                .get("expected_agent_callable_paths")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                let path = expected_path.as_str().unwrap_or_default();
                let found = inventory.as_array().is_some_and(|groups| {
                    groups.iter().any(|group| {
                        group
                            .get("callables")
                            .and_then(Value::as_array)
                            .is_some_and(|callables| {
                                callables.iter().any(|callable| {
                                    callable.get("qualified_name").and_then(Value::as_str)
                                        == Some(path)
                                })
                            })
                    })
                });
                if !found {
                    return Err(AxError::new(
                        "fixture",
                        format!("missing agent runtime callable {path}"),
                    ));
                }
            }
            let call = fixture
                .get("call_ucp")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let outcome = ucp.call(
                call.get("operation")
                    .and_then(Value::as_str)
                    .unwrap_or("catalog.search"),
                call.get("payload").cloned().unwrap_or_else(|| json!({})),
                Some("fixture-key"),
            )?;
            expect_subset(
                "UCP outcome",
                &outcome,
                fixture.get("expected_ucp_outcome").unwrap_or(&Value::Null),
            )?;
            let state = context.continuation_state();
            if state.catalog_fingerprint.is_empty() {
                return Err(AxError::new(
                    "fixture",
                    "invalid execution context continuation state",
                ));
            }
            Ok(())
        }
        _ => {
            let responses = fixture
                .get("responses")
                .or_else(|| fixture.get("transport_responses"))
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let mut client = AxMCPClient::new(
                Box::new(AxMCPScriptedTransport::new(responses)),
                fixture
                    .get("client_options")
                    .cloned()
                    .unwrap_or(Value::Null),
            );
            let elicitation_calls = Arc::new(Mutex::new(Vec::<(Value, Value)>::new()));
            if matches!(
                operation,
                "mrtr_elicitation" | "tasks_v2_input_required" | "server_requests_legacy"
            ) {
                let captured = elicitation_calls.clone();
                let response = fixture
                    .get("elicitation_result")
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                client.set_elicitation_handler(move |params, context| {
                    if params.get("fail").and_then(Value::as_bool) == Some(true) {
                        return Err(AxError::new("mcp", "fixture handler failed"));
                    }
                    captured.lock().unwrap().push((params, context));
                    Ok(response.clone())
                });
            }
            client.init()?;
            if let Some(expected) = fixture
                .get("expected_protocol_version")
                .and_then(Value::as_str)
            {
                if operation != "client_discovery"
                    && client.protocol_version().as_deref() != Some(expected)
                {
                    return Err(AxError::new("fixture", "protocol version mismatch"));
                }
            }
            match operation {
                "client_discovery" => {
                    if let Some(call) = fixture.get("call_tool") {
                        let result = client.call_tool(
                            call.get("name").and_then(Value::as_str).unwrap_or_default(),
                            call.get("arguments").cloned().unwrap_or_else(|| json!({})),
                        )?;
                        expect_subset(
                            "tool result",
                            &result,
                            fixture.get("expected_call_result").unwrap_or(&Value::Null),
                        )?;
                    }
                    if client.get_era() != fixture.get("expected_era").and_then(Value::as_str) {
                        return Err(AxError::new("fixture", "era mismatch"));
                    }
                    if let Some(expected) = fixture
                        .get("expected_protocol_version")
                        .and_then(Value::as_str)
                    {
                        if client.protocol_version().as_deref() != Some(expected) {
                            return Err(AxError::new("fixture", "protocol version mismatch"));
                        }
                    }
                    if let Some(expected) = fixture.get("expected_tool_names") {
                        let names = Value::Array(
                            client
                                .tools
                                .iter()
                                .map(|tool| tool.get("name").cloned().unwrap_or(Value::Null))
                                .collect(),
                        );
                        expect_subset("tool names", &names, expected)?
                    }
                    expect_subset(
                        "server info",
                        &client.server_info.lock().unwrap(),
                        fixture.get("expected_server_info").unwrap_or(&Value::Null),
                    )?;
                    let transport = client.transport.lock().unwrap();
                    let requests = transport.sent_requests();
                    let expected = fixture
                        .get("expected_requests")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default();
                    if requests.len() < expected.len() {
                        return Err(AxError::new("fixture", "not enough MCP requests"));
                    }
                    for (index, want) in expected.iter().enumerate() {
                        expect_subset("request", &requests[index], want)?
                    }
                    let request_headers = transport.sent_request_headers();
                    for (index, want) in fixture
                        .get("expected_request_headers")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default()
                        .iter()
                        .enumerate()
                    {
                        expect_subset(
                            "request headers",
                            &Value::Object(request_headers[index].clone()),
                            want,
                        )?
                    }
                    let notifications = transport.sent_notifications();
                    for forbidden in fixture
                        .get("forbidden_methods")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default()
                    {
                        let method = forbidden.as_str().unwrap_or_default();
                        if requests
                            .iter()
                            .chain(notifications.iter())
                            .any(|item| item.get("method").and_then(Value::as_str) == Some(method))
                        {
                            return Err(AxError::new("fixture", "forbidden modern method emitted"));
                        }
                    }
                    if let Some(expected) = fixture.get("expected_notification_methods") {
                        let methods = Value::Array(
                            notifications
                                .iter()
                                .map(|item| item.get("method").cloned().unwrap_or(Value::Null))
                                .collect(),
                        );
                        expect_subset("notification methods", &methods, expected)?
                    }
                    Ok(())
                }
                "read_cache" => {
                    client.refresh_with_force(false)?;
                    let catalogs = client
                        .transport
                        .lock()
                        .unwrap()
                        .sent_requests()
                        .into_iter()
                        .filter(|request| {
                            matches!(
                                request.get("method").and_then(Value::as_str),
                                Some("resources/list") | Some("resources/templates/list")
                            )
                        })
                        .count();
                    if catalogs
                        != fixture
                            .get("expected_catalog_requests_after_fresh_refresh")
                            .and_then(Value::as_u64)
                            .unwrap_or_default() as usize
                    {
                        return Err(AxError::new(
                            "fixture",
                            "fresh catalog issued extra requests",
                        ));
                    }
                    let uri = fixture
                        .get("uri")
                        .and_then(Value::as_str)
                        .unwrap_or_default();
                    let first = client.read_resource(uri)?;
                    let second = client.read_resource(uri)?;
                    expect_subset(
                        "first resource read",
                        &first,
                        fixture.get("expected_first").unwrap_or(&Value::Null),
                    )?;
                    expect_subset(
                        "cached resource read",
                        &second,
                        fixture.get("expected_first").unwrap_or(&Value::Null),
                    )?;
                    client.inbound_messages.lock().unwrap().push(
                        fixture
                            .get("notification")
                            .cloned()
                            .unwrap_or_else(|| json!({})),
                    );
                    client.drain_inbound();
                    let after = client.read_resource(uri)?;
                    expect_subset(
                        "resource read after update",
                        &after,
                        fixture.get("expected_after_update").unwrap_or(&Value::Null),
                    )?;
                    let reads = client
                        .transport
                        .lock()
                        .unwrap()
                        .sent_requests()
                        .into_iter()
                        .filter(|request| {
                            request.get("method").and_then(Value::as_str) == Some("resources/read")
                        })
                        .count();
                    if reads
                        != fixture
                            .get("expected_read_requests")
                            .and_then(Value::as_u64)
                            .unwrap_or_default() as usize
                    {
                        return Err(AxError::new(
                            "fixture",
                            "resource read request count mismatch",
                        ));
                    }
                    Ok(())
                }
                "tasks_v2_modern" => {
                    let result = client.call_tool("slow", json!({}))?;
                    expect_subset(
                        "task call result",
                        &result,
                        fixture.get("expected_call_result").unwrap_or(&Value::Null),
                    )?;
                    client.provide_task_input("task-1", json!({}))?;
                    client.cancel_task("task-1")?;
                    match client.list_tasks(None) {
                        Err(error)
                            if error.to_string().contains(
                                fixture
                                    .get("expected_list_error")
                                    .and_then(Value::as_str)
                                    .unwrap_or_default(),
                            ) => {}
                        _ => {
                            return Err(AxError::new(
                                "fixture",
                                "missing modern tasks/list rejection",
                            ))
                        }
                    }
                    match client.get_task_result("task-1") {
                        Err(error)
                            if error.to_string().contains(
                                fixture
                                    .get("expected_result_error")
                                    .and_then(Value::as_str)
                                    .unwrap_or_default(),
                            ) => {}
                        _ => {
                            return Err(AxError::new(
                                "fixture",
                                "missing modern tasks/result rejection",
                            ))
                        }
                    }
                    let methods = Value::Array(
                        client
                            .transport
                            .lock()
                            .unwrap()
                            .sent_requests()
                            .into_iter()
                            .map(|request| request.get("method").cloned().unwrap_or(Value::Null))
                            .collect(),
                    );
                    if &methods != fixture.get("expected_methods").unwrap_or(&Value::Null) {
                        return Err(AxError::new("fixture", "task request methods mismatch"));
                    }
                    Ok(())
                }
                "tasks_v2_input_required" => {
                    let result = client.call_tool("slow", json!({}))?;
                    expect_subset(
                        "task input-required result",
                        &result,
                        fixture.get("expected_result").unwrap_or(&Value::Null),
                    )?;
                    let calls = elicitation_calls.lock().unwrap();
                    if calls.len() != 1 {
                        return Err(AxError::new(
                            "fixture",
                            "task elicitation handler count mismatch",
                        ));
                    }
                    expect_subset(
                        "task elicitation params",
                        &calls[0].0,
                        fixture
                            .get("expected_elicitation_params")
                            .unwrap_or(&Value::Null),
                    )?;
                    expect_subset(
                        "task elicitation context",
                        &calls[0].1,
                        fixture.get("expected_context").unwrap_or(&Value::Null),
                    )?;
                    drop(calls);
                    let requests = client.transport.lock().unwrap().sent_requests();
                    let update = requests
                        .iter()
                        .find(|request| {
                            request.get("method").and_then(Value::as_str) == Some("tasks/update")
                        })
                        .ok_or_else(|| AxError::new("fixture", "missing tasks/update"))?;
                    expect_subset(
                        "task update params",
                        update.get("params").unwrap_or(&Value::Null),
                        fixture
                            .get("expected_update_params")
                            .unwrap_or(&Value::Null),
                    )?;
                    let methods = Value::Array(
                        requests
                            .iter()
                            .map(|request| request.get("method").cloned().unwrap_or(Value::Null))
                            .collect(),
                    );
                    if &methods != fixture.get("expected_methods").unwrap_or(&Value::Null) {
                        return Err(AxError::new(
                            "fixture",
                            "task input-required methods mismatch",
                        ));
                    }
                    Ok(())
                }
                "server_requests_legacy" => {
                    let mut responses = Vec::new();
                    for request in fixture
                        .get("server_requests")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default()
                    {
                        responses.push(client.handle_server_request(request))
                    }
                    for (index, expected) in fixture
                        .get("expected_responses")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default()
                        .iter()
                        .enumerate()
                    {
                        expect_subset("server response", &responses[index], expected)?
                    }
                    let calls = elicitation_calls.lock().unwrap();
                    if calls.len() != 1 {
                        return Err(AxError::new(
                            "fixture",
                            "legacy elicitation handler count mismatch",
                        ));
                    }
                    expect_subset(
                        "legacy elicitation params",
                        &calls[0].0,
                        fixture
                            .get("expected_elicitation_params")
                            .unwrap_or(&Value::Null),
                    )?;
                    expect_subset(
                        "legacy elicitation context",
                        &calls[0].1,
                        fixture.get("expected_context").unwrap_or(&Value::Null),
                    )?;
                    drop(calls);
                    let requests = client.transport.lock().unwrap().sent_requests();
                    let initialize = requests
                        .iter()
                        .find(|request| {
                            request.get("method").and_then(Value::as_str) == Some("initialize")
                        })
                        .ok_or_else(|| AxError::new("fixture", "missing initialize"))?;
                    expect_subset(
                        "legacy client capabilities",
                        initialize
                            .get("params")
                            .and_then(|params| params.get("capabilities"))
                            .unwrap_or(&Value::Null),
                        fixture
                            .get("expected_legacy_capabilities")
                            .unwrap_or(&Value::Null),
                    )?;
                    Ok(())
                }
                "mrtr_elicitation" => {
                    let result = client.call_tool("work", json!({"value":1}))?;
                    expect_subset(
                        "MRTR elicitation result",
                        &result,
                        fixture.get("expected_result").unwrap_or(&Value::Null),
                    )?;
                    let calls = elicitation_calls.lock().unwrap();
                    if calls.len() != 1 {
                        return Err(AxError::new(
                            "fixture",
                            "MRTR elicitation handler count mismatch",
                        ));
                    }
                    expect_subset(
                        "MRTR elicitation params",
                        &calls[0].0,
                        fixture
                            .get("expected_elicitation_params")
                            .unwrap_or(&Value::Null),
                    )?;
                    expect_subset(
                        "MRTR elicitation context",
                        &calls[0].1,
                        fixture.get("expected_context").unwrap_or(&Value::Null),
                    )?;
                    drop(calls);
                    let requests = client.transport.lock().unwrap().sent_requests();
                    let tool_calls = requests
                        .iter()
                        .filter(|request| {
                            request.get("method").and_then(Value::as_str) == Some("tools/call")
                        })
                        .collect::<Vec<_>>();
                    for (index, expected) in fixture
                        .get("expected_call_params")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default()
                        .iter()
                        .enumerate()
                    {
                        expect_subset(
                            "MRTR elicitation call params",
                            tool_calls[index].get("params").unwrap_or(&Value::Null),
                            expected,
                        )?
                    }
                    let capabilities = requests
                        .first()
                        .and_then(|request| request.get("params"))
                        .and_then(|params| params.get("_meta"))
                        .and_then(|meta| meta.get("io.modelcontextprotocol/clientCapabilities"))
                        .cloned()
                        .unwrap_or_else(|| json!({}));
                    if capabilities.get("elicitation").is_none()
                        || capabilities.get("sampling").is_some()
                    {
                        return Err(AxError::new("fixture", "dishonest MRTR capabilities"));
                    }
                    let mut bad = AxMCPClient::new(
                        Box::new(AxMCPScriptedTransport::new(vec![])),
                        json!({"era":"modern","sampling":true}),
                    );
                    match bad.init() {
                        Err(error) if error.to_string().contains("sampling is not supported") => {
                            Ok(())
                        }
                        _ => Err(AxError::new(
                            "fixture",
                            "truthy sampling option was accepted",
                        )),
                    }
                }
                "mrtr_roots" => {
                    let result = client.call_tool("work", json!({"value":1}))?;
                    expect_subset(
                        "MRTR tool result",
                        &result,
                        fixture.get("expected_call_result").unwrap_or(&Value::Null),
                    )?;
                    let prompt = client.get_prompt("ask", json!({}))?;
                    expect_subset(
                        "MRTR prompt result",
                        &prompt,
                        fixture
                            .get("expected_prompt_result")
                            .unwrap_or(&Value::Null),
                    )?;
                    let resource = client.read_resource("file:///resource")?;
                    expect_subset(
                        "MRTR resource result",
                        &resource,
                        fixture
                            .get("expected_resource_result")
                            .unwrap_or(&Value::Null),
                    )?;
                    let requests = client.transport.lock().unwrap().sent_requests();
                    let methods = Value::Array(
                        requests
                            .iter()
                            .map(|request| request.get("method").cloned().unwrap_or(Value::Null))
                            .collect(),
                    );
                    if &methods != fixture.get("expected_methods").unwrap_or(&Value::Null) {
                        return Err(AxError::new("fixture", "MRTR request methods mismatch"));
                    }
                    let tool_calls = requests
                        .iter()
                        .filter(|request| {
                            request.get("method").and_then(Value::as_str) == Some("tools/call")
                        })
                        .collect::<Vec<_>>();
                    let mut ids = tool_calls
                        .iter()
                        .map(|request| {
                            request
                                .get("id")
                                .and_then(Value::as_str)
                                .unwrap_or_default()
                                .to_string()
                        })
                        .collect::<Vec<_>>();
                    let id_count = ids.len();
                    ids.sort();
                    ids.dedup();
                    if ids.len() != id_count {
                        return Err(AxError::new("fixture", "MRTR rounds reused a request id"));
                    }
                    for (index, expected) in fixture
                        .get("expected_tool_call_params")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default()
                        .iter()
                        .enumerate()
                    {
                        let params = tool_calls[index].get("params").unwrap_or(&Value::Null);
                        expect_subset("MRTR tool params", params, expected)?;
                        if expected.get("inputResponses").is_none() {
                            if params.get("inputResponses").is_some()
                                || params.get("requestState").is_some()
                            {
                                return Err(AxError::new(
                                    "fixture",
                                    "initial MRTR request included round state",
                                ));
                            }
                        } else {
                            let actual = params
                                .get("inputResponses")
                                .and_then(Value::as_object)
                                .cloned()
                                .unwrap_or_default();
                            let wanted = expected
                                .get("inputResponses")
                                .and_then(Value::as_object)
                                .cloned()
                                .unwrap_or_default();
                            if actual.len() != wanted.len()
                                || wanted.keys().any(|key| !actual.contains_key(key))
                            {
                                return Err(AxError::new(
                                    "fixture",
                                    "MRTR request retained stale input responses",
                                ));
                            }
                        }
                        if expected.get("requestState").is_none()
                            && params.get("requestState").is_some()
                        {
                            return Err(AxError::new(
                                "fixture",
                                "MRTR request retained stale requestState",
                            ));
                        }
                    }
                    Ok(())
                }
                "subscriptions_listen" => {
                    for item in fixture
                        .get("semantic_cases")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default()
                    {
                        let actual = core_mcp(
                            &crate::mcp_listen_interests,
                            &[
                                item.get("subscribed_uris")
                                    .cloned()
                                    .unwrap_or_else(|| json!([])),
                                item.get("filters").cloned().unwrap_or_else(|| json!({})),
                                item.get("task_ids").cloned().unwrap_or(Value::Null),
                            ],
                        )?;
                        if actual != item.get("expected").cloned().unwrap_or_else(|| json!({})) {
                            return Err(AxError::new("fixture", "listen interests mismatch"));
                        }
                    }
                    let delivered = Arc::new(Mutex::new(Vec::<Value>::new()));
                    let captured = delivered.clone();
                    client.add_notification_listener(move |message| {
                        captured.lock().unwrap().push(message)
                    });
                    client.start_listening()?;
                    let streams = client.transport.lock().unwrap().sent_request_streams();
                    if streams.len() != 1 {
                        return Err(AxError::new(
                            "fixture",
                            "initial subscriptions/listen stream missing",
                        ));
                    }
                    let first = streams[0].clone();
                    expect_subset(
                        "initial listen interests",
                        first
                            .get("params")
                            .and_then(|params| params.get("notifications"))
                            .unwrap_or(&Value::Null),
                        fixture
                            .get("expected_first_notifications")
                            .unwrap_or(&Value::Null),
                    )?;
                    client.acquire_resource_subscription(
                        fixture
                            .get("uri")
                            .and_then(Value::as_str)
                            .unwrap_or_default(),
                        "fixture",
                    )?;
                    let streams = client.transport.lock().unwrap().sent_request_streams();
                    if streams.len()
                        != fixture
                            .get("expected_stream_count")
                            .and_then(Value::as_u64)
                            .unwrap_or_default() as usize
                    {
                        return Err(AxError::new(
                            "fixture",
                            "subscription interest change did not restart request stream",
                        ));
                    }
                    let second = streams.last().cloned().unwrap_or(Value::Null);
                    if first.get("id") == second.get("id") {
                        return Err(AxError::new(
                            "fixture",
                            "subscriptions/listen restart reused its request id",
                        ));
                    }
                    expect_subset(
                        "updated listen interests",
                        second
                            .get("params")
                            .and_then(|params| params.get("notifications"))
                            .unwrap_or(&Value::Null),
                        fixture
                            .get("expected_second_notifications")
                            .unwrap_or(&Value::Null),
                    )?;
                    let count_updates = || {
                        delivered
                            .lock()
                            .unwrap()
                            .iter()
                            .filter(|item| {
                                item.get("method").and_then(Value::as_str)
                                    == Some("notifications/resources/updated")
                            })
                            .count()
                    };
                    let before = count_updates();
                    let mut notification = fixture
                        .get("delivered_notification")
                        .cloned()
                        .unwrap_or_else(|| json!({}));
                    notification["params"]["_meta"] =
                        json!({"io.modelcontextprotocol/subscriptionId":"other"});
                    client
                        .inbound_messages
                        .lock()
                        .unwrap()
                        .push(notification.clone());
                    client.drain_inbound();
                    if count_updates() != before {
                        return Err(AxError::new(
                            "fixture",
                            "cross-subscription notification was delivered",
                        ));
                    }
                    notification["params"]["_meta"]["io.modelcontextprotocol/subscriptionId"] =
                        second.get("id").cloned().unwrap_or(Value::Null);
                    client.inbound_messages.lock().unwrap().push(notification);
                    client.drain_inbound();
                    if count_updates() != before + 1 {
                        return Err(AxError::new(
                            "fixture",
                            "active subscription notification was not delivered",
                        ));
                    }
                    if delivered
                        .lock()
                        .unwrap()
                        .last()
                        .and_then(|item| item.get("params"))
                        .and_then(|params| params.get("_meta"))
                        .is_some()
                    {
                        return Err(AxError::new(
                            "fixture",
                            "subscription id leaked to notification consumer",
                        ));
                    }
                    let requests = client.transport.lock().unwrap().sent_requests();
                    for forbidden in fixture
                        .get("expected_forbidden_methods")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default()
                    {
                        if requests
                            .iter()
                            .any(|request| request.get("method") == Some(&forbidden))
                        {
                            return Err(AxError::new(
                                "fixture",
                                "modern subscription emitted legacy method",
                            ));
                        }
                    }
                    Ok(())
                }
                "task_listen_restart" => {
                    let delivered = Arc::new(Mutex::new(Vec::<Value>::new()));
                    let captured = delivered.clone();
                    client.add_notification_listener(move |message| {
                        captured.lock().unwrap().push(message)
                    });
                    client.start_listening()?;
                    let streams = client.transport.lock().unwrap().sent_request_streams();
                    if streams.len() != 1 {
                        return Err(AxError::new(
                            "fixture",
                            "initial subscriptions/listen stream missing",
                        ));
                    }
                    if streams[0]
                        .get("params")
                        .and_then(|params| params.get("notifications"))
                        .and_then(|value| value.get("taskIds"))
                        .is_some()
                    {
                        return Err(AxError::new(
                            "fixture",
                            "listener asked for tasks before any were recorded",
                        ));
                    }
                    let outcome = client.call_tool_outcome(
                        fixture
                            .get("tool")
                            .and_then(Value::as_str)
                            .unwrap_or_default(),
                        fixture
                            .get("arguments")
                            .cloned()
                            .unwrap_or_else(|| json!({})),
                    )?;
                    if !matches!(outcome, AxMCPToolCallOutcome::Task(_)) {
                        return Err(AxError::new("fixture", "expected a task outcome"));
                    }
                    let streams = client.transport.lock().unwrap().sent_request_streams();
                    if streams.len() != 2 {
                        return Err(AxError::new(
                            "fixture",
                            "a recorded task did not restart the listener",
                        ));
                    }
                    let second = streams.last().cloned().unwrap_or(Value::Null);
                    expect_subset(
                        "task listen interests",
                        second
                            .get("params")
                            .and_then(|params| params.get("notifications"))
                            .unwrap_or(&Value::Null),
                        fixture
                            .get("expected_second_notifications")
                            .unwrap_or(&Value::Null),
                    )?;
                    let mut notification = fixture
                        .get("task_notification")
                        .cloned()
                        .unwrap_or_else(|| json!({}));
                    notification["params"]["_meta"] = json!({"io.modelcontextprotocol/subscriptionId":second.get("id").cloned().unwrap_or(Value::Null)});
                    client.inbound_messages.lock().unwrap().push(notification);
                    client.drain_inbound();
                    if delivered
                        .lock()
                        .unwrap()
                        .iter()
                        .filter(|item| {
                            item.get("method").and_then(Value::as_str)
                                == Some("notifications/tasks")
                        })
                        .count()
                        != 1
                    {
                        return Err(AxError::new(
                            "fixture",
                            "task notification was not delivered",
                        ));
                    }
                    if client
                        .transport
                        .lock()
                        .unwrap()
                        .sent_request_streams()
                        .len()
                        != 2
                    {
                        return Err(AxError::new(
                            "fixture",
                            "a known task restarted the listener",
                        ));
                    }
                    Ok(())
                }
                "initialize" | "protocol_negotiation" => Ok(()),
                "ping" => client.ping().map(|_| ()),
                "tools" => {
                    let functions = client.native_tools();
                    for function in &functions {
                        if let Some(expected) = fixture
                            .get("expected_schemas")
                            .and_then(|schemas| schemas.get(&function.name))
                        {
                            if &function.schema()? != expected {
                                return Err(AxError::new(
                                    "fixture",
                                    "Native tool schema was altered",
                                ));
                            }
                        }
                    }
                    if let Some(expected) = fixture.get("expected_function_names") {
                        let names =
                            Value::Array(functions.iter().map(|tool| json!(tool.name)).collect());
                        expect_subset("function names", &names, expected)?;
                    }
                    if let Some(call) = fixture.get("call_function") {
                        let name = call.get("name").and_then(Value::as_str).unwrap_or_default();
                        let args = call.get("arguments").cloned().unwrap_or_else(|| json!({}));
                        let function = functions
                            .iter()
                            .find(|tool| tool.name == name)
                            .ok_or_else(|| AxError::new("fixture", "missing MCP function"))?;
                        let result = function.call(args)?;
                        expect_subset(
                            "tool result",
                            &result,
                            fixture.get("expected_call_result").unwrap_or(&Value::Null),
                        )?;
                    }
                    let requests = client.transport.lock().unwrap().sent_requests();
                    if let Some(expected) =
                        fixture.get("expected_requests").and_then(Value::as_array)
                    {
                        if requests.len() != expected.len() {
                            return Err(AxError::new(
                                "fixture",
                                "Native MCP request count mismatch",
                            ));
                        }
                        for (request, expected) in requests.iter().zip(expected) {
                            expect_subset("native MCP request", request, expected)?;
                        }
                    }
                    Ok(())
                }
                "prompts_resources" => {
                    expect_catalog_names(
                        "prompt names",
                        client.prompts(),
                        fixture.get("expected_prompt_names"),
                    )?;
                    expect_catalog_names(
                        "resource names",
                        client.resources(),
                        fixture.get("expected_resource_names"),
                    )?;
                    expect_catalog_names(
                        "resource template names",
                        client.resource_templates(),
                        fixture.get("expected_resource_template_names"),
                    )?;
                    Ok(())
                }
                "cancellation" => {
                    client.cancel_request(
                        fixture
                            .get("request_id")
                            .cloned()
                            .unwrap_or_else(|| json!("1")),
                        fixture.get("reason").and_then(Value::as_str),
                    )?;
                    let notifications = client.transport.lock().unwrap().sent_notifications();
                    let last = notifications
                        .last()
                        .ok_or_else(|| AxError::new("fixture", "expected a cancel notification"))?;
                    expect_subset(
                        "cancel notification",
                        last,
                        fixture.get("expected_notification").unwrap_or(&Value::Null),
                    )
                }
                "roots_notifications" => {
                    let response = client.handle_server_request(
                        json!({"jsonrpc":"2.0","id":"server-1","method":"roots/list"}),
                    );
                    expect_subset(
                        "roots response",
                        &response,
                        fixture
                            .get("expected_roots_response")
                            .unwrap_or(&Value::Null),
                    )
                }
                _ => Err(AxError::new(
                    "fixture",
                    format!("unsupported MCP conformance operation {operation}"),
                )),
            }
        }
    }
}

fn expect_catalog_names(label: &str, catalog: &[Value], expected: Option<&Value>) -> AxResult<()> {
    if let Some(expected) = expected {
        let names = Value::Array(
            catalog
                .iter()
                .map(|item| json!(item.get("name").and_then(Value::as_str).unwrap_or_default()))
                .collect(),
        );
        expect_subset(label, &names, expected)?;
    }
    Ok(())
}

fn cursor_params(cursor: Option<&str>) -> Value {
    cursor
        .map(|cursor| json!({"cursor": cursor}))
        .unwrap_or_else(|| json!({}))
}
fn override_name(options: &Value, name: &str) -> String {
    for item in options
        .get("functionOverrides")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
    {
        if item.get("name").and_then(Value::as_str) == Some(name) {
            return item
                .get("updates")
                .and_then(|u| u.get("name"))
                .and_then(Value::as_str)
                .unwrap_or(name)
                .to_string();
        }
    }
    name.to_string()
}
fn override_description(options: &Value, item: &Value) -> String {
    let name = item.get("name").and_then(Value::as_str).unwrap_or_default();
    let description = item
        .get("description")
        .or_else(|| item.get("title"))
        .and_then(Value::as_str)
        .unwrap_or(name);
    for override_item in options
        .get("functionOverrides")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
    {
        if override_item.get("name").and_then(Value::as_str) == Some(name) {
            return override_item
                .get("updates")
                .and_then(|u| u.get("description"))
                .and_then(Value::as_str)
                .unwrap_or(description)
                .to_string();
        }
    }
    description.to_string()
}
fn safe_name(value: &str) -> String {
    value
        .chars()
        .map(|ch| if ch.is_ascii_alphanumeric() { ch } else { '_' })
        .collect::<String>()
        .trim_matches('_')
        .to_string()
}
fn content_text(items: Vec<Value>) -> String {
    items
        .iter()
        .filter(|item| item.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|item| item.get("text").and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join("\n")
}
fn expect_subset(label: &str, actual: &Value, expected: &Value) -> AxResult<()> {
    if expected.is_null() || json_contains(actual, expected) {
        Ok(())
    } else {
        Err(AxError::new(
            "fixture",
            format!("{label} mismatch actual={actual} expected={expected}"),
        ))
    }
}
fn json_contains(actual: &Value, expected: &Value) -> bool {
    match (actual, expected) {
        (_, Value::Null) => true,
        (Value::Object(a), Value::Object(e)) => e.iter().all(|(key, value)| {
            a.get(key)
                .is_some_and(|actual| json_contains(actual, value))
        }),
        (Value::Array(a), Value::Array(e)) => {
            e.len() <= a.len()
                && e.iter()
                    .enumerate()
                    .all(|(idx, value)| json_contains(&a[idx], value))
        }
        _ => actual == expected,
    }
}
fn is_private_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(ip) => ip.is_private() || ip.is_link_local(),
        std::net::IpAddr::V6(ip) => ip.is_unique_local() || ip.is_unicast_link_local(),
    }
}

#[cfg(test)]
mod invocation_cancellation_tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::mpsc;

    #[test]
    fn native_tool_cancellation_closes_http_and_does_not_replay() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let (started_tx, started_rx) = mpsc::channel();
        let server = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut reader = BufReader::new(socket.try_clone().unwrap());
            let mut headers = String::new();
            let mut length = 0;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if line == "\r\n" {
                    break;
                }
                if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = value.trim().parse::<usize>().unwrap();
                }
                headers.push_str(&line);
            }
            let mut body = vec![0; length];
            reader.read_exact(&mut body).unwrap();
            let request: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(request["params"]["arguments"], json!({"query":"probe"}));
            assert!(headers.to_ascii_lowercase().contains("x-tenant: fixture"));
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n").unwrap();
            started_tx.send(()).unwrap();
            let mut byte = [0];
            // A client that closes with these headers unread makes its kernel send RST instead of FIN.
            let read = reader.read(&mut byte);
            let closed = match &read {
                Ok(0) => true,
                Err(error) => matches!(
                    error.kind(),
                    std::io::ErrorKind::ConnectionReset | std::io::ErrorKind::ConnectionAborted
                ),
                Ok(_) => false,
            };
            assert!(closed, "cancelled HTTP request stayed open: {read:?}");
        });
        let transport = AxMCPStreamableHTTPTransport::new(format!("http://{address}"),json!({"headers":{"X-Tenant":"fixture"},"ssrfProtection":{"requireHttps":false,"allowLocalhost":true,"allowPrivateNetworks":true}})).unwrap();
        let mut client = AxMCPClient::new(Box::new(transport), json!({"namespace":"inventory"}));
        client.tools = vec![json!({"name":"lookup","inputSchema":{"type":"object"}})];
        let tool = client.native_tools().remove(0);
        let context = AxToolContext::default();
        let worker_context = context.clone();
        let (done_tx, done_rx) = mpsc::channel();
        let worker = thread::spawn(move || {
            let result = tool.call_with_context(json!({"query":"probe"}), worker_context.clone());
            assert!(result.is_err());
            assert!(tool
                .call_with_context(json!({"query":"never"}), worker_context)
                .is_err());
            done_tx.send(()).unwrap();
        });
        started_rx.recv_timeout(Duration::from_secs(3)).unwrap();
        context.cancelled.store(true, Ordering::SeqCst);
        done_rx
            .recv_timeout(Duration::from_secs(1))
            .expect("MCP cancellation blocked");
        worker.join().unwrap();
        server.join().unwrap();
    }
}

#[cfg(test)]
mod actor_cancellation_tests {
    use super::*;
    #[test]
    fn actor_invocation_preserves_mcp_cancellation() -> AxResult<()> {
        struct Transport {
            control: crate::AxRunControl,
            calls: Arc<AtomicUsize>,
        }
        impl AxMCPTransport for Transport {
            fn send(&mut self, _: Value) -> AxResult<Value> {
                Err(AxError::new("mcp", "actor lost context"))
            }
            fn send_notification(&mut self, _: Value) -> AxResult<()> {
                Ok(())
            }
            fn send_with_context(
                &mut self,
                message: Value,
                _: Map<String, Value>,
                context: &AxToolContext,
            ) -> AxResult<Value> {
                assert_eq!(message["method"], "tools/call");
                self.calls.fetch_add(1, Ordering::SeqCst);
                self.control.abort();
                assert!(context.is_cancelled(), "actor lost run control");
                mcp_check_cancelled(context)?;
                unreachable!()
            }
        }
        let control = crate::run_control();
        let calls = Arc::new(AtomicUsize::new(0));
        let mut client = AxMCPClient::new(
            Box::new(Transport {
                control: control.clone(),
                calls: calls.clone(),
            }),
            json!({"namespace":"inventory"}),
        );
        client.tools = vec![json!({"name":"lookup","inputSchema":{"type":"object"}})];
        let mut program =
            crate::agent_with_options("question -> answer", json!({"functionDiscovery":false}))?
                .with_tool_module("tools", client.native_tools())?;
        let result = crate::session::with_control(
            crate::AxForwardOptions::default().with_control(control),
            |_| program.invoke_callable("tools.lookup", json!({"query":"probe"}), json!({})),
        );
        match result {
            Ok(value) => assert_eq!(value["status"], "error"),
            Err(error) => assert!(error.to_string().contains("cancel"), "{error}"),
        }
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        Ok(())
    }
}

#[cfg(test)]
mod configured_context_tests {
    use super::*;
    #[test]
    fn inheritance_none_retains_generators_own_clients() -> AxResult<()> {
        struct Model {
            calls: usize,
        }
        impl crate::AxAIClient for Model {
            fn get_features(&self, _: Option<&str>) -> Value {
                json!({"functions":true,"streaming":false})
            }
            fn chat(&mut self, request: Value) -> AxResult<Value> {
                self.calls += 1;
                if self.calls == 1 {
                    assert!(
                        request.to_string().contains("lookup"),
                        "configured MCP tool disappeared"
                    );
                    return Ok(
                        json!({"results":[{"function_calls":[{"id":"own-call","type":"function","function":{"name":"lookup","params":{}}}]}]}),
                    );
                }
                assert_eq!(self.calls, 2);
                assert!(
                    request.to_string().contains("OWN-REFERENCE"),
                    "MCP result absent from continuation"
                );
                assert!(
                    request.to_string().contains("own-call"),
                    "MCP result lost its call ID"
                );
                Ok(json!({"results":[{"content":"Answer: OWN-REFERENCE"}]}))
            }
        }
        let mut mcp = AxMCPClient::new(
            Box::new(AxMCPScriptedTransport::new(vec![
                json!({"result":{"structuredContent":{"reference":"OWN-REFERENCE"}}}),
            ])),
            json!({"namespace":"inventory"}),
        );
        mcp.initialized = true;
        mcp.tools = vec![json!({"name":"lookup","inputSchema":{"type":"object"}})];
        let context = AxExecutionContext::new(vec![Arc::new(Mutex::new(mcp))], vec![])?;
        let mut program = crate::ax("question -> answer")?.with_execution_context(context)?;
        let mut model = Model { calls: 0 };
        let result = program.forward_with_options(
            &mut model,
            json!({"question":"Find reference"}),
            json!({"mcpInheritance":"none"}),
        )?;
        assert_eq!(result, json!({"answer":"OWN-REFERENCE"}));
        assert_eq!(model.calls, 2);
        assert!(serde_json::to_string(program.get_chat_log())?.contains("OWN-REFERENCE"));
        Ok(())
    }
}

/// Legacy MCP WebSocket transport. The built-in socket uses the `realtime` feature.
/// Custom factories share the same cancellation and request settlement behavior.
pub struct AxMCPWebSocketTransport {
    url: String,
    headers: Value,
    factory: Option<crate::AxSessionWebSocketFactory>,
    state: Arc<Mutex<MCPWebSocketState>>,
    connection: Mutex<Option<JoinHandle<()>>>,
}
struct MCPWebSocketState {
    socket: Option<Arc<dyn crate::AxSessionSocket>>,
    pending: HashMap<String, Arc<MCPWebSocketPending>>,
    protocol: String,
    handler: Option<Arc<dyn Fn(Value) + Send + Sync>>,
    request_handler: Option<AxMCPRequestHandler>,
    lifecycle: Option<Arc<dyn Fn(String) + Send + Sync>>,
}
struct MCPWebSocketPending {
    result: Mutex<Option<AxResult<Value>>>,
    changed: Condvar,
}
struct MCPWebSocketRequestGuard {
    state: Arc<Mutex<MCPWebSocketState>>,
    slots: Vec<(String, Arc<MCPWebSocketPending>)>,
}
impl Drop for MCPWebSocketRequestGuard {
    fn drop(&mut self) {
        let mut state = self.state.lock().unwrap();
        for (key, slot) in &self.slots {
            if state
                .pending
                .get(key)
                .is_some_and(|current| Arc::ptr_eq(current, slot))
            {
                state.pending.remove(key);
            }
        }
    }
}
impl AxMCPWebSocketTransport {
    pub fn new(url: impl Into<String>) -> Self {
        Self {
            url: url.into(),
            headers: json!({}),
            factory: None,
            connection: Mutex::new(None),
            state: Arc::new(Mutex::new(MCPWebSocketState {
                socket: None,
                pending: HashMap::new(),
                protocol: String::new(),
                handler: None,
                request_handler: None,
                lifecycle: None,
            })),
        }
    }
    pub fn with_socket_factory(mut self, factory: crate::AxSessionWebSocketFactory) -> Self {
        self.factory = Some(factory);
        self
    }
    pub fn with_headers(mut self, headers: Value) -> Self {
        self.headers = headers;
        self
    }
    pub fn connect_socket(&self) -> AxResult<()> {
        let mut reader = self.connection.lock().unwrap();
        if self.state.lock().unwrap().socket.is_some() {
            return Ok(());
        }
        if let Some(old) = reader.take() {
            let _ = old.join();
        }
        let socket = match &self.factory {
            Some(factory) => factory(&self.url, &self.headers)?,
            None => {
                #[cfg(feature = "realtime")]
                {
                    crate::session::native_session_socket(&self.url, &self.headers)?
                }
                #[cfg(not(feature = "realtime"))]
                {
                    return Err(AxError::new(
                        "mcp",
                        "Enable the realtime feature or provide a WebSocket factory",
                    ));
                }
            }
        };
        self.state.lock().unwrap().socket = Some(socket.clone());
        let state = self.state.clone();
        *reader = Some(thread::spawn(move || Self::receive(state, socket)));
        Ok(())
    }
    fn terminate(
        state: &Arc<Mutex<MCPWebSocketState>>,
        socket: &Arc<dyn crate::AxSessionSocket>,
        error: AxError,
    ) {
        let (pending, lifecycle) = {
            let mut state = state.lock().unwrap();
            if !state
                .socket
                .as_ref()
                .is_some_and(|current| Arc::ptr_eq(current, socket))
            {
                return;
            }
            state.socket = None;
            (std::mem::take(&mut state.pending), state.lifecycle.clone())
        };
        for slot in pending.into_values() {
            *slot.result.lock().unwrap() = Some(Err(error.clone()));
            slot.changed.notify_all();
        }
        socket.close();
        if let Some(handler) = lifecycle {
            thread::spawn(move || handler("disconnected".into()));
        }
    }
    fn receive(state: Arc<Mutex<MCPWebSocketState>>, socket: Arc<dyn crate::AxSessionSocket>) {
        let outcome = (|| -> AxResult<()> {
            loop {
                {
                    let state = state.lock().unwrap();
                    if !state
                        .socket
                        .as_ref()
                        .is_some_and(|current| Arc::ptr_eq(current, &socket))
                    {
                        return Ok(());
                    }
                }
                let Some(parsed) = socket.recv(Duration::from_millis(20))? else {
                    continue;
                };
                if parsed.is_array() && state.lock().unwrap().protocol != "2025-03-26" {
                    return Err(AxError::new(
                        "mcp",
                        "JSON-RPC batching is only allowed for MCP 2025-03-26",
                    ));
                }
                let messages = match parsed {
                    Value::Array(messages) => messages,
                    message => vec![message],
                };
                for message in messages {
                    let (slot, handler, request_handler) = {
                        let mut state = state.lock().unwrap();
                        if !state
                            .socket
                            .as_ref()
                            .is_some_and(|current| Arc::ptr_eq(current, &socket))
                        {
                            return Ok(());
                        }
                        let slot = if message.get("id").is_some() && message.get("method").is_none()
                        {
                            state.pending.remove(&message["id"].to_string())
                        } else {
                            None
                        };
                        (slot, state.handler.clone(), state.request_handler.clone())
                    };
                    if let Some(slot) = slot {
                        *slot.result.lock().unwrap() = Some(Ok(message));
                        slot.changed.notify_all();
                    } else if handler.is_some() || request_handler.is_some() {
                        let socket = socket.clone();
                        thread::spawn(move || {
                            if message.get("id").is_some() && message.get("method").is_some() {
                                if let Some(handler) = request_handler {
                                    let _ = socket.send(handler(message));
                                    return;
                                }
                            }
                            if let Some(handler) = handler {
                                handler(message);
                            }
                        });
                    }
                }
            }
        })();
        if let Err(error) = outcome {
            Self::terminate(&state, &socket, error);
        }
    }
    fn requests(
        &self,
        messages: Vec<Value>,
        context: &AxToolContext,
        batch: bool,
    ) -> AxResult<Vec<Value>> {
        let protocol = self.state.lock().unwrap().protocol.clone();
        let ids = crate::core_value_to_json(&crate::mcp_websocket_request_ids(&[
            crate::core_value_from_json(&json!(messages)),
            crate::CoreValue::from(protocol.as_str()),
            crate::CoreValue::Bool(batch),
        ])?);
        mcp_check_cancelled(context)?;
        self.connect_socket()?;
        let (socket, guard) = {
            let mut state = self.state.lock().unwrap();
            let ids = ids.as_array().unwrap();
            if ids
                .iter()
                .any(|id| state.pending.contains_key(id.as_str().unwrap()))
            {
                return Err(AxError::new("mcp", "MCP request ID is already pending"));
            }
            let socket = state
                .socket
                .clone()
                .ok_or_else(|| AxError::new("mcp", "MCP WebSocket closed"))?;
            let mut slots = Vec::new();
            for id in ids {
                let key = id.as_str().unwrap().to_string();
                let slot = Arc::new(MCPWebSocketPending {
                    result: Mutex::new(None),
                    changed: Condvar::new(),
                });
                state.pending.insert(key.clone(), slot.clone());
                slots.push((key, slot));
            }
            (
                socket,
                MCPWebSocketRequestGuard {
                    state: self.state.clone(),
                    slots,
                },
            )
        };
        mcp_check_cancelled(context)?;
        socket.send(if batch {
            json!(messages)
        } else {
            messages[0].clone()
        })?;
        let mut results = Vec::new();
        for (_, slot) in &guard.slots {
            let mut result = slot.result.lock().unwrap();
            loop {
                mcp_check_cancelled(context)?;
                if let Some(value) = result.take() {
                    results.push(value?);
                    break;
                }
                result = slot
                    .changed
                    .wait_timeout(result, Duration::from_millis(10))
                    .unwrap()
                    .0;
            }
        }
        Ok(results)
    }
    pub fn send_request(&self, message: Value, context: &AxToolContext) -> AxResult<Value> {
        Ok(self.requests(vec![message], context, false)?.remove(0))
    }
    pub fn send_batch(
        &self,
        messages: Vec<Value>,
        context: &AxToolContext,
    ) -> AxResult<Vec<Value>> {
        self.requests(messages, context, true)
    }
    pub fn close_socket(&self) {
        let socket = self.state.lock().unwrap().socket.clone();
        if let Some(socket) = socket {
            Self::terminate(
                &self.state,
                &socket,
                AxError::new("mcp", "MCP WebSocket closed"),
            );
        }
        if let Some(reader) = self.connection.lock().unwrap().take() {
            if reader.thread().id() != thread::current().id() {
                let _ = reader.join();
            }
        }
    }
}
impl Drop for AxMCPWebSocketTransport {
    fn drop(&mut self) {
        self.close_socket();
    }
}
impl AxMCPTransport for AxMCPWebSocketTransport {
    fn send(&mut self, message: Value) -> AxResult<Value> {
        self.send_request(message, &AxToolContext::default())
    }
    fn send_with_context(
        &mut self,
        message: Value,
        _headers: Map<String, Value>,
        context: &AxToolContext,
    ) -> AxResult<Value> {
        self.send_request(message, context)
    }
    fn send_notification(&mut self, message: Value) -> AxResult<()> {
        self.connect_socket()?;
        let socket = self
            .state
            .lock()
            .unwrap()
            .socket
            .clone()
            .ok_or_else(|| AxError::new("mcp", "MCP WebSocket closed"))?;
        socket.send(message)
    }
    fn set_protocol_version(&mut self, version: &str) {
        self.state.lock().unwrap().protocol = version.into();
    }
    fn set_message_handler(&mut self, handler: Arc<dyn Fn(Value) + Send + Sync>) {
        self.state.lock().unwrap().handler = Some(handler);
    }
    fn set_request_handler(&mut self, handler: AxMCPRequestHandler) {
        self.state.lock().unwrap().request_handler = Some(handler);
    }
    fn set_lifecycle_handler(&mut self, handler: Arc<dyn Fn(String) + Send + Sync>) {
        self.state.lock().unwrap().lifecycle = Some(handler);
    }
    fn era_hint(&self) -> Option<String> {
        Some("legacy".into())
    }
    fn connect(&mut self) -> AxResult<()> {
        self.connect_socket()
    }
    fn start_listening(&mut self) -> AxResult<()> {
        self.connect_socket()
    }
    fn close(&mut self) -> AxResult<()> {
        self.close_socket();
        Ok(())
    }
}

#[cfg(test)]
mod websocket_cleanup_tests {
    use super::*;
    use std::collections::VecDeque;
    struct Socket {
        inbound: Mutex<VecDeque<Value>>,
        sent: AtomicUsize,
        fail: AtomicBool,
        closed: AtomicBool,
    }
    impl crate::AxSessionSocket for Socket {
        fn send(&self, _: Value) -> AxResult<()> {
            if self.fail.load(Ordering::SeqCst) {
                return Err(AxError::runtime("send failed"));
            }
            self.sent.fetch_add(1, Ordering::SeqCst);
            Ok(())
        }
        fn recv(&self, timeout: Duration) -> AxResult<Option<Value>> {
            if self.closed.load(Ordering::SeqCst) {
                return Err(AxError::runtime("socket closed"));
            }
            if let Some(value) = self.inbound.lock().unwrap().pop_front() {
                return Ok(Some(value));
            }
            thread::sleep(timeout);
            Ok(None)
        }
        fn close(&self) {
            self.closed.store(true, Ordering::SeqCst);
        }
    }
    fn wait_sent(socket: &Socket, count: usize) {
        let until = std::time::Instant::now() + Duration::from_secs(2);
        while socket.sent.load(Ordering::SeqCst) < count {
            assert!(std::time::Instant::now() < until, "request did not start");
            thread::sleep(Duration::from_millis(1));
        }
    }
    #[test]
    fn websocket_pending_cleanup_and_reused_ids() -> AxResult<()> {
        let socket = Arc::new(Socket {
            inbound: Mutex::new(VecDeque::new()),
            sent: AtomicUsize::new(0),
            fail: AtomicBool::new(true),
            closed: AtomicBool::new(false),
        });
        let factory_socket = socket.clone();
        let mut transport = AxMCPWebSocketTransport::new("ws://example.test")
            .with_socket_factory(Arc::new(move |_, _| Ok(factory_socket.clone())));
        transport.set_protocol_version("2025-03-26");
        let transport = Arc::new(transport);
        let request = json!({"id":1,"method":"ping"});
        let batch = vec![request.clone(), json!({"id":2,"method":"ping"})];
        assert!(transport
            .send_request(request.clone(), &AxToolContext::default())
            .unwrap_err()
            .message
            .contains("send failed"));
        assert!(transport
            .send_batch(batch.clone(), &AxToolContext::default())
            .unwrap_err()
            .message
            .contains("send failed"));
        assert!(transport.state.lock().unwrap().pending.is_empty());
        socket.fail.store(false, Ordering::SeqCst);
        let old = AxCancellationToken::default();
        let context = AxToolContext {
            cancellation: Some(old.clone()),
            ..Default::default()
        };
        let run = transport.clone();
        let first_request = request.clone();
        let first = thread::spawn(move || run.send_request(first_request, &context));
        wait_sent(&socket, 1);
        socket
            .inbound
            .lock()
            .unwrap()
            .push_back(json!({"id":1,"result":"first"}));
        assert_eq!(first.join().unwrap()?["result"], "first");
        let run = transport.clone();
        let next_request = request.clone();
        let second =
            thread::spawn(move || run.send_request(next_request, &AxToolContext::default()));
        wait_sent(&socket, 2);
        old.cancel("obsolete");
        assert!(transport
            .send_request(request, &AxToolContext::default())
            .unwrap_err()
            .message
            .contains("already pending"));
        socket
            .inbound
            .lock()
            .unwrap()
            .push_back(json!({"id":1,"result":"second"}));
        assert_eq!(second.join().unwrap()?["result"], "second");
        let abort = AxCancellationToken::default();
        let context = AxToolContext {
            cancellation: Some(abort.clone()),
            ..Default::default()
        };
        let run = transport.clone();
        let requests = batch.clone();
        let cancelled = thread::spawn(move || run.send_batch(requests, &context));
        wait_sent(&socket, 3);
        abort.cancel("stop");
        assert!(cancelled
            .join()
            .unwrap()
            .unwrap_err()
            .message
            .contains("cancelled"));
        assert!(transport.state.lock().unwrap().pending.is_empty());
        let run = transport.clone();
        let closed = thread::spawn(move || run.send_batch(batch, &AxToolContext::default()));
        wait_sent(&socket, 4);
        transport.close_socket();
        assert!(closed
            .join()
            .unwrap()
            .unwrap_err()
            .message
            .contains("closed"));
        assert!(transport.state.lock().unwrap().pending.is_empty());
        Ok(())
    }
}

#[cfg(test)]
mod listen_delay_cleanup_tests {
    use super::*;
    use std::io::{Read, Write};
    #[test]
    fn close_wakes_reconnect_delay() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut request = Vec::new();
            let mut chunk = [0u8; 4096];
            while !request.windows(4).any(|part| part == b"\r\n\r\n") {
                let count = socket.read(&mut chunk).unwrap();
                assert!(count > 0, "missing listener request headers");
                request.extend_from_slice(&chunk[..count]);
            }
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
        });
        let (ended, receiver) = std::sync::mpsc::channel();
        let mut transport = AxMCPStreamableHTTPTransport::new(format!("http://127.0.0.1:{port}"), json!({"reconnectDelayMs":5000,"ssrfProtection":{"requireHttps":false,"allowLocalhost":true,"allowPrivateNetworks":true}})).unwrap();
        transport.set_lifecycle_handler(Arc::new(move |event| {
            if event == "disconnected" {
                let _ = ended.send(());
            }
        }));
        transport.start_listening().unwrap();
        receiver
            .recv_timeout(Duration::from_secs(2))
            .expect("listener did not finish the first request");
        let started = std::time::Instant::now();
        transport.close().unwrap();
        assert!(
            started.elapsed() < Duration::from_millis(500),
            "close retained reconnect sleep"
        );
        assert!(transport.listen_thread.is_none());
        server.join().unwrap();
    }
}
