#include "axllm/axllm.hpp"
#include "axllm/mcp.hpp"
#include <iostream>
#include <future>
#include <typeinfo>
using namespace axllm;
struct Gate {
  std::mutex mutex;std::condition_variable ready;bool started=false,released=false;std::atomic<int> calls{0};
};
static Value completed(const std::string& id,const std::string& answer){return object({{"type","response.completed"},{"response",object({{"id",id},{"model","gpt-6-astra"},{"output",Value(Array{object({{"type","message"},{"id","msg-"+id},{"content",Value(Array{object({{"type","output_text"},{"text",answer}})})}})})}})}});}
class GatedTransport final:public Transport {
 public:
  std::shared_ptr<Gate> gate;std::atomic<int> requests{0};
  explicit GatedTransport(std::shared_ptr<Gate> gate):gate(std::move(gate)){}
  Value call(Value) override{throw std::runtime_error("Expected incremental streaming");}
  void stream(Value request,AxTransportStreamHandler handler) override{
    Value payload=Core::get(request,"json");int number=++requests;
    if(number==1){
      Value tools=Core::get(payload,"tools");if(!Core::truthy(Core::get(Core::get(tools,0),"async")))throw std::runtime_error("Background tool was not declared async");
      handler(object({{"type","response.created"},{"response",object({{"id","r1"}})}}));
      handler(object({{"type","response.function_call_arguments.delta"},{"item_id","i1"},{"delta","{"}}));
      if(gate->calls.load()!=0)throw std::runtime_error("Partial arguments executed a tool");
      Value event=object({{"type","response.output_item.done"},{"item",object({{"type","function_call"},{"id","i1"},{"call_id","c1"},{"name","lookup"},{"arguments","{}"}})}});
      handler(event);handler(event);
      {std::unique_lock<std::mutex> lock(gate->mutex);if(!gate->ready.wait_for(lock,std::chrono::seconds(5),[&]{return gate->started;}))throw std::runtime_error("Tool did not start while model stream was open");gate->released=true;gate->ready.notify_all();}
      handler(completed("r1","Answer: provisional"));return;
    }
    if(number!=2)throw std::runtime_error("Work was replayed");
    if(stringify(Core::get(payload,"previous_response_id"))!="\"r1\"")throw std::runtime_error("Lost response ID");
    Value expected=Value(Array{object({{"type","function_call_output"},{"call_id","c1"},{"output","REF-42"}})});
    if(stringify(Core::get(payload,"input"))!=stringify(expected))throw std::runtime_error("Result not incorporated exactly once");
    handler(completed("r2","Answer: REF-42"));
  }
};

class FlowTransport final:public Transport {
 public:
  std::atomic<int> requests{0};
  Value call(Value) override{throw std::runtime_error("Expected streaming");}
  void stream(Value request,AxTransportStreamHandler handler) override{
    Value body=Core::get(request,"json");
    if(stringify(Core::get(body,"model"))!="\"gpt-6-astra\"")throw std::runtime_error("Alias was not resolved");
    if(++requests%2==1){
      if(Core::truthy(Core::get(body,"previous_response_id")))throw std::runtime_error("Node inherited another conversation");
      handler(object({{"type","response.completed"},{"response",object({{"id","node-start"},{"model","gpt-6-astra"},{"output",Value(Array{object({{"type","function_call"},{"id","item"},{"call_id","same-call"},{"name","lookup"},{"arguments","{\"query\":\"REF-42\"}"}})})}})}}));
    }else{
      if(stringify(Core::get(body,"previous_response_id"))!="\"node-start\"")throw std::runtime_error("Lost node response ID");
      Value input=Core::get(body,"input");
      if(stringify(Core::get(Core::get(input,0),"role"))!="\"user\"" || stringify(Core::get(input,1))!=stringify(object({{"type","function_call_output"},{"call_id","same-call"},{"output","REF-42"}})))throw std::runtime_error("Lost scoped update or result");
      handler(completed("node-final","Answer: REF-42"));
    }
  }
};
class SteeringSocket final:public RealtimeTransport {
 public:
  std::mutex mutex;std::condition_variable ready;std::deque<Value> incoming;std::vector<Value> sent;bool closed=false,pending=false;
  void send(const Value& event)override{
    std::lock_guard<std::mutex> lock(mutex);sent.push_back(event);
    if(pending){incoming.push_back(object({{"type","response.created"},{"response",object({{"id","pending"}})}}));incoming.push_back(object({{"type","response.output_item.done"},{"item",object({{"type","function_call"},{"id","item"},{"call_id","pending-call"},{"name","lookup"},{"arguments","{}"}})}}));ready.notify_all();return;}
    if(stringify(Core::get(event,"type"))=="\"response.create\"") {
      if(!Core::get(event,"stream").is_null())throw std::runtime_error("WebSocket create retained stream");
      incoming.push_back(object({{"type","response.created"},{"response",object({{"id","parent"}})}}));
      incoming.push_back(object({{"type","response.output_text.delta"},{"delta","provisional"}}));
    }else{
      if(stringify(Core::get(event,"type"))!="\"response.steer\"" || stringify(Core::get(event,"previous_response_id"))!="\"parent\"")throw std::runtime_error("Invalid steering");
      Value ack=object({{"type","response.steer.accepted"},{"steer",object({{"id","s1"},{"previous_response_id","parent"}})}});incoming.push_back(ack);incoming.push_back(ack);
      incoming.push_back(object({{"type","response.incomplete"},{"response",object({{"id","parent"},{"model","gpt-6-astra"},{"output",Value::array()},{"incomplete_details",object({{"reason","steered"}})},{"usage",object({{"input_tokens",3},{"output_tokens",2}})}})}}));
      incoming.push_back(object({{"type","response.created"},{"response",object({{"id","successor"}})}}));
      incoming.push_back(completed("successor","Answer: CORRECTED"));
    }
    ready.notify_all();
  }
  bool recv(Value& out)override{std::unique_lock<std::mutex> lock(mutex);if(!ready.wait_for(lock,std::chrono::seconds(5),[&]{return closed||!incoming.empty();})||closed)return false;out=incoming.front();incoming.pop_front();return true;}
  void close()override{std::lock_guard<std::mutex> lock(mutex);closed=true;ready.notify_all();}
};
class AgentSessionTransport final:public Transport {
 public:
  std::shared_ptr<Gate> gate;std::atomic<int> requests{0};explicit AgentSessionTransport(std::shared_ptr<Gate> value):gate(value){}
  Value call(Value request)override{
    int number=++requests;Value body=Core::get(request,"json");for(const auto& tool:Core::iter(Core::get(body,"tools",Value::array())))if(Core::truthy(Core::get(tool,"async")))throw std::runtime_error("Actor authority leaked to another stage");
    if(number==1)return Core::get(completed("distiller","{\"completion\":{\"type\":\"final\",\"args\":[\"Find reference\",{}]}}"),"response");
    if(number!=4||stringify(body).find("REF-42")==std::string::npos)throw std::runtime_error("Responder ran before final incorporation");return Core::get(completed("responder","Answer: REF-42"),"response");
  }
  void stream(Value request,AxTransportStreamHandler handler)override{
    int number=++requests;Value body=Core::get(request,"json");if(number==1||number==2||number==5||number==6){
      for(const auto& t:Core::iter(Core::get(body,"tools",Value::array())))if(Core::truthy(Core::get(t,"async")))throw std::runtime_error("Actor authority leaked");
      std::string stage=number<3?"distiller":"responder",suffix=(number==1||number==5)?"-start":"-final";
      if(number==2||number==6){std::string input=stringify(Core::get(body,"input"));if(display(Core::get(body,"previous_response_id"))!=stage+"-start"||input.find("ROOT-GUIDANCE")==std::string::npos||(input.find("RESPONDER-ONLY")!=std::string::npos)!=(number==6))throw std::runtime_error("Scoped stage update mismatch");}
      if(number==5&&stringify(body).find("REF-42")==std::string::npos)throw std::runtime_error("Responder started before incorporation");
      handler(completed(stage+suffix,number<3?"{\"completion\":{\"type\":\"final\",\"args\":[\"Find reference\",{}]}}":"Answer: REF-42"));return;
    }
    if(number==3){Value tool=Core::get(Core::get(body,"tools"),0);if(stringify(Core::get(tool,"name"))!="\"tools_lookup\""||!Core::truthy(Core::get(tool,"async")))throw std::runtime_error("Missing native actor tool");
      handler(object({{"type","response.output_item.done"},{"item",object({{"type","function_call"},{"id","item"},{"call_id","agent-call"},{"name","tools_lookup"},{"arguments","{\"query\":\"REF-42\"}"}})}}));
      {std::unique_lock<std::mutex> lock(gate->mutex);if(!gate->ready.wait_for(lock,std::chrono::seconds(2),[&]{return gate->started;}))throw std::runtime_error("Agent handler did not overlap model work");gate->released=true;gate->ready.notify_all();}
      handler(completed("executor1","{\"completion\":{\"type\":\"final\",\"args\":[\"Report reference\",{\"answer\":\"provisional\"}]}}"));return;
    }
    if(number!=4||stringify(Core::get(body,"previous_response_id"))!="\"executor1\""||stringify(Core::get(body,"input")).find("REF-42")==std::string::npos)throw std::runtime_error("Lost native tool result");
    std::string updates=stringify(Core::get(body,"input"));if(updates.find("ROOT-GUIDANCE")==std::string::npos||updates.find("RESPONDER-ONLY")!=std::string::npos||updates.find("configuration_update")==std::string::npos||updates.find("medium")==std::string::npos)throw std::runtime_error("Missing executor update");
    handler(completed("executor2","{\"completion\":{\"type\":\"final\",\"args\":[\"Report reference\",{\"answer\":\"REF-42\"}]}}"));
  }
};
void native_agent(){
  auto control=run_control();control.steer("ROOT-GUIDANCE");control.steer("RESPONDER-ONLY","root/responder");control.set_thinking_token_budget("medium","root/executor");
  auto gate=std::make_shared<Gate>();auto transport=std::make_shared<AgentSessionTransport>(gate);auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"}}));dynamic_cast<OpenAICompatibleClient&>(*client).shared_transport(transport);
  Tool lookup("lookup","Lookup",object({{"type","object"},{"properties",object({{"query",object({{"type","string"}})}})},{"required",Value(Array{"query"})}}),[gate](Value args){++gate->calls;std::unique_lock<std::mutex> lock(gate->mutex);gate->started=true;gate->ready.notify_all();if(!gate->ready.wait_for(lock,std::chrono::seconds(2),[&]{return gate->released;}))throw std::runtime_error("Agent model did not overlap tool");return Core::get(args,"query");});lookup.execution("background");
  auto program=agent("question -> answer",object({{"actorMode","completion"},{"directResponse","off"}}));program.add_tool_module("tools",std::vector<Tool>{lookup});Value result=program.forward(*client,object({{"question","Find reference"}}),object({{"control",control.value()}}));
  if(stringify(Core::get(result,"answer"))!="\"REF-42\""||gate->calls.load()!=1||transport->requests.load()!=6)throw std::runtime_error("Invalid native agent result");
  Value activity=Value::array();for(const auto& entry:Core::iter(program.get_action_log()))if(stringify(Core::get(entry,"type"))=="\"function_call\"")Core::append(activity,entry);
  if(Core::iter(activity).size()!=1||stringify(Core::get(Core::get(activity,0),"qualified_name"))!="\"tools.lookup\""||stringify(Core::get(Core::get(activity,0),"call_id"))!="\"agent-call\"")throw std::runtime_error("Lost native activity: "+stringify(activity));
  Value duplicate=program.invoke_callable("tools.lookup",object({{"query","REF-42"}}));if(stringify(Core::get(duplicate,"status"))!="\"error\""||gate->calls.load()!=1)throw std::runtime_error("Native call replayed through actor machinery");
  std::cout<<"cpp native agent tools, authority boundaries, action logs, and duplicate prevention passed\n";
}
// An agent stream under a run control on a session-capable client runs each
// stage in its own native session; the responder streams its session's partial
// output as deltas, and the run reports its lifecycle at root and each stage
// at root/<stage>.
class AgentStreamTransport final:public Transport {
 public:
  std::atomic<int> requests{0};
  std::string answer(int number){
    if(number==1)return "{\"completion\":{\"type\":\"final\",\"args\":[\"Find reference\",{}]}}";
    if(number==2)return "{\"completion\":{\"type\":\"final\",\"args\":[\"Report reference\",{\"answer\":\"REF-42\"}]}}";
    if(number==3)return "Answer: REF-42";
    throw std::runtime_error("Unexpected agent stream request "+std::to_string(number));
  }
  Value call(Value)override{return Core::get(completed("stream-response",answer(++requests)),"response");}
  void stream(Value,AxTransportStreamHandler handler)override{
    int number=++requests;
    if(number==3){
      handler(object({{"type","response.created"},{"response",object({{"id","responder"}})}}));
      handler(object({{"type","response.output_text.delta"},{"delta","Answer: REF"}}));
      handler(object({{"type","response.output_text.delta"},{"delta","-42"}}));
    }
    handler(completed(number==3?"responder":"stream-response",answer(number)));
  }
};
void agent_stream_under_control(){
  auto transport=std::make_shared<AgentStreamTransport>();auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"}}));dynamic_cast<OpenAICompatibleClient&>(*client).shared_transport(transport);
  auto control=run_control();std::vector<std::string> events;std::mutex events_mutex;
  control.on_event([&](Value event){std::string type=display(Core::get(event,"type"));if(type!="started"&&type!="completed"&&type!="failed"&&type!="aborted")return;std::lock_guard<std::mutex> lock(events_mutex);events.push_back(type+"@"+display(Core::get(event,"path")));});
  auto program=agent("question -> answer",object({{"actorMode","completion"},{"directResponse","off"}}));std::vector<std::string> pieces;
  program.streaming_forward(*client,object({{"question","Find reference"}}),object({{"control",control.value()}}),[&](const AxGenDelta& delta){Value text=Core::get(delta.delta,"answer");if(text.is_string())pieces.push_back(display(text));return true;});
  std::string answer;for(const auto& piece:pieces)answer+=piece;
  if(answer!="REF-42"||pieces.size()<2||transport->requests.load()!=3)throw std::runtime_error("Invalid agent stream under a run control: "+answer+" in "+std::to_string(pieces.size())+" deltas");
  std::string joined;for(const auto& event:events)joined+=(joined.empty()?"":",")+event;
  if(joined!="started@root,started@root/distiller,completed@root/distiller,started@root/executor,completed@root/executor,started@root/responder,completed@root/responder,completed@root")throw std::runtime_error("Agent stream control events: "+joined);
  std::cout<<"cpp agent streams under a run control stream the responder session's partial output\n";
}
void cancellation(){
  auto socket=std::make_shared<SteeringSocket>();socket->pending=true;auto control=run_control();auto settled=std::make_shared<std::atomic<bool>>(false);auto interrupted_at=std::make_shared<std::atomic<long long>>(0);
  auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"}}));dynamic_cast<OpenAICompatibleClient&>(*client).session_web_socket_factory([socket](const std::string&,Value){return socket;});
  Tool lookup("lookup","Lookup");lookup.execution("background").context_handler([control,settled,interrupted_at](Value,const AxToolContext& context){if(context.call_id!="pending-call")throw std::runtime_error("Lost context call ID");interrupted_at->store(std::chrono::steady_clock::now().time_since_epoch().count());control.abort();auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(2);while(!context.is_cancelled()&&std::chrono::steady_clock::now()<deadline)std::this_thread::sleep_for(std::chrono::milliseconds(1));if(!context.is_cancelled())throw std::runtime_error("Tool missed cancellation");settled->store(true);return Value("LATE");});
  auto program=ax("question -> answer");program.add_tool(lookup);
  try{program.forward(*client,object({{"question","Find answer"}}),object({{"control",control.value()}}));throw std::runtime_error("Cancelled run returned success");}catch(const std::exception& error){if(std::string(error.what()).find("pending-call")==std::string::npos)throw;}
  if(!interrupted_at->load()||std::chrono::steady_clock::now()-std::chrono::steady_clock::time_point(std::chrono::steady_clock::duration(interrupted_at->load()))>std::chrono::seconds(2))throw std::runtime_error("Cancellation blocked the caller");
  auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(2);while(!settled->load()&&std::chrono::steady_clock::now()<deadline)std::this_thread::sleep_for(std::chrono::milliseconds(1));
  {std::lock_guard<std::mutex> lock(socket->mutex);if(!socket->closed||socket->sent.size()!=1||!settled->load())throw std::runtime_error("Cancellation leaked or replayed work");}
  std::cout<<"cpp cancellation context, pending IDs, and late-result isolation passed\n";
}
void disconnect_pending(){
  auto socket=std::make_shared<SteeringSocket>();socket->pending=true;auto control=run_control();auto settled=std::make_shared<std::atomic<bool>>(false);auto interrupted_at=std::make_shared<std::atomic<long long>>(0);
  auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"}}));dynamic_cast<OpenAICompatibleClient&>(*client).session_web_socket_factory([socket](const std::string&,Value){return socket;});
  Tool lookup("lookup","Lookup");lookup.execution("background").context_handler([socket,settled,interrupted_at](Value,const AxToolContext& context){if(context.call_id!="pending-call")throw std::runtime_error("Lost context call ID");interrupted_at->store(std::chrono::steady_clock::now().time_since_epoch().count());socket->close();auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(2);while(!context.is_cancelled()&&std::chrono::steady_clock::now()<deadline)std::this_thread::sleep_for(std::chrono::milliseconds(1));if(!context.is_cancelled())throw std::runtime_error("Tool missed cancellation");settled->store(true);return Value("LATE");});
  auto program=ax("question -> answer");program.add_tool(lookup);
  try{program.forward(*client,object({{"question","Find answer"}}),object({{"control",control.value()}}));throw std::runtime_error("Cancelled run returned success");}catch(const std::exception& error){if(std::string(error.what()).find("pending-call")==std::string::npos)throw;}
  if(!interrupted_at->load()||std::chrono::steady_clock::now()-std::chrono::steady_clock::time_point(std::chrono::steady_clock::duration(interrupted_at->load()))>std::chrono::seconds(2))throw std::runtime_error("Cancellation blocked the caller");
  auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(2);while(!settled->load()&&std::chrono::steady_clock::now()<deadline)std::this_thread::sleep_for(std::chrono::milliseconds(1));
  {std::lock_guard<std::mutex> lock(socket->mutex);if(!socket->closed||socket->sent.size()!=1||!settled->load())throw std::runtime_error("Cancellation leaked or replayed work");}
  std::cout<<"cpp disconnect preserves pending call IDs and cancels tool work\n";
}
void noncooperative_cancellation(){
  auto socket=std::make_shared<SteeringSocket>();socket->pending=true;auto control=run_control();auto settled=std::make_shared<std::atomic<bool>>(false);auto interrupted_at=std::make_shared<std::atomic<long long>>(0);
  auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"}}));dynamic_cast<OpenAICompatibleClient&>(*client).session_web_socket_factory([socket](const std::string&,Value){return socket;});
  auto release=std::make_shared<std::atomic<bool>>(false);
  Tool lookup("lookup","Lookup");lookup.execution("background").context_handler([control,settled,release,interrupted_at](Value,const AxToolContext& context){if(context.call_id!="pending-call")throw std::runtime_error("Lost context call ID");interrupted_at->store(std::chrono::steady_clock::now().time_since_epoch().count());control.abort();auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(3);while(!release->load()&&std::chrono::steady_clock::now()<deadline)std::this_thread::sleep_for(std::chrono::milliseconds(1));if(!release->load())throw std::runtime_error("Caller waited for noncooperative work");settled->store(true);return Value("LATE");});
  auto program=ax("question -> answer");program.add_tool(lookup);
  try{program.forward(*client,object({{"question","Find answer"}}),object({{"control",control.value()}}));throw std::runtime_error("Cancelled run returned success");}catch(const std::exception& error){if(std::string(error.what()).find("pending-call")==std::string::npos)throw;}
  if(!interrupted_at->load()||std::chrono::steady_clock::now()-std::chrono::steady_clock::time_point(std::chrono::steady_clock::duration(interrupted_at->load()))>std::chrono::seconds(2))throw std::runtime_error("Cancellation blocked the caller");
  auto unresolved=program.get_function_call_traces();if(Core::iter(unresolved).size()!=1||display(Core::get(Core::get(unresolved,0),"id"))!="pending-call"||display(Core::get(Core::get(unresolved,0),"status"))!="unresolved")throw std::runtime_error("Unresolved action missing from tool traces");
  if(settled->load())throw std::runtime_error("Caller waited for tool completion");release->store(true);
  auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(2);while(!settled->load()&&std::chrono::steady_clock::now()<deadline)std::this_thread::sleep_for(std::chrono::milliseconds(1));
  {std::lock_guard<std::mutex> lock(socket->mutex);if(!socket->closed||socket->sent.size()!=1||!settled->load())throw std::runtime_error("Cancellation leaked or replayed work");}
  std::cout<<"cpp noncooperative cancellation returns before tool completion\n";
}
class BoundarySocket final:public RealtimeTransport {
 public:
  std::mutex mutex;std::condition_variable ready;std::deque<Value> incoming;bool received=false,closed=false;int sent=0,reads=0;
  void send(const Value& event)override{std::lock_guard<std::mutex> lock(mutex);++sent;if(display(Core::get(event,"type"))!="response.create")throw std::runtime_error("Steered a completed response");incoming.push_back(object({{"type","response.created"},{"response",object({{"id","parent"}})}}));incoming.push_back(object({{"type","response.output_text.delta"},{"delta","provisional"}}));incoming.push_back(completed("parent",""));ready.notify_all();}
  bool recv(Value& event)override{std::unique_lock<std::mutex> lock(mutex);if(reads==3){received=true;ready.notify_all();}ready.wait(lock,[&]{return closed||!incoming.empty();});if(closed)return false;event=incoming.front();incoming.pop_front();++reads;return true;}
  void close()override{std::lock_guard<std::mutex> lock(mutex);closed=true;ready.notify_all();}
};
void buffered_steering_boundary(){
 auto socket=std::make_shared<BoundarySocket>();auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"}}));dynamic_cast<OpenAICompatibleClient&>(*client).session_web_socket_factory([socket](const std::string&,Value){return socket;});
 auto session=client->open_chat_session(object({{"chat_prompt",Value(Array{object({{"role","user"},{"content","probe"}})})}}),Value::object());
 {std::unique_lock<std::mutex> lock(socket->mutex);if(!socket->ready.wait_for(lock,std::chrono::seconds(2),[&]{return socket->received;}))throw std::runtime_error("Terminal frame was not received");}
 if(display(Core::get(session->next(std::chrono::seconds(2)),"type"))!="response")throw std::runtime_error("Missing delta");
 if(session->update(object({{"type","steer"},{"text","Correct answer"}}))!="next-response")throw std::runtime_error("Steered buffered completion");session->close();
 std::cout<<"cpp buffered terminal steering boundary passed\n";
}
void native_steering(){
  auto socket=std::make_shared<SteeringSocket>();auto control=run_control();bool steered=false;std::vector<std::string> applied;
  control.on_event([&](Value event){if(stringify(Core::get(event,"type"))=="\"model.output\""&&!steered){steered=true;control.steer("Use CORRECTED.");}if(stringify(Core::get(event,"type"))=="\"applied\"")applied.push_back(stringify(Core::get(event,"timing")));});
  auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"},{"base_url","https://example.test/v1"}}));
  dynamic_cast<OpenAICompatibleClient&>(*client).session_web_socket_factory([socket](const std::string& url,Value headers){if(url!="wss://example.test/v1/responses" || stringify(Core::get(headers,"Authorization"))!="\"Bearer test\"")throw std::runtime_error("Lost endpoint or authentication");return socket;});
  auto program=ax("question -> answer");Value result=program.forward(*client,object({{"question","Find answer"}}),object({{"control",control.value()}}));
  if(stringify(Core::get(result,"answer"))!="\"CORRECTED\"" || applied!=std::vector<std::string>{"\"native\""})throw std::runtime_error("Incorrect native steering completion");
  {std::lock_guard<std::mutex> lock(socket->mutex);if(socket->sent.size()!=2||!socket->closed)throw std::runtime_error("Socket replay or leak");}
  Value logs=program.get_chat_log();if(stringify(Core::get(Core::get(logs,0),"remote_id"))!="\"parent\"" || stringify(Core::get(Core::get(logs,1),"remote_id"))!="\"successor\"")throw std::runtime_error("Lost response accounting");
  std::cout<<"cpp native steering, successor accounting, and closure passed\n";
}
// One session's socket: it answers its response.create with a completed
// response named after the session.
class AnswerSocket final:public RealtimeTransport {
 public:
  std::mutex mutex;std::condition_variable ready;std::deque<Value> incoming;std::vector<Value> sent;bool closed=false;std::string id;
  explicit AnswerSocket(std::string id):id(std::move(id)){}
  void send(const Value& event)override{
    std::lock_guard<std::mutex> lock(mutex);sent.push_back(event);
    incoming.push_back(object({{"type","response.created"},{"response",object({{"id",id}})}}));
    incoming.push_back(completed(id,"Answer: "+id));
    ready.notify_all();
  }
  bool recv(Value& out)override{std::unique_lock<std::mutex> lock(mutex);if(!ready.wait_for(lock,std::chrono::seconds(5),[&]{return closed||!incoming.empty();})||closed)return false;out=incoming.front();incoming.pop_front();return true;}
  void close()override{std::lock_guard<std::mutex> lock(mutex);closed=true;ready.notify_all();}
};
// As in TS, each model request runs in its own native session: a field
// processor's feedback opens a fresh session with the whole prompt, after the
// first one closed once its response completed.
void native_session_per_request(){
  std::vector<std::shared_ptr<AnswerSocket>> sockets;std::mutex sockets_mutex;bool first_open=false;
  auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"}}));
  dynamic_cast<OpenAICompatibleClient&>(*client).session_web_socket_factory([&](const std::string&,Value){
    std::lock_guard<std::mutex> lock(sockets_mutex);
    if(!sockets.empty()){std::lock_guard<std::mutex> socket_lock(sockets.back()->mutex);first_open=!sockets.back()->closed;}
    auto socket=std::make_shared<AnswerSocket>(sockets.empty()?"first":"second");sockets.push_back(socket);return socket;
  });
  auto control=run_control();auto program=ax("question -> answer");int calls=0;
  program.add_field_processor("answer",[&calls](const Value&,const AxFieldProcessorContext&)->Value{return ++calls==1?Value("Check it."):Value();},AxFieldProcessorMode::Feedback);
  Value result=program.forward(*client,object({{"question","Status?"}}),object({{"control",control.value()}}));
  std::lock_guard<std::mutex> lock(sockets_mutex);
  if(sockets.size()!=2||first_open)throw std::runtime_error("Feedback did not open a fresh native session after the first closed");
  for(const auto& socket:sockets){std::lock_guard<std::mutex> socket_lock(socket->mutex);if(socket->sent.size()!=1||!socket->closed)throw std::runtime_error("A native session was continued or left open");}
  Value second=sockets[1]->sent[0];
  if(!Core::get(second,"previous_response_id").is_null()||stringify(Core::get(second,"input")).find("Check it.")==std::string::npos||display(Core::get(result,"answer"))!="second")throw std::runtime_error("The fresh session lacks the whole prompt: "+stringify(second));
  std::cout<<"cpp feedback opens a fresh native session with the whole prompt\n";
}
// A streamed response that starts a tool and then fails a streaming assertion.
class StartedToolSocket final:public RealtimeTransport {
 public:
  std::mutex mutex;std::condition_variable ready;std::deque<Value> incoming;std::vector<Value> sent;bool closed=false;
  void send(const Value& event)override{
    std::lock_guard<std::mutex> lock(mutex);sent.push_back(event);
    incoming.push_back(object({{"type","response.created"},{"response",object({{"id","started"}})}}));
    incoming.push_back(object({{"type","response.output_item.done"},{"item",object({{"type","function_call"},{"id","item"},{"call_id","slow-call"},{"name","lookup"},{"arguments","{}"}})}}));
    incoming.push_back(object({{"type","response.output_text.delta"},{"delta","Answer: BAD"}}));
    ready.notify_all();
  }
  bool recv(Value& out)override{std::unique_lock<std::mutex> lock(mutex);if(!ready.wait_for(lock,std::chrono::seconds(5),[&]{return closed||!incoming.empty();})||closed)return false;out=incoming.front();incoming.pop_front();return true;}
  void close()override{std::lock_guard<std::mutex> lock(mutex);closed=true;ready.notify_all();}
};
// A streaming assertion that fails on a session's partial output after the
// session started a tool fails the run, naming the call still running, rather
// than retrying in a fresh session that would replay it.
void streaming_assertion_after_started_tool(){
  auto socket=std::make_shared<StartedToolSocket>();auto calls=std::make_shared<std::atomic<int>>(0);auto cancelled=std::make_shared<std::atomic<bool>>(false);
  auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"}}));
  dynamic_cast<OpenAICompatibleClient&>(*client).session_web_socket_factory([socket](const std::string&,Value){return socket;});
  Tool lookup("lookup","Lookup");lookup.execution("background").context_handler([calls,cancelled](Value,const AxToolContext& context){++*calls;auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(3);while(!context.is_cancelled()&&std::chrono::steady_clock::now()<deadline)std::this_thread::sleep_for(std::chrono::milliseconds(1));cancelled->store(context.is_cancelled());return Value("late");});
  auto program=ax("question -> answer");program.add_tool(lookup);program.add_streaming_assert("answer","BAD","No BAD.");
  auto control=run_control();std::string error;
  try{program.streaming_forward(*client,object({{"question","Status?"}}),object({{"control",control.value()}}),[](const AxGenDelta&){return true;});}catch(const std::exception& caught){error=caught.what();}
  auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(3);while(!cancelled->load()&&std::chrono::steady_clock::now()<deadline)std::this_thread::sleep_for(std::chrono::milliseconds(1));
  std::lock_guard<std::mutex> lock(socket->mutex);
  if(error.find("Chat session failed: No BAD.; unresolved calls: slow-call")==std::string::npos||calls->load()!=1||socket->sent.size()!=1||!socket->closed||!cancelled->load())throw std::runtime_error("A streaming assertion after a started tool did not fail the run with its running call: "+error);
  std::cout<<"cpp streaming assertion after a started tool fails the run with its running call\n";
}
void flow_isolation(){
  auto transport=std::make_shared<FlowTransport>();auto calls=std::make_shared<std::atomic<int>>(0);
  auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"}}));dynamic_cast<OpenAICompatibleClient&>(*client).shared_transport(transport);
  MultiServiceRouter routed;routed.set_service_entry("smart",client);
  if(!Core::truthy(Core::get(routed.get_features("smart"),"asyncTools")))throw std::runtime_error("Alias capabilities");
  auto control=run_control();std::vector<std::string> applied;
  control.on_event([&applied](Value event){if(stringify(Core::get(event,"type"))=="\"applied\"")applied.push_back(stringify(Core::get(event,"path")));});control.steer("Keep the reference exact.");
  Tool lookup("lookup","Look up reference",object({{"type","object"},{"properties",object({{"query",object({{"type","string"}})}})},{"required",Value(Array{"query"})}}),[calls](Value args){++*calls;return Core::get(args,"query");});lookup.execution("background");
  auto first=ax("question -> answer"),second=ax("question -> answer");first.add_tool(lookup);second.add_tool(lookup);
  auto workflow=flow().execute("first",first).execute("second",second).returns(object({{"first","firstResult"},{"second","secondResult"}}));
  for(int index=0;index<2;index++){
    Value result=workflow.forward(routed,object({{"question","Find reference"}}),object({{"control",control.value()},{"model","smart"}}));
    if(stringify(result)!=stringify(object({{"first",object({{"answer","REF-42"}})},{"second",object({{"answer","REF-42"}})}})))throw std::runtime_error("Invalid flow result");
  }
  if(transport->requests.load()!=8 || calls->load()!=4 || applied!=std::vector<std::string>{"\"root/first\"","\"root/second\"","\"root/first\"","\"root/second\""})throw std::runtime_error("Invalid flow isolation");
  control.on_event([&control](Value event){if(stringify(Core::get(event,"type"))=="\"completed\"" && stringify(Core::get(event,"path"))=="\"root/first\"")control.abort();});
  bool aborted=false;try{workflow.forward(routed,object({{"question","Find reference"}}),object({{"control",control.value()},{"model","smart"}}));}catch(const std::exception& error){aborted=std::string(error.what()).find("Flow aborted")!=std::string::npos;}
  if(!aborted || transport->requests.load()!=10 || calls->load()!=5)throw std::runtime_error("Aborted flow started another node");
  std::cout<<"cpp flow conversations, future root updates, and controlled reruns passed\n";
}
void mixed_balancer(){
  struct ChatOnly:OpenAICompatibleClient {
    bool unused;int calls=0;std::shared_ptr<std::atomic<int>> tools;
    ChatOnly(bool unused,std::shared_ptr<std::atomic<int>> tools):OpenAICompatibleClient(object({{"api_key","test"},{"model","gpt-6-astra"}})),unused(unused),tools(tools){}
    Value get_features(Value model=Value())override{Value features=OpenAICompatibleClient::get_features(model);Core::set(features,"asyncTools",unused);return features;}
    Value chat(Value request,Value options)override{
      if(unused)throw std::runtime_error("Pinned run changed providers");++calls;
      if(calls==1)return parse_json(R"({"results":[{"function_calls":[{"id":"balanced-call","type":"function","function":{"name":"lookup","params":{}}}]}]})");
      if(calls!=2||tools->load()!=1||stringify(request).find("FALLBACK")==std::string::npos||stringify(request).find("balanced-call")==std::string::npos)throw std::runtime_error("Lost tool continuation");
      return object({{"results",array({object({{"content","Answer: FALLBACK"}})})}});
    }
    std::shared_ptr<AxChatSession> open_chat_session(Value,Value)override{throw std::runtime_error("Chat-only selection opened a session");}
  };
  auto tools=std::make_shared<std::atomic<int>>(0);auto ordinary=std::make_shared<ChatOnly>(false,tools);auto unused=std::make_shared<ChatOnly>(true,tools);
  AxBalancer client(std::vector<std::shared_ptr<AxAIService>>{ordinary,unused},object({{"strategy","input_order"}}));
  Tool lookup("lookup","Lookup",Value(),[tools](Value){++*tools;return Value("FALLBACK");});lookup.execution("background");auto program=ax("question -> answer");program.add_tool(lookup);
  Value result=program.forward(client,object({{"question","Lookup"}}));if(display(Core::get(result,"answer"))!="FALLBACK"||ordinary->calls!=2||unused->calls!=0||tools->load()!=1)throw std::runtime_error("Invalid pinned result");
  std::cout<<"cpp mixed balancer pins ordinary-chat fallback for the entire run\n";
}


class InvalidArgumentsTransport final: public Transport {
 public:
  int requests=0;bool exhausted;std::string arguments;
  explicit InvalidArgumentsTransport(bool exhausted,std::string arguments):exhausted(exhausted),arguments(std::move(arguments)){}
  Value call(Value)override{throw std::runtime_error("Expected streaming");}
  void stream(Value request,AxTransportStreamHandler handler)override{
    if(++requests==1){handler(object({{"type","response.completed"},{"response",object({{"id","invalid"},{"model","gpt-6-astra"},{"output",Value(Array{object({{"type","function_call"},{"id","invalid-item"},{"call_id","invalid-call"},{"name","validated_lookup"},{"arguments",arguments}})})}})}}));return;}
    if(exhausted||requests!=2)throw std::runtime_error("Work replayed after exhaustion");
    Value body=Core::get(request,"json"),outputs=Core::get(body,"input");
    if(display(Core::get(body,"previous_response_id"))!="invalid"||display(Core::len(outputs))!="1"||display(Core::get(Core::get(outputs,0),"call_id"))!="invalid-call"||display(Core::string_lower(Core::get(Core::get(outputs,0),"output"))).find("query")==std::string::npos)throw std::runtime_error("Invalid correction continuation: "+stringify(body));
    handler(completed("corrected","Answer: CORRECTED"));
  }
};
static void invalid_arguments_and_exhaustion(){
 for(const std::string arguments:{"{}","{\"query\":123}","{\"query\":false}","{\"query\":null}","{\"query\":\"ab\"}"}) for(bool exhausted:{false,true}){
  auto transport=std::make_shared<InvalidArgumentsTransport>(exhausted,arguments);auto calls=std::make_shared<std::atomic<int>>(0);
  auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"}}));dynamic_cast<OpenAICompatibleClient&>(*client).shared_transport(transport);
  Tool lookup("validated_lookup","Requires a query",parse_json(R"schema({"type":"object","$defs":{"query":{"type":"string","minLength":3,"pattern":"^[A-Z]+$"}},"properties":{"query":{"$ref":"#/$defs/query"}},"required":["query"],"additionalProperties":false})schema"),[calls](Value){++*calls;return Value("unexpected");});lookup.execution("background");auto program=ax("question -> answer");program.add_tool(lookup);
  bool failed=false;try{Value result=program.forward(*client,object({{"question","Find reference"}}),object({{"maxSteps",exhausted?1:3}}));if(display(Core::get(result,"answer"))!="CORRECTED")throw std::logic_error("Incorrect final answer");}catch(const AxError& error){failed=true;if(!exhausted||std::string(error.what()).find("steps")==std::string::npos)throw;}
  if(failed!=exhausted||calls->load()!=0||transport->requests!=(exhausted?1:2))throw std::runtime_error("Invalid terminal outcome, handler execution, or replay");
 }
 std::cout<<"cpp invalid arguments, correction continuation, and step exhaustion passed\n";
}
class NativeFileTransport final:public Transport {
 public: std::vector<Value> requests;
 Value call(Value request) override {requests.push_back(Core::get(request,"json"));return object({{"status",200},{"json",object({{"id","file-response"},{"choices",Value(Array{object({{"index",0},{"message",object({{"role","assistant"},{"content","Summary: Read"}})}})})}})}});}
};
static void native_files(){
 auto transport=std::make_shared<NativeFileTransport>();
 auto client=std::make_shared<OpenAICompatibleClient>("openai","OpenAI",object({{"api_key","test"},{"model","gpt-5.6"}}),transport.get(),"gpt-5.6","");
 auto balancer=std::make_shared<AxBalancer>(std::vector<std::shared_ptr<AxAIService>>{client});
 ProviderRouter router({balancer});router.file_to_text([](const std::string&,const std::string&)->std::string{throw std::runtime_error("Native file extracted");});
 Value message=object({{"role","user"},{"content",Value(Array{object({{"type","text"},{"text","Read"}}),object({{"type","file"},{"filename","report.pdf"},{"mimeType","application/pdf"},{"data","JVBERi0="},{"extractedText","fallback"},{"cache",true}}),object({{"type","text"},{"text","Summarize"}})})}});
 std::string original=stringify(message);Value prompt=Value(Array{message});Value request=object({{"chatPrompt",prompt},{"modelConfig",object({{"stream",false}})}});
 router.chat(request);
 Core::append(prompt,object({{"role","assistant"},{"content","Read"}}));Core::append(prompt,object({{"role","user"},{"content","Continue"}}));Core::set(request,"chatPrompt",prompt);router.chat(request);
 if(stringify(message)!=original||transport->requests.size()!=2)throw std::runtime_error("History mutated or work replayed");
 for(auto body:transport->requests){auto parts=Core::get(Core::get(Core::get(body,"messages"),0),"content");
 if(display(Core::get(Core::get(Core::get(parts,1),"file"),"filename"))!="report.pdf"||display(Core::get(Core::get(Core::get(parts,1),"file"),"file_data"))!="data:application/pdf;base64,JVBERi0="||display(Core::get(Core::get(parts,0),"text"))!="Read"||display(Core::get(Core::get(parts,2),"text"))!="Summarize")throw std::runtime_error("Native file or ordering lost");
 }
 auto generated=ax("document:file -> summary:string").forward(router,object({{"document",object({{"filename","report.pdf"},{"mimeType","application/pdf"},{"data","JVBERi0="}})}}));
 if(display(Core::get(generated,"summary"))!="Read"||transport->requests.size()!=3)throw std::runtime_error("Router lost generator completion");

}
static void file_extraction(){
 NativeFileTransport transport;
 auto client=std::make_shared<OpenAICompatibleClient>("deepseek","DeepSeek",object({{"api_key","test"},{"model","deepseek-v4-flash"}}),&transport,"deepseek-v4-flash","");
 ProviderRouter router(std::vector<std::shared_ptr<AxAIService>>{client});
 router.file_to_text([](const std::string& data,const std::string& mime){if(data!="JVBERi0="||mime!="application/pdf")throw std::runtime_error("Extraction arguments lost");return std::string();});
 auto request=object({{"chatPrompt",Value(Array{object({{"role","user"},{"content",Value(Array{object({{"type","file"},{"data","JVBERi0="},{"mimeType","application/pdf"}})})}})})}});
 router.chat(request);
 if(display(Core::get(Core::get(Core::get(transport.requests[0],"messages"),0),"content"))!="")throw std::runtime_error("Empty extraction lost");
 router.file_to_text([](const std::string&,const std::string&)->std::string{throw std::runtime_error("extractor failed");});
 bool failed=false;try{router.chat(request);}catch(const AxError& error){failed=std::string(error.what()).find("extractor failed")!=std::string::npos;}
 if(!failed||transport.requests.size()!=1)throw std::runtime_error("Failed extraction reached transport or error lost");
 ProviderRouter reject_files(std::vector<std::shared_ptr<AxAIService>>{client},Value::object(),object({{"fallbackBehavior","error"}}));
 failed=false;try{reject_files.chat(request);}catch(const AxError& error){failed=std::string(error.what()).find("Files are not supported")!=std::string::npos;}
 if(!failed||transport.requests.size()!=1)throw std::runtime_error("Unsupported file reached transport or error lost");
}
struct OverlapGate {std::mutex mutex;std::condition_variable ready;int requests=0;};
class OwnedOverlapTransport final:public Transport {
  std::shared_ptr<OverlapGate> gate;
 public:
  explicit OwnedOverlapTransport(std::shared_ptr<OverlapGate> gate):gate(std::move(gate)){}
  std::function<std::shared_ptr<Transport>()> owned_worker_factory() override {auto shared=gate;return [shared]{return std::make_shared<OwnedOverlapTransport>(shared);};}
  Value call(Value request) override {
    if(display(Core::get(Core::get(request,"headers"),"Authorization"))!="Bearer worker-test")throw std::runtime_error("Worker lost authentication");
    {std::unique_lock<std::mutex> lock(gate->mutex);++gate->requests;gate->ready.notify_all();if(!gate->ready.wait_for(lock,std::chrono::seconds(3),[&]{return gate->requests==2;}))throw std::runtime_error("Independent nodes did not overlap");}
    return parse_json(R"({"status":200,"json":{"id":"reply","choices":[{"index":0,"message":{"role":"assistant","content":"Answer: DONE"},"finish_reason":"stop"}],"usage":{"prompt_tokens":2,"completion_tokens":1,"total_tokens":3}}})");
  }
};
static void owned_flow_overlap(){
  auto gate=std::make_shared<OverlapGate>();auto transport=std::make_shared<OwnedOverlapTransport>(gate);
  auto client=ai("openai",object({{"api_key","worker-test"},{"model","gpt-5.6"}}));
  dynamic_cast<OpenAICompatibleClient&>(*client).shared_transport(transport);
  auto balancer=std::make_shared<AxBalancer>(std::vector<std::shared_ptr<AxAIService>>{client});
  auto aliases=std::make_shared<MultiServiceRouter>();aliases->set_service_entry("smart",balancer);
  ProviderRouter router(std::vector<std::shared_ptr<AxAIService>>{aliases});
  auto program=ax("question -> answer");auto workflow=flow().execute("first",program).execute("second",program).returns(object({{"first","firstResult"},{"second","secondResult"}}));
  auto result=workflow.forward(router,object({{"question","Ready"}}),object({{"stream",false},{"model","smart"}}));
  if(stringify(result)!=stringify(parse_json(R"({"first":{"answer":"DONE"},"second":{"answer":"DONE"}})"))||Core::iter(workflow.get_chat_log()).size()!=2||gate->requests!=2)throw std::runtime_error("Owned flow result or history incorrect: "+stringify(result));
  std::cout<<"cpp owned flow transport barrier passed\n";
}

struct FailureGate {std::mutex mutex;std::condition_variable ready;int requests=0;bool fast=false,released=false,late=false;std::chrono::steady_clock::time_point failure;};
class FailureTransport final:public Transport {
  std::shared_ptr<FailureGate> gate;
 public:
  explicit FailureTransport(std::shared_ptr<FailureGate> gate):gate(std::move(gate)){}
  std::function<std::shared_ptr<Transport>()> owned_worker_factory() override {auto shared=gate;return [shared]{return std::make_shared<FailureTransport>(shared);};}
  Value call(Value request) override {
    auto body=stringify(Core::get(request,"json"));std::unique_lock<std::mutex> lock(gate->mutex);++gate->requests;gate->ready.notify_all();
    if(!gate->ready.wait_for(lock,std::chrono::seconds(3),[&]{return gate->requests==3;}))throw std::runtime_error("Independent nodes did not overlap");
    std::string content="Fast Answer: DONE";
    if(body.find("lateAnswer")!=std::string::npos){if(!gate->ready.wait_for(lock,std::chrono::seconds(3),[&]{return gate->released;}))throw std::runtime_error("Late worker was not released");content="Late Answer: LATE";gate->late=true;gate->ready.notify_all();}
    // A label without a value fails validation: the required field is missing.
    else if(body.find("failAnswer")!=std::string::npos){if(!gate->ready.wait_for(lock,std::chrono::seconds(3),[&]{return gate->fast;}))throw std::runtime_error("Completed sibling was not reported");content="Fail Answer:";}
    return object({{"status",200},{"json",object({{"id","reply"},{"choices",Value(Array{object({{"index",0},{"message",object({{"role","assistant"},{"content",content}})},{"finish_reason","stop"}})})}})}});
  }
};
static void owned_flow_failure(){
  auto gate=std::make_shared<FailureGate>();struct Release{std::shared_ptr<FailureGate> gate;~Release(){std::lock_guard<std::mutex> lock(gate->mutex);gate->released=true;gate->ready.notify_all();}} release{gate};
  auto control=run_control();control.on_event([gate](Value event){if(display(Core::get(event,"type"))=="failed"&&display(Core::get(event,"path"))=="root/fail")gate->failure=std::chrono::steady_clock::now();if(display(Core::get(event,"type"))=="completed"&&display(Core::get(event,"path"))=="root/fast"){std::lock_guard<std::mutex> lock(gate->mutex);gate->fast=true;gate->ready.notify_all();}});
  auto client=ai("openai",object({{"api_key","test"},{"model","gpt-5.6"}}));dynamic_cast<OpenAICompatibleClient&>(*client).shared_transport(std::make_shared<FailureTransport>(gate));
  auto fast=ax("question -> fastAnswer"),fail=ax("question -> failAnswer"),late=ax("question -> lateAnswer");auto workflow=flow().execute("fast",fast).execute("fail",fail).execute("late",late);
  auto started=std::chrono::steady_clock::now();bool failed=false;std::string failure_message;
  try{workflow.forward(*client,object({{"question","Ready"}}),object({{"control",control.value()},{"stream",false},{"maxSteps",1},{"validationRetries",0},{"infraRetries",0}}));}catch(const std::exception& error){failure_message=error.what();failed=failure_message.find("late")!=std::string::npos;}
  if(!failed||gate->failure==std::chrono::steady_clock::time_point{}||std::chrono::steady_clock::now()-gate->failure>std::chrono::seconds(2))throw std::runtime_error("Flow failed to promptly report unresolved work: "+failure_message+"; elapsed_ms="+std::to_string(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now()-started).count()));
  auto state=stringify(Core::get(workflow.value(),"completed_state"));if(display(Core::get(Core::get(Core::get(workflow.value(),"completed_state"),"fastResult"),"fastAnswer"))!="DONE")throw std::runtime_error("Completed node lost");
  {std::unique_lock<std::mutex> lock(gate->mutex);if(gate->late)throw std::runtime_error("Flow waited for late work");gate->released=true;gate->ready.notify_all();if(!gate->ready.wait_for(lock,std::chrono::seconds(3),[&]{return gate->late;}))throw std::runtime_error("Late work did not finish");if(gate->requests!=3)throw std::runtime_error("Started work replayed");}
  if(state!=stringify(Core::get(workflow.value(),"completed_state")))throw std::runtime_error("Late delivery changed completed state");
  std::cout<<"cpp parallel failure preserves completed state and discards late work\n";
}

class ConcurrentMCPTransport final: public AxMCPTransport {
 public:
  std::mutex mutex;std::condition_variable ready;std::vector<Value> requests;
  void send_notification(Value message)override{if(display(Core::get(message,"method"))!="notifications/initialized")throw std::runtime_error("Unexpected MCP notification");}
  Value send(Value message)override {
    auto method=display(Core::get(message,"method"));Value result;
    if(method=="server/discover")result=object({{"resultType","complete"},{"supportedVersions",Value(Array{"2026-07-28"})},{"ttlMs",60000},{"cacheScope","private"},{"capabilities",object({{"tools",Value::object()}})}});
    else if(method=="initialize")result=object({{"protocolVersion","2025-11-25"},{"serverInfo",object({{"name","orders"},{"version","1"}})},{"capabilities",object({{"tools",Value::object()}})}});
    else if(method=="tools/list")result=object({{"tools",Value(Array{object({{"name","lookup"},{"inputSchema",object({{"type","object"},{"properties",object({{"index",object({{"type","integer"}})}})}})}})})}});
    else {auto params=Core::get(message,"params");if(method!="tools/call"||display(Core::get(params,"name"))!="lookup")throw std::runtime_error("Unexpected native request");
      {std::unique_lock<std::mutex> lock(mutex);requests.push_back(message);ready.notify_all();if(!ready.wait_for(lock,std::chrono::seconds(3),[&]{return requests.size()==32;}))throw std::runtime_error("MCP calls did not overlap");}
      result=object({{"resultType","complete"},{"_meta",object({{"io.modelcontextprotocol/serverInfo",object({{"name","orders"},{"version",Core::get(message,"id")}})}})},{"structuredContent",Core::get(params,"arguments")}});
    }
    return object({{"jsonrpc","2.0"},{"id",Core::get(message,"id")},{"result",result}});
  }
};
void owned_balancer_failure_accounting(){
  struct FailingTransport:Transport {
    std::shared_ptr<std::atomic<int>> calls;explicit FailingTransport(std::shared_ptr<std::atomic<int>> calls):calls(calls){}
    std::function<std::shared_ptr<Transport>()> owned_worker_factory() override {auto counter=calls;return [counter]{return std::make_shared<FailingTransport>(counter);};}
    Value call(Value) override {++*calls;return object({{"status",429},{"json",object({{"error",object({{"message","fixture rate limit"}})}})}});}
  };
  auto calls=std::make_shared<std::atomic<int>>(0);auto client=ai("openai",object({{"api_key","test"},{"model","gpt-5.6"}}));dynamic_cast<OpenAICompatibleClient&>(*client).shared_transport(std::make_shared<FailingTransport>(calls));
  AxBalancer owner(std::vector<std::shared_ptr<AxAIService>>{client},object({{"maxRetries",1},{"initialBackoffMs",0}}));auto worker=owner.owned_worker_factory()();
  auto request=object({{"chat_prompt",array({object({{"role","user"},{"content","Hello"}})})},{"model_config",object({{"stream",false}})}});
  bool failed=false;try{worker->chat(request);}catch(const AxError&){failed=true;}if(!failed||calls->load()==0)throw std::runtime_error("Worker failure was not exercised");int first=calls->load();failed=false;try{owner.chat(request);}catch(const AxError&){failed=true;}if(!failed||calls->load()!=first)throw std::runtime_error("Parent forgot worker failure and replayed route");
  std::cout<<"cpp owned balancer shares failure accounting\n";
}
void concurrent_mcp_header_state(){
  AxMCPStreamableHTTPTransport transport("https://example.com/mcp");
  std::vector<std::future<void>> workers;
  for(int index=0;index<8;++index)workers.push_back(std::async(std::launch::async,[&,index]{
    for(int attempt=0;attempt<200;++attempt){
      transport.set_era(attempt%2 ? "modern" : "legacy");
      transport.set_protocol_version("2026-07-28");
      transport.set_session_id("session-"+std::to_string(index));
      auto headers=transport.build_headers(Value::object(),true,"tools/call",object({{"name","lookup"}}));
      if(!headers.is_object())throw std::runtime_error("Invalid concurrent MCP headers");
      (void)transport.headers();transport.terminate_session();
    }
  }));
  for(auto& worker:workers)worker.get();
  transport.set_era("modern");transport.set_session_id("legacy-session");
  auto headers=transport.build_headers(Value::object(),true,"tools/call",object({{"name","lookup"}}));
  if(!Core::get(headers,"MCP-Session-Id").is_null()||display(Core::get(headers,"MCP-Protocol-Version"))!="2026-07-28")throw std::runtime_error("Modern MCP headers retained legacy state");
  std::cout<<"cpp concurrent MCP header state passed\n";
}
void concurrent_native_mcp(){
  auto transport=std::make_shared<ConcurrentMCPTransport>();AxMCPClient client(transport,object({{"era","modern"},{"namespace","orders"}}));client.init();auto native=client.native_tools().at(0);
  std::vector<std::future<Value>> results;for(int index=0;index<32;index++)results.push_back(std::async(std::launch::async,[native,index]()mutable{return native.handler(object({{"index",index}}));}));
  for(int index=0;index<32;index++){auto result=results[index].get();if(Core::number(Core::get(Core::get(result,"structuredContent"),"index"))!=index)throw std::runtime_error("Lost native MCP result");}
  std::set<std::string> ids;for(const auto& request:transport->requests)ids.insert(display(Core::get(request,"id")));if(ids.size()!=32||transport->requests.size()!=32)throw std::runtime_error("Duplicate native MCP request IDs");
  std::cout<<"cpp concurrent native MCP identities and results passed\n";
}
class MCPAgentTransport final:public AxMCPTransport {
 public:
  std::shared_ptr<Gate> gate;Value schema;std::vector<Value> calls;
  explicit MCPAgentTransport(std::shared_ptr<Gate> gate):gate(gate),schema(parse_json(R"({"type":"object","$defs":{"reference":{"type":"string","minLength":3,"pattern":"^(?=REF-[0-9]+$)(?<ref>REF)-[0-9]+$"}},"properties":{"query":{"$ref":"#/$defs/reference"}},"required":["query"],"additionalProperties":false})")){}
  void send_notification(Value)override{throw std::runtime_error("Modern discovery initialized");}
  Value send(Value message)override{
    auto method=display(Core::get(message,"method"));Value result;
    if(method=="server/discover")result=parse_json(R"({"resultType":"complete","supportedVersions":["2026-07-28"],"ttlMs":60000,"cacheScope":"private","capabilities":{"tools":{}}})");
    else if(method=="tools/list")result=object({{"tools",array({object({{"name","lookup"},{"description","Find a reference"},{"inputSchema",schema}})})}});
    else{
      auto params=Core::get(message,"params");if(method!="tools/call"||display(Core::get(params,"name"))!="lookup"||display(Core::get(Core::get(params,"arguments"),"query"))!="REF-42"||!Core::get(params,"_meta").is_object())throw std::runtime_error("Invalid MCP invocation");
      std::unique_lock<std::mutex> lock(gate->mutex);calls.push_back(message);++gate->calls;gate->started=true;gate->ready.notify_all();if(!gate->ready.wait_for(lock,std::chrono::seconds(3),[&]{return gate->released;}))throw std::runtime_error("MCP handler failed to overlap");
      result=parse_json(R"({"resultType":"complete","structuredContent":{"reference":"REF-42"},"content":[]})");
    }
    return object({{"jsonrpc","2.0"},{"id",Core::get(message,"id")},{"result",result}});
  }
};
class MCPAgentModel final:public Transport {
 public:
  std::shared_ptr<MCPAgentTransport> mcp;bool hidden=true;int requests=0;
  explicit MCPAgentModel(std::shared_ptr<MCPAgentTransport> mcp):mcp(mcp){}
  Value respond(Value request,AxTransportStreamHandler handler){
    int number=++requests;auto body=Core::get(request,"json");Value actor=Value::array();for(auto tool:Core::iter(Core::get(body,"tools",Value::array())))if(Core::truthy(Core::get(tool,"async")))Core::append(actor,tool);
    auto stage=[](const std::string& answer){return std::string("{\"completion\":{\"type\":\"final\",\"args\":[\"Report reference\",{\"answer\":\"")+answer+"\"}]}}";};Value event;
    if(hidden){if(!Core::iter(actor).empty())throw std::runtime_error("Undiscovered native tool exposed");event=completed("hidden-"+std::to_string(number),number<3?stage("not discovered"):"Answer: not discovered");}
    else if(number==1)event=completed("distiller",stage("Find reference"));
    else if(number==2||number==3){
      if(Core::iter(actor).size()!=1)throw std::runtime_error("Missing discovered native MCP tool");auto tool=Core::get(actor,0);if(display(Core::get(tool,"name"))!="orders_lookup"||stringify(Core::get(tool,"parameters"))!=stringify(mcp->schema))throw std::runtime_error("Lost native MCP schema: "+stringify(tool));
      if(number==3&&(mcp->gate->calls.load()!=0||display(Core::get(body,"previous_response_id"))!="invalid-response"))throw std::runtime_error("Invalid MCP arguments executed or correction lost");
      std::string id=number==2?"invalid-call":"mcp-call";handler(object({{"type","response.output_item.done"},{"item",object({{"type","function_call"},{"id",id},{"call_id",id},{"name","orders_lookup"},{"arguments",number==2?"{\"query\":\"X\"}":"{\"query\":\"REF-42\"}"}})}}));
      if(number==3){auto gate=mcp->gate;std::unique_lock<std::mutex> lock(gate->mutex);if(!gate->ready.wait_for(lock,std::chrono::seconds(3),[&]{return gate->started;}))throw std::runtime_error("Native MCP work did not start");gate->released=true;gate->ready.notify_all();}
      event=completed(number==2?"invalid-response":"mcp-response",stage("provisional"));
    }else if(number==4){auto input=Core::get(body,"input");bool found=false;for(auto item:Core::iter(input))if(display(Core::get(item,"call_id"))=="mcp-call"){auto result=parse_json(display(Core::get(item,"output")));found=display(Core::get(Core::get(result,"structuredContent"),"reference"))=="REF-42";}if(!found||display(Core::get(body,"previous_response_id"))!="mcp-response")throw std::runtime_error("Lost raw MCP continuation: "+stringify(body));event=completed("actor-final",stage("REF-42"));}
    else{if(number!=5||!Core::iter(actor).empty()||stringify(body).find("REF-42")==std::string::npos)throw std::runtime_error("Responder ran before MCP incorporation");event=completed("responder","Answer: REF-42");}
    return event;
  }
  Value call(Value request)override{return Core::get(respond(request,[](Value)->bool{throw std::runtime_error("Expected streaming tool call");}),"response");}
  void stream(Value request,AxTransportStreamHandler handler)override{handler(respond(request,handler));}
};
void native_mcp_agent_discovery(){
  auto gate=std::make_shared<Gate>();auto transport=std::make_shared<MCPAgentTransport>(gate);AxMCPClient mcp(transport,object({{"era","modern"},{"namespace","orders"}}));mcp.init();auto allowed=std::make_shared<std::atomic<bool>>(false);auto authorizations=std::make_shared<std::atomic<int>>(0);mcp.set_tool_authorizer([allowed,authorizations,schema=transport->schema](const AxMCPClient& client,Value call)->std::optional<bool>{if(client.namespace_name()!="orders"||display(Core::get(call,"namespace"))!="orders"||stringify(Core::get(Core::get(call,"tool"),"inputSchema"))!=stringify(schema)||display(Core::get(Core::get(call,"arguments"),"query"))!="REF-42")throw std::runtime_error("Lost MCP authorization context");++*authorizations;return allowed->load();});auto tool=mcp.native_tools().at(0);if(tool.execution_mode!="blocking")throw std::runtime_error("MCP inferred background permission");tool.execution("background");
  bool denied=false;try{tool.handler(object({{"query","REF-42"}}));}catch(const std::exception& error){denied=std::string(error.what()).find("MCP tool call denied by host policy: lookup")!=std::string::npos;}if(!denied||gate->calls.load()!=0)throw std::runtime_error("Denied MCP request reached transport");allowed->store(true);
  auto model=std::make_shared<MCPAgentModel>(transport);auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"}}));dynamic_cast<OpenAICompatibleClient&>(*client).shared_transport(model);
  auto program=agent("question -> answer",object({{"actorMode","completion"},{"functionDiscovery",true},{"directResponse","off"}}));program.add_tool_module("orders",std::vector<Tool>{tool});
  auto result=program.forward(*client,object({{"question","Find reference"}}));if(display(Core::get(result,"answer"))!="not discovered"||gate->calls.load()!=0||model->requests!=3)throw std::runtime_error("MCP discovery boundary failed");
  program.discover(object({{"tools",array({"orders.lookup"})}}));model->hidden=false;model->requests=0;result=program.forward(*client,object({{"question","Find reference"}}));if(display(Core::get(result,"answer"))!="REF-42"||gate->calls.load()!=1||model->requests!=5)throw std::runtime_error("MCP agent final output failed");
  int logged=0;for(auto entry:Core::iter(program.get_action_log()))if(display(Core::get(entry,"call_id"))=="mcp-call"&&display(Core::get(entry,"qualified_name"))=="orders.lookup"&&display(Core::get(entry,"status"))=="ok")++logged;if(logged!=1)throw std::runtime_error("Lost native MCP action log: "+stringify(program.get_action_log()));
  auto duplicate=program.invoke_callable("orders.lookup",object({{"query","REF-42"}}));if(display(Core::get(duplicate,"status"))!="error"||gate->calls.load()!=1)throw std::runtime_error("MCP call replayed through actor code");
  if(authorizations->load()!=2)throw std::runtime_error("Invalid arguments or actor replay reached authorization");
  std::cout<<"cpp discovered MCP native agent schema, correction, overlap, result and action log passed\n";
}
void native_mcp_owned_lifetime(){
  auto gate=std::make_shared<Gate>();auto transport=std::make_shared<MCPAgentTransport>(gate);std::optional<Tool> tool;std::future<Value> result;
  {
    AxMCPClient client(transport,object({{"era","modern"},{"namespace","orders"}}));client.init();tool=client.native_tools().at(0);
    result=std::async(std::launch::async,[handler=tool->handler]{return handler(object({{"query","REF-42"}}));});
    std::unique_lock<std::mutex> lock(gate->mutex);if(!gate->ready.wait_for(lock,std::chrono::seconds(3),[&]{return gate->started;}))throw std::runtime_error("MCP lifetime test did not start");
  }
  tool.reset(); // Public client and caller tool are gone while the worker is pending.
  {std::lock_guard<std::mutex> lock(gate->mutex);gate->released=true;gate->ready.notify_all();}
  auto output=result.get();if(display(Core::get(Core::get(output,"structuredContent"),"reference"))!="REF-42")throw std::runtime_error("Owned MCP result was lost");
  std::cout<<"cpp native MCP worker retains invocation state after caller destruction\n";
}

void concurrent_owned_tool_registration(){
  std::vector<std::future<std::vector<Value>>> workers;
  for(int worker=0;worker<8;++worker)workers.push_back(std::async(std::launch::async,[worker]{
    std::vector<Value> values;
    for(int index=0;index<100;++index){int expected=worker*100+index;Tool tool("lookup","Lookup",Value::object(),[expected](Value){return Value(expected);});
      if(index%2)tool.context_handler([expected](Value,const AxToolContext&){return Value(expected);});values.push_back(tool.value());}
    return values;
  }));
  std::set<std::string> ids;
  for(int worker=0;worker<8;++worker){auto values=workers[worker].get();for(int index=0;index<100;++index){auto descriptor=values[index];ids.insert(display(Core::get(descriptor,"__tool_id")));auto output=Core::tool_invoke(descriptor,Value::object());if(Core::number(output)!=worker*100+index)throw std::runtime_error("Tool registration rebound another worker's handler");}}
  if(ids.size()!=800)throw std::runtime_error("Concurrent tool IDs collided");
  std::cout<<"cpp concurrent owned tool registration preserves each handler\n";
}
struct ChildControlRuntime final:AxCodeRuntime {
  struct Session final:AxCodeSession {
    ChildControlRuntime& runtime;explicit Session(ChildControlRuntime& r):runtime(r){}
    Value execute(Value code,Value)override{if(stringify(code)=="\"delegate\""){runtime.delegated=true;return object({{"callable",object({{"qualified_name","team.researcher"},{"args",object({{"question","Find reference"}})},{"call_id","child-call"}})}});}return object({{"type","final"},{"args",Value(Array{"Find reference",Value::object()})}});}
    Value snapshot_globals(Value)override{return object({{"globals",Value::object()}});}
    Value patch_globals(Value snapshot,Value)override{return snapshot;}
    Value close()override{++runtime.closed;return object({{"closed",true}});}
  };
  bool delegated=false;int closed=0;std::vector<std::unique_ptr<Session>> sessions;
  std::map<std::string,std::function<Value(Value)>> callbacks;
  void register_host_callable(std::string name,std::function<Value(Value)> callback)override{callbacks[name]=std::move(callback);}
  AxCodeSession* create_session(Value,Value)override{sessions.push_back(std::make_unique<Session>(*this));return sessions.back().get();}
};
static void owned_child_controls(){
  std::weak_ptr<AxAgent> released;
  {
    auto parent=std::make_shared<AxAgent>("question -> answer");auto child=std::make_shared<AxAgent>("question -> answer");released=parent;
    parent->add_child_agent("team","child",child);
    try{child->add_child_agent("team","parent",parent);throw std::runtime_error("Ownership cycle accepted");}
    catch(const std::invalid_argument& error){if(std::string(error.what()).find("cycle")==std::string::npos)throw;}
  }
  if(!released.expired())throw std::runtime_error("Child ownership retained a cycle");

  const std::vector<std::string> stages{"root/distiller","root/executor","root/team.researcher/distiller","root/team.researcher/executor","root/team.researcher/responder","root/executor","root/responder"};
  for(bool cancel:{false,true}){
    auto control=run_control();std::vector<Value> observed;std::mutex observed_mutex;auto runtime=std::make_shared<ChildControlRuntime>();
    control.on_event([&](Value event){std::lock_guard<std::mutex> lock(observed_mutex);observed.push_back(event);});
    control.steer("ROOT-UPDATE");control.steer("CHILD-ONLY","root/team.researcher");control.set_thinking_token_budget("medium","root/team.researcher/executor");
    class ChildTransport final:public Transport {
     public:
      std::shared_ptr<ChildControlRuntime> runtime;std::vector<Value> requests;std::vector<std::string> stages;bool cancel;
      ChildTransport(std::shared_ptr<ChildControlRuntime> r,std::vector<std::string> s,bool c):runtime(r),stages(s),cancel(c){}
      Value call(Value)override{throw std::runtime_error("Expected session streaming");}
      void stream(Value request,AxTransportStreamHandler handler)override{
        Value body=Core::get(request,"json");size_t number=requests.size();std::string stage=stages.at(number/2);requests.push_back(body);
        if(number%2){
          std::string input=stringify(Core::get(body,"input"));
          if(stringify(Core::get(body,"previous_response_id"))!=stringify(Value("child-r"+std::to_string(number)))||input.find("ROOT-UPDATE")==std::string::npos||(input.find("CHILD-ONLY")!=std::string::npos)!=(stage.rfind("root/team.researcher",0)==0))throw std::runtime_error("Child controls lost");
          std::vector<Value> updates;for(auto item:Core::iter(Core::get(body,"input")))if(stringify(Core::get(item,"type"))=="\"configuration_update\"")updates.push_back(item);
          if(!updates.empty()!=(stage=="root/team.researcher/executor"))throw std::runtime_error("Reasoning scope lost");
          if(!updates.empty()&&stringify(Core::get(Core::get(updates[0],"reasoning"),"effort"))!="\"medium\"")throw std::runtime_error("Reasoning value lost");
          if(stringify(Core::get(body,"reasoning"))!=stringify(Core::get(requests[number-1],"reasoning")))throw std::runtime_error("Cache prefix changed");
        }else if(!Core::get(body,"previous_response_id").is_null())throw std::runtime_error("Child inherited conversation");
        if(number==10&&stringify(body).find("REF-42")==std::string::npos)throw std::runtime_error("Parent continued without child result");
        Value output;
        if(stage.rfind("root/team.researcher",0)==0)output=stage=="root/team.researcher/responder"?object({{"answer","REF-42"}}):object({{"completion",object({{"type","final"},{"args",Value(Array{"Find reference",Value::object()})}})}});
        else if(stage=="root/responder")output=object({{"answer","REF-42"}});
        else output=object({{"javascriptCode",stage=="root/executor"&&!runtime->delegated?"delegate":"parent-final"}});
        Value event=completed("child-r"+std::to_string(number+1),(Core::truthy(Core::contains(output,"answer")) ? "Answer: "+display(Core::get(output,"answer")) : stringify(output)));Value response=Core::get(event,"response");Core::set(response,"usage",object({{"input_tokens",2},{"output_tokens",1},{"total_tokens",3}}));if(cancel&&number==6)Core::set(response,"output",Value(Array{object({{"type","function_call"},{"name","tools_lookup"},{"call_id","child-mcp"},{"arguments","{}"},{"status","completed"}})}));Core::set(event,"response",response);handler(event);
      }
    };
    auto transport=std::make_shared<ChildTransport>(runtime,stages,cancel);auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"}}));dynamic_cast<OpenAICompatibleClient&>(*client).shared_transport(transport);
    class ChildMCP final:public AxMCPTransport {
     public: AxRunControl control;std::atomic<int> calls{0};std::atomic<bool> settled{false};
      explicit ChildMCP(AxRunControl c):control(c){}
      void send_notification(Value)override{}
      Value send(Value message)override{
        Value result=display(Core::get(message,"method"))=="initialize"?object({{"protocolVersion","2025-11-25"},{"capabilities",object({{"tools",Value::object()}})},{"serverInfo",object({{"name","fixture"},{"version","1"}})}}):object({{"tools",Value(Array{object({{"name","lookup"},{"inputSchema",object({{"type","object"},{"additionalProperties",false}})}})})}});
        return object({{"jsonrpc","2.0"},{"id",Core::get(message,"id")},{"result",result}});
      }
      Value send_with_context(Value message,Value headers,const AxToolContext& context)override{
        if(display(Core::get(message,"method"))!="tools/call")return AxMCPTransport::send_with_context(message,headers,context);
        if(display(Core::get(Core::get(message,"params"),"name"))!="lookup")throw std::runtime_error("Wrong delegated tool");
        ++calls;control.abort();auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(1);
        while(!context.is_cancelled()&&std::chrono::steady_clock::now()<deadline)std::this_thread::sleep_for(std::chrono::milliseconds(1));
        if(!context.is_cancelled())throw std::runtime_error("Child MCP cancellation did not propagate");
        settled.store(true);throw AxAIServiceAbortedError("Child MCP invocation aborted");
      }
    };
    auto mcp_transport=std::make_shared<ChildMCP>(control);AxMCPClient mcp(mcp_transport,object({{"era","legacy"},{"namespace","inventory"}}));mcp.init();auto native=mcp.native_tools().at(0);native.execution("background");
    auto child=std::make_shared<AxAgent>("question -> answer",object({{"actorMode","completion"},{"directResponse","off"},{"functionDiscovery",false}}));if(cancel)child->add_tool_module("tools",std::vector<Tool>{native});
    auto parent=agent("question -> answer",object({{"directResponse","off"},{"runtime",Core::code_runtime_ref(*runtime)}}));parent.add_child_agent("team","researcher",child);
    try{
      Value result=parent.forward(*client,object({{"question","Find reference"}}),object({{"control",control.value()}}));
      if(cancel||stringify(result)!=stringify(object({{"answer","REF-42"}}))||transport->requests.size()!=14)throw std::runtime_error("Child completion failed");
      int applied=0;for(auto event:observed)if(stringify(Core::get(event,"type"))=="\"applied\"")++applied;if(applied!=11)throw std::runtime_error("Control duplicated or lost");
      if(stringify(Core::get(Core::get(parent.get_usage(),"children"),"team.researcher"))!=stringify(child->get_usage()))throw std::runtime_error("Child usage lost");
    }catch(const std::exception& error){if(!cancel)throw;std::string message=error.what();if(message.find("abort")==std::string::npos&&message.find("Abort")==std::string::npos)throw;if((transport->requests.size()<6||transport->requests.size()>7)||runtime->closed!=1)throw std::runtime_error("Child cancellation cleanup failed");}
    if(cancel){auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(1);while(!mcp_transport->settled.load()&&std::chrono::steady_clock::now()<deadline)std::this_thread::sleep_for(std::chrono::milliseconds(1));if(!mcp_transport->settled.load()||mcp_transport->calls.load()!=1)throw std::runtime_error("Child MCP work leaked or replayed");}
    int calls=0;for(auto item:Core::iter(parent.get_action_log()))if(stringify(Core::get(item,"call_id"))=="\"child-call\""){++calls;if(stringify(Core::get(item,"status"))!=stringify(Value(cancel?"error":"ok")))throw std::runtime_error("Child status lost");}if(calls!=1)throw std::runtime_error("Child action missing or duplicated");
    if(stringify(Core::get(Core::get(parent.get_usage(),"children"),"team.researcher"))!=stringify(child->get_usage()))throw std::runtime_error("Child failure usage lost");
    for(const auto& name:{"team.researcher","llmQuery"}){try{runtime->callbacks.at(name)(object({{"question","Late request"}}));throw std::runtime_error("Late callback executed");}catch(const std::exception& error){if(std::string(error.what()).find("closed run")==std::string::npos)throw;}}
    try{parent.invoke_callable("team.researcher",object({{"question","Find reference"}}));throw std::runtime_error("Active client retained");}catch(const std::exception& error){if(std::string(error.what()).find("active parent forward")==std::string::npos)throw;}
  }
  std::cout<<"cpp actual child delegation, scoped controls, usage, and cancellation passed\n";
}
#if defined(AXLLM_ENABLE_CURL)
#include <cerrno>
#include <sys/socket.h>
#include <netinet/in.h>
#include <unistd.h>
static void mcp_listen_delay_cleanup(){
  int listener=::socket(AF_INET,SOCK_STREAM,0);if(listener<0)throw std::runtime_error("socket failed");
  sockaddr_in address{};address.sin_family=AF_INET;address.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
  if(bind(listener,reinterpret_cast<sockaddr*>(&address),sizeof(address))||listen(listener,1))throw std::runtime_error("listen failed");
  socklen_t size=sizeof(address);getsockname(listener,reinterpret_cast<sockaddr*>(&address),&size);
  auto server=std::async(std::launch::async,[listener]{
    fd_set readable;FD_ZERO(&readable);FD_SET(listener,&readable);timeval timeout{3,0};
    if(select(listener+1,&readable,nullptr,nullptr,&timeout)!=1){::close(listener);throw std::runtime_error("listener did not connect");}
    int connection=accept(listener,nullptr,nullptr);::close(listener);
    setsockopt(connection,SOL_SOCKET,SO_RCVTIMEO,&timeout,sizeof(timeout));
    std::string request;char byte;while(request.find("\r\n\r\n")==std::string::npos&&recv(connection,&byte,1,0)==1)request+=byte;
    std::string body=": ping\n\n";
    std::string response="HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: "+std::to_string(body.size())+"\r\nConnection: close\r\n\r\n"+body;
    send(connection,response.data(),response.size(),0);::close(connection);
  });
  std::promise<void> disconnected;auto ready=disconnected.get_future();
  AxMCPStreamableHTTPTransport transport("http://127.0.0.1:"+std::to_string(ntohs(address.sin_port)),object({{"reconnectDelayMs",5000},{"ssrfProtection",object({{"requireHttps",false},{"allowLocalhost",true},{"allowPrivateNetworks",true}})}}));
  transport.set_lifecycle_handler([&](std::string event){if(event=="disconnected")disconnected.set_value();});
  transport.start_listening();
  if(ready.wait_for(std::chrono::seconds(2))!=std::future_status::ready){transport.close();server.get();throw std::runtime_error("listener did not reach reconnect wait");}
  auto started=std::chrono::steady_clock::now();transport.close();
  if(std::chrono::steady_clock::now()-started>std::chrono::milliseconds(500))throw std::runtime_error("close retained reconnect sleep");
  server.get();
}
static void mcp_http_context_cancellation(){
  int listener=::socket(AF_INET,SOCK_STREAM,0);if(listener<0)throw std::runtime_error("socket failed");
  sockaddr_in address{};address.sin_family=AF_INET;address.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
  if(bind(listener,reinterpret_cast<sockaddr*>(&address),sizeof(address))||listen(listener,1))throw std::runtime_error("listen failed");
  socklen_t size=sizeof(address);getsockname(listener,reinterpret_cast<sockaddr*>(&address),&size);
  std::promise<void> started;auto ready=started.get_future();
  auto server=std::async(std::launch::async,[listener,&started]()mutable{
    int connection=-1;bool announced=false;
    try {
    fd_set readable;FD_ZERO(&readable);FD_SET(listener,&readable);timeval accept_timeout{3,0};
    if(select(listener+1,&readable,nullptr,nullptr,&accept_timeout)!=1)throw std::runtime_error("MCP HTTP connection did not arrive");
    connection=accept(listener,nullptr,nullptr);close(listener);listener=-1;if(connection<0)throw std::runtime_error("accept failed");
    timeval timeout{3,0};setsockopt(connection,SOL_SOCKET,SO_RCVTIMEO,&timeout,sizeof(timeout));
    std::string request;char byte;while(request.find("\r\n\r\n")==std::string::npos){if(recv(connection,&byte,1,0)!=1)throw std::runtime_error("missing headers");request+=byte;}
    auto lower=request;std::transform(lower.begin(),lower.end(),lower.begin(),[](unsigned char c){return std::tolower(c);});
    if(lower.find("x-tenant: fixture")==std::string::npos)throw std::runtime_error("lost configured headers");
    auto pos=lower.find("content-length:");auto length=std::stoul(lower.substr(pos+15));std::string body(length,' ');
    size_t read=0;while(read<length){auto n=recv(connection,&body[read],length-read,0);if(n<=0)throw std::runtime_error("missing body");read+=n;}
    if(body.find("probe")==std::string::npos)throw std::runtime_error("lost tool arguments");
    std::string response="HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n";send(connection,response.data(),response.size(),0);started.set_value();announced=true;
    // A client that closes with these headers unread makes its kernel send RST instead of FIN.
    auto n=recv(connection,&byte,1,0);auto error=n<0?errno:0;close(connection);connection=-1;
    if(n!=0&&error!=ECONNRESET&&error!=ECONNABORTED)throw std::runtime_error("cancelled HTTP stayed open");
    }catch(...){if(connection>=0)close(connection);if(listener>=0)close(listener);if(!announced)started.set_exception(std::current_exception());throw;}
  });
  class NativeTransport final:public AxMCPTransport{
   public: AxMCPStreamableHTTPTransport http;int calls=0;
    explicit NativeTransport(int port):http("http://127.0.0.1:"+std::to_string(port),object({{"headers",object({{"X-Tenant","fixture"}})},{"ssrfProtection",object({{"requireHttps",false},{"allowLocalhost",true},{"allowPrivateNetworks",true}})}})){}
    void send_notification(Value)override{}
    Value send(Value message)override{auto method=display(Core::get(message,"method"));Value result;
      if(method=="initialize")result=object({{"protocolVersion","2025-11-25"},{"capabilities",object({{"tools",Value::object()}})},{"serverInfo",object({{"name","fixture"},{"version","1"}})}});
      else result=object({{"tools",Value(Array{object({{"name","lookup"},{"inputSchema",object({{"type","object"}})}})})}});
      return object({{"jsonrpc","2.0"},{"id",Core::get(message,"id")},{"result",result}});
    }
    Value send_with_context(Value message,Value headers,const AxToolContext& context)override{
      if(display(Core::get(message,"method"))!="tools/call")return AxMCPTransport::send_with_context(message,headers,context);
      ++calls;return http.send_with_context(message,headers,context);
    }
  };
  auto transport=std::make_shared<NativeTransport>(ntohs(address.sin_port));AxMCPClient client(transport,object({{"namespace","inventory"},{"era","legacy"}}));client.init();auto native=client.native_tools().at(0);
  AxToolContext context{std::make_shared<std::atomic<bool>>(false),"call-1",{}};
  auto worker=std::async(std::launch::async,[&]{try{Core::tool_invoke(native.value(),object({{"query","probe"}}),context);throw std::runtime_error("cancelled tool succeeded");}catch(const AxAIServiceAbortedError&){};});
  if(ready.wait_for(std::chrono::seconds(4))!=std::future_status::ready)throw std::runtime_error("HTTP did not start");ready.get();context.cancelled->store(true);
  if(worker.wait_for(std::chrono::seconds(1))!=std::future_status::ready)throw std::runtime_error("MCP cancellation blocked");worker.get();server.get();
  try{Core::tool_invoke(native.value(),object({{"query","never"}}),context);throw std::runtime_error("pre-cancelled tool succeeded");}catch(const AxAIServiceAbortedError&){}
  if(transport->calls!=1)throw std::runtime_error("MCP call replayed");
}
#else
static void mcp_http_context_cancellation(){}
static void mcp_listen_delay_cleanup(){}
#endif

// "Generate failed: Unable to fix validation error: ..." rewraps twice: each
// error keeps the AxError class, category, type and fields of the one it wraps
// and chains it as its cause, also after a catch.
static void rewrapped_error_cause(){
  Value refusal=Core::ai_error_refusal("No answer",object({{"reason","policy"}}));
  Value failed=Core::exception_rewrap(Core::exception_rewrap(refusal,"Unable to fix validation error: No answer"),"Generate failed: Unable to fix validation error: No answer");
  try{Core::raise_error(failed);}catch(const AxError& error){
    const AxError* unfixed=error.cause();const AxError* root=unfixed?unfixed->cause():nullptr;
    if(!root||root->cause()||std::string(error.what())!="Generate failed: Unable to fix validation error: No answer"||std::string(unfixed->what())!="Unable to fix validation error: No answer"||std::string(root->what())!="No answer")throw std::runtime_error("Rewrapped error lost its cause chain");
    for(const AxError* link:{&error,unfixed,root})if(typeid(*link)!=typeid(AxError)||link->category!="ai"||link->type!="AxAIRefusalError"||stringify(link->response_body)!="{\"reason\":\"policy\"}")throw std::runtime_error("Rewrapped error changed its class, category or fields");
    Value caught=Core::exception_value(error);
    if(!Core::truthy(Core::exception_is_refusal(caught))||display(Core::exception_message(Core::get(Core::get(caught,"cause"),"cause")))!="No answer")throw std::runtime_error("Caught rewrapped error lost its cause");
  }
  try{Core::raise_error(Core::exception_rewrap(Value("plain"),"Generate failed: plain"));}catch(const AxError& error){
    if(error.category!="runtime"||!error.cause()||std::string(error.cause()->what())!="plain")throw std::runtime_error("Rewrapped plain value lost its cause");
  }
}

// Spans and metric instruments that log their names.
struct TelemetryLog {
  std::mutex mutex;
  std::vector<std::string> names;
  void add(const std::string& name) {
    std::lock_guard<std::mutex> lock(mutex);
    names.push_back(name);
  }
  int count(const std::string& prefix) {
    std::lock_guard<std::mutex> lock(mutex);
    return static_cast<int>(std::count_if(names.begin(), names.end(), [&](const std::string& name) { return name.rfind(prefix, 0) == 0; }));
  }
};
class LoggedSpan final : public AxSpan {
 public:
  void set_attributes(Value) override {}
  void add_event(std::string, Value) override {}
  void record_exception(std::string) override {}
  void set_status(std::string, std::string) override {}
  void end() override {}
};
class LoggingTracer final : public AxTracer {
 public:
  explicit LoggingTracer(std::shared_ptr<TelemetryLog> log) : log_(std::move(log)) {}
  std::shared_ptr<AxSpan> start_span(const AxSpanStart& start) override {
    log_->add("span:" + start.name);
    return std::make_shared<LoggedSpan>();
  }

 private:
  std::shared_ptr<TelemetryLog> log_;
};
class LoggedInstrument final : public AxCounter, public AxHistogram, public AxGauge {
 public:
  LoggedInstrument(std::shared_ptr<TelemetryLog> log, std::string name) : log_(std::move(log)), name_(std::move(name)) {}
  void add(double, Value) override { log_->add("metric:" + name_); }
  void record(double, Value) override { log_->add("metric:" + name_); }

 private:
  std::shared_ptr<TelemetryLog> log_;
  std::string name_;
};
class LoggingMeter final : public AxMeter {
 public:
  explicit LoggingMeter(std::shared_ptr<TelemetryLog> log) : log_(std::move(log)) {}
  std::shared_ptr<AxCounter> create_counter(std::string name, AxMetricInstrumentOptions) override { return std::make_shared<LoggedInstrument>(log_, name); }
  std::shared_ptr<AxHistogram> create_histogram(std::string name, AxMetricInstrumentOptions) override { return std::make_shared<LoggedInstrument>(log_, name); }
  std::shared_ptr<AxGauge> create_gauge(std::string name, AxMetricInstrumentOptions) override { return std::make_shared<LoggedInstrument>(log_, name); }

 private:
  std::shared_ptr<TelemetryLog> log_;
};
class ParisModel final : public AxBaseAI {
 public:
  int calls = 0;
  ParisModel() : AxBaseAI("scripted", "scripted-chat", "scripted-embed", Value::object(), Value::object()) {}
  Value do_chat(Value, Value) override {
    ++calls;
    return Core::legacy_response_to_chat_response(object({{"results", array({object({{"index", 0}, {"content", "Answer: Paris"}})})}}));
  }
  Value do_embed(Value, Value) override { return Value::object(); }
  Value transcribe(Value) override { return Value::object(); }
  Value speak(Value) override { return Value::object(); }
};

// As TypeScript reads its cachingFunction before any telemetry, a forward or
// streaming_forward cache hit records no ax_gen_forward span and no
// ax_gen_generation_* metric, while a miss records both.
static void cache_hit_telemetry(){
  auto log=std::make_shared<TelemetryLog>();
  ParisModel model;
  std::map<std::string,Value> store;
  auto gen=ax("question:string -> answer:string");
  gen.set_tracer(std::make_shared<LoggingTracer>(log)).set_meter(std::make_shared<LoggingMeter>(log));
  gen.set_caching_function([&store](const std::string& key,const Value* value)->std::optional<Value>{
    if(value!=nullptr){store[key]=*value;return std::nullopt;}
    auto hit=store.find(key);
    if(hit==store.end())return std::nullopt;
    return hit->second;
  });
  Value france=object({{"question","Capital of France?"}});
  gen.forward(model,france);
  int spans=log->count("span:ax_gen_forward"),metrics=log->count("metric:ax_gen_generation_");
  if(model.calls!=1||spans!=1||metrics<2)throw std::runtime_error("A cache miss did not record its ax_gen_forward span and ax_gen_generation metrics");
  Value hit=gen.forward(model,france);
  std::vector<AxGenDelta> deltas;
  Value streamed=gen.streaming_forward(model,france,Value::object(),[&deltas](const AxGenDelta& delta){deltas.push_back(delta);return true;});
  if(model.calls!=1||display(Core::get(hit,"answer"))!="Paris"||display(Core::get(streamed,"answer"))!="Paris"||deltas.size()!=1||deltas[0].version!=0||deltas[0].index!=0||!equal(deltas[0].delta,hit))throw std::runtime_error("A cache hit was not answered from the cache");
  if(log->count("span:ax_gen_forward")!=spans||log->count("metric:ax_gen_generation_")!=metrics)throw std::runtime_error("A cache hit recorded an ax_gen_forward span or an ax_gen_generation metric");
  gen.streaming_forward(model,object({{"question","Capital of Italy?"}}),Value::object(),[](const AxGenDelta&){return true;});
  if(model.calls!=2||log->count("span:ax_gen_forward")!=2*spans||log->count("metric:ax_gen_generation_")!=2*metrics)throw std::runtime_error("A streamed cache miss did not record its ax_gen_forward span and ax_gen_generation metrics");
  std::cout<<"cpp cache hits record no ax_gen_forward span or ax_gen_generation metrics\n";
}

// As TypeScript reads a flow's cachingFunction before any telemetry, a flow
// cache hit (forward or streaming_forward) records no ax_gen_flow_forward span
// and no ax_gen_flow_* metric, while a miss records both.
static void flow_cache_hit_telemetry(){
  auto log=std::make_shared<TelemetryLog>();
  ParisModel model;
  std::map<std::string,Value> store;
  auto cache=caching_function([&store](const std::string& key,const Value* value)->std::optional<Value>{
    if(value!=nullptr){store[key]=*value;return std::nullopt;}
    auto hit=store.find(key);
    if(hit==store.end())return std::nullopt;
    return hit->second;
  });
  auto qa=ax("question:string -> answer:string");
  auto workflow=flow().execute("qa",qa).returns(object({{"answer","answer"}}));
  workflow.set_tracer(std::make_shared<LoggingTracer>(log)).set_meter(std::make_shared<LoggingMeter>(log));
  Value options=object({{"caching_function",cache.value()}});
  Value france=object({{"question","Capital of France?"}});
  workflow.forward(model,france,options);
  int spans=log->count("span:ax_gen_flow_forward"),metrics=log->count("metric:ax_gen_flow_");
  if(model.calls!=1||spans!=1||metrics<2)throw std::runtime_error("A flow cache miss did not record its ax_gen_flow_forward span and ax_gen_flow metrics");
  Value hit=workflow.forward(model,france,options);
  Array deltas=Core::iter(workflow.streaming_forward(model,france,options));
  if(model.calls!=1||display(Core::get(hit,"answer"))!="Paris"||deltas.size()!=1||Core::number(Core::get(deltas[0],"version"))!=1||Core::number(Core::get(deltas[0],"index"))!=0||!equal(Core::get(deltas[0],"delta"),hit))throw std::runtime_error("A flow cache hit was not answered from the cache");
  if(log->count("span:ax_gen_flow_forward")!=spans||log->count("metric:ax_gen_flow_")!=metrics)throw std::runtime_error("A flow cache hit recorded an ax_gen_flow_forward span or an ax_gen_flow metric");
  workflow.streaming_forward(model,object({{"question","Capital of Italy?"}}),options);
  if(model.calls!=2||log->count("span:ax_gen_flow_forward")!=2*spans||log->count("metric:ax_gen_flow_")!=2*metrics)throw std::runtime_error("A streamed flow cache miss did not record its ax_gen_flow_forward span and ax_gen_flow metrics");
  std::cout<<"cpp flow cache hits record no ax_gen_flow_forward span or ax_gen_flow metrics\n";
}

int main(int argc,char** argv){
  Value original=object({{"a",1}});Value copied=Core::map_merge(original,Value::object());
  Core::set(copied,"z",2);Core::set(original,"b",3);Core::set(original,"z",4);
  if(stringify(Value(Core::iter(original)))!="[\"a\",\"b\",\"z\"]"||stringify(Value(Core::iter(copied)))!="[\"a\",\"z\"]")throw std::runtime_error("Copied map insertion order leaked");
  rewrapped_error_cause();
  cache_hit_telemetry();
  flow_cache_hit_telemetry();
  mcp_http_context_cancellation();
  mcp_listen_delay_cleanup();
  owned_child_controls();
  owned_flow_failure();
  owned_flow_overlap();
  concurrent_mcp_header_state();owned_balancer_failure_accounting();native_mcp_owned_lifetime();concurrent_owned_tool_registration();
  if(argc>1&&std::string(argv[1])=="--owned-only")return 0;
 native_files();file_extraction();native_mcp_agent_discovery();
  auto gate=std::make_shared<Gate>();auto transport=std::make_shared<GatedTransport>(gate);
  auto client=ai("openai",object({{"api_key","test"},{"model","gpt-6-astra"},{"model_config",object({{"thinkingTokenBudget","low"}})}}));
  dynamic_cast<OpenAICompatibleClient&>(*client).shared_transport(transport);
  Tool lookup("lookup","Look up a reference",Value::object(),[gate](Value){++gate->calls;std::unique_lock<std::mutex> lock(gate->mutex);gate->started=true;gate->ready.notify_all();if(!gate->ready.wait_for(lock,std::chrono::seconds(5),[&]{return gate->released;}))throw std::runtime_error("Model work did not overlap tool");return Value("REF-42");});
  lookup.execution("background");auto program=ax("question -> answer");program.add_tool(lookup);
  ProviderRouter routed(std::vector<std::shared_ptr<AxAIService>>{client});
  Value result=program.forward(routed,object({{"question","Find reference"}}));
  if(stringify(Core::get(result,"answer"))!="\"REF-42\""||gate->calls.load()!=1)throw std::runtime_error("Provisional output escaped");
  std::cout<<"cpp high-level async overlap and final incorporation passed\n";
  invalid_arguments_and_exhaustion();flow_isolation();native_steering();native_session_per_request();streaming_assertion_after_started_tool();buffered_steering_boundary();cancellation();disconnect_pending();noncooperative_cancellation();native_agent();agent_stream_under_control();concurrent_native_mcp();mixed_balancer();
}
