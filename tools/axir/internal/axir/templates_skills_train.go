package axir

import "strings"

// skillMD writes markdown inside a Go raw string: "´" stands for a backtick.
func skillMD(lines ...string) string {
	return strings.ReplaceAll(readmeLines(lines...), "´", "`")
}

// skillTrainFreeModel is Tinker's free-tier base model.
const skillTrainFreeModel = "thinkingmachines/Inkling-2-Mini:peft:65536:free"

func skillTrainSnippet(target string) string {
	switch target {
	case "python":
		return readmeLines(
			"from axllm import agent",
			"from axllm.train import pass_rate_interval, rollout_groups, sft_records",
			"",
			"def make_agent():  # a fresh agent for every run",
			"    return agent(\"question:string -> answer:string\", {\"runtime\": runtime})",
			"",
			"def exact(payload):  # the optimizers' metric shape",
			"    return 1.0 if str(payload[\"prediction\"].get(\"answer\")).strip() == payload[\"example\"][\"answer\"] else 0.0",
			"",
			"# policy(observation) returns the reply text, or a Completion with token ids.",
			"groups = rollout_groups(make_agent, examples, policy=policy, metric=exact, n=8, support=support)",
			"rows = sft_records(groups, min_score=1.0, prompt_completion=True)",
			"runs = [run for group in groups for run in group.runs]",
			"low, high = pass_rate_interval(sum(run.score == 1.0 for run in runs), len(runs))",
		)
	case "go":
		return readmeLines(
			"import (",
			"    \"net/http\"",
			"",
			"    ax \"github.com/ax-llm/ax/packages/go\"",
			"    \"github.com/ax-llm/ax/packages/go/train\"",
			")",
			"",
			"steps, err := train.NewStepServer(train.StepOptions{",
			"    Program:  makeAgent, // func() *ax.AxAgent: a fresh agent with its runtime",
			"    Metric:   exact,     // func(prediction ax.Value, example map[string]ax.Value) (float64, error)",
			"    Support:  support,   // answers the stages the trainer does not train",
			"    Stages:   []string{\"executor\"},",
			"    Capacity: 8,",
			"})",
			"if err != nil {",
			"    return err",
			"}",
			"go steps.ReapUntil(ctx)",
			"return http.ListenAndServe(\"127.0.0.1:8090\", steps)",
		)
	case "java":
		return readmeLines(
			"import dev.axllm.ax.*;",
			"",
			"// makeAgent: Supplier<AxAgent>; exact: (prediction, example) -> double",
			"AxStepServer steps = new AxStepServer(",
			"    new AxStepServer.Options(Training::makeAgent, Training::exact)",
			"        .support(support)",
			"        .stages(java.util.List.of(\"executor\"))",
			"        .capacity(8));",
			"String url = steps.start(\"127.0.0.1\", 8090);",
		)
	case "rust":
		return readmeLines(
			"use axllm::train::{StepOptions, StepServer};",
			"",
			"// make_agent: Fn() -> AxResult<AxAgent>; exact: Fn(&Value, &Value) -> AxResult<f64>",
			"let options = StepOptions::new(make_agent, exact).with_support(make_support);",
			"let steps = StepServer::new(StepOptions { capacity: 8, ..options })?;",
			"let url = steps.start(\"127.0.0.1:8090\")?;",
		)
	case "cpp":
		return readmeLines(
			"#include \"axllm/axllm.hpp\"",
			"#include \"axllm/train.hpp\"",
			"",
			"axllm::train::StepOptions options;",
			"options.program = make_agent;  // std::function<axllm::AxAgent()>",
			"options.metric = exact;        // double(const Value& prediction, const Value& example)",
			"options.support = support;     // std::shared_ptr<axllm::AIClient>",
			"options.capacity = 8;",
			"axllm::train::StepServer steps(std::move(options));",
			"std::string url = steps.start(\"127.0.0.1\", 8090);",
		)
	default:
		return "Read `docs/AGENT_TRAINING.md` in the Ax repository."
	}
}

func skillEnvironmentGuide(target string) string {
	switch target {
	case "go":
		return "Create ´train.Environment[World]´ with ´Setup´, ´GenerateTask´, ´Program´ and ´Verify´. Set ´Counts´ per split and register named ´Artifacts´ on ´StepOptions´. Use ´train.BindCandidate(ctx, worker)´ for fresh workers created inside a custom policy. Call ´Shutdown(ctx)´ before closing the pool."
	case "java":
		return "Implement ´AxEnvironment.World´ and pass a fresh world factory and split counts to ´new AxEnvironment<>(seed, count, difficulty, setup, counts)´. Register named artifacts through ´stepOptions(program, maxDifficulty, split, artifacts)´. Wait for ´shutdown(duration)´ to return true."
	case "rust":
		return "Implement ´World´ and use ´Environment::new(seed, count, difficulty, setup)?.with_count(split, size)?´. Register named artifacts through ´serve_split(options, max_difficulty, split, artifacts)´. Wait for ´shutdown(duration)´ to return true."
	case "cpp":
		return "Implement ´train::World´ and construct ´train::Environment(setup, seed, count, difficulty)´. Keep the copy returned by ´with_count(split, size)´. Register named artifacts through ´step_server(options, max_difficulty, split, artifacts)´. Wait for ´shutdown(milliseconds)´ to return true."
	}
	return ""
}

func skillEnvironmentComparison(target string) string {
	switch target {
	case "go":
		return "Call ´CompareReport´ with ´train.ComparisonReportOptions{Trials: 2, Diagnostics: true, VerifyPairs: true}´. Share ´report.Summary´."
	case "java":
		return `Call ´compareReport´ with an ordered policy map and ´new AxEnvironment.ComparisonOptions("test", true, 2, true)´. Share ´report.summary()´.`
	case "rust":
		return "Call ´compare_report´ with ´ComparisonReportOptions { trials: 2, diagnostics: true, verify_pairs: true, ..Default::default() }´. Share ´report.summary´."
	case "cpp":
		return `Call ´compare_report´ with ´train::ComparisonOptions{"test", true, 2, true}´. Share ´report.summary´.`
	}
	return ""
}

func skillTrainGuide(target string) string {
	if target == "python" {
		return skillTrainPythonGuide()
	}
	return skillMD(
		"## Training Engines Are Python",
		"",
		"Training engines (Tinker, TRL, verl) run in Python, in the ´axllm.train´ package. A "+skillTargetConfig(target).Language+" program gives a trainer two things: turn records of real runs, and a step server that lets a Python trainer play the model behind a "+skillTargetConfig(target).Language+" agent.",
		"",
		"## Seeded environments",
		"",
		skillEnvironmentGuide(target),
		"",
		skillEnvironmentComparison(target),
		"Each trial uses fresh worlds, alternating policy order while comparing against the first declared policy. Pass the policy's options to the program so Ax can record turns and scoped diagnostics.",
		"",
		"Use fresh worlds per attempt. Only the configured split changes size. Keep the test endpoint separate and select trusted candidate names with ´RemoteAgent.with_optimization(name)´. Required checks gate demonstrations independently of partial rewards.",
		"",
		"## Turn Records",
		"",
		"- Set "+skillTurnRecordOption(target)+" in a forward's options to get one record for every model call of the run, in call order. A record holds ´identity´ (the stage identity: ´agentId´, ´stage´, ´componentId´, ´turn´, ´runId´), ´messages´ (the prompt exactly as sent), ´reply´, ´accepted´, ´correction´ (what Ax sent back when it refused the reply), ´usage´, and for code stages ´execution´ (´code´, ´output´, ´isError´).",
		"- Keep accepted turns of passing runs whose code ran cleanly (´accepted´ true, ´execution.isError´ false) as SFT rows: the prompt plus the reply as the assistant message.",
		"- If the callback fails, the run ends with that error.",
		"- "+skillReplyContractMethod(target)+" (or "+skillReplyContractForMethod(target)+" before an agent exists) says what a code-stage reply must carry; use it to check a trained model's replies instead of copying prompt text.",
		"- "+skillPromptLayoutOption(target)+" in the agent's options makes each executor turn extend the previous turn's prompt, so engines that train one sequence per run (TRL GRPO, verl) can train every executor turn. The distiller and responder keep the default layout.",
		"- An AxGen reports its ´stage´ option as the stage (´gen´ when unset); an AxFlow labels each node's calls with the node name (´componentId´ ´flow.node.<name>´).",
		"- The agent-observability skill describes every record field.",
		"",
		"## Step Server",
		"",
		"A step server speaks ´ax-step/1´: it runs the agent, parks every call from a trained stage for the trainer, answers the other stages with ´support´, scores the finished run with the metric, and returns the score with the run's turn records.",
		"",
		"- "+skillTrainStepServerText(target),
		"- The program is a factory: every episode runs a fresh agent. The server needs a metric or a run function, which runs and grades an episode itself (more than one forward, or a task that grades itself) and returns the prediction, the score and info fields.",
		"- Stages default to ´executor´. A trained stage cannot be routed to ´support´; without a support model the trainer answers the other stages too, recorded as not trained. Routes map a stage, or ´helper´ for calls without a stage, to ´policy´ or ´support´.",
		"- Admission lasts through grading and teardown. Set capacity for the server pool, adding a bounded queue if needed. With an external pool, set physical capacity alone. A full queue returns 503. The timeout (5 minutes by default) is how long the server waits for the agent's next call and how long an idle episode lives before it is reaped.",
		"- Step servers serve agents only. Train an AxGen or AxFlow from Python.",
		"",
		"## The Python Trainer",
		"",
		"Use ´axllm.train.environment´ with ´program=lambda world: RemoteAgent(url)´ when Python owns the simulator and verifier. Only generated inputs reach the remote host. Keep private reference state in the trainer and bind each attempt to an isolated sandbox.",
		"",
		"´axllm.train.remote.RemoteAgent(url)´ goes wherever ´axllm.train´ takes a program: ´rollout_groups´, ´axllm.train.tinker_sdk.grpo_train´, the TRL rollout function, the verl agent loop. Leave out the metric and support model, which are the server's; stages default to the server's, and stages that differ from them are refused.",
		"",
		"´´´python",
		"import tinker",
		"from tinker_cookbook import model_info, renderers",
		"from tinker_cookbook.tokenizer_utils import get_tokenizer",
		"from axllm.train.remote import RemoteAgent",
		"from axllm.train.tinker_sdk import check_access, grpo_train",
		"",
		"base = \""+skillTrainFreeModel+"\"  # Tinker's free tier",
		"renderer = renderers.get_renderer(model_info.get_recommended_renderer_name(base), get_tokenizer(base))",
		"check_access()  # fails at once on a billing (402) or key error",
		"training_client = tinker.ServiceClient().create_lora_training_client(base_model=base, rank=32).result()",
		"result = grpo_train(training_client, RemoteAgent(\"http://127.0.0.1:8090\"), examples,",
		"                    metric=None, renderer=renderer, group_size=8, save_as=\"ax-grpo\")",
		"´´´",
		"",
		"- Tinker Serving serves a trained checkpoint to any language through its OpenAI-compatible API: use this package's ´openai-compatible´ provider with base URL ´https://serving.thinkingmachines.dev/prod/oai/api/v1´, ´TINKER_API_KEY´ as the key, and a model string that joins a serving model ID and the ´tinker://´ sampler-weights path with ´;´ (for example ´thinkingmachines/Inkling-2-Mini:peft:262144:serving;tinker://<run>/sampler_weights/<name>´). The training session that saved the checkpoint must be finished first.",
		"- Do not claim a model got better without a held-out comparison: report ´axllm.train.pass_rate_interval(passed, total)´ beside each pass rate.",
		"- See ´docs/AGENT_TRAINING.md´ and ´docs/AGENT_TRAINING_STEP_PROTOCOL.md´ in the Ax repository, and ´scripts/step-server-check/´ for a small working server in each language.",
	)
}

func skillTrainStepServerText(target string) string {
	switch target {
	case "go":
		return "´train.NewStepServer(train.StepOptions{...})´ in ´github.com/ax-llm/ax/packages/go/train´ returns an ´http.Handler´. Serve it with ´net/http´ and run ´go steps.ReapUntil(ctx)´ (or call ´Reap()´ on an interval); ´Close()´ abandons open episodes. Options: ´Program´ (´func() *ax.AxAgent´), ´Metric´ or ´Run´, ´Support´ (an ´ax.AIClient´), ´Stages´, ´Routes´, ´Features´, ´ForwardOptions´, ´ErrorScore´, ´Timeout´, ´Capacity´ and ´Examples´ (served at ´GET /step/examples´)."
	case "java":
		return "´new AxStepServer(new AxStepServer.Options(program, metric))´ (or ´Options(program, run)´), with ´.support(...)´, ´.stages(...)´, ´.routes(...)´, ´.features(...)´, ´.forwardOptions(...)´, ´.errorScore(...)´, ´.timeout(Duration)´, ´.capacity(...)´ and ´.examples(...)´. ´handle(method, path, body)´ answers one request without an HTTP stack; the server is also a JDK ´HttpHandler´, and ´start(host, port)´ serves it on the JDK HTTP server, reaps idle episodes every second and returns the base URL. ´stop()´ stops serving; ´reap()´ and ´close()´ are there for a host that serves it itself."
	case "rust":
		return "´axllm::train::StepOptions::new(program, metric)´ (or ´StepOptions::with_run_fn(program, run)´), with ´.with_support(|| client)´ (one support client per episode), ´.with_route(stage, route)´, ´.with_features(...)´, ´.with_examples(...)´ and the public fields ´stages´, ´forward_options´, ´error_score´, ´timeout´ and ´capacity´. ´StepServer::new(options)?´; ´handle(method, path, body)´ answers one request without an HTTP stack, ´start(\"127.0.0.1:0\")´ serves HTTP on background threads, reaps idle episodes every second and returns the base URL, and ´start_handler´ serves a wrapped handler. ´stop()´ stops serving; ´reap()´ and ´close()´ are there for a host that serves it itself."
	case "cpp":
		return "´axllm::train::StepServer´ in ´axllm/train.hpp´ takes a ´StepOptions´ with ´program´, ´metric´ or ´run´, ´support´ (a ´std::shared_ptr<AIClient>´), ´stages´, ´routes´, ´features´, ´forward_options´ (a code runtime goes under ´\"runtime\"´), ´error_score´, ´timeout´, ´capacity´ and ´examples´. ´handle(method, path, body)´ answers one request without an HTTP stack; ´start(host, port)´ serves it over a built-in HTTP/1.1 server (POSIX sockets; on Windows it throws, so serve ´handle´ yourself), reaps idle episodes every second and returns the base URL. ´stop()´ stops serving. Agents run one at a time under a process-wide lock; episodes waiting for the trainer do not block each other."
	default:
		return "See the package API for the step server."
	}
}

func skillTrainPythonGuide() string {
	return skillMD(
		"## axllm.train",
		"",
		"Use ´environment(setup=..., program=..., generate_task=..., verify=..., stages=...)´ for seeded, isolated tasks. Return (inputs, expected) from generate_task and named boolean checks from verify. Use ´objectives´ to rank passing attempts. Run ´env.audit(probes)´ on validation scenarios, ´env.optimize(teacher, policy=...)´ for GEPA, ´env.collect(teacher_policy)´ for verified SFT, ´env.train(client, renderer=renderer, curriculum=Curriculum())´ for GRPO, and ´env.compare(policies)´ for paired held-out evaluation.",
		"",
		"By default ´sft_records´ requires a verified pass or a scalar score of at least one. An explicit ´min_score=None´ removes the scalar threshold. A verified 0.75 pass qualifies by default. An explicit ´min_score=1.0´ adds a scalar cutoff and excludes it. Failed checks block both SFT and GEPA demos. A custom run may return a grade at reset without any turns. A plain local program must record its calls.",
		"",
		"´axllm.train´ needs no extra dependency. The engine adapters need ´pip install \"axllm[tinker]\"´, ´\"axllm[trl]\"´ or ´\"axllm[verl]\"´ (Linux GPUs with vLLM or SGLang).",
		"",
		"- A policy is the model being trained: a function from an ´Observation´ (´messages´, ´identity´, ´stage´, ´turn´, ´episode_id´, ´run_id´) to the reply text, or to a ´Completion´ carrying ´prompt_ids´, ´completion_ids´ and ´logprobs´ as well. Engines that train on tokens need the ´Completion´ form. Give ´finish_reason=\"length\"´ (with empty text) for a reply cut off at the token limit, so the agent asks again instead of correcting it.",
		"- ´rollout(program, example, policy=, metric=, support=)´ plays one scored ´Run´ with every call as a ´Turn´ (´messages´, ´reply´, ´accepted´, ´correction´, ´execution´, ´trained´). ´rollout_groups(program, examples, policy=, metric=, n=8)´ returns GRPO ´Group´s with ´scores´ and ´advantages´ and warns about groups that all scored the same (usually a policy sampling at temperature 0). ´lockstep_rollouts(make_agent, examples, policy=batch_policy)´ asks for completions in batches; ´Episode(program, example, ...)´ drives one run a call at a time with ´reset()´, ´step(completion)´ and ´abandon()´.",
		"- ´program´ is an agent, an AxGen, an AxFlow, a function returning a fresh one, or a ´RemoteAgent´. ´stages=None´ means ´default_stages(program)´: an agent's ´executor´, an AxGen's ´stage´ option (´gen´ when unset), every node of an AxFlow, a step server's own stages.",
		"- The metric has the optimizers' shape: it gets ´{\"prediction\": ..., \"example\": ...}´ and returns a number, ideally 0 to 1. A run the agent cannot finish keeps its error on ´run.error´ and scores ´error_score´ (0); an error the policy or the metric raises ends the rollout. ´run=´ replaces the forward and the metric: ´run(client, example, options)´ returns ´{\"prediction\", \"score\", \"info\"}´; pass ´options´ to every forward, since it carries ´on_turn_record´. A run that makes no model call is refused.",
		"- ´support´ answers the stages you do not train; without it the policy answers them, recorded as not trained. ´routes´ maps a stage, or ´\"helper\"´ for calls without a stage, to ´\"policy\"´ or ´\"support\"´; a trained stage cannot go to support.",
		"- ´sft_records(runs, prompt_completion=True)´ turns the accepted turns of passing runs into SFT rows, the target being the reply exactly as Ax accepted it; the prompt/completion form keeps the loss on the reply only. ´training_sequence(run.turns)´ is the one token sequence a run supports, for engines that train one sequence per attempt.",
		"- ´check_reply(contract, text)´ returns the code a distiller or executor stage would run for a reply, or raises ´ValueError´ saying why the agent would refuse it; ´code_reply(contract, code)´ builds the JSON reply a stage asks for. The contract comes from ´agent.get_reply_contract(\"executor\")´, ´AxAgent.reply_contract_for(signature, options, \"executor\")´ or a ´RemoteAgent´'s ´get_reply_contract()´.",
		"- ´compare_checkpoints´ defaults to distinct test seeds. For named cases supply ´case_key=lambda case: case['task']´ and ´held_out=True´. Enable ´verify_pairs=True´ to compare local inputs and references privately or check an opaque ´metadata.task_id´ from the host. Never publish the private answer as an ID.",
		`- Use ´env.compare_report(policies, trials=2, diagnostics=True, verify_pairs=True)´ for a local repeated comparison. Share ´report["summary"]´ for per-trial outcomes and counters without predictions or turn records.`,
		"- ´pass_rate_interval(passed, total)´ is a 95% Wilson interval. Report it beside each rate. For paired comparisons, count improvements and regressions and estimate uncertainty on their difference. Overlap of separate intervals cannot settle that comparison.",
		"- Records come from the agent's ´on_turn_record´ forward option, and ´\"prompt_layout\": \"append\"´ makes each executor turn extend the previous prompt for engines that train one sequence per run; the agent-observability skill describes both.",
		"",
		"## Tinker: axllm.train.tinker_sdk",
		"",
		"Tinker's free tier trains ´"+skillTrainFreeModel+"´ at $0 (a 64K context limit and rate limits). Use it for a first run with no hardware. Set ´TINKER_API_KEY´.",
		"",
		"´´´python",
		"import tinker",
		"from tinker_cookbook import model_info, renderers",
		"from tinker_cookbook.tokenizer_utils import get_tokenizer",
		"from axllm.train.tinker_sdk import ai_from_checkpoint, check_access, grpo_train",
		"",
		"base = \""+skillTrainFreeModel+"\"",
		"renderer = renderers.get_renderer(model_info.get_recommended_renderer_name(base), get_tokenizer(base))",
		"check_access()  # raises tinker.BillingError (HTTP 402) or AuthenticationError at once",
		"service = tinker.ServiceClient()",
		"training_client = service.create_lora_training_client(base_model=base, rank=32).result()",
		"result = grpo_train(training_client, make_agent, examples, metric=exact, renderer=renderer,",
		"                    group_size=8, groups_per_step=8, steps=20, save_as=\"ax-grpo\")",
		"trained = ai_from_checkpoint(result.checkpoint, renderer=renderer, service_client=service)",
		"prediction = make_agent().forward(trained, {\"question\": \"What is 2 + 3?\"})",
		"´´´",
		"",
		"- ´grpo_train(training_client, program, examples, metric=, renderer=, group_size=8, ...)´ saves the weights for sampling each step, plays ´group_size´ runs of each example with a ´TinkerPolicy´, gives each run its score minus its group's mean, skips groups that all scored the same, and trains on the sampled tokens with the ´importance_sampling´ loss. ´group_size´ must be at least 2; sampling defaults to temperature 1.0. ´program´ is a function returning a fresh agent (runs play ´concurrency´ at a time) or a ´RemoteAgent´ (then ´metric=None´). It returns a ´TrainResult´: ´steps´ (one metrics dict per step: ´mean_score´, ´datums´, ´groups_skipped´, ´coverage´, ...) and ´checkpoint´, the ´tinker://´ path saved when given ´save_as´.",
		"- ´sft_train(training_client, rows, renderer, epochs=, batch_size=, learning_rate=1e-4)´ fine-tunes on ´sft_records(..., prompt_completion=True)´ rows with the loss on the reply only.",
		"- ´TinkerAI(sampling_client, renderer, max_tokens=, temperature=0)´ is an Ax client on a ´SamplingClient´ for any ´ax´, agent or flow; ´TinkerPolicy´ is the matching ´axllm.train´ policy. ´save_checkpoint(training_client, name)´ returns a ´tinker://´ path, and ´ai_from_checkpoint(path, renderer=, service_client=)´ turns it into a ´TinkerAI´.",
		"- Call ´check_access()´ before a job: while billing is blocked the SDK otherwise waits up to an hour. Every Tinker call gives up after ´timeout´ seconds (´DEFAULT_TIMEOUT´, 600) with ´TinkerTimeoutError´. The loops block on the SDK's futures, so do not call them inside a running event loop.",
		"- Tinker Serving serves a finished training session's checkpoint through an OpenAI-compatible API: ´ai(\"openai-compatible\", api_key=os.environ[\"TINKER_API_KEY\"], base_url=\"https://serving.thinkingmachines.dev/prod/oai/api/v1\", model=\"thinkingmachines/Inkling-2-Mini:peft:262144:serving;tinker://<run>/sampler_weights/<name>\")´.",
		"- ´axllm.train.tinker´ plugs runs into the Tinker cookbook's own RL loop instead: ´AxEnv´, ´AxGroupBuilder´, ´AxDataset´, ´AxDatasetBuilder´ and ´sft_dataset_builder´. Tinker samples only the policy there, so a stage you do not train needs a ´support´ model.",
		"- Package examples: ´examples/tinker_sdk_no_key.py´ (stand-in clients, no key) and ´examples/tinker_sdk_real_run.py´ (a real run on the free tier, with a cost estimate and a confirmation).",
		"",
		"## Agents In Another Process Or Language",
		"",
		"A step server (´ax-step/1´) runs the agent, its support model, runtime and metric, and parks every call from a trained stage for the trainer. TypeScript, Go, Java, Rust and C++ ship step servers too; ´axllm.train.remote´ has both ends in Python.",
		"",
		"´´´python",
		"from axllm.train import rollout_groups",
		"from axllm.train.remote import RemoteAgent, StepServer",
		"",
		"server = StepServer(make_agent, metric=exact, support=support, capacity=8)",
		"url = server.start(port=8090)  # background thread; server.stop() ends it",
		"",
		"remote = RemoteAgent(url)  # in the trainer: no metric, no support",
		"groups = rollout_groups(remote, examples, policy=policy, n=8)",
		"´´´",
		"",
		"- ´StepServer(program, metric=, support=, stages=, capacity=0, timeout=300.0, routes=, run=, examples=)´: ´program´ must be a function returning a fresh agent, and a metric or ´run´ is required. ´stages´ defaults to ´default_stages(program)´. Capacity 0 means no limit; an idle episode is reaped after ´timeout´ seconds.",
		"- Use separate train and test hosts. ´grpo_train´ rejects held-out scenarios before sampling and respects advertised capacity by default. Its ´policy_prompt_tokens´ and ´policy_completion_tokens´ include helpers and retries. Use ´policy_calls´ and both observation counts to check coverage.",
		"- ´RemoteAgent(url)´ goes wherever ´axllm.train´ takes a program: ´rollout´, ´rollout_groups´, ´Episode´, ´grpo_train´, the TRL rollout function, the verl loop and the Tinker dataset builder. Its ´stages´, ´capacity´, ´get_reply_contract()´ and ´examples()´ come from the server. With a remote program, ´retries=´ on ´rollout´, ´rollout_groups´ and the adapters plays a run again when the server lost it (410), timed it out (504) or had no free slot (503).",
		"- Step servers serve agents only. An AxGen or AxFlow trains in-process.",
		"",
		"## TRL And verl",
		"",
		"´´´python",
		"from trl import GRPOConfig, GRPOTrainer, SFTConfig, SFTTrainer",
		"from axllm.train.trl import example_dataset, grpo_rollout_func, metric_reward, sft_dataset",
		"",
		"SFTTrainer(model=model_id, train_dataset=sft_dataset(rows),",
		"           args=SFTConfig(completion_only_loss=True, max_length=8192)).train()",
		"GRPOTrainer(model=model_id, reward_funcs=metric_reward, train_dataset=example_dataset(examples),",
		"            rollout_func=grpo_rollout_func(make_agent, metric=exact, support=support),",
		"            args=GRPOConfig(num_generations=8, temperature=0.8)).train()",
		"´´´",
		"",
		"- Agent prompts are long (about 1,700 tokens for a one-field executor), so raise TRL's ´max_length´ for SFT; at the default 1,024 every row is cut off and dropped. ´HFPolicy´ samples from a Hugging Face model and keeps its tokens; ´grpo_rollout_func(..., lockstep=True)´ runs a batch's prompts at once.",
		"- verl: register ´axllm.train.verl.AxAgentLoop´ in the file named by ´actor_rollout_ref.rollout.agent.agent_loop_config_path´, naming ´program´, ´metric´ and optionally ´support´ as ´\"package.module:name\"´ import paths (or ´program´ as a step server URL). Write the dataset with ´axllm.train.verl_data.example_rows(examples)´, which does not import verl, and raise verl's prompt lengths to fit agent prompts.",
		"- TRL and verl train one sequence per run: the first trained turn plus its retries. Set the agent's ´\"prompt_layout\": \"append\"´ so that sequence covers every executor turn.",
		"",
		"See ´docs/AGENT_TRAINING.md´ in the Ax repository and the package examples ´examples/agent_training_no_key.py´ and ´examples/program_training_no_key.py´.",
	)
}
