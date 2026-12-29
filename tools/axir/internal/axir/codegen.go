package axir

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var generatedPackageLegacyFixtureWord = "fa" + "ke"
var generatedPackageLegacyFixturePattern = regexp.MustCompile(`(?i)` + regexp.QuoteMeta(generatedPackageLegacyFixtureWord))

func Compile(bundle Bundle, target, outDir string) error {
	if ds := Check(bundle); ds.HasErrors() {
		return ds
	}
	core := LowerToCore(bundle)
	model, err := BuildRuntimeModel(core)
	if err != nil {
		return err
	}
	var emitErr error
	switch target {
	case "python":
		emitErr = EmitPython(model, outDir)
	case "java":
		emitErr = EmitJava(model, outDir)
	case "cpp":
		emitErr = EmitCpp(model, outDir)
	case "go":
		emitErr = EmitGo(model, outDir)
	case "rust":
		emitErr = EmitRust(model, outDir)
	default:
		return fmt.Errorf("unknown compile target %q", target)
	}
	if emitErr != nil {
		return emitErr
	}
	provenance, err := AuditProvenanceDir(model, target, outDir)
	if err != nil {
		return err
	}
	if err := WriteProvenanceManifest(outDir, provenance); err != nil {
		return err
	}
	if provenance.Enforced && len(provenance.Violations) > 0 {
		return fmt.Errorf("provenance audit failed for %s:\n  %s", target, strings.Join(provenance.Violations, "\n  "))
	}
	return ValidateGeneratedPackageHygiene(outDir, target)
}

func validateCoreForBackend(core Module) error {
	required := betaRuntimeSymbols
	found := map[string]bool{}
	for _, op := range core.Ops {
		if op.Symbol != "" {
			found[op.Symbol] = true
		}
	}
	var missing []string
	for _, symbol := range required {
		if !found[symbol] {
			missing = append(missing, "@"+symbol)
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("lowered core module missing backend symbols: %s", strings.Join(missing, ", "))
	}
	return nil
}

func EmitPython(model AxRuntimeModel, outDir string) error {
	version := generatedPackageVersion()
	signature, err := BuildPythonSignature(model)
	if err != nil {
		return err
	}
	schema, err := BuildPythonSchema(model)
	if err != nil {
		return err
	}
	prompt, err := BuildPythonPrompt(model)
	if err != nil {
		return err
	}
	ai, err := BuildPythonAI(model)
	if err != nil {
		return err
	}
	gen, err := BuildPythonGen(model)
	if err != nil {
		return err
	}
	agent, err := BuildPythonAgent(model)
	if err != nil {
		return err
	}
	mcpModule, err := BuildPythonMCP(model)
	if err != nil {
		return err
	}
	flow, err := BuildPythonFlow(model)
	if err != nil {
		return err
	}
	files := map[string]string{
		"pyproject.toml":                                              renderPackageTemplate(pyProjectToml, version),
		"MANIFEST.in":                                                 pyManifestIn,
		"axllm/__init__.py":                                           pyInit,
		"axllm/py.typed":                                              "",
		"axllm/signature.py":                                          signature,
		"axllm/schema.py":                                             schema,
		"axllm/tool.py":                                               pyTool,
		"axllm/runtime.py":                                            pyRuntime,
		"axllm/runtime_quickjs.py":                                    renderRuntimeHostNamespaces(pyRuntimeQuickjs, strconv.Quote),
		"axllm/_quickjs.wasm.gz":                                      quickJSWasm,
		"axllm/_quickjs.LICENSE":                                      quickJSWasmLicense,
		"axllm/prompt.py":                                             prompt,
		"axllm/ai.py":                                                 ai,
		"axllm/gen.py":                                                gen,
		"axllm/agent.py":                                              agent,
		"axllm/flow.py":                                               flow,
		"axllm/mcp.py":                                                mcpModule,
		"axllm/conformance.py":                                        pyConformance,
		"axllm/session.py":                                            pySession,
		"tests/typesafe_mcp_test.py":                                  pyTypesafeMCPTest,
		"tests/astra_session_test.py":                                 pySessionNoKeyExample,
		"axllm/train/__init__.py":                                     pyTrain,
		"axllm/train/environment.py":                                  pyEnvironment,
		"axllm/train/trl.py":                                          pyTrainTRL,
		"axllm/train/verl.py":                                         pyTrainVerl,
		"axllm/train/verl_data.py":                                    pyTrainVerlData,
		"axllm/train/tinker.py":                                       pyTrainTinker,
		"axllm/train/tinker_sdk.py":                                   pyTrainTinkerSdk,
		"axllm/train/remote.py":                                       pyTrainRemote,
		"tests/train_remote_test.py":                                  pyTrainRemoteTest,
		"tests/train_test.py":                                         pyTrainTest,
		"tests/train_trl_test.py":                                     pyTrainTRLTest,
		"tests/train_verl_test.py":                                    pyTrainVerlTest,
		"tests/train_tinker_test.py":                                  pyTrainTinkerTest,
		"tests/train_tinker_sdk_test.py":                              pyTrainTinkerSdkTest,
		"examples/agent_training_no_key.py":                           pyTrainingNoKeyExample,
		"examples/tinker_sdk_no_key.py":                               pyTinkerSdkNoKeyExample,
		"examples/tinker_sdk_real_run.py":                             pyTinkerSdkRealRunExample,
		"examples/program_training_no_key.py":                         pyProgramTrainingNoKeyExample,
		"axllm/providers/__init__.py":                                 pyProvidersInit,
		"axllm/providers/openai.py":                                   pyOpenAIProvider,
		"axir-capabilities.json":                                      mustCapabilityManifest(model, "python"),
		"axir-api.json":                                               mustAPIReferenceManifest(model, "python"),
		"conformance-coverage.json":                                   mustConformanceCoverageManifest(model, "python"),
		"examples/signature_schema.py":                                pySignatureSchemaExample,
		"examples/model_catalog.py":                                   pyModelCatalogExample,
		"examples/axgen_scripted_client_tool.py":                      pyAxGenScriptedClientToolExample,
		"examples/axgen_openai_api.py":                                pyAxGenOpenAIExample,
		"examples/vertex_gemini_api.py":                               pyVertexGeminiExample,
		"examples/provider_mapping_no_key.py":                         pyProviderMappingNoKeyExample,
		"examples/runtime_hooks_no_key.py":                            pyRuntimeHooksNoKeyExample,
		"examples/adaptive_balancer_no_key.py":                        pyAdaptiveBalancerNoKeyExample,
		"examples/provider_stream_no_key.py":                          pyProviderStreamNoKeyExample,
		"examples/cancellation_no_key.py":                             pyCancellationNoKeyExample,
		"examples/runtime_adapter.py":                                 pyRuntimeAdapterExample,
		"examples/runtime_protocol.py":                                pyRuntimeProtocolExample,
		"examples/runtime_profiles/javascript_quickjs.py":             pyJavaScriptQuickJSProfilePythonExample,
		"examples/runtime_profiles/python_pyodide.py":                 pyPythonPyodideProfileExample,
		"examples/runtime_profiles/pyodide-package.json":              pyodidePackageJSON,
		"examples/runtime_profiles/pyodide-runtime-policy.json":       pyodideRuntimePolicyJSON,
		"examples/runtime_profiles/resolve_pyodide_runtime_server.sh": pyodideRuntimeHelper,
		"examples/runtime_profiles/README.md":                         pyodideProfileReadme,
		"examples/axflow_program_graph.py":                            pyAxFlowProgramGraphExample,
		"examples/flow_mermaid.py":                                    pyFlowMermaidExample,
		"examples/flow_openai_api.py":                                 pyAxFlowOpenAIExample,
		"examples/audio_responses_mapping.py":                         pyAudioResponsesMappingExample,
		"examples/audio_http_roundtrip.py":                            pyAudioHTTPRoundtripExample,
		"examples/stream_http_roundtrip.py":                           pyStreamHTTPRoundtripExample,
		"examples/timeout_http_roundtrip.py":                          pyTimeoutHTTPRoundtripExample,
		"examples/transport_errors_http_roundtrip.py":                 pyTransportErrorsHTTPRoundtripExample,
		"examples/realtime_audio_events.py":                           pyRealtimeAudioEventsExample,
		"examples/realtime_audio_turn.py":                             pyRealtimeAudioTurnExample,
		"examples/optimizer_artifact.py":                              pyOptimizerArtifactExample,
		"examples/gepa_local_optimizer.py":                            pyGEPALocalOptimizerExample,
		"examples/ace_playbook.py":                                    pyACEPlaybookExample,
		"examples/agent_playbook.py":                                  pyAgentPlaybookExample,
		"examples/mcp_scripted_tools.py":                              pyMCPScriptedToolsExample,
		"examples/mcp_modern_roundtrip.py":                            pyMCPModernRoundtripExample,
		"examples/mcp_sse_roundtrip.py":                               pyMCPSseRoundtripExample,
		"examples/context_cache_recovery.py":                          pyContextCacheRecoveryExample,
		"API.md":                                                      packageAPIReferenceMarkdown(model, "python"),
		"README.md":                                                   packageREADME(model, "python"),
		"LICENSE":                                                     packageLicenseText,
	}
	addPackageSkills(files, model, "python")
	return writeFiles(outDir, files)
}

func EmitJava(model AxRuntimeModel, outDir string) error {
	version := generatedPackageVersion()
	core, err := BuildJavaCore(model)
	if err != nil {
		return err
	}
	files := map[string]string{
		"pom.xml":                                                     renderPackageTemplate(javaPomXML, version),
		"build.gradle":                                                renderPackageTemplate(javaBuildGradle, version),
		"settings.gradle":                                             javaSettingsGradle,
		"dev/axllm/ax/Ax.java":                                        javaAx,
		"dev/axllm/ax/AxProgram.java":                                 javaAxProgram,
		"dev/axllm/ax/AxSignature.java":                               javaSignature,
		"dev/axllm/ax/Field.java":                                     javaField,
		"dev/axllm/ax/FieldType.java":                                 javaFieldType,
		"dev/axllm/ax/Tool.java":                                      javaTool,
		"dev/axllm/ax/PromptTemplate.java":                            javaPromptTemplate,
		"dev/axllm/ax/Core.java":                                      core,
		"dev/axllm/ax/AiClient.java":                                  javaAiClient,
		"dev/axllm/ax/AxAIService.java":                               javaAxAIService,
		"dev/axllm/ax/AxChatStream.java":                              javaAxChatStream,
		"dev/axllm/ax/AxGlobals.java":                                 javaAxGlobals,
		"dev/axllm/ax/AxRuntimeHooks.java":                            javaAxRuntimeHooks,
		"dev/axllm/ax/AxRateLimitInfo.java":                           javaAxRateLimitInfo,
		"dev/axllm/ax/AxRequestExecutor.java":                         javaAxRequestExecutor,
		"dev/axllm/ax/AxRateLimiter.java":                             javaAxRateLimiter,
		"dev/axllm/ax/AxSpanStart.java":                               javaAxSpanStart,
		"dev/axllm/ax/AxSpan.java":                                    javaAxSpan,
		"dev/axllm/ax/AxTracer.java":                                  javaAxTracer,
		"dev/axllm/ax/AxMetricInstrumentOptions.java":                 javaAxMetricInstrumentOptions,
		"dev/axllm/ax/AxCounter.java":                                 javaAxCounter,
		"dev/axllm/ax/AxHistogram.java":                               javaAxHistogram,
		"dev/axllm/ax/AxGauge.java":                                   javaAxGauge,
		"dev/axllm/ax/AxMeter.java":                                   javaAxMeter,
		"dev/axllm/ax/AxBeforeExecution.java":                         javaAxBeforeExecution,
		"dev/axllm/ax/AxBeforeExecutionEvent.java":                    javaAxBeforeExecutionEvent,
		"dev/axllm/ax/AxExecutionDeniedError.java":                    javaAxExecutionDeniedError,
		"dev/axllm/ax/AxUsageEvent.java":                              javaAxUsageEvent,
		"dev/axllm/ax/AxUsageObserver.java":                           javaAxUsageObserver,
		"dev/axllm/ax/AxMultiServiceRouter.java":                      javaAxMultiServiceRouter,
		"dev/axllm/ax/AxBalancer.java":                                javaAxBalancer,
		"dev/axllm/ax/AxBalancerAdaptive.java":                        javaAxBalancerAdaptive,
		"dev/axllm/ax/AxBalancerAdaptiveStrategy.java":                javaAxBalancerAdaptiveStrategy,
		"dev/axllm/ax/AxBalancerCandidateScore.java":                  javaAxBalancerCandidateScore,
		"dev/axllm/ax/AxBalancerFailureReason.java":                   javaAxBalancerFailureReason,
		"dev/axllm/ax/AxBalancerOptions.java":                         javaAxBalancerOptions,
		"dev/axllm/ax/AxBalancerRouteStats.java":                      javaAxBalancerRouteStats,
		"dev/axllm/ax/AxBalancerRoutingEvent.java":                    javaAxBalancerRoutingEvent,
		"dev/axllm/ax/AxBalancerStatsKey.java":                        javaAxBalancerStatsKey,
		"dev/axllm/ax/AxBalancerStatsObservation.java":                javaAxBalancerStatsObservation,
		"dev/axllm/ax/AxBalancerStatsStore.java":                      javaAxBalancerStatsStore,
		"dev/axllm/ax/AxInMemoryBalancerStatsStore.java":              javaAxInMemoryBalancerStatsStore,
		"dev/axllm/ax/AxProviderRouter.java":                          javaAxProviderRouter,
		"dev/axllm/ax/AxBaseAI.java":                                  javaAxBaseAI,
		"dev/axllm/ax/AxGenerateError.java":                           javaAxGenerateError,
		"dev/axllm/ax/AxAIServiceError.java":                          javaAxAIServiceError,
		"dev/axllm/ax/AxAIServiceAbortedError.java":                   javaAxAIServiceAbortedError,
		"dev/axllm/ax/AxTokenLimitError.java":                         javaAxTokenLimitError,
		"dev/axllm/ax/AxCancellationToken.java":                       javaAxCancellationToken,
		"dev/axllm/ax/AxMemory.java":                                  javaAxMemory,
		"dev/axllm/ax/AxAgent.java":                                   javaAxAgent,
		"dev/axllm/ax/AxFlow.java":                                    javaAxFlow,
		"dev/axllm/ax/AxMCPClient.java":                               javaAxMCPClient,
		"dev/axllm/ax/AxEventEnvelope.java":                           javaAxEventEnvelope,
		"dev/axllm/ax/AxEventRoute.java":                              javaAxEventRoute,
		"dev/axllm/ax/AxEventCommand.java":                            javaAxEventCommand,
		"dev/axllm/ax/AxEventSource.java":                             javaAxEventSource,
		"dev/axllm/ax/AxEventSink.java":                               javaAxEventSink,
		"dev/axllm/ax/AxEventClock.java":                              javaAxEventClock,
		"dev/axllm/ax/AxEventCancellationToken.java":                  javaAxEventCancellationToken,
		"dev/axllm/ax/AxEventStore.java":                              javaAxEventStore,
		"dev/axllm/ax/AxEventRuntime.java":                            javaAxEventRuntime,
		"dev/axllm/ax/AxMCPEventSource.java":                          javaAxMCPEventSource,
		"dev/axllm/ax/AxExecutionContext.java":                        javaAxExecutionContext,
		"dev/axllm/ax/AxMCPContinuationState.java":                    javaAxMCPContinuationState,
		"dev/axllm/ax/AxUCPBinding.java":                              javaAxUCPBinding,
		"dev/axllm/ax/AxUCPClient.java":                               javaAxUCPClient,
		"dev/axllm/ax/AxMCPTransport.java":                            javaAxMCPTransport,
		"dev/axllm/ax/AxMCPStreamableHTTPTransport.java":              javaAxMCPStreamableHTTPTransport,
		"dev/axllm/ax/AxMCPWebSocketTransport.java":                   javaAxMCPWebSocketTransport,
		"dev/axllm/ax/AxMCPStdioTransport.java":                       javaAxMCPStdioTransport,
		"dev/axllm/ax/AxMCPOAuthOptions.java":                         javaAxMCPOAuthOptions,
		"dev/axllm/ax/AxMCPTokenSet.java":                             javaAxMCPTokenSet,
		"dev/axllm/ax/AxMCPScriptedTransport.java":                    javaAxMCPScriptedTransport,
		"dev/axllm/ax/AxAgentClarificationException.java":             javaAxAgentClarificationException,
		"dev/axllm/ax/AxCodeRuntime.java":                             javaAxCodeRuntime,
		"dev/axllm/ax/AxCodeSession.java":                             javaAxCodeSession,
		"dev/axllm/ax/AxRuntimeCapabilities.java":                     javaAxRuntimeCapabilities,
		"dev/axllm/ax/AxRuntimeEnvelope.java":                         javaAxRuntimeEnvelope,
		"dev/axllm/ax/AxProcessCodeRuntime.java":                      javaAxProcessCodeRuntime,
		"dev/axllm/ax/AxProcessCodeSession.java":                      javaAxProcessCodeSession,
		"dev/axllm/ax/AxEnvironment.java":                             javaAxEnvironment,
		"dev/axllm/ax/AxStepServer.java":                              javaAxStepServer,
		"dev/axllm/ax/runtime/quickjs/AxQuickJsCodeRuntime.java":      javaQuickJSCodeRuntime,
		"dev/axllm/ax/runtime/quickjs/AxQuickJsCodeSession.java":      renderJavaQuickJSSession(),
		"dev/axllm/ax/runtime/quickjs/AxQuickJsHostCallable.java":     javaQuickJSHostCallable,
		"dev/axllm/ax/runtime/quickjs/AxQuickJsProtocolServer.java":   javaQuickJSProtocolServer,
		"dev/axllm/ax/OpenAICompatibleClient.java":                    javaOpenAI,
		"dev/axllm/ax/AxAIGoogleGeminiDecisionsClient.java":           javaGoogleDecisions,
		"dev/axllm/ax/AxAIOpenAIDecisionsClient.java":                 javaDecisions,
		"dev/axllm/ax/AxAITypesafeClient.java":                        javaTypesafe,
		"dev/axllm/ax/OpenAIResponsesClient.java":                     javaOpenAIResponses,
		"dev/axllm/ax/GoogleGeminiClient.java":                        javaGoogleGemini,
		"dev/axllm/ax/AnthropicClient.java":                           javaAnthropic,
		"dev/axllm/ax/AxGen.java":                                     javaAxGen,
		"dev/axllm/ax/AxGenDelta.java":                                javaAxGenDelta,
		"dev/axllm/ax/AxGenDeltaStream.java":                          javaAxGenDeltaStream,
		"dev/axllm/ax/AxFieldProcessor.java":                          javaAxFieldProcessor,
		"dev/axllm/ax/AxFieldProcessorContext.java":                   javaAxFieldProcessorContext,
		"dev/axllm/ax/AxFieldProcessorMode.java":                      javaAxFieldProcessorMode,
		"dev/axllm/ax/AxStreamingAssertion.java":                      javaAxStreamingAssertion,
		"dev/axllm/ax/AxCachingFunction.java":                         javaAxCachingFunction,
		"dev/axllm/ax/AxBootstrapFewShot.java":                        javaAxBootstrapFewShot,
		"dev/axllm/ax/AxACE.java":                                     javaAxACE,
		"dev/axllm/ax/AxGEPA.java":                                    javaAxGEPA,
		"dev/axllm/ax/AxPlaybook.java":                                javaAxPlaybook,
		"dev/axllm/ax/AxRunControl.java":                              javaAxRunControl,
		"dev/axllm/ax/AxChatSession.java":                             javaAxChatSession,
		"dev/axllm/ax/ResponsesChatSession.java":                      javaResponsesChatSession,
		"dev/axllm/ax/SessionRun.java":                                javaSessionRun,
		"dev/axllm/ax/OptimizerEngine.java":                           javaOptimizerEngine,
		"dev/axllm/ax/OptimizerEvaluator.java":                        javaOptimizerEvaluator,
		"dev/axllm/ax/Json.java":                                      javaJson,
		"dev/axllm/ax/Conformance.java":                               javaConformance,
		"axir-capabilities.json":                                      mustCapabilityManifest(model, "java"),
		"axir-api.json":                                               mustAPIReferenceManifest(model, "java"),
		"conformance-coverage.json":                                   mustConformanceCoverageManifest(model, "java"),
		"examples/SignatureSchemaExample.java":                        javaSignatureSchemaExample,
		"examples/ModelCatalogExample.java":                           javaModelCatalogExample,
		"tests/TypesafeMCPTest.java":                                  javaTypesafeMCPTest,
		"tests/AstraSessionTest.java":                                 javaAstraSessionNoKeyExample,
		"tests/AxStepServerTest.java":                                 javaAxStepServerTest,
		"examples/AxGenScriptedClientToolExample.java":                javaAxGenScriptedClientToolExample,
		"examples/AxGenStreamingNoKeyExample.java":                    javaAxGenStreamingNoKeyExample,
		"examples/AxGenOpenAIExample.java":                            javaAxGenOpenAIExample,
		"examples/VertexGeminiExample.java":                           javaVertexGeminiExample,
		"examples/ProviderMappingNoKeyExample.java":                   javaProviderMappingNoKeyExample,
		"examples/RuntimeHooksNoKeyExample.java":                      javaRuntimeHooksNoKeyExample,
		"examples/AdaptiveBalancerNoKeyExample.java":                  javaAdaptiveBalancerNoKeyExample,
		"examples/ProviderStreamNoKeyExample.java":                    javaProviderStreamNoKeyExample,
		"examples/CancellationNoKeyExample.java":                      javaCancellationNoKeyExample,
		"examples/RuntimeAdapterExample.java":                         javaRuntimeAdapterExample,
		"examples/RuntimeProtocolExample.java":                        javaRuntimeProtocolExample,
		"examples/runtime_profiles/JavaScriptQuickJsExample.java":     javaJavaScriptQuickJSProfileExample,
		"examples/runtime_profiles/PythonPyodideExample.java":         javaPythonPyodideProfileExample,
		"examples/runtime_profiles/quickjs4j-pom.xml":                 javaQuickJSProfilePom,
		"examples/runtime_profiles/quickjs4j-build.gradle":            javaQuickJSProfileGradle,
		"examples/runtime_profiles/quickjs-runtime-policy.json":       quickJSRuntimePolicyJSON,
		"examples/runtime_profiles/resolve_quickjs4j_cp.sh":           javaQuickJSClasspathHelper,
		"examples/runtime_profiles/pyodide-package.json":              pyodidePackageJSON,
		"examples/runtime_profiles/pyodide-runtime-policy.json":       pyodideRuntimePolicyJSON,
		"examples/runtime_profiles/resolve_pyodide_runtime_server.sh": pyodideRuntimeHelper,
		"examples/runtime_profiles/README.md":                         javaRuntimeProfilesReadme,
		"examples/AxFlowProgramGraphExample.java":                     javaAxFlowProgramGraphExample,
		"examples/FlowMermaidExample.java":                            javaFlowMermaidExample,
		"examples/FlowOpenAIExample.java":                             javaFlowOpenAIExample,
		"examples/AudioResponsesMappingExample.java":                  javaAudioResponsesMappingExample,
		"examples/AudioHTTPRoundtripExample.java":                     javaAudioHTTPRoundtripExample,
		"examples/StreamHTTPRoundtripExample.java":                    javaStreamHTTPRoundtripExample,
		"examples/TimeoutHTTPRoundtripExample.java":                   javaTimeoutHTTPRoundtripExample,
		"examples/TransportErrorsHTTPRoundtripExample.java":           javaTransportErrorsHTTPRoundtripExample,
		"examples/RealtimeAudioEventsExample.java":                    javaRealtimeAudioEventsExample,
		"examples/RealtimeAudioTurnExample.java":                      javaRealtimeAudioTurnExample,
		"examples/OptimizerArtifactExample.java":                      javaOptimizerArtifactExample,
		"examples/GEPALocalOptimizerExample.java":                     javaGEPALocalOptimizerExample,
		"examples/ACEPlaybookExample.java":                            javaACEPlaybookExample,
		"examples/AgentPlaybookExample.java":                          javaAgentPlaybookExample,
		"examples/AxMCPScriptedToolsExample.java":                     javaMCPScriptedToolsExample,
		"examples/AxMCPModernRoundtripExample.java":                   javaMCPModernRoundtripExample,
		"examples/AxMCPSseRoundtripExample.java":                      javaMCPSseRoundtripExample,
		"examples/ContextCacheRecoveryExample.java":                   javaContextCacheRecoveryExample,
		"API.md":    packageAPIReferenceMarkdown(model, "java"),
		"README.md": packageREADME(model, "java"),
		"LICENSE":   packageLicenseText,
	}
	addPackageSkills(files, model, "java")
	return writeFiles(outDir, files)
}

func EmitCpp(model AxRuntimeModel, outDir string) error {
	version := generatedPackageVersion()
	core, err := BuildCppCore(model)
	if err != nil {
		return err
	}
	header, err := BuildCppHeader(model)
	if err != nil {
		return err
	}
	files := map[string]string{
		"CMakeLists.txt":                                        renderPackageTemplate(cppCMakeLists, version),
		"cmake/axllmConfig.cmake.in":                            cppCMakeConfig,
		"axllm/axllm.hpp":                                       header,
		"axllm/axllm.cpp":                                       core,
		"axllm/session.inc":                                     cppSession,
		"tests/typesafe_mcp_test.cpp":                           cppTypesafeMCPTest,
		"tests/astra_session_test.cpp":                          cppAstraSessionNoKeyExample,
		"tests/train_step_test.cpp":                             cppTrainStepTest,
		"axllm/train.hpp":                                       cppTrainStepHeader + "\n" + cppEnvironment,
		"axllm/train.cpp":                                       cppTrainStepSource,
		"axllm/mcp.hpp":                                         cppMCPHeader,
		"axllm/mcp.cpp":                                         cppMCPSource,
		"conformance.cpp":                                       cppConformance,
		"axir-capabilities.json":                                mustCapabilityManifest(model, "cpp"),
		"axir-api.json":                                         mustAPIReferenceManifest(model, "cpp"),
		"conformance-coverage.json":                             mustConformanceCoverageManifest(model, "cpp"),
		"examples/signature_schema.cpp":                         cppSignatureSchemaExample,
		"examples/model_catalog.cpp":                            cppModelCatalogExample,
		"examples/axgen_scripted_client_tool.cpp":               cppAxGenScriptedClientToolExample,
		"examples/axgen_streaming_no_key.cpp":                   cppAxGenStreamingNoKeyExample,
		"examples/axgen_openai_api.cpp":                         cppAxGenOpenAIExample,
		"examples/vertex_gemini_api.cpp":                        cppVertexGeminiExample,
		"examples/provider_mapping_no_key.cpp":                  cppProviderMappingNoKeyExample,
		"examples/runtime_hooks_no_key.cpp":                     cppRuntimeHooksNoKeyExample,
		"examples/adaptive_balancer_no_key.cpp":                 cppAdaptiveBalancerNoKeyExample,
		"examples/provider_stream_no_key.cpp":                   cppProviderStreamNoKeyExample,
		"examples/cancellation_no_key.cpp":                      cppCancellationNoKeyExample,
		"examples/runtime_adapter.cpp":                          cppRuntimeAdapterExample,
		"examples/runtime_protocol.cpp":                         cppRuntimeProtocolExample,
		"axllm/runtime/quickjs/quickjs_runtime.hpp":             cppQuickJSRuntimeHeader,
		"axllm/runtime/quickjs/quickjs_runtime.cpp":             renderRuntimeHostNamespaces(cppQuickJSRuntimeSource, cppStringLiteral),
		"examples/runtime_profiles/javascript_quickjs.cpp":      cppJavaScriptQuickJSProfileExample,
		"examples/runtime_profiles/python_pyodide.cpp":          cppPythonPyodideProfileExample,
		"examples/runtime_profiles/quickjs-runtime-policy.json": quickJSRuntimePolicyJSON,
		"examples/runtime_profiles/pyodide-runtime-policy.json": pyodideRuntimePolicyJSON,
		"examples/runtime_profiles/README.md":                   cppRuntimeProfilesReadme,
		"examples/axflow_program_graph.cpp":                     cppAxFlowProgramGraphExample,
		"examples/flow_mermaid.cpp":                             cppFlowMermaidExample,
		"examples/flow_openai_api.cpp":                          cppFlowOpenAIExample,
		"examples/audio_responses_mapping.cpp":                  cppAudioResponsesMappingExample,
		"examples/audio_http_roundtrip.cpp":                     cppAudioHTTPRoundtripExample,
		"examples/stream_http_roundtrip.cpp":                    cppStreamHTTPRoundtripExample,
		"examples/timeout_http_roundtrip.cpp":                   cppTimeoutHTTPRoundtripExample,
		"examples/transport_errors_http_roundtrip.cpp":          cppTransportErrorsHTTPRoundtripExample,
		"examples/realtime_audio_events.cpp":                    cppRealtimeAudioEventsExample,
		"examples/realtime_audio_turn.cpp":                      cppRealtimeAudioTurnExample,
		"examples/optimizer_artifact.cpp":                       cppOptimizerArtifactExample,
		"examples/gepa_local_optimizer.cpp":                     cppGEPALocalOptimizerExample,
		"examples/ace_playbook.cpp":                             cppACEPlaybookExample,
		"examples/agent_playbook.cpp":                           cppAgentPlaybookExample,
		"examples/mcp_scripted_tools.cpp":                       cppMCPScriptedToolsExample,
		"examples/mcp_modern_roundtrip.cpp":                     cppMCPModernRoundtripExample,
		"examples/mcp_sse_roundtrip.cpp":                        cppMCPSseRoundtripExample,
		"examples/context_cache_recovery.cpp":                   cppContextCacheRecoveryExample,
		"API.md":                                                packageAPIReferenceMarkdown(model, "cpp"),
		"README.md":                                             packageREADME(model, "cpp"),
		"LICENSE":                                               packageLicenseText,
	}
	addPackageSkills(files, model, "cpp")
	return writeFiles(outDir, files)
}

func EmitGo(model AxRuntimeModel, outDir string) error {
	version := generatedPackageVersion()
	core, err := BuildGoCore(model)
	if err != nil {
		return err
	}
	files := map[string]string{
		"go.mod":                            renderPackageTemplate(goMod, version),
		"go.sum":                            goSum,
		"axllm.go":                          renderPackageTemplate(core, version),
		"mcp.go":                            goMCP,
		"session.go":                        goSession,
		"typesafe_mcp_test.go":              goTypesafeMCPTest,
		"session_test.go":                   goSessionTest,
		"errors_test.go":                    goErrorBoundaryTest,
		"ordered_values_test.go":            goOrderedValuesTest,
		"runtime/goja/goja.go":              renderRuntimeHostNamespaces(goGojaRuntime, strconv.Quote),
		"runtime/goja/goja_test.go":         goGojaRuntimeTest,
		"train/environment.go":              goEnvironment,
		"train/step.go":                     goTrainStep,
		"train/step_test.go":                goTrainStepTest,
		"axir-capabilities.json":            mustCapabilityManifest(model, "go"),
		"axir-api.json":                     mustAPIReferenceManifest(model, "go"),
		"conformance-coverage.json":         mustConformanceCoverageManifest(model, "go"),
		"conformance/main.go":               goConformance,
		"examples/signature_schema/main.go": goSignatureSchemaExample,
		"examples/model_catalog/main.go":    goModelCatalogExample,
		"examples/axgen_scripted_client_tool/main.go":       goAxGenScriptedClientToolExample,
		"examples/axgen_openai_api/main.go":                 goAxGenOpenAIExample,
		"examples/vertex_gemini_api/main.go":                goVertexGeminiExample,
		"examples/vertex_gemma_maas_no_key/main.go":         goVertexGemmaMaaSNoKeyExample,
		"examples/provider_mapping_no_key/main.go":          goProviderMappingNoKeyExample,
		"examples/runtime_hooks_no_key/main.go":             goRuntimeHooksNoKeyExample,
		"examples/adaptive_balancer_no_key/main.go":         goAdaptiveBalancerNoKeyExample,
		"examples/provider_stream_no_key/main.go":           goProviderStreamNoKeyExample,
		"examples/cancellation_no_key/main.go":              goCancellationNoKeyExample,
		"examples/runtime_adapter/main.go":                  goRuntimeAdapterExample,
		"examples/runtime_protocol/main.go":                 goRuntimeProtocolExample,
		"examples/runtime_profiles/javascript_goja/main.go": goJavaScriptGojaProfileExample,
		"examples/axflow_program_graph/main.go":             goAxFlowProgramGraphExample,
		"examples/flow_mermaid/main.go":                     goFlowMermaidExample,
		"examples/flow_openai_api/main.go":                  goAxFlowOpenAIExample,
		"examples/audio_responses_mapping/main.go":          goAudioResponsesMappingExample,
		"examples/audio_http_roundtrip/main.go":             goAudioHTTPRoundtripExample,
		"examples/stream_http_roundtrip/main.go":            goStreamHTTPRoundtripExample,
		"examples/timeout_http_roundtrip/main.go":           goTimeoutHTTPRoundtripExample,
		"examples/transport_errors_http_roundtrip/main.go":  goTransportErrorsHTTPRoundtripExample,
		"examples/realtime_audio_events/main.go":            goRealtimeAudioEventsExample,
		"examples/realtime_audio_turn/main.go":              goRealtimeAudioTurnExample,
		"examples/optimizer_artifact/main.go":               goOptimizerArtifactExample,
		"examples/gepa_local_optimizer/main.go":             goGEPALocalOptimizerExample,
		"examples/ace_playbook/main.go":                     goACEPlaybookExample,
		"examples/agent_playbook/main.go":                   goAgentPlaybookExample,
		"examples/mcp_scripted_tools/main.go":               goMCPScriptedToolsExample,
		"examples/mcp_modern_roundtrip/main.go":             goMCPModernRoundtripExample,
		"examples/mcp_sse_roundtrip/main.go":                goMCPSseRoundtripExample,
		"examples/context_cache_recovery/main.go":           goContextCacheRecoveryExample,
		"API.md":    packageAPIReferenceMarkdown(model, "go"),
		"README.md": packageREADME(model, "go"),
		"LICENSE":   packageLicenseText,
	}
	addPackageSkills(files, model, "go")
	return writeFiles(outDir, files)
}

func EmitRust(model AxRuntimeModel, outDir string) error {
	version := generatedPackageVersion()
	core, err := BuildRustCore(model)
	if err != nil {
		return err
	}
	files := map[string]string{
		"Cargo.toml":                                      renderPackageTemplate(rustCargoToml, version),
		"src/lib.rs":                                      renderPackageTemplate(core, version),
		"src/mcp.rs":                                      rustMCP,
		"src/session.rs":                                  rustSession,
		"src/runtime/quickjs.rs":                          renderRuntimeHostNamespaces(rustQuickJSRuntime, rustStringLiteral),
		"src/train_environment.rs":                        rustEnvironment,
		"src/train.rs":                                    rustTrainStep,
		"src/train_environment_test.rs":                   rustEnvironmentTest,
		"src/train_test.rs":                               rustTrainStepTest,
		"src/bin/axllm-conformance.rs":                    rustConformanceMain,
		"axir-capabilities.json":                          mustCapabilityManifest(model, "rust"),
		"axir-api.json":                                   mustAPIReferenceManifest(model, "rust"),
		"conformance-coverage.json":                       mustConformanceCoverageManifest(model, "rust"),
		"examples/signature_schema.rs":                    rustSignatureSchemaExample,
		"examples/model_catalog.rs":                       rustModelCatalogExample,
		"examples/provider_mapping_no_key.rs":             rustProviderMappingNoKeyExample,
		"examples/runtime_hooks_no_key.rs":                rustRuntimeHooksNoKeyExample,
		"examples/adaptive_balancer_no_key.rs":            rustAdaptiveBalancerNoKeyExample,
		"examples/provider_stream_no_key.rs":              rustProviderStreamNoKeyExample,
		"examples/cancellation_no_key.rs":                 rustCancellationNoKeyExample,
		"examples/axgen_scripted_client_tool.rs":          rustAxGenScriptedClientToolExample,
		"examples/axgen_streaming_no_key.rs":              rustAxGenStreamingNoKeyExample,
		"examples/axgen_openai_api.rs":                    rustAxGenOpenAIExample,
		"examples/vertex_gemini_api.rs":                   rustVertexGeminiExample,
		"examples/axflow_program_graph.rs":                rustAxFlowProgramGraphExample,
		"examples/flow_mermaid.rs":                        rustFlowMermaidExample,
		"examples/flow_openai_api.rs":                     rustAxFlowOpenAIExample,
		"examples/audio_responses_mapping.rs":             rustAudioResponsesMappingExample,
		"examples/audio_http_roundtrip.rs":                rustAudioHTTPRoundtripExample,
		"examples/stream_http_roundtrip.rs":               rustStreamHTTPRoundtripExample,
		"examples/timeout_http_roundtrip.rs":              rustTimeoutHTTPRoundtripExample,
		"examples/transport_errors_http_roundtrip.rs":     rustTransportErrorsHTTPRoundtripExample,
		"examples/realtime_audio_events.rs":               rustRealtimeAudioEventsExample,
		"examples/realtime_audio_turn.rs":                 rustRealtimeAudioTurnExample,
		"examples/runtime_adapter.rs":                     rustRuntimeAdapterExample,
		"examples/runtime_protocol.rs":                    rustRuntimeProtocolExample,
		"examples/runtime_profiles/javascript_quickjs.rs": rustJavaScriptQuickJSProfileExample,
		"examples/runtime_profiles/README.md":             rustRuntimeProfilesReadme,
		"examples/optimizer_artifact.rs":                  rustOptimizerArtifactExample,
		"examples/gepa_local_optimizer.rs":                rustGEPALocalOptimizerExample,
		"examples/ace_playbook.rs":                        rustACEPlaybookExample,
		"examples/agent_playbook.rs":                      rustAgentPlaybookExample,
		"examples/mcp_scripted_tools.rs":                  rustMCPScriptedToolsExample,
		"examples/mcp_modern_roundtrip.rs":                rustMCPModernRoundtripExample,
		"examples/mcp_sse_roundtrip.rs":                   rustMCPSseRoundtripExample,
		"examples/context_cache_recovery.rs":              rustContextCacheRecoveryExample,
		"API.md":                                          packageAPIReferenceMarkdown(model, "rust"),
		"README.md":                                       packageREADME(model, "rust"),
		"LICENSE":                                         packageLicenseText,
	}
	addPackageSkills(files, model, "rust")
	if err := writeFiles(outDir, files); err != nil {
		return err
	}
	return formatRustPackage(outDir)
}

func writeFiles(root string, files map[string]string) error {
	for name, content := range files {
		path := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			return err
		}
	}
	return nil
}

func ValidateGeneratedPackageHygiene(root, target string) error {
	return filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		name := entry.Name()
		if entry.IsDir() {
			if generatedPackageHygieneSkipDir(name) {
				return filepath.SkipDir
			}
			if rel := generatedPackageHygieneRel(root, path); rel != "" && generatedPackageLegacyFixturePattern.MatchString(rel) {
				return fmt.Errorf("%s generated package hygiene: forbidden public token %q in generated path %s; use scripted naming for deterministic fixtures", target, generatedPackageLegacyFixtureWord, rel)
			}
			return nil
		}
		rel := generatedPackageHygieneRel(root, path)
		if rel != "" && generatedPackageLegacyFixturePattern.MatchString(rel) {
			return fmt.Errorf("%s generated package hygiene: forbidden public token %q in generated path %s; use scripted naming for deterministic fixtures", target, generatedPackageLegacyFixtureWord, rel)
		}
		if generatedPackageHygieneSkipFile(name) {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		text := string(data)
		if strings.ContainsRune(text, '\x00') {
			return nil
		}
		loc := generatedPackageLegacyFixturePattern.FindStringIndex(text)
		if loc == nil {
			return nil
		}
		line := 1 + strings.Count(text[:loc[0]], "\n")
		return fmt.Errorf("%s generated package hygiene: forbidden public token %q in %s:%d; use scripted naming for deterministic fixtures", target, generatedPackageLegacyFixtureWord, rel, line)
	})
}

func generatedPackageHygieneRel(root, path string) string {
	if path == root {
		return ""
	}
	rel, err := filepath.Rel(root, path)
	if err != nil {
		rel = path
	}
	return filepath.ToSlash(rel)
}

func generatedPackageHygieneSkipDir(name string) bool {
	switch name {
	case ".git", ".gradle", ".pytest_cache", "__pycache__", "build", "cmake-build-debug", "cmake-build-release", "CMakeFiles", "node_modules", "target", "tmp", ".generated":
		return true
	default:
		return false
	}
}

func generatedPackageHygieneSkipFile(name string) bool {
	switch filepath.Ext(name) {
	case ".class", ".o", ".a", ".so", ".dylib", ".dll", ".exe", ".bin", ".pyc":
		return true
	default:
		return false
	}
}

func formatRustPackage(outDir string) error {
	cargo, err := exec.LookPath("cargo")
	if err != nil {
		return nil
	}
	cmd := exec.Command(cargo, "fmt", "--manifest-path", filepath.Join(outDir, "Cargo.toml"))
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("format rust package: %w\n%s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func renderPackageTemplate(text, version string) string {
	return strings.ReplaceAll(text, "{{AX_VERSION}}", version)
}

func generatedPackageVersion() string {
	for _, key := range []string{"AX_PACKAGE_VERSION", "AXIR_PACKAGE_VERSION"} {
		if value := strings.TrimSpace(os.Getenv(key)); value != "" {
			return normalizePackageVersion(value)
		}
	}
	if version, ok := findRootPackageVersion(); ok {
		return normalizePackageVersion(version)
	}
	return "0.1.0"
}

func findRootPackageVersion() (string, bool) {
	dir, err := os.Getwd()
	if err != nil {
		return "", false
	}
	for {
		data, err := os.ReadFile(filepath.Join(dir, "package.json"))
		if err == nil {
			var pkg struct {
				Version string `json:"version"`
			}
			if json.Unmarshal(data, &pkg) == nil && strings.TrimSpace(pkg.Version) != "" {
				return pkg.Version, true
			}
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", false
		}
		dir = parent
	}
}

func normalizePackageVersion(version string) string {
	version = strings.TrimSpace(version)
	if version == "" {
		return "0.1.0"
	}
	if regexp.MustCompile(`^[0-9]+(\.[0-9]+){1,2}([a-zA-Z0-9.+-]*)?$`).MatchString(version) {
		return version
	}
	return "0.1.0"
}

type CapabilityManifest struct {
	AxIRVersion              string                        `json:"axir_version"`
	Target                   string                        `json:"target"`
	PackageName              string                        `json:"package_name"`
	SupportedSuites          []string                      `json:"supported_suites"`
	ProviderMode             string                        `json:"provider_mode"`
	ScriptedTransportSupport bool                          `json:"scripted_transport_support"`
	RealNetworkSupport       bool                          `json:"real_network_support"`
	RuntimeProfiles          []RuntimeProfileManifestEntry `json:"runtime_profiles"`
	UnsupportedCapabilities  []string                      `json:"unsupported_capabilities,omitempty"`
	CoreOwnedFeatureGroups   []string                      `json:"core_owned_feature_groups"`
	PublicSymbols            []string                      `json:"public_symbols"`
	TargetIdiom              TargetIdiom                   `json:"target_idiom"`
}

type RuntimeProfileManifestEntry struct {
	ID                  string   `json:"id"`
	ActorLanguage       string   `json:"actor_language"`
	SupportMode         string   `json:"support_mode"`
	DependencyMode      string   `json:"dependency_mode"`
	FeatureGate         string   `json:"feature_gate,omitempty"`
	EnvironmentGates    []string `json:"environment_gates,omitempty"`
	VerificationCommand string   `json:"verification_command"`
}

type ConformanceCoverageManifest struct {
	AxIRVersion string                                `json:"axir_version"`
	Target      string                                `json:"target"`
	PackageName string                                `json:"package_name"`
	Suites      map[string][]ConformanceCoverageEntry `json:"suites"`
}

type ConformanceCoverageEntry struct {
	Suite       string   `json:"suite"`
	Kind        string   `json:"kind"`
	Operation   string   `json:"operation,omitempty"`
	Runner      string   `json:"runner"`
	Category    string   `json:"category"`
	ContractIDs []string `json:"contract_ids,omitempty"`
}

func axAgentSemanticParityContractIDs() []string {
	return []string{
		"axagent.constructor.directResponse",
		"axagent.constructor.memoriesCatalog",
		"axagent.constructor.onLoadedMemories",
		"axagent.constructor.onLoadedSkills",
		"axagent.constructor.onMemoriesSearch",
		"axagent.constructor.onSkillsSearch",
		"axagent.constructor.onUsedMemories",
		"axagent.constructor.onUsedSkills",
		"axagent.constructor.relevanceRanking",
		"axagent.constructor.skills",
		"axagent.constructor.skillsCatalog",
		"axagent.forward.onUsedMemories",
		"axagent.forward.onUsedSkills",
		"axagent.forward.skills",
		"axagent.method.forward",
		"axagent.method.getState",
		"axagent.method.setState",
		"axagent.method.stop",
		"axagent.state.skillsPromptState",
	}
}

type APIReferenceManifest struct {
	SchemaVersion string                `json:"schema_version"`
	AxIRVersion   string                `json:"axir_version"`
	Target        string                `json:"target"`
	PackageName   string                `json:"package_name"`
	Sections      []APIReferenceSection `json:"sections"`
}

type APIReferenceSection struct {
	ID      string               `json:"id"`
	Title   string               `json:"title"`
	Summary string               `json:"summary"`
	Symbols []APIReferenceSymbol `json:"symbols"`
}

type APIReferenceSymbol struct {
	TargetName       string   `json:"target_name"`
	CanonicalName    string   `json:"canonical_name"`
	PublicName       string   `json:"public_name"`
	Kind             string   `json:"kind"`
	Description      string   `json:"description"`
	Form             string   `json:"form"`
	ImportantOptions []string `json:"important_options,omitempty"`
	Returns          string   `json:"returns"`
	Example          string   `json:"example,omitempty"`
}

func BuildCapabilityManifest(model AxRuntimeModel, target string) (CapabilityManifest, error) {
	idiom, ok := model.TargetIdioms[target]
	if !ok {
		return CapabilityManifest{}, fmt.Errorf("unknown target %q", target)
	}
	realNetwork := target == "python" || target == "java" || target == "cpp" || target == "go" || target == "rust"
	publicSymbols := publicSymbolsForTarget(model, target)
	return CapabilityManifest{
		AxIRVersion:              "0.1",
		Target:                   target,
		PackageName:              packageNameForTarget(target),
		SupportedSuites:          []string{"signature", "schema", "validation", "prompt", "axgen", "axai", "axagent", "axoptimize", "axprogram", "axflow", "axmcp", "axevent"},
		ProviderMode:             "provider-descriptor-registry-openai-compatible-openai-responses-google-gemini-anthropic",
		ScriptedTransportSupport: true,
		RealNetworkSupport:       realNetwork,
		RuntimeProfiles:          runtimeProfilesForTarget(target),
		UnsupportedCapabilities:  nil,
		CoreOwnedFeatureGroups: targetCoreOwnedFeatureGroups(target, []string{
			"signature",
			"signature-value-descriptions",
			"signature-decision-evidence",
			"signature-box-fields",
			"typesafe-images-and-box",
			"wire-field-extraction",
			"typesafe-native-and-signatures",
			"openai-decisions-native-and-signatures",
			"google-gemini-decisions-native-and-signatures",
			"mcp-websocket-pending-cleanup",
			"schema",
			"validation",
			"validation-url-array-items",
			"prompt",
			"stream",
			"structured-stream-routing",
			"structured-stream-delta",
			"axgen",
			"axgen-examples-demos",
			"axgen-memory",
			"axgen-chat-log",
			"axgen-examples-exact",
			"axgen-context-cache",
			"axgen-prompt-cache-key",
			"axgen-callbacks",
			"axgen-multi-sampling",
			"axgen-function-trace",
			"axgen-assertions",
			"axgen-field-processors",
			"axgen-trace",
			"axgen-stop-functions",
			"cache-aware-prompt-inputs",
			"axai",
			"axai-vertex-routing",
			"axai-openai-prompt-caching",
			"axai-cache-cost-accounting",
			"axai-provider-descriptor-registry",
			"axai-provider-alias-registry",
			"axai-model-catalog-audit",
			"axai-provider-routing-audit",
			"axai-model-catalog-runtime-api",
			"axai-multi-service-routing",
			"axai-provider-routing-analysis",
			"axai-balancer-runtime",
			"axai-balancer-retry-policy",
			"axai-balancer-metrics",
			"axai-balancer-adaptive-routing",
			"axai-balancer-adaptive-stats-store",
			"axai-balancer-adaptive-events",
			"axai-provider-incremental-streaming",
			"axai-balancer-incremental-streaming",
			"axai-host-processing-callbacks",
			"openai-compatible-provider-mapping",
			"openai-reasoning-effort",
			"provider-operation-descriptors",
			"openai-responses-provider-mapping",
			"google-gemini-provider-mapping",
			"gemini-media-content-mapping",
			"gemini-tool-schema-mapping",
			"gemini-stream-folding",
			"gemini-usage-normalization",
			"gemini-embeddings-normalization",
			"anthropic-provider-mapping",
			"anthropic-cache-control-mapping",
			"anthropic-thinking-normalization",
			"anthropic-adaptive-thinking-display",
			"anthropic-adaptive-sampling-suppression",
			"anthropic-stream-folding",
			"anthropic-usage-normalization",
			"openai-audio-normalization",
			"openai-realtime-normalization",
			"axagent",
			"axagent-pipeline",
			"axagent-context-fields",
			"axagent-clarification",
			"axagent-chat-log",
			"axagent-state-alpha",
			"axagent-stage-instructions",
			"axagent-evidence-citations",
			"axagent-playbook-config",
			"axagent-run-end-playbook-learning",
			"axagent-playbook-verified-evolve",
			"axagent-runtime-contract",
			"axagent-discovery-policy",
			"axagent-delegation-policy",
			"axagent-optimizer-metadata",
			"axagent-runtime-session",
			"axagent-shared-runtime-session",
			"axagent-shared-evidence-handoff",
			"axagent-relevance-ranking",
			"axagent-auto-upgrade",
			"axagent-signature-update",
			"axagent-agent-test",
			"axagent-runtime-state-restore",
			"axagent-runtime-host-boundary",
			"axagent-runtime-error-envelopes",
			"axagent-runtime-state-contract",
			"axagent-runtime-restart-policy",
			"axagent-runtime-trace-events",
			"axagent-runtime-adapter-helpers",
			"axagent-runtime-adapter-examples",
			"axagent-runtime-capability-negotiation",
			"axagent-runtime-lifecycle-beta",
			"axagent-runtime-cancellation-contract",
			"axagent-runtime-restart-once",
			"axagent-runtime-process-diagnostics",
			"axagent-runtime-profile-javascript-quickjs",
			"axagent-runtime-quickjs-session-state",
			"axagent-runtime-quickjs-host-calls",
			"axagent-runtime-quickjs-native-host-calls",
			"axagent-runtime-quickjs-callback-errors",
			"axagent-runtime-quickjs-limits",
			"axagent-runtime-quickjs-diagnostics",
			"axagent-runtime-profile-python-pyodide",
			"axagent-runtime-pyodide-session-state",
			"axagent-runtime-pyodide-host-calls",
			"axagent-runtime-pyodide-diagnostics",
			"axagent-runtime-profile-parity",
			"axagent-runtime-axjs-reference",
			"axagent-runtime-profile-state-parity",
			"axagent-runtime-profile-diagnostics",
			"axagent-runtime-profile-agent-forward",
			"axagent-runtime-profile-actor-loop",
			"axagent-runtime-profile-productization-alpha",
			"axagent-runtime-profile-policy",
			"axagent-runtime-profile-package-policy",
			"axagent-runtime-profile-javascript-goja",
			"axagent-runtime-goja-session-state",
			"axagent-runtime-goja-host-calls",
			"axagent-runtime-goja-policy",
			"axagent-runtime-goja-diagnostics",
			"axagent-actor-step-alpha",
			"axagent-runtime-language",
			"axagent-actor-prompt-cache",
			"axagent-context-cache-precedence",
			"axagent-context-budget",
			"axagent-checkpointing",
			"axagent-action-log-compaction",
			"axagent-runtime-state-summary",
			"axagent-context-events",
			"axagent-executor-model-policy",
			"axagent-policy-registry",
			"axagent-policy-vocabulary-registry",
			"axagent-context-policy-registry",
			"axagent-policy-versioning",
			"axagent-dynamic-primitives",
			"axagent-host-boundaries",
			"axagent-policy-trace",
			"axagent-policy-execution",
			"axagent-tool-discovery",
			"axagent-skill-discovery",
			"axagent-memory-recall",
			"axagent-usage-tracking",
			"axagent-child-delegation",
			"axagent-guidance-protocol",
			"axagent-trace-export",
			"axagent-deterministic-replay",
			"axagent-host-boundary-contract",
			"axagent-optimizer-trace-artifact",
			"axoptimize-contract",
			"axoptimize-engine-boundary",
			"axoptimize-artifacts",
			"axoptimize-agent-eval",
			"axoptimize-prompt-components",
			"axoptimize-evaluator-boundary",
			"axoptimize-candidate-rollouts",
			"axoptimize-metric-scoring",
			"axoptimize-judge-payloads",
			"axoptimize-state-isolation",
			"axoptimize-ace-bullet-tag-normalization",
			"axoptimize-ace-updated-bullet-ids",
			"axoptimize-ace-empty-render",
			"axoptimize-gepa-engine",
			"axoptimize-gepa-reflection",
			"axoptimize-gepa-pareto",
			"axoptimize-gepa-bootstrap",
			"axoptimize-gepa-selector-state",
			"axoptimize-bootstrap-fewshot",
			"axoptimize-top-level-helper",
			"axprogram-contract",
			"axprogram-trace-events",
			"axflow-program-graph",
			"axflow-program-contract",
			"axflow-shared-executor",
			"axflow-auto-parallel-barriers",
			"axflow-actual-input-cache-key",
			"axflow-optimizer-components",
			"axflow-execution-runtime",
			"axflow-child-program-aggregation",
			"axflow-cache-runtime",
			"axflow-dynamic-options",
			"axflow-abort-boundary",
			"axflow-control-flow-runtime",
			"axflow-feedback-loop",
			"axflow-branch-runtime",
			"axflow-node-extension-helpers",
			"axflow-streaming-cache",
			"axflow-stop-inflight",
			"axflow-parallel-merge-errors",
			"axflow-optimization-components",
			"axflow-optimization-apply",
			"axflow-optimization-evaluation",
			"axflow-nested-component-paths",
			"axflow-optimization-rollback",
			"axmcp",
			"axmcp-server-requests",
			"axmcp-modern-era",
			"axmcp-param-headers",
			"axmcp-cacheable-results",
			"axmcp-tasks-v2",
			"axmcp-tasks-v2-input-fulfillment",
			"axmcp-mrtr-roots",
			"axmcp-mrtr-elicitation",
			"axmcp-subscriptions-listen",
			"axmcp-json-rpc-lifecycle",
			"axmcp-protocol-negotiation",
			"axmcp-tools-prompts-resources",
			"axmcp-to-function",
			"axmcp-streamable-http-transport",
			"axmcp-stdio-transport",
			"axmcp-oauth",
			"axmcp-cancellation",
			"axmcp-session-headers",
			"axmcp-ssrf-protection",
			"axevent.single-worker",
			"axevent-lifecycle-dispatch",
			"axevent-routing",
			"axevent-retry-classification",
			"axevent-continuations",
			"axevent-mcp-normalization",
			"axevent-input-mapping",
		}),
		PublicSymbols: publicSymbols,
		TargetIdiom:   idiom,
	}, nil
}

func BuildAPIReferenceManifest(model AxRuntimeModel, target string) (APIReferenceManifest, error) {
	manifest, err := BuildCapabilityManifest(model, target)
	if err != nil {
		return APIReferenceManifest{}, err
	}
	ref := APIReferenceManifest{
		SchemaVersion: "axir-api-v1",
		AxIRVersion:   manifest.AxIRVersion,
		Target:        target,
		PackageName:   manifest.PackageName,
		Sections:      apiReferenceSectionsForTarget(target),
	}
	if err := ValidateAPIReferenceManifest(ref); err != nil {
		return APIReferenceManifest{}, err
	}
	return ref, nil
}

func ValidateAPIReferenceManifest(manifest APIReferenceManifest) error {
	if manifest.SchemaVersion != "axir-api-v1" {
		return fmt.Errorf("api reference schema_version %q is not axir-api-v1", manifest.SchemaVersion)
	}
	if strings.TrimSpace(manifest.Target) == "" {
		return fmt.Errorf("api reference target is empty")
	}
	if strings.TrimSpace(manifest.PackageName) == "" {
		return fmt.Errorf("api reference package_name is empty")
	}
	requiredSections := []string{"signatures", "axgen", "axai", "agents-rlm", "flow", "tools", "mcp", "runtime-profiles", "optimizers", "errors-values"}
	sections := map[string]bool{}
	symbols := map[string]bool{}
	for _, section := range manifest.Sections {
		if strings.TrimSpace(section.ID) == "" || strings.TrimSpace(section.Title) == "" || strings.TrimSpace(section.Summary) == "" {
			return fmt.Errorf("api reference has incomplete section %#v", section)
		}
		if sections[section.ID] {
			return fmt.Errorf("api reference has duplicate section %q", section.ID)
		}
		sections[section.ID] = true
		if len(section.Symbols) == 0 {
			return fmt.Errorf("api reference section %q has no symbols", section.ID)
		}
		for _, symbol := range section.Symbols {
			if symbol.TargetName != manifest.Target {
				return fmt.Errorf("api reference symbol %q has target_name %q, want %q", symbol.CanonicalName, symbol.TargetName, manifest.Target)
			}
			if strings.TrimSpace(symbol.CanonicalName) == "" || strings.TrimSpace(symbol.PublicName) == "" || strings.TrimSpace(symbol.Kind) == "" || strings.TrimSpace(symbol.Description) == "" || strings.TrimSpace(symbol.Form) == "" || strings.TrimSpace(symbol.Returns) == "" {
				return fmt.Errorf("api reference section %q has incomplete symbol %#v", section.ID, symbol)
			}
			symbols[symbol.CanonicalName] = true
		}
	}
	for _, id := range requiredSections {
		if !sections[id] {
			return fmt.Errorf("api reference missing section %q", id)
		}
	}
	for _, canonical := range []string{"s", "ax", "ai", "get_supported_ai_models", "AxCancellationToken", "AxAIServiceAbortedError", "AxCredentialRequest", "AxCredentialProvider", "AxUsageContext", "AxUsageEvent", "AxUsageObserver", "AxRuntimeHooks", "AxRateLimitInfo", "AxRateLimiter", "AxTracer", "AxMeter", "AxGlobals", "set_usage_observer", "set_rate_limiter", "set_tracer", "set_meter", "agent", "flow", "fn", "AxMCPClient", "OpenAICompatibleClient", "OpenAIResponsesClient", "GoogleGeminiClient", "AnthropicClient", "ProcessCodeRuntime", "RuntimeCapabilities", "RuntimeEnvelope", "optimize", "AxBootstrapFewShot", "AxGEPA", "OptimizerEngine"} {
		if !symbols[canonical] {
			return fmt.Errorf("api reference missing canonical symbol %q", canonical)
		}
	}
	return nil
}

// mcpTaskHandlingDescription names a target's MCP task-handling calls, as
// TypeScript's callTool taskHandling and callToolOutcome.
func mcpTaskHandlingDescription(target string) string {
	var calls string
	switch target {
	case "python":
		calls = "`call_tool` waits for a modern server's task; `call_tool(..., task_handling=\"expose\")` returns it as its CreateTaskResult, and `call_tool_outcome` returns `{\"kind\": \"complete\", \"result\": ...}` or `{\"kind\": \"task\", \"task\": ...}`"
	case "go":
		calls = "`CallTool` waits for a modern server's task; `CallToolWithOptions(ctx, name, args, AxMCPToolCallOptions{TaskHandling: \"expose\"})` returns it as its CreateTaskResult, and `CallToolOutcome` returns an `AxMCPToolCallOutcome` with Kind \"complete\" (Result) or \"task\" (Task)"
	case "java":
		calls = "`callTool` waits for a modern server's task; `callTool(name, args, Map.of(\"taskHandling\", \"expose\"))` returns it as its CreateTaskResult, and `callToolOutcome` returns `{kind: complete, result}` or `{kind: task, task}`"
	case "cpp":
		calls = "`call_tool` waits for a modern server's task; `call_tool(name, args, {\"taskHandling\": \"expose\"})` returns it as its CreateTaskResult, and `call_tool_outcome` returns `{kind: complete, result}` or `{kind: task, task}`"
	case "rust":
		calls = "`call_tool` waits for a modern server's task; `call_tool_with_task_handling(name, args, AxMCPTaskHandling::Expose)` returns it as its CreateTaskResult, and `call_tool_outcome` returns `AxMCPToolCallOutcome::Complete` or `AxMCPToolCallOutcome::Task`"
	default:
		calls = "A tool call waits for a modern server's task by default, can expose it as its CreateTaskResult, or can return the call's outcome"
	}
	return calls + ", as TypeScript's callTool taskHandling and callToolOutcome. A legacy server's task-shaped result is a complete result."
}

func apiReferenceSectionsForTarget(target string) []APIReferenceSection {
	sym := func(canonical, kind, description string, options []string, returns string) APIReferenceSymbol {
		publicName := apiReferencePublicName(target, canonical)
		return APIReferenceSymbol{
			TargetName:       target,
			CanonicalName:    canonical,
			PublicName:       publicName,
			Kind:             kind,
			Description:      description,
			Form:             apiReferenceForm(target, canonical, publicName),
			ImportantOptions: options,
			Returns:          apiReferenceReturns(target, canonical, returns),
			Example:          apiReferenceExample(target, canonical),
		}
	}
	sections := []APIReferenceSection{
		{
			ID:      "signatures",
			Title:   "Signatures",
			Summary: "Describe typed Ax inputs and outputs once, then reuse that shape for schemas, prompts, validation, tools, and structured results.",
			Symbols: []APIReferenceSymbol{
				sym("s", "function", "Parse an Ax string signature into the target language signature object.", nil, "AxSignature"),
				sym("f", "function", "Build signatures and field types fluently when the target has a fluent helper.", []string{"input fields", "output fields", "field descriptions", "constraints"}, "signature builder or field factory"),
				sym("AxSignature", "type", "Parsed signature with input/output fields, descriptions, and JSON schema helpers.", []string{"inputs", "outputs", "description"}, "signature object"),
			},
		},
		{
			ID:      "axgen",
			Title:   "AxGen",
			Summary: "Run structured generation with Core-owned prompts, indexed multi-sampling, result selection, tool loops, retries, streaming folds, traces, usage, examples, and field processors.",
			Symbols: []APIReferenceSymbol{
				sym("ax", "function", "Create an AxGen program from a string or parsed signature.", []string{"functions", "examples", "demos", "sample count", "result picker", "modelConfig", "maxRetries", "streaming assertions", "field processors", "control", "asyncMode"}, "AxGen"),
				sym(mapTarget(target, "novel_f1_score", "Ax.novelF1Score", "axllm::novel_f1_score", "NovelF1Score", "novel_f1_score"), "function", "Score novel multiset token overlap after Unicode normalization and history/stopword exclusion. Two empty filtered answers score one; a single empty answer scores zero.", []string{"history", "prediction", "ground truth", "return recall"}, "score in [0, 1]"),
				sym(mapTarget(target, "f1_score", "Ax.f1Score", "axllm::f1_score", "F1Score", "f1_score"), "function", "Score multiset token overlap between a prediction and the ground truth after Unicode normalization. Every normalized token counts, including stopwords.", []string{"prediction", "ground truth"}, "score in [0, 1]"),
				sym("AxGen", "type", "Structured generation program with indexed multi-sampling, winner selection, forward, streaming, optimization, trace, usage, and tool-call behavior.", []string{"signature", "functions", "examples", "demos", "sample count", "result picker", "memory", "prompt template"}, "program object"),
				sym("run_control", "function", "Create a controller for scoped steering, reasoning updates, cancellation, and queued/applied lifecycle events. Pass it through forward options.", nil, "AxRunControl"),
				sym("AxRunControl", "type", "Run control shared by active and future descendant programs. Cancellation reports unresolved work and does not undo external effects.", []string{"steer", "thinking token budget", "target path", "abort", "event listener"}, "run controller"),
				sym("AxCachingFunction", "type", "TypeScript's cachingFunction: read and store finished AxGen outputs by key. The forward call's function comes first, then the program's, then the process-wide one, and a run control skips the cache.", []string{"read", "store", "SHA-256 key", "streamed hit as one delta"}, "stored output or miss"),
				sym("set_caching_function", "function", "Register, replace, or clear the process-wide AxGen caching function.", []string{"caching function", "clear"}, "void"),
			},
		},
		{
			ID:      "axai",
			Title:   "AxAI",
			Summary: "Call supported providers through the shared provider descriptor registry, scripted transports, routers, and balancers.",
			Symbols: []APIReferenceSymbol{
				sym("ai", "function", "Create a provider client from a named deployment profile and options.", []string{"api key or credential provider", "model", "api URL", "headers", "transport"}, "AI client/service"),
				sym("google_gemini_decisions", "function", "Create the native Google Gemini Decisions client for named yes/no, choice and score questions. Default model: gemini-decision-1.", []string{"API key or credential provider", "multimodal input", "timeout", "retry", "cancellation"}, "AxAIGoogleGeminiDecisionsClient"),
				sym("AxAIGoogleGeminiDecisionsClient", "type", "Native create requests retain named answers, probability distributions, confidence, fractional scores and zero-output usage. Signature adapters accept required boolean/class/score fields.", []string{"create / Create", "named questions", "text/image/audio/video/PDF"}, "native Gemini Decisions response JSON"),
				sym("openai_decisions", "function", "Create the native OpenAI Decisions client for ordered predicate, choice and score questions. Default model: gpt-6-luna.", []string{"API key or credential provider", "inline images", "timeout", "retry", "cancellation"}, "AxAIOpenAIDecisionsClient"),
				sym("AxAIOpenAIDecisionsClient", "type", "Native create requests preserve ordered answers, refusals, distributions, fractional scores and full usage. Signature adapters accept required boolean/class fields.", []string{"create / Create", "question names", "boolean or string choices", "safety_identifier"}, "native Decisions response JSON"),
				sym("typesafe", "function", "Create the native Typesafe/Jev client separately from ordinary AI services. Default model: jev-latest.", []string{"api key or credential provider", "endpoint", "transport", "timeout", "retry"}, "AxAITypesafeClient"),
				sym("AxAITypesafeClient", "type", "Native System One questions and model discovery. Returns typed Noul probabilities, Choice labels, fractional Score positions, model, and usage.", []string{"system_one / systemOne / SystemOne", "list_models / listModels / ListModels", "structured or null entries", "cancellation"}, "native Typesafe responses"),
				sym("AxCancellationToken", "type", "Reusable one-shot cancellation for provider calls, streams, retries, and event-clock sleeps. Go uses context.Context.", []string{"first reason wins", "removable wake subscriptions", "non-retryable cancellation"}, "cancellation token or context"),
				sym("AxAIServiceAbortedError", "error", "Terminal provider error raised when caller cancellation is observed.", []string{"reason preservation", "no retry", "no provider failover"}, "non-retryable provider error"),
				sym("get_supported_ai_models", "function", "Return the AxIR-backed provider and model catalog, including dynamic named profiles and portable capability metadata.", []string{"type filter", "thinkingLevels", "serviceTiers", "isDynamic"}, "provider catalog entries"),
				sym("AxCredentialRequest", "type", "Request metadata passed to a renewable credential callback for every transport attempt.", []string{"profile", "operation", "method", "URL"}, "credential request"),
				sym("AxCredentialProvider", "interface", "Return fresh request headers that override static profile authentication.", []string{"chat", "stream", "embeddings", "Responses", "audio", "retries"}, "header map or credential error"),
				sym("owned_client_factory", "method", "Optional factory for an independent client worker with preserved configuration, authentication and routing. Built-in providers supply it; custom services may omit it without changing chat compatibility.", []string{"owned configuration", "shared balancer accounting", "no borrowed client transfer"}, "worker factory or unavailable"),
				sym("AxChatSession", "interface", "Optional normalized session capability for custom provider adapters. High-level programs own tool execution and continuation; chat-only services remain supported.", []string{"normalized events", "completed calls", "submit results", "steering", "reasoning updates", "close"}, "run-owned chat session"),
				sym("AxProviderStream", "type", "Incremental, closeable provider event stream. Retry and failover stop once content is delivered.", []string{"next event", "terminal error", "consumer cancellation", "upstream close"}, "incremental chat events"),
				sym("OpenAICompatibleClient", "type", "OpenAI-compatible chat, stream, embedding, audio, and realtime provider boundary.", []string{"api key", "model", "base URL", "transport"}, "provider client"),
				sym("OpenAIResponsesClient", "type", "OpenAI Responses provider mapping using the same Core-owned request and response contract.", []string{"api key", "model", "audio", "realtime"}, "provider client"),
				sym("GoogleGeminiClient", "type", "Gemini provider mapping for chat, streaming, media, tools, embeddings, and usage normalization.", []string{"api key", "model", "embed model"}, "provider client"),
				sym(mapTarget(target, "GoogleGeminiClient.open_realtime_session", "GoogleGeminiClient.openRealtimeSession", "GoogleGeminiClient::open_realtime_session", "GoogleGeminiClient.OpenRealtimeSession", "OpenAICompatibleClient::open_realtime_session"), "method", "Open a persistent Gemini Live 1 or Live Duplex 1 WebSocket interaction with scoped credentials.", []string{"model", "optional scoped credentials", "initial context", "functions"}, "GeminiLiveSession"),
				sym("GeminiLiveSession", "type", "Send PCM audio, JPEG video, and tool results while reading normalized realtime events. Graceful completion waits for the provider's terminal status.", []string{"next event", "send audio", "send video", "submit tool result", "complete", "close"}, "audio, transcript, tool, status and usage events"),
				sym("AnthropicClient", "type", "Anthropic provider mapping for messages, thinking, cache control, streaming, and usage normalization.", []string{"api key", "model", "thinking", "cache control"}, "provider client"),
				sym("AxUsageContext", "type", "Application attribution merged from service defaults and per-call overrides.", []string{"tenant", "user", "request", "run", "feature", "attributes"}, "usage context"),
				sym("AxUsageEvent", "type", "Normalized token usage and correlation data for one completed chat or embedding operation.", []string{"provider", "model", "tokens", "context", "correlation IDs", "streaming"}, "usage event"),
				sym("AxUsageObserver", "interface", "Best-effort process-wide callback for normalized usage events.", []string{"fail-open delivery", "synchronous enqueue"}, "usage observer"),
				sym("set_usage_observer", "function", "Register, replace, or clear the process-wide usage observer.", []string{"observer", "clear"}, "void"),
				sym("AxBeforeExecutionEvent", "type", "Metadata and merged usage attribution for an operation awaiting authorization.", []string{"operation", "context", "execution path", "program ID", "provider", "model", "streaming"}, "execution event"),
				sym("AxBeforeExecution", "interface", "Process-wide predicate invoked before program runs and standard model requests.", []string{"execution event", "allow", "deny"}, "decision or error"),
				sym("AxExecutionDeniedError", "type", "An execution denial that retains any callback failure as its cause.", []string{"operation", "cause"}, "non-retryable execution error"),
				sym("set_before_execution", "function", "Register, replace, or clear the process-wide execution guard.", []string{"guard", "clear"}, "void"),
				sym("AxRuntimeHooks", "type", "Non-serializable rate limiter, tracer, and meter overrides for one service or program execution.", []string{"rate limiter", "tracer", "meter", "precedence"}, "runtime hooks"),
				sym("AxRateLimitInfo", "type", "Provider and model metadata supplied to a request-wrapper rate limiter.", []string{"operation", "provider", "model", "streaming", "previous usage"}, "rate-limit context"),
				sym("AxRateLimiter", "interface", "Request wrapper that can delay, reject, or execute a chat or embedding request.", []string{"next", "metadata", "errors"}, "provider result"),
				sym("AxTracer", "interface", "Dependency-neutral tracer that creates metadata-only Ax spans.", []string{"start span", "parent span", "fail-open"}, "span"),
				sym("AxMeter", "interface", "Dependency-neutral meter for Ax counters, histograms, and gauges.", []string{"counter", "histogram", "gauge", "fail-open"}, "instrument"),
				sym("AxGlobals", "type", "Process-wide configuration for execution policy, runtime hooks, and usage observation.", []string{"rate limiter", "tracer", "meter", "usage observer"}, "global hooks"),
				sym("set_rate_limiter", "function", "Register, replace, or clear the process-wide request-wrapper rate limiter.", []string{"limiter", "clear"}, "void"),
				sym("set_tracer", "function", "Register, replace, or clear the process-wide dependency-neutral tracer.", []string{"tracer", "clear"}, "void"),
				sym("set_meter", "function", "Register, replace, or clear the process-wide dependency-neutral meter.", []string{"meter", "clear"}, "void"),
				sym("AxBalancer", "type", "Retry and route requests across multiple provider services, with opt-in adaptive cost, reliability, and deadline routing.", []string{"services", "retry policy", "capability requirements", "adaptive strategy"}, "AI service"),
				sym("AxBalancerAdaptiveStrategy", "type", "Configure adaptive provider routing without changing the ordered default.", []string{"deadline", "bad outcome cost", "expected tokens", "stable route keys", "slice", "stats store", "routing events"}, "adaptive strategy"),
				sym("AxBalancerStatsStore", "interface", "Store shared adaptive decision state with atomic observations.", []string{"get", "observe"}, "stats store"),
				sym("AxInMemoryBalancerStatsStore", "type", "Thread-safe in-memory adaptive stats store.", nil, "stats store"),
				sym("create_balancer_route_stats", "function", "Create neutral adaptive route statistics.", nil, "route stats"),
				sym("update_balancer_route_stats", "function", "Purely reduce one success or failure observation into route statistics.", []string{"current stats", "observation"}, "route stats"),
				sym("sample_balancer_route_health", "function", "Sample failure and deadline-miss probability for adaptive exploration.", []string{"route stats", "deadline"}, "sampled health"),
				sym("MultiServiceRouter", "type", "Choose a service by capability or model routing policy.", []string{"services", "routing"}, "AI service"),
				sym(mapTarget(target, "ProviderRouter.get_compatibility_report", "AxProviderRouter.getCompatibilityReport", "ProviderRouter::get_compatibility_report", "ProviderRouter.GetCompatibilityReport", "ProviderRouter::get_compatibility_report"), "method", "Rank request-compatible providers and summarize supported requirements, counting audio input and audio output independently.", []string{"request"}, "provider names, scores and compatibility summary"),
				sym("ProviderRouter", "type", "Route requests by capability, preserving native media for supporting providers and degrading only when required.", []string{"providers", "routing", "processing"}, "AI service"),
			},
		},
		{
			ID:      "agents-rlm",
			Title:   "Agents And RLM",
			Summary: "Run AxAgent through the RLM executor loop with stage instructions, validated evidence citations, persistent playbooks, and actor-code execution through an AxCodeRuntime session.",
			Symbols: []APIReferenceSymbol{
				sym("agent", "function", "Create an AxAgent from a signature and agent/runtime options.", []string{"name", "description", "runtime", "maxSteps", "context fields", "discovery", "recall", "functions", "skills", "skillsCatalog", "memoriesCatalog", "relevanceRanking", "load observers", "used observers", "citations", "playbook", "instruction", "instructionAddenda"}, "AxAgent"),
				sym("AxAgent", "type", "RLM agent with Core-owned envelopes, complete runtime-state export/restore, traces, discovery, recall, loaded skills and memories, usage observers, delegation, validated citations, stage instructions, persistent run-end learning, and verified playbook evolution.", []string{"executor model", "runtime", "policy", "context", "skills", "memories", "relevance ranking", "observers", "runtime state", "optimizer metadata", "citations", "playbook"}, "agent program"),
				sym("add_child_agent", "method", "Register an owned child agent for serialized delegation through the parent invocation boundary. Scoped controls use parent/namespace.name paths.", []string{"namespace", "name", "child", "independent conversation", "child usage"}, "parent agent"),
				sym("agent_streaming_forward", "method", "Run the agent and stream the responder's deltas, as TypeScript's streamingForward does, after the distiller and executor run without streaming.", []string{"deltas", "versions", "hidden citations", "run control"}, "responder deltas"),
			},
		},
		{
			ID:      "flow",
			Title:   "Flow",
			Summary: "Compose AxGen, AxAgent, and nested flows into a portable program graph.",
			Symbols: []APIReferenceSymbol{
				sym("flow", "function", "Create an AxFlow program graph or compile the portable Mermaid shorthand.", []string{"signature", "nodes", "conditions", "carry", "cache", "returns", "Mermaid roundtrip"}, "AxFlow"),
				sym("AxFlow", "type", "A workflow with a public signature, typed field bindings, ordered list execution and per-run progress reports.", []string{"steps", "state", "parallel groups", "nodeModels", "returns"}, "flow program"),
				sym("execute_fields", "method", "Map each generator input to a state path. The plan reads the top-level fields in the mapping.", []string{"name", "program", "fields"}, "AxFlow"),
				sym("execute_each", "method", "Run a generator over a list with bounded concurrency. Bind inputs to paths within each item. Each unique item ID stays paired with its output in input order.", []string{"name", "program", "items", "id_field", "fields", "concurrency"}, "AxFlow"),
				sym("returns_node", "method", "Return the immediately preceding generator output. A single-sample identity projection can stream generator deltas.", []string{"name"}, "flow with terminal projection"),
				sym("get_last_run_report", "method", "Read the most recent invocation report. A whole-flow cache hit has fresh events and empty usage.", []string{"runId", "status", "durationMs", "events", "usage"}, "run report"),
				sym("AxFlowPolicy", "type", "Record selected inputs and a synchronous route. Replay under a new rule to count unchanged routes and identify unknown outcomes.", []string{"version", "decide", "record", "replay"}, "policy"),
				sym("owned_program_factory", "method", "Optional factory for independent program state. Parallel groups require both client and program factories; otherwise the whole group runs serially with a fallback trace.", []string{"owned memory", "per-node controls", "deterministic result merge", "cooperative cancellation"}, "worker factory or unavailable"),
			},
		},
		{
			ID:      "tools",
			Title:   "Tools",
			Summary: "Expose host functions to AxGen and AxAgent with typed argument and return schemas.",
			Symbols: []APIReferenceSymbol{
				sym("fn", "function", "Build a typed function tool. Rust uses `tool` because `fn` is reserved.", []string{"name", "description", "args", "returns", "handler", "execution: blocking or background", "cancellation-aware handler"}, "tool builder or Tool"),
				sym("Tool", "type", "Callable tool descriptor with JSON-schema-compatible parameters and a host handler.", []string{"parameters", "returns", "handler"}, "tool descriptor"),
			},
		},
		{
			ID:      "mcp",
			Title:   "MCP",
			Summary: "Use MCP clients and transports while keeping JSON-RPC lifecycle, tools, prompts, resources, OAuth, cancellation, and SSRF checks aligned.",
			Symbols: []APIReferenceSymbol{
				sym("AxMCPClient", "type", "MCP client that lists tools/prompts/resources and converts MCP tools to Ax functions. "+mcpTaskHandlingDescription(target), []string{"transport", "client info", "roots", "tool overrides", "host tool authorization", "task handling (await or expose)", "tool call outcome"}, "MCP client"),
				sym("AxMCPStreamableHTTPTransport", "type", "Streamable HTTP transport with session headers, OAuth options, and SSRF protection.", []string{"endpoint", "headers", "OAuth", "SSRF protection"}, "MCP transport"),
				sym("AxMCPWebSocketTransport", "type", "WebSocket transport with request-local pending ownership, send failure cleanup, cancellation, and close settlement. Batching requires MCP 2025-03-26.", []string{"URL", "socket factory", "protocol version"}, "MCP transport"),
				sym("AxMCPStdioTransport", "type", "Stdio transport with JSON-RPC framing for local MCP servers.", []string{"command", "args", "env"}, "MCP transport"),
			},
		},
		{
			ID:      "runtime-profiles",
			Title:   "Runtime Profiles",
			Summary: "Run RLM actor code through the portable AxCodeRuntime and optional target-specific runtime profiles.",
			Symbols: append([]APIReferenceSymbol{
				sym("ProcessCodeRuntime", "type", "Process/JSONL runtime adapter for actor-code sessions and runtime protocol tests.", []string{"command", "env", "cwd", "timeout"}, "AxCodeRuntime"),
				sym("RuntimeCapabilities", "type", "Runtime capability envelope visible to the agent runtime policy.", []string{"language", "snapshot", "patch", "abort", "usage instructions"}, "capability record"),
				sym("RuntimeEnvelope", "type", "Actor primitive envelope for final, clarification, discovery, recall, used, guidance, and runtime results.", []string{"type", "args", "result", "error"}, "runtime envelope"),
			}, apiRuntimeProfileSymbols(target)...),
		},
		{
			ID:      "optimizers",
			Title:   "Optimizers",
			Summary: "Optimize Ax programs through BootstrapFewShot -> GEPA composition and evolve program or agent playbooks through grounded, budgeted, rollback-safe learning.",
			Symbols: []APIReferenceSymbol{
				sym("optimize", "function", "Convenience optimizer helper that composes AxBootstrapFewShot before AxGEPA and returns an artifact without applying final component changes.", []string{"student/client", "teacher/reflection client", "metric budget", "bootstrap"}, "optimized artifact"),
				sym("playbook", "function", "Bind an ACE-backed playbook to a program; agents also expose an agent-bound playbook handle.", []string{"student/client", "teacher", "seed snapshot", "online updates", "verification budget"}, "AxPlaybook"),
				sym("AxPlaybook", "type", "Persistent playbook with render/update/snapshot operations and agent-bound verified evolve over train/validation task sets.", []string{"verify", "minHeldInGain", "epsilon", "runsPerTask", "maxMetricCalls", "maxProposals"}, "playbook handle"),
				sym("AxBootstrapFewShot", "type", "Few-shot demonstration optimizer that selects successful evaluator rollouts before prompt/component evolution.", []string{"quality threshold", "max demos", "max rounds", "batch size"}, "optimizer engine"),
				sym("AxGEPA", "type", "GEPA engine with Core-owned reflection, Pareto and bootstrap behavior. Artifacts report original-program baselineScore/baselineScores at the top level and in metadata, independently of the final frontier.", []string{"reflection client", "budget", "metric", "candidate count", "baselineScore", "baselineScores"}, "optimizer engine"),
				sym("OptimizerEngine", "interface", "Optimizer boundary consumed by AxGen, AxAgent, and AxFlow optimization helpers.", []string{"request", "evaluator"}, "optimized artifact"),
				sym("OptimizerEvaluator", "interface", "Evaluator callback boundary used by generated optimizers.", []string{"dataset rows", "candidate map", "evidence"}, "score/evidence result"),
			},
		},
		{
			ID:      "errors-values",
			Title:   "Errors And Values",
			Summary: "Handle target-native errors and dynamic values at Ax host boundaries.",
			Symbols: []APIReferenceSymbol{
				sym("AxDecisionRefusalError", "type", "Terminal decision-field refusal; retains field path and provider provenance.", []string{"fieldPath", "provenance"}, "error"),
				sym("AxGenerateError", "type", "Generation boundary failure retaining the original cause; cancellation propagates unchanged.", []string{"message", "cause"}, "error"),
				sym("AxError", "type", "Target-native error envelope for validation, provider, runtime, MCP, and optimizer failures.", []string{"category", "message", "status", "code", "retryable"}, "error"),
				sym("Value", "type", "Dynamic JSON-like value boundary used by generated package APIs, tools, providers, MCP, and runtime sessions.", []string{"string", "number", "boolean", "object", "array", "null"}, "dynamic value"),
			},
		},
	}
	if target == "rust" {
		for i := range sections {
			if sections[i].ID == "optimizers" {
				sections[i].Symbols = append(sections[i].Symbols, sym("optimize_with_client", "function", "Run BootstrapFewShot and GEPA against a live student client. Reports the original baseline before bootstrap. The client-free optimize helper requires pre-scored tasks.", []string{"Rc<RefCell<Client>>", "examples", "validationExamples", "bootstrap", "maxMetricCalls"}, "AxResult<OptimizedArtifact>"))
			}
		}
	}
	return sections
}

func apiRuntimeProfileSymbols(target string) []APIReferenceSymbol {
	out := []APIReferenceSymbol{}
	for _, profile := range runtimeProfilesForTarget(target) {
		options := []string{"actor language: " + profile.ActorLanguage, "support mode: " + profile.SupportMode, "dependency mode: " + profile.DependencyMode}
		if profile.FeatureGate != "" {
			options = append(options, "feature gate: "+profile.FeatureGate)
		}
		for _, gate := range profile.EnvironmentGates {
			options = append(options, "environment gate: "+gate)
		}
		out = append(out, APIReferenceSymbol{
			TargetName:       target,
			CanonicalName:    "runtime-profile:" + profile.ID,
			PublicName:       profile.ID,
			Kind:             "runtime-profile",
			Description:      "Optional runtime profile for " + profile.ActorLanguage + " actor code.",
			Form:             profile.VerificationCommand,
			ImportantOptions: options,
			Returns:          "AxCodeRuntime-compatible actor execution profile",
		})
	}
	return out
}

func apiReferencePublicName(target, canonical string) string {
	switch canonical {
	case "AxDecisionRefusalError":
		return mapTarget(target, "AxDecisionRefusalError", "AxGen.AxDecisionRefusalError", "AxDecisionRefusalError", "AxDecisionRefusalError", "AxError (error_type: AxDecisionRefusalError)")
	case "s":
		return mapTarget(target, "s", "Ax.s", "axllm::s", "axllm.S", "s")
	case "f":
		return mapTarget(target, "f", "Ax.f", "axllm::FieldType", "axllm.FieldType", "f")
	case "run_control":
		return mapTarget(target, "run_control", "Ax.runControl", "axllm::run_control", "axllm.RunControl", "run_control")
	case "AxChatSession":
		return mapTarget(target, "AxChatSession", "AxChatSession", "axllm::AxChatSession", "axllm.AxChatSession", "AxChatSession")
	case "owned_client_factory":
		return mapTarget(target, "AIClient.owned_worker_factory", "AiClient.ownedWorkerFactory", "axllm::AIClient::owned_worker_factory", "AxOwnedClientFactory.OwnedWorkerFactory", "AxAIClient::owned_worker_factory")
	case "add_child_agent":
		return mapTarget(target, "AxAgent.add_child_agent", "AxAgent.addChildAgent", "axllm::AxAgent::add_child_agent", "AxAgent.AddChildAgent", "AxAgent::with_child_agent")
	case "agent_streaming_forward":
		return mapTarget(target, "AxAgent.streaming_forward", "AxAgent.streamingForward", "axllm::AxAgent::streaming_forward", "AxAgent.StreamingForward", "AxAgent::streaming_forward")
	case "execute_fields":
		return mapTarget(target, "AxFlow.execute_fields", "AxFlow.executeFields", "axllm::AxFlow::execute_fields", "AxFlow.ExecuteFields", "AxFlow::execute_fields")
	case "execute_each":
		return mapTarget(target, "AxFlow.execute_each", "AxFlow.executeEach", "axllm::AxFlow::execute_each", "AxFlow.ExecuteEach", "AxFlow::execute_each")
	case "returns_node":
		return mapTarget(target, "AxFlow.returns_node", "AxFlow.returnsNode", "axllm::AxFlow::returns_node", "AxFlow.ReturnsNode", "AxFlow::returns_node")
	case "get_last_run_report":
		return mapTarget(target, "AxFlow.get_last_run_report", "AxFlow.getLastRunReport", "axllm::AxFlow::get_last_run_report", "AxFlow.GetLastRunReport", "AxFlow::get_last_run_report")
	case "AxFlowPolicy":
		return mapTarget(target, "AxFlowPolicy", "AxFlow.Policy", "axllm::AxFlowPolicy", "axllm.AxFlowPolicy", "AxFlowPolicy")
	case "owned_program_factory":
		return mapTarget(target, "AxProgram.owned_worker_factory", "AxProgram.ownedWorkerFactory", "axllm::AxProgram::owned_worker_factory", "AxOwnedProgramFactory.OwnedWorkerFactory", "AxExecutableProgram::owned_worker_factory")
	case "AxRunControl":
		return mapTarget(target, "AxRunControl", "AxRunControl", "axllm::AxRunControl", "axllm.AxRunControl", "AxRunControl")
	case "AxCachingFunction":
		return mapTarget(target, "Callable[[str, dict | None], dict | None]", "AxCachingFunction", "axllm::AxCachingFunction", "axllm.AxCachingFunction", "AxCachingFunction")
	case "set_caching_function":
		return mapTarget(target, "set_caching_function", "AxGlobals.setCachingFunction", "axllm::set_caching_function", "axllm.SetCachingFunction", "set_caching_function")
	case "ax":
		return mapTarget(target, "ax", "Ax.ax", "axllm::ax", "axllm.NewAx", "ax")
	case "google_gemini_decisions":
		return mapTarget(target, "google_gemini_decisions", "Ax.googleGeminiDecisions", "axllm::google_gemini_decisions", "axllm.GoogleGeminiDecisions", "google_gemini_decisions")
	case "openai_decisions":
		return mapTarget(target, "openai_decisions", "Ax.openaiDecisions", "axllm::openai_decisions", "axllm.OpenAIDecisions", "openai_decisions")
	case "typesafe":
		return mapTarget(target, "typesafe", "Ax.typesafe", "axllm::typesafe", "axllm.Typesafe", "typesafe")
	case "ai":
		return mapTarget(target, "ai", "Ax.ai", "axllm::ai", "axllm.NewAI", "ai")
	case "get_supported_ai_models":
		return mapTarget(target, "get_supported_ai_models", "Ax.getSupportedAIModels", "axllm::get_supported_ai_models", "axllm.GetSupportedAIModels", "get_supported_ai_models")
	case "agent":
		return mapTarget(target, "agent", "Ax.agent", "axllm::agent", "axllm.NewAgent", "agent")
	case "flow":
		return mapTarget(target, "flow", "Ax.flow", "axllm::flow", "axllm.NewFlow", "flow")
	case "optimize":
		return mapTarget(target, "optimize", "Ax.optimize", "axllm::optimize", "axllm.Optimize", "optimize")
	case "playbook":
		return mapTarget(target, "playbook", "Ax.playbook", "axllm::playbook", "axllm.Playbook", "playbook")
	case "fn":
		return mapTarget(target, "fn", "Ax.fn", "axllm::Tool", "axllm.Fn", "tool")
	case "create_balancer_route_stats":
		return mapTarget(target, "create_balancer_route_stats", "AxBalancerAdaptive.createRouteStats", "axllm::create_balancer_route_stats", "axllm.CreateBalancerRouteStats", "create_balancer_route_stats")
	case "AxUsageContext":
		return mapTarget(target, "AxUsageContext", "Map<String, Object>", "axllm::AxUsageContext", "axllm.AxUsageContext", "AxUsageContext")
	case "AxCredentialRequest":
		return mapTarget(target, "dict[str, str]", "OpenAICompatibleClient.CredentialRequest", "axllm::AxCredentialRequest", "axllm.AxCredentialRequest", "AxCredentialRequest")
	case "AxCredentialProvider":
		return mapTarget(target, "Callable[[dict[str, str]], dict[str, str]]", "OpenAICompatibleClient.CredentialProvider", "axllm::AxCredentialProvider", "axllm.AxCredentialProvider", "AxCredentialProvider")
	case "AxProviderStream":
		return mapTarget(target, "closable generator", "AxChatStream", "axllm::AxStreamHandler", "axllm.AxChatStream", "AxChatStream")
	case "AxCancellationToken":
		return mapTarget(target, "AxCancellationToken", "AxCancellationToken", "axllm::AxCancellationToken", "context.Context", "AxCancellationToken")
	case "AxAIServiceAbortedError":
		return mapTarget(target, "AxAIServiceAbortedError", "AxAIServiceAbortedError", "axllm::AxAIServiceAbortedError", "axllm.AxAIServiceAbortedError", "AxAIServiceAbortedError")
	case "AxRuntimeHooks", "AxRateLimitInfo", "AxRateLimiter", "AxTracer", "AxMeter", "AxGlobals":
		return apiReferenceQualifiedName(target, canonical)
	case "set_before_execution":
		return mapTarget(target, "set_before_execution", "AxGlobals.setBeforeExecution", "axllm::set_before_execution", "axllm.SetBeforeExecution", "set_before_execution")
	case "set_usage_observer":
		return mapTarget(target, "set_usage_observer", "AxGlobals.setUsageObserver", "axllm::set_usage_observer", "axllm.SetUsageObserver", "set_usage_observer")
	case "set_rate_limiter":
		return mapTarget(target, "set_rate_limiter", "AxGlobals.setRateLimiter", "axllm::set_rate_limiter", "axllm.SetRateLimiter", "set_rate_limiter")
	case "set_tracer":
		return mapTarget(target, "set_tracer", "AxGlobals.setTracer", "axllm::set_tracer", "axllm.SetTracer", "set_tracer")
	case "set_meter":
		return mapTarget(target, "set_meter", "AxGlobals.setMeter", "axllm::set_meter", "axllm.SetMeter", "set_meter")
	case "update_balancer_route_stats":
		return mapTarget(target, "update_balancer_route_stats", "AxBalancerAdaptive.updateRouteStats", "axllm::update_balancer_route_stats", "axllm.UpdateBalancerRouteStats", "update_balancer_route_stats")
	case "sample_balancer_route_health":
		return mapTarget(target, "sample_balancer_route_health", "AxBalancerAdaptive.sampleRouteHealth", "axllm::sample_balancer_route_health", "axllm.SampleBalancerRouteHealth", "sample_balancer_route_health")
	case "AxMCPStreamableHTTPTransport":
		return apiReferenceQualifiedName(target, canonical)
	case "AxMCPStdioTransport":
		return apiReferenceQualifiedName(target, canonical)
	case "Value":
		return mapTarget(target, "dict/list/scalar", "Object", "axllm::Value", "axllm.Value", "serde_json::Value")
	case "AxError":
		return mapTarget(target, "AxValidationError / AxAIServiceError", "AxAIServiceError", "axllm::AxError", "axllm.AxError", "AxError")
	default:
		return apiReferenceQualifiedName(target, canonical)
	}
}

func mapTarget(target, python, java, cpp, goName, rust string) string {
	switch target {
	case "python":
		return python
	case "java":
		return java
	case "cpp":
		return cpp
	case "go":
		return goName
	case "rust":
		return rust
	default:
		return python
	}
}

func apiReferenceQualifiedName(target, name string) string {
	switch target {
	case "cpp":
		return "axllm::" + name
	case "go":
		return "axllm." + name
	default:
		return name
	}
}

func apiReferenceForm(target, canonical, publicName string) string {
	switch canonical {
	case "typesafe":
		return publicName + "(options)"
	case "AxMCPWebSocketTransport":
		return mapTarget(target, "AxMCPWebSocketTransport(url, web_socket_factory=None)", "new AxMCPWebSocketTransport(url)", "axllm::AxMCPWebSocketTransport(url, socket_factory)", "axllm.NewAxMCPWebSocketTransport(url, options)", "AxMCPWebSocketTransport::new(url)")
	case "execute_fields":
		return publicName + "(name, program, fields)"
	case "execute_each":
		if target == "python" {
			return publicName + "(name, program, items, *, id_field=\"id\", fields=None, concurrency=10, options=None)"
		}
		if target == "go" || target == "java" {
			return publicName + "(name, program, items, idField, fields, concurrency)"
		}
		return publicName + "(name, program, items, id_field, fields, concurrency)"
	case "returns_node":
		return publicName + "(name)"
	case "AxFlowPolicy":
		return mapTarget(target, "ax_flow_policy(version, decide)", "Ax.flowPolicy(version, decide)", "axllm::ax_flow_policy(version, decide)", "axllm.NewFlowPolicy(version, decide)", "ax_flow_policy(version, decide)")
	case "get_last_run_report", "owned_client_factory", "owned_program_factory":
		return publicName + "()"
	case "s":
		return mapTarget(target, "s(signature: str)", "Ax.s(String signature)", "axllm::s(const std::string& signature)", "axllm.S(signature string)", "s(spec: &str)")
	case "f":
		return mapTarget(target, "f().input(...).output(...).build()", "Ax.f().input(...).output(...)", "FieldType / Field descriptors", "FieldType and Field descriptors", "f().input(...).output(...).build()")
	case "AxSignature":
		return mapTarget(target, "AxSignature", "AxSignature", "axllm::Value signature", "axllm.AxSignature", "AxSignature")
	case "add_child_agent":
		return apiReferencePublicName(target, canonical) + "(namespace, name, child)"
	case "agent_streaming_forward":
		return mapTarget(target, "AxAgent.streaming_forward(client, values, options=None)", "AxAgent.streamingForward(client, values, options)", "axllm::AxAgent::streaming_forward(client, values, options, handler)", "(*AxAgent).StreamingForward(ctx, client, values, options)", "AxAgent::streaming_forward(&mut client, input, options, on_delta)")
	case "run_control":
		return apiReferencePublicName(target, canonical) + "()"
	case "AxCachingFunction":
		return mapTarget(target, "caching_function(key, output=None)", "Map<String, Object> apply(String key, Map<String, Object> value)", "std::optional<Value>(const std::string& key, const Value* value)", "func(key string, value map[string]Value) (map[string]Value, error)", "Arc<dyn Fn(&str, Option<&Value>) -> AxResult<Option<Value>> + Send + Sync>")
	case "set_caching_function":
		return mapTarget(target, "set_caching_function(fn)", "AxGlobals.setCachingFunction(fn)", "axllm::set_caching_function(fn)", "axllm.SetCachingFunction(fn)", "set_caching_function(Some(fn))")
	case "ax":
		return mapTarget(target, "ax(signature, options=None)", "Ax.ax(signature)", "axllm::ax(signature, options)", "axllm.NewAx(signature, options)", "ax(spec: &str)")
	case "AxGen":
		return mapTarget(target, "AxGen(signature, options=None)", "new AxGen(signature)", "axllm::AxGen(signature, options)", "axllm.NewGen(signature, options)", "AxGen")
	case "ai":
		return mapTarget(target, "ai(provider='openai', **options)", "Ax.ai(provider, options)", "axllm::ai(provider, options)", "axllm.NewAI(provider, options)", "ai(provider, options)")
	case "get_supported_ai_models":
		return mapTarget(target, "get_supported_ai_models(model_type=None)", "Ax.getSupportedAIModels(type)", "axllm::get_supported_ai_models(options)", "axllm.GetSupportedAIModels(options)", "get_supported_ai_models() / get_supported_ai_models_with_options(options)")
	case "AxUsageContext":
		return mapTarget(target, "dict[str, object]", "Map<String, Object>", "axllm::AxUsageContext", "axllm.AxUsageContext", "AxUsageContext")
	case "AxCredentialRequest":
		return mapTarget(target, "dict[str, str]", "OpenAICompatibleClient.CredentialRequest", "axllm::AxCredentialRequest", "axllm.AxCredentialRequest", "AxCredentialRequest")
	case "AxCredentialProvider":
		return mapTarget(target, "Callable[[dict[str, str]], dict[str, str]]", "OpenAICompatibleClient.CredentialProvider", "axllm::AxCredentialProvider", "axllm.AxCredentialProvider", "dyn AxCredentialProvider")
	case "AxProviderStream":
		return mapTarget(target, "client.stream(request)", "client.openStream(request)", "client.stream_each(request, handler)", "client.StreamEvents(ctx, request, options)", "client.stream_iter(request)")
	case "AxCancellationToken":
		return mapTarget(target, "AxCancellationToken()", "new AxCancellationToken()", "axllm::AxCancellationToken", "context.WithCancelCause(ctx)", "AxCancellationToken::default()")
	case "AxAIServiceAbortedError":
		return mapTarget(target, "AxAIServiceAbortedError(reason)", "new AxAIServiceAbortedError(reason)", "axllm::AxAIServiceAbortedError(reason)", "axllm.AxAIServiceAbortedError", "AxError with error_type AxAIServiceAbortedError")
	case "AxUsageEvent":
		return mapTarget(target, "AxUsageEvent", "AxUsageEvent", "axllm::AxUsageEvent", "axllm.AxUsageEvent", "AxUsageEvent")
	case "AxBeforeExecutionEvent":
		return mapTarget(target, "AxBeforeExecutionEvent", "AxBeforeExecutionEvent", "axllm::AxBeforeExecutionEvent", "axllm.AxBeforeExecutionEvent", "AxBeforeExecutionEvent")
	case "AxBeforeExecution":
		return mapTarget(target, "AxBeforeExecution", "AxBeforeExecution", "axllm::AxBeforeExecution", "axllm.AxBeforeExecution", "AxBeforeExecution")
	case "AxExecutionDeniedError":
		return mapTarget(target, "AxExecutionDeniedError", "AxExecutionDeniedError", "axllm::AxExecutionDeniedError", "axllm.AxExecutionDeniedError", "AxError (error_type: AxExecutionDeniedError)")
	case "AxUsageObserver":
		return mapTarget(target, "AxUsageObserver", "AxUsageObserver", "axllm::AxUsageObserver", "axllm.AxUsageObserver", "AxUsageObserver")
	case "set_before_execution":
		return mapTarget(target, "set_before_execution(guard)", "AxGlobals.setBeforeExecution(guard)", "axllm::set_before_execution(guard)", "axllm.SetBeforeExecution(guard)", "set_before_execution(Some(guard))")
	case "set_usage_observer":
		return mapTarget(target, "set_usage_observer(observer)", "AxGlobals.setUsageObserver(observer)", "axllm::set_usage_observer(observer)", "axllm.SetUsageObserver(observer)", "set_usage_observer(observer)")
	case "AxRuntimeHooks":
		return mapTarget(target, "AxRuntimeHooks(rate_limiter=None, tracer=None, meter=None)", "new AxRuntimeHooks(rateLimiter, tracer, meter)", "axllm::AxRuntimeHooks", "axllm.AxRuntimeHooks", "AxRuntimeHooks")
	case "AxRateLimitInfo", "AxRateLimiter", "AxTracer", "AxMeter", "AxGlobals":
		return publicName
	case "set_rate_limiter":
		return mapTarget(target, "set_rate_limiter(limiter)", "AxGlobals.setRateLimiter(limiter)", "axllm::set_rate_limiter(limiter)", "axllm.SetRateLimiter(limiter)", "set_rate_limiter(limiter)")
	case "set_tracer":
		return mapTarget(target, "set_tracer(tracer)", "AxGlobals.setTracer(tracer)", "axllm::set_tracer(tracer)", "axllm.SetTracer(tracer)", "set_tracer(tracer)")
	case "set_meter":
		return mapTarget(target, "set_meter(meter)", "AxGlobals.setMeter(meter)", "axllm::set_meter(meter)", "axllm.SetMeter(meter)", "set_meter(meter)")
	case "OpenAICompatibleClient", "OpenAIResponsesClient", "GoogleGeminiClient", "AnthropicClient":
		return providerClientForm(target, canonical)
	case "AxBalancer":
		return mapTarget(target, "AxBalancer(services, options=None)", "new AxBalancer(services, options)", "axllm::AxBalancer(services, options)", "axllm.NewAxBalancer(services, options)", "AxBalancer")
	case "MultiServiceRouter":
		return mapTarget(target, "MultiServiceRouter(services)", "new AxMultiServiceRouter(services)", "axllm::MultiServiceRouter(services)", "axllm.MultiServiceRouter", "MultiServiceRouter")
	case "ProviderRouter":
		return mapTarget(target, "ProviderRouter(providers, routing=None, processing=None)", "new AxProviderRouter(providers, routing, processing)", "axllm::ProviderRouter(providers, routing, processing)", "axllm.ProviderRouter", "ProviderRouter")
	case "agent":
		return mapTarget(target, "agent(signature, config=None)", "Ax.agent(signature, options)", "axllm::agent(signature, options)", "axllm.NewAgent(signature, options)", "agent(spec: &str)")
	case "AxAgent":
		return mapTarget(target, "AxAgent(signature, config=None)", "new AxAgent(signature, options)", "axllm::AxAgent(signature, options)", "axllm.NewAgent(signature, options)", "AxAgent")
	case "flow":
		return mapTarget(target, "flow(options=None) / flow(mermaid, bindings=None)", "Ax.flow(options) / Ax.flow(mermaid, bindings)", "axllm::flow(options) / axllm::flow(mermaid, bindings)", "axllm.NewFlow(optionsOrMermaid, bindings...)", "flow(source) / flow_with_bindings(source, bindings)")
	case "AxFlow":
		return mapTarget(target, "AxFlow(options=None, bindings=None)", "new AxFlow(optionsOrMermaid, bindings)", "axllm::AxFlow(optionsOrMermaid, bindings)", "axllm.NewFlow(optionsOrMermaid, bindings...)", "AxFlow")
	case "fn":
		return mapTarget(target, "fn(name).description(...).arg(...).handler(...).build()", "Ax.fn(name).description(...).arg(...).handler(...).build()", "axllm::Tool(name, description, parameters, handler)", "axllm.Fn(name).Description(...).Arg(...).Handler(...)", "tool(name).description(...).arg(...).handler(...).build()")
	case "Tool":
		return mapTarget(target, "Tool(name, description, parameters, handler)", "Tool", "axllm::Tool", "axllm.Tool", "Tool")
	case "AxMCPClient":
		return mapTarget(target, "AxMCPClient(transport, options=None)", "new AxMCPClient(transport, options)", "axllm::AxMCPClient(transport, options)", "axllm.NewAxMCPClient(transport, options)", "AxMCPClient::new(transport, options)")
	case "AxMCPStreamableHTTPTransport":
		return mapTarget(target, "AxMCPStreamableHTTPTransport(endpoint, options=None)", "new AxMCPStreamableHTTPTransport(endpoint, options)", "axllm::AxMCPStreamableHTTPTransport(endpoint, options)", "axllm.NewAxMCPStreamableHTTPTransport(endpoint, options)", "AxMCPStreamableHTTPTransport")
	case "AxMCPStdioTransport":
		return mapTarget(target, "AxMCPStdioTransport(command, options=None)", "new AxMCPStdioTransport(command, options)", "axllm::AxMCPStdioTransport(command, options)", "axllm.NewAxMCPStdioTransport(command, options)", "AxMCPStdioTransport")
	case "ProcessCodeRuntime":
		return mapTarget(target, "ProcessCodeRuntime(command, env=None)", "new AxProcessCodeRuntime(command, env)", "axllm::RuntimeProtocolClient(transport)", "axllm.NewProcessCodeRuntime(command, env)", "ProcessCodeRuntime::new(command)")
	case "RuntimeCapabilities":
		return mapTarget(target, "RuntimeCapabilities(...).to_dict()", "new AxRuntimeCapabilities()", "axllm::RuntimeCapabilities", "axllm.RuntimeCapabilities", "RuntimeCapabilities")
	case "RuntimeEnvelope":
		return mapTarget(target, "RuntimeEnvelope.from_result(...)", "AxRuntimeEnvelope", "axllm::RuntimeEnvelope", "runtime envelope map", "RuntimeEnvelope")
	case "AxGEPA":
		return mapTarget(target, "AxGEPA(reflection, **options)", "new AxGEPA(reflection, options)", "axllm::AxGEPA(reflection, options)", "axllm.NewGEPA(reflection, options)", "AxGEPA::new().with_reflection_client(reflection)")
	case "AxBootstrapFewShot":
		return mapTarget(target, "AxBootstrapFewShot(**options)", "new AxBootstrapFewShot(options)", "axllm::AxBootstrapFewShot(options)", "axllm.NewBootstrapFewShot(options)", "AxBootstrapFewShot::new(options)")
	case "optimize":
		return mapTarget(target, "optimize(program, examples, options=None)", "Ax.optimize(program, examples, options)", "axllm::optimize(program, student, examples, options, teacher)", "axllm.Optimize(program, examples, options)", "optimize(program, examples, options)")
	case "optimize_with_client":
		return "optimize_with_client(&mut program, Rc<RefCell<Client>>, examples, options)"
	case "playbook":
		return mapTarget(target, "playbook(program, options=None)", "Ax.playbook(program, options)", "axllm::playbook(program, student, options)", "axllm.Playbook(program, options)", "playbook(program, student, teacher, options)")
	case "AxPlaybook":
		return mapTarget(target, "AxPlaybook / agent.playbook()", "AxPlaybook / agent.playbook(options)", "axllm::AxPlaybook / agent.playbook(...)", "axllm.AxPlaybook / agent.GetPlaybook()", "AxPlaybook / agent.playbook(...)")
	case "OptimizerEngine":
		return mapTarget(target, "OptimizerEngine.optimize(request, evaluator)", "OptimizerEngine.optimize(request, evaluator)", "axllm::OptimizerEngine::optimize(request, evaluator)", "OptimizerEngine.Optimize(request, evaluator)", "OptimizerEngine::optimize(request, evaluator)")
	case "OptimizerEvaluator":
		return mapTarget(target, "OptimizerEvaluator.evaluate(request)", "OptimizerEvaluator.evaluate(request)", "axllm::OptimizerEvaluator::evaluate(request)", "OptimizerEvaluator.Evaluate(request)", "OptimizerEvaluator::evaluate(request)")
	case "AxError":
		return publicName + " with target-native error handling"
	case "Value":
		return publicName
	default:
		return publicName
	}
}

func providerClientForm(target, canonical string) string {
	switch target {
	case "python":
		return canonical + "(options=None)"
	case "java":
		return "new " + canonical + "(options)"
	case "cpp":
		return "axllm::" + canonical + "(options, transport)"
	case "go":
		return "axllm.New" + canonical + "(options)"
	case "rust":
		return canonical + " / ai(provider, options)"
	default:
		return canonical
	}
}

func apiReferenceReturns(target, canonical, fallback string) string {
	if target == "rust" {
		switch canonical {
		case "s":
			return "AxResult<AxSignature>"
		case "ax":
			return "AxResult<AxGen>"
		case "ai":
			return "AxResult<OpenAICompatibleClient>"
		case "get_supported_ai_models":
			return "AxResult<Vec<serde_json::Value>>"
		case "agent":
			return "AxResult<AxAgent>"
		case "fn":
			return "ToolBuilder"
		case "optimize":
			return "AxResult<OptimizedArtifact>"
		}
	}
	if target == "go" {
		switch canonical {
		case "ai":
			return "AIClient"
		case "agent":
			return "*AxAgent"
		case "flow":
			return "*AxFlow"
		case "fn":
			return "Tool"
		case "optimize":
			return "Value"
		case "playbook":
			return "*AxPlaybook"
		}
	}
	return fallback
}

func apiReferenceExample(target, canonical string) string {
	switch canonical {
	case "s":
		return mapTarget(target,
			`sig = s("question:string -> answer:string")`,
			`AxSignature sig = Ax.s("question:string -> answer:string");`,
			`auto sig = axllm::s("question:string -> answer:string");`,
			`sig := axllm.S("question:string -> answer:string")`,
			`let sig = s("question:string -> answer:string")?;`,
		)
	case "run_control":
		return mapTarget(target, "control = run_control()", "var control = Ax.runControl();", "auto control = axllm::run_control();", "control := axllm.RunControl()", "let control = run_control();")
	case "AxCachingFunction":
		return mapTarget(target,
			`qa = ax("question:string -> answer:string", {"caching_function": cache})`,
			`AxGen qa = new AxGen(Ax.s("question:string -> answer:string"), Map.of("cachingFunction", cache));`,
			`auto qa = axllm::ax("question:string -> answer:string"); qa.set_caching_function(cache);`,
			`qa := axllm.NewAx("question:string -> answer:string", map[string]axllm.Value{"cachingFunction": cache})`,
			`let qa = ax("question:string -> answer:string")?.with_caching_function(cache);`,
		)
	case "set_caching_function":
		return mapTarget(target, `set_caching_function(cache)`, `AxGlobals.setCachingFunction(cache);`, `axllm::set_caching_function(cache);`, `axllm.SetCachingFunction(cache)`, `set_caching_function(Some(cache));`)
	case "ax":
		return mapTarget(target,
			`qa = ax("question:string -> answer:string")`,
			`AxGen qa = Ax.ax("question:string -> answer:string");`,
			`auto qa = axllm::ax("question:string -> answer:string");`,
			`qa := axllm.NewAx("question:string -> answer:string", nil)`,
			`let qa = ax("question:string -> answer:string")?;`,
		)
	case "ai":
		return mapTarget(target,
			`client = ai("openai", api_key=os.environ["OPENAI_API_KEY"])`,
			`AxAIService client = Ax.ai("openai", Map.of("apiKey", System.getenv("OPENAI_API_KEY")));`,
			`auto client = axllm::ai("openai", axllm::object({{"apiKey", std::getenv("OPENAI_API_KEY")}}));`,
			`client := axllm.NewAI("openai", map[string]axllm.Value{"apiKey": os.Getenv("OPENAI_API_KEY")})`,
			`let client = ai("openai", json!({"apiKey": std::env::var("OPENAI_API_KEY")?}))?;`,
		)
	case "get_supported_ai_models":
		return mapTarget(target,
			`catalog = get_supported_ai_models()`,
			`List<Object> catalog = Ax.getSupportedAIModels();`,
			`auto catalog = axllm::get_supported_ai_models();`,
			`catalog := axllm.GetSupportedAIModels(map[string]axllm.Value{})`,
			`let catalog = get_supported_ai_models()?;`,
		)
	case "AxProviderStream":
		return mapTarget(target,
			`for event in client.stream(request): handle(event)`,
			`try (AxChatStream stream = client.openStream(request)) { for (var event : stream) handle(event); }`,
			`client.stream_each(request, [&](const auto& event) { handle(event); return true; });`,
			`stream, err := client.StreamEvents(ctx, request, nil)`,
			`for event in client.stream_iter(request)? { handle(event?); }`,
		)
	case "set_usage_observer":
		return mapTarget(target,
			`set_usage_observer(events.append)`,
			`AxGlobals.setUsageObserver(events::add);`,
			`axllm::set_usage_observer([&](auto event) { events.push_back(event); });`,
			`axllm.SetUsageObserver(func(event axllm.AxUsageEvent) { events = append(events, event) })`,
			`set_usage_observer(Some(Arc::new(move |event| events.lock().unwrap().push(event))));`,
		)
	case "AxRuntimeHooks":
		return mapTarget(target,
			`hooks = AxRuntimeHooks(rate_limiter=limiter, tracer=tracer, meter=meter)`,
			`AxRuntimeHooks hooks = new AxRuntimeHooks(limiter, tracer, meter);`,
			`axllm::AxRuntimeHooks hooks{limiter, tracer, meter};`,
			`hooks := axllm.AxRuntimeHooks{RateLimiter: limiter, Tracer: tracer, Meter: meter}`,
			`let hooks = AxRuntimeHooks::new().rate_limiter(limiter).tracer(tracer).meter(meter);`,
		)
	case "set_rate_limiter":
		return mapTarget(target, `set_rate_limiter(limiter)`, `AxGlobals.setRateLimiter(limiter);`, `axllm::set_rate_limiter(limiter);`, `axllm.SetRateLimiter(limiter)`, `set_rate_limiter(Some(limiter));`)
	case "set_tracer":
		return mapTarget(target, `set_tracer(tracer)`, `AxGlobals.setTracer(tracer);`, `axllm::set_tracer(tracer);`, `axllm.SetTracer(tracer)`, `set_tracer(Some(tracer));`)
	case "set_meter":
		return mapTarget(target, `set_meter(meter)`, `AxGlobals.setMeter(meter);`, `axllm::set_meter(meter);`, `axllm.SetMeter(meter)`, `set_meter(Some(meter));`)
	case "agent":
		return mapTarget(target,
			`helper = agent("query:string -> answer:string")`,
			`AxAgent helper = Ax.agent("query:string -> answer:string", Map.of());`,
			`auto helper = axllm::agent("query:string -> answer:string");`,
			`helper := axllm.NewAgent("query:string -> answer:string", nil)`,
			`let helper = agent("query:string -> answer:string")?;`,
		)
	case "execute_fields":
		return mapTarget(target,
			`wf.execute_fields("draft", draft, {"ticket": "issue"})`,
			`wf.executeFields("draft", draft, Map.of("ticket", "issue"));`,
			`wf.execute_fields("draft", draft, axllm::object({{"ticket", "issue"}}));`,
			`wf.ExecuteFields("draft", draft, axllm.Object("ticket", "issue"))`,
			`let wf = wf.execute_fields("draft", draft, &json!({"ticket":"issue"}))?;`,
		)
	case "execute_each":
		return mapTarget(target,
			`wf.execute_each("check", check, "docs", id_field="id", fields={"text": "body"}, concurrency=2)`,
			`wf.executeEach("check", check, "docs", "id", Map.of("text", "body"), 2);`,
			`wf.execute_each("check", check, "docs", "id", axllm::object({{"text", "body"}}), 2);`,
			`wf.ExecuteEach("check", check, "docs", "id", axllm.Object("text", "body"), 2)`,
			`let wf = wf.execute_each("check", check, "docs", "id", &json!({"text":"body"}), 2)?;`,
		)
	case "returns_node":
		return mapTarget(target, `wf.returns_node("draft")`, `wf.returnsNode("draft");`, `wf.returns_node("draft");`, `wf.ReturnsNode("draft")`, `let wf = wf.returns_node("draft")?;`)
	case "get_last_run_report":
		return mapTarget(target, "report = wf.get_last_run_report()", "var report = wf.getLastRunReport();", "auto report = wf.get_last_run_report();", "report := wf.GetLastRunReport()", "let report = wf.get_last_run_report();")
	case "AxFlowPolicy":
		return mapTarget(target, `policy = ax_flow_policy("v2", decide)`, `var policy = Ax.flowPolicy("v2", decide);`, `auto policy = axllm::ax_flow_policy("v2", decide);`, `policy := axllm.NewFlowPolicy("v2", decide)`, `let policy = ax_flow_policy("v2", decide);`)
	case "flow":
		return mapTarget(target,
			`wf = flow().execute("qa", ax("question:string -> answer:string"))`,
			`AxFlow wf = Ax.flow(Map.of());`,
			`auto wf = axllm::flow();`,
			`wf := axllm.NewFlow(nil)`,
			`let wf = flow("workflow");`,
		)
	case "fn":
		return mapTarget(target,
			`search = fn("search").description("Search docs").arg("query", f.string()).build()`,
			`Tool search = Ax.fn("search").description("Search docs").build();`,
			`axllm::Tool search("search", "Search docs", axllm::object({}), handler);`,
			`search := axllm.Fn("search").Description("Search docs")`,
			`let search = tool("search").description("Search docs").build();`,
		)
	case "AxMCPClient":
		return mapTarget(target,
			`client = AxMCPClient(transport)`,
			`AxMCPClient client = new AxMCPClient(transport);`,
			`axllm::AxMCPClient client(transport);`,
			`client := axllm.NewAxMCPClient(transport, nil)`,
			`let client = AxMCPClient::new(transport, json!({}));`,
		)
	case "ProcessCodeRuntime":
		return mapTarget(target,
			`runtime = ProcessCodeRuntime(["node", "runtime-server.mjs"])`,
			`AxCodeRuntime runtime = new AxProcessCodeRuntime(List.of("node", "runtime-server.mjs"), Map.of());`,
			`auto runtime = axllm::RuntimeProtocolClient(transport);`,
			`runtime := axllm.NewProcessCodeRuntime([]string{"node", "runtime-server.mjs"}, nil)`,
			`let runtime = ProcessCodeRuntime::new(vec!["node".into(), "runtime-server.mjs".into()]);`,
		)
	case "AxGEPA":
		return mapTarget(target,
			`engine = AxGEPA(reflection_client)`,
			`AxGEPA engine = new AxGEPA(reflectionClient, Map.of());`,
			`axllm::AxGEPA engine(reflection_client);`,
			`engine := axllm.NewGEPA(reflectionClient, nil)`,
			`let engine = AxGEPA::new(reflection_client, json!({}));`,
		)
	case "AxBootstrapFewShot":
		return mapTarget(target,
			`bootstrap = AxBootstrapFewShot(qualityThreshold=0.7)`,
			`AxBootstrapFewShot bootstrap = new AxBootstrapFewShot(Map.of("qualityThreshold", 0.7));`,
			`axllm::AxBootstrapFewShot bootstrap(axllm::object({{"qualityThreshold", 0.7}}));`,
			`bootstrap := axllm.NewBootstrapFewShot(map[string]axllm.Value{"qualityThreshold": 0.7})`,
			`let bootstrap = AxBootstrapFewShot::new(json!({"qualityThreshold": 0.7}));`,
		)
	case "optimize":
		return mapTarget(target,
			`artifact = optimize(qa, train, {"studentAI": client, "teacherAI": reflection})`,
			`Map<String, Object> artifact = Ax.optimize(qa, train, Map.of("studentAI", client, "teacherAI", reflection));`,
			`auto artifact = axllm::optimize(qa, client, train, axllm::object({}), &reflection);`,
			`artifact, err := axllm.Optimize(qa, train, map[string]axllm.Value{"studentAI": client})`,
			`let artifact = optimize(&mut qa, train, json!({"maxMetricCalls": 100}))?;`,
		)
	case "optimize_with_client":
		return `let artifact = optimize_with_client(&mut qa, student.clone(), train, json!({"maxMetricCalls": 100}))?;`
	case "playbook":
		return mapTarget(target,
			`pb = playbook(program, {"studentAI": client})`,
			`AxPlaybook pb = Ax.playbook(program, Map.of("studentAI", client));`,
			`auto pb = axllm::playbook(program, client);`,
			`pb := axllm.Playbook(program, map[string]axllm.Value{"studentAI": client})`,
			`let pb = playbook(program, student, None::<Rc<RefCell<OpenAICompatibleClient>>>, json!({}));`,
		)
	default:
		return ""
	}
}

func runtimeProfilesForTarget(target string) []RuntimeProfileManifestEntry {
	switch target {
	case "python":
		return []RuntimeProfileManifestEntry{
			{
				ID:                  "javascript-quickjs",
				ActorLanguage:       "javascript",
				SupportMode:         "process-adapter",
				DependencyMode:      "optional-env",
				EnvironmentGates:    []string{"AXIR_QUICKJS4J_CP", "AXIR_QUICKJS4J_CP_FILE", "AXIR_QUICKJS4J_RESOLVE"},
				VerificationCommand: "tools/axir verify --targets python --runtime-profiles javascript-quickjs",
			},
			{
				ID:                  "python-pyodide",
				ActorLanguage:       "python",
				SupportMode:         "process-adapter",
				DependencyMode:      "optional-env",
				EnvironmentGates:    []string{"AXIR_PYODIDE_RUNTIME_SERVER", "AXIR_PYODIDE_RESOLVE"},
				VerificationCommand: "tools/axir verify --targets python --runtime-profiles python-pyodide",
			},
		}
	case "java":
		return []RuntimeProfileManifestEntry{
			{
				ID:                  "javascript-quickjs",
				ActorLanguage:       "javascript",
				SupportMode:         "embedded",
				DependencyMode:      "optional-classpath",
				EnvironmentGates:    []string{"AXIR_QUICKJS4J_CP", "AXIR_QUICKJS4J_CP_FILE", "AXIR_QUICKJS4J_RESOLVE"},
				VerificationCommand: "tools/axir verify --targets java --runtime-profiles javascript-quickjs",
			},
			{
				ID:                  "python-pyodide",
				ActorLanguage:       "python",
				SupportMode:         "process-adapter",
				DependencyMode:      "optional-env",
				EnvironmentGates:    []string{"AXIR_PYODIDE_RUNTIME_SERVER", "AXIR_PYODIDE_RESOLVE"},
				VerificationCommand: "tools/axir verify --targets java --runtime-profiles python-pyodide",
			},
		}
	case "cpp":
		return []RuntimeProfileManifestEntry{
			{
				ID:                  "javascript-quickjs",
				ActorLanguage:       "javascript",
				SupportMode:         "embedded",
				DependencyMode:      "optional-build",
				FeatureGate:         "AX_BUILD_QUICKJS_PROFILE",
				EnvironmentGates:    []string{"AXIR_QUICKJS_CFLAGS", "AXIR_QUICKJS_LDFLAGS"},
				VerificationCommand: "tools/axir verify --targets cpp --runtime-profiles javascript-quickjs",
			},
			{
				ID:                  "python-pyodide",
				ActorLanguage:       "python",
				SupportMode:         "process-adapter",
				DependencyMode:      "optional-env",
				EnvironmentGates:    []string{"AXIR_PYODIDE_RUNTIME_SERVER", "AXIR_PYODIDE_RESOLVE"},
				VerificationCommand: "tools/axir verify --targets cpp --runtime-profiles python-pyodide",
			},
		}
	case "go":
		return []RuntimeProfileManifestEntry{{
			ID:                  "javascript-goja",
			ActorLanguage:       "javascript",
			SupportMode:         "embedded",
			DependencyMode:      "optional-import",
			VerificationCommand: "tools/axir verify --targets go --runtime-profiles javascript-goja",
		}}
	case "rust":
		return []RuntimeProfileManifestEntry{{
			ID:                  "javascript-quickjs",
			ActorLanguage:       "javascript",
			SupportMode:         "embedded",
			DependencyMode:      "optional-feature",
			FeatureGate:         "runtime-quickjs",
			VerificationCommand: "tools/axir verify --targets rust --runtime-profiles javascript-quickjs",
		}}
	default:
		return nil
	}
}

func targetCoreOwnedFeatureGroups(target string, groups []string) []string {
	profileGroups := map[string]bool{
		"axagent-runtime-profile-javascript-quickjs":   true,
		"axagent-runtime-quickjs-session-state":        true,
		"axagent-runtime-quickjs-host-calls":           true,
		"axagent-runtime-quickjs-native-host-calls":    true,
		"axagent-runtime-quickjs-callback-errors":      true,
		"axagent-runtime-quickjs-limits":               true,
		"axagent-runtime-quickjs-diagnostics":          true,
		"axagent-runtime-profile-python-pyodide":       true,
		"axagent-runtime-pyodide-session-state":        true,
		"axagent-runtime-pyodide-host-calls":           true,
		"axagent-runtime-pyodide-diagnostics":          true,
		"axagent-runtime-profile-parity":               true,
		"axagent-runtime-axjs-reference":               true,
		"axagent-runtime-profile-state-parity":         true,
		"axagent-runtime-profile-diagnostics":          true,
		"axagent-runtime-profile-agent-forward":        true,
		"axagent-runtime-profile-actor-loop":           true,
		"axagent-runtime-profile-productization-alpha": true,
		"axagent-runtime-profile-policy":               true,
		"axagent-runtime-profile-package-policy":       true,
		"axagent-runtime-profile-javascript-goja":      true,
		"axagent-runtime-goja-session-state":           true,
		"axagent-runtime-goja-host-calls":              true,
		"axagent-runtime-goja-policy":                  true,
		"axagent-runtime-goja-diagnostics":             true,
	}
	out := make([]string, 0, len(groups))
	seen := map[string]bool{}
	add := func(group string) {
		if seen[group] {
			return
		}
		seen[group] = true
		out = append(out, group)
	}
	for _, group := range groups {
		if profileGroups[group] {
			continue
		}
		add(group)
	}
	if len(runtimeProfilesForTarget(target)) == 0 {
		return out
	}
	for _, group := range []string{
		"axagent-runtime-profile-parity",
		"axagent-runtime-axjs-reference",
		"axagent-runtime-profile-state-parity",
		"axagent-runtime-profile-diagnostics",
		"axagent-runtime-profile-agent-forward",
		"axagent-runtime-profile-actor-loop",
		"axagent-runtime-profile-productization-alpha",
		"axagent-runtime-profile-policy",
		"axagent-runtime-profile-package-policy",
	} {
		add(group)
	}
	if runtimeProfileClaimed(target, "javascript-quickjs") {
		for _, group := range []string{
			"axagent-runtime-profile-javascript-quickjs",
			"axagent-runtime-quickjs-session-state",
			"axagent-runtime-quickjs-host-calls",
			"axagent-runtime-quickjs-native-host-calls",
			"axagent-runtime-quickjs-callback-errors",
			"axagent-runtime-quickjs-limits",
			"axagent-runtime-quickjs-diagnostics",
		} {
			add(group)
		}
	}
	if runtimeProfileClaimed(target, "python-pyodide") {
		for _, group := range []string{
			"axagent-runtime-profile-python-pyodide",
			"axagent-runtime-pyodide-session-state",
			"axagent-runtime-pyodide-host-calls",
			"axagent-runtime-pyodide-diagnostics",
		} {
			add(group)
		}
	}
	if runtimeProfileClaimed(target, "javascript-goja") {
		for _, group := range []string{
			"axagent-runtime-profile-javascript-goja",
			"axagent-runtime-goja-session-state",
			"axagent-runtime-goja-host-calls",
			"axagent-runtime-goja-policy",
			"axagent-runtime-goja-diagnostics",
		} {
			add(group)
		}
	}
	return out
}

func runtimeProfileClaimed(target, id string) bool {
	for _, profile := range runtimeProfilesForTarget(target) {
		if profile.ID == id {
			return true
		}
	}
	return false
}

func knownRuntimeProfileIDs() []string {
	return []string{"javascript-quickjs", "javascript-goja", "python-pyodide"}
}

func runtimeProfileCoverageCategory(target, id string) string {
	if !runtimeProfileClaimed(target, id) {
		return "explicitly-not-claimed"
	}
	for _, profile := range runtimeProfilesForTarget(target) {
		if profile.ID != id {
			continue
		}
		switch profile.SupportMode {
		case "embedded":
			return "semantic"
		default:
			return "transport-boundary"
		}
	}
	return "explicitly-not-claimed"
}

func BuildConformanceCoverageManifest(model AxRuntimeModel, target string) (ConformanceCoverageManifest, error) {
	manifest, err := BuildCapabilityManifest(model, target)
	if err != nil {
		return ConformanceCoverageManifest{}, err
	}
	suites := map[string][]ConformanceCoverageEntry{}
	add := func(suite, kind, operation, category string) {
		suites[suite] = append(suites[suite], ConformanceCoverageEntry{
			Suite:     suite,
			Kind:      kind,
			Operation: operation,
			Runner:    conformanceCoverageRunner(target, suite, kind, operation),
			Category:  category,
		})
	}
	for _, entry := range []struct {
		suite     string
		kind      string
		operation string
		category  string
	}{
		{"signature", "signature", "", "semantic"},
		{"signature", "signature_error", "", "validation-error"},
		{"schema", "json_schema", "", "semantic"},
		{"validation", "validate_output", "", "semantic"},
		{"validation", "validate_value", "", "semantic"},
		{"validation", "strip_internal", "", "semantic"},
		{"prompt", "prompt", "", "semantic"},
		{"prompt", "template", "", "semantic"},
		{"prompt", "template_error", "", "validation-error"},
		{"prompt", "template_validate", "", "semantic"},
		{"prompt", "number_format", "", "semantic"},
		{"axgen", "forward", "", "semantic"},
		{"axgen", "date_field_value", "", "semantic"},
		{"axgen", "date_input", "", "semantic"},
		{"axgen", "stream", "", "semantic"},
		{"axgen", "eval_novel_f1", "", "semantic"},
		{"axgen", "eval_f1", "", "semantic"},
		{"axai", "ai_chat", "", "transport-boundary"},
		{"axai", "ai_responses_validation", "", "semantic"},
		{"axai", "ai_typesafe_native", "", "transport-boundary"},
		{"axai", "ai_decisions_native", "", "transport-boundary"},
		{"axai", "ai_google_decisions_native", "", "transport-boundary"},
		{"axai", "ai_session_events", "", "semantic"},
		{"axai", "ai_session_state", "", "semantic"},
		{"axai", "ai_stream", "", "transport-boundary"},
		{"axai", "ai_embed", "", "transport-boundary"},
		{"axai", "ai_before_execution", "", "semantic"},
		{"axai", "ai_usage_observer", "", "semantic"},
		{"axai", "ai_runtime_hooks", "", "semantic"},
		{"axai", "ai_transcribe", "", "transport-boundary"},
		{"axai", "ai_speak", "", "transport-boundary"},
		{"axai", "ai_realtime", "", "semantic"},
		{"axai", "ai_provider_descriptor", "", "semantic"},
		{"axai", "ai_provider_registry", "", "semantic"},
		{"axai", "ai_model_catalog_audit", "", "semantic"},
		{"axai", "ai_model_catalog_runtime", "", "semantic"},
		{"axai", "ai_multiservice_router", "", "transport-boundary"},
		{"axai", "ai_provider_router", "", "transport-boundary"},
		{"axai", "ai_balancer", "", "transport-boundary"},
		{"axai", "ai_error", "", "validation-error"},
		{"axai", "ai_unsupported", "", "validation-error"},
		{"axagent", "agent_forward", "", "semantic"},
		{"axagent", "agent_streaming_forward", "", "semantic"},
		{"axagent", "agent_runtime_adapter", "", "semantic"},
		{"axagent", "agent_runtime_policy", "", "semantic"},
		{"axagent", "agent_runtime_protocol", "", "transport-boundary"},
		{"axagent", "agent_runtime_session", "", "semantic"},
		{"axflow", "flow", "", "semantic"},
		{"axflow", "flow", "plan", "semantic"},
		{"axflow", "flow", "cache_key", "semantic"},
		{"axflow", "flow", "streaming", "semantic"},
		{"axflow", "flow_mermaid", "", "semantic"},
		{"axflow", "flow_mermaid", "builder_render", "semantic"},
		{"axflow", "flow_mermaid", "error", "validation-error"},
		{"axprogram", "program_contract", "", "semantic"},
		{"axoptimize", "optimize", "components", "semantic"},
		{"axoptimize", "optimize", "filter", "semantic"},
		{"axoptimize", "optimize", "apply", "semantic"},
		{"axoptimize", "optimize", "artifact", "semantic"},
		{"axoptimize", "optimize", "dataset", "semantic"},
		{"axoptimize", "optimize", "score", "semantic"},
		{"axoptimize", "optimize", "judge_payload", "semantic"},
		{"axoptimize", "optimize", "evidence", "semantic"},
		{"axoptimize", "optimize", "evaluate", "semantic"},
		{"axoptimize", "optimize", "engine", "semantic"},
		{"axoptimize", "optimize", "gepa", "semantic"},
		{"axoptimize", "optimize", "bootstrap", "semantic"},
		{"axoptimize", "optimize", "helper", "semantic"},
		{"axoptimize", "optimize", "eval", "semantic"},
		{"axmcp", "mcp", "initialize", "transport-boundary"},
		{"axmcp", "mcp", "protocol_negotiation", "semantic"},
		{"axmcp", "mcp", "discover", "semantic"},
		{"axmcp", "mcp", "client_discovery", "transport-boundary"},
		{"axmcp", "mcp", "modern_headers", "semantic"},
		{"axmcp", "mcp", "era_classification", "semantic"},
		{"axmcp", "mcp", "mutual_version", "semantic"},
		{"axmcp", "mcp", "request_meta", "semantic"},
		{"axmcp", "mcp", "extension_negotiation", "semantic"},
		{"axmcp", "mcp", "param_headers", "semantic"},
		{"axmcp", "mcp", "header_value", "semantic"},
		{"axmcp", "mcp", "cache_fold", "semantic"},
		{"axmcp", "mcp", "read_cache", "transport-boundary"},
		{"axmcp", "mcp", "tasks_v2_modern", "transport-boundary"},
		{"axmcp", "mcp", "tasks_v2_input_required", "transport-boundary"},
		{"axmcp", "mcp", "tasks_v2_violations", "semantic"},
		{"axmcp", "mcp", "server_requests_legacy", "transport-boundary"},
		{"axmcp", "mcp", "mrtr_roots", "transport-boundary"},
		{"axmcp", "mcp", "mrtr_elicitation", "transport-boundary"},
		{"axmcp", "mcp", "tool_authorization", "transport-boundary"},
		{"axmcp", "mcp", "tool_task_handling", "transport-boundary"},
		{"axmcp", "mcp", "mrtr_violations", "semantic"},
		{"axmcp", "mcp", "subscriptions_listen", "transport-boundary"},
		{"axmcp", "mcp", "task_listen_restart", "transport-boundary"},
		{"axmcp", "mcp", "ping", "transport-boundary"},
		{"axmcp", "mcp", "tools", "semantic"},
		{"axmcp", "mcp", "prompts_resources", "semantic"},
		{"axmcp", "mcp", "roots_notifications", "semantic"},
		{"axmcp", "mcp", "cancellation", "transport-boundary"},
		{"axmcp", "mcp", "http_session_headers", "transport-boundary"},
		{"axmcp", "mcp", "modern_transport_headers", "transport-boundary"},
		{"axmcp", "mcp", "stdio_framing", "transport-boundary"},
		{"axmcp", "mcp", "oauth", "transport-boundary"},
		{"axmcp", "mcp", "oauth_issuer", "semantic"},
		{"axmcp", "mcp", "ssrf", "validation-error"},
		{"axevent", "event", "routing", "semantic"},
		{"axevent", "event", "identity_validation", "validation-error"},
		{"axevent", "event", "retry", "semantic"},
		{"axevent", "event", "continuation", "semantic"},
		{"axevent", "event", "mcp_normalization", "semantic"},
		{"axevent", "event", "mapping", "semantic"},
		{"axevent", "event", "lifecycle", "semantic"},
	} {
		add(entry.suite, entry.kind, entry.operation, entry.category)
	}
	for index := range suites["axagent"] {
		if suites["axagent"][index].Kind == "agent_forward" {
			suites["axagent"][index].ContractIDs = axAgentSemanticParityContractIDs()
		}
	}
	for _, profileID := range knownRuntimeProfileIDs() {
		add("axagent", "agent_runtime_profile", profileID, runtimeProfileCoverageCategory(target, profileID))
	}
	return ConformanceCoverageManifest{
		AxIRVersion: manifest.AxIRVersion,
		Target:      target,
		PackageName: manifest.PackageName,
		Suites:      suites,
	}, nil
}

func conformanceCoverageRunner(target, suite, kind, operation string) string {
	base := suite
	if operation != "" {
		base += "." + operation
	}
	switch target {
	case "python":
		return "python:" + base
	case "java":
		return "java:" + base
	case "cpp":
		return "cpp:" + base
	case "go":
		return "go:" + base
	case "rust":
		return "rust:" + base
	default:
		return target + ":" + kind
	}
}

func ValidateConformanceCoverage(manifest CapabilityManifest, coverage ConformanceCoverageManifest) error {
	if coverage.Target != manifest.Target {
		return fmt.Errorf("conformance coverage target %q does not match capability manifest target %q", coverage.Target, manifest.Target)
	}
	if coverage.PackageName != manifest.PackageName {
		return fmt.Errorf("conformance coverage package %q does not match capability manifest package %q", coverage.PackageName, manifest.PackageName)
	}
	if coverage.AxIRVersion != manifest.AxIRVersion {
		return fmt.Errorf("conformance coverage axir_version %q does not match capability manifest axir_version %q", coverage.AxIRVersion, manifest.AxIRVersion)
	}
	allowedCategories := map[string]bool{
		"semantic":               true,
		"validation-error":       true,
		"transport-boundary":     true,
		"explicitly-not-claimed": true,
	}
	for suite, entries := range coverage.Suites {
		for _, entry := range entries {
			if entry.Suite != suite {
				return fmt.Errorf("conformance coverage entry kind %q records suite %q under suite %q", entry.Kind, entry.Suite, suite)
			}
			if strings.TrimSpace(entry.Kind) == "" {
				return fmt.Errorf("conformance coverage suite %q has an entry with empty kind", suite)
			}
			if strings.TrimSpace(entry.Runner) == "" {
				return fmt.Errorf("conformance coverage suite %q kind %q has empty runner", suite, entry.Kind)
			}
			if entry.Category == "presence-only" {
				return fmt.Errorf("conformance coverage suite %q kind %q is presence-only; claimed suites require semantic validation", suite, entry.Kind)
			}
			if !allowedCategories[entry.Category] {
				return fmt.Errorf("conformance coverage suite %q kind %q has unsupported category %q", suite, entry.Kind, entry.Category)
			}
		}
	}
	for _, suite := range manifest.SupportedSuites {
		entries := coverage.Suites[suite]
		if len(entries) == 0 {
			return fmt.Errorf("conformance coverage missing claimed suite %q", suite)
		}
		hasClaimedRunner := false
		for _, entry := range entries {
			if entry.Category != "explicitly-not-claimed" {
				hasClaimedRunner = true
				break
			}
		}
		if !hasClaimedRunner {
			return fmt.Errorf("conformance coverage suite %q is claimed but only explicitly-not-claimed entries exist", suite)
		}
	}
	profileCoverage := map[string]string{}
	for _, entry := range coverage.Suites["axagent"] {
		if entry.Kind == "agent_runtime_profile" && strings.TrimSpace(entry.Operation) != "" {
			profileCoverage[entry.Operation] = entry.Category
		}
	}
	for _, profile := range manifest.RuntimeProfiles {
		category, ok := profileCoverage[profile.ID]
		if !ok {
			return fmt.Errorf("conformance coverage missing runtime profile %q", profile.ID)
		}
		if category == "explicitly-not-claimed" {
			return fmt.Errorf("conformance coverage marks manifest runtime profile %q as explicitly-not-claimed", profile.ID)
		}
	}
	return nil
}

func publicSymbolsForTarget(model AxRuntimeModel, target string) []string {
	symbols := append([]string(nil), model.PublicSymbols...)
	if target != "rust" {
		return symbols
	}
	seen := map[string]bool{}
	out := make([]string, 0, len(symbols)+4)
	for _, symbol := range symbols {
		if symbol == "fn" {
			symbol = "tool"
		}
		if seen[symbol] {
			continue
		}
		seen[symbol] = true
		out = append(out, symbol)
	}
	for _, symbol := range []string{"AxError", "AxResult", "ScriptedTransport"} {
		if !seen[symbol] {
			out = append(out, symbol)
		}
	}
	for _, symbol := range []string{"QuickJsCodeRuntime", "QuickJsCodeSession", "HostCallable"} {
		if !seen[symbol] {
			out = append(out, symbol)
		}
	}
	return out
}

func CapabilityManifestJSON(model AxRuntimeModel, target string) (string, error) {
	manifest, err := BuildCapabilityManifest(model, target)
	if err != nil {
		return "", err
	}
	data, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return "", err
	}
	return string(data) + "\n", nil
}

func APIReferenceManifestJSON(model AxRuntimeModel, target string) (string, error) {
	manifest, err := BuildAPIReferenceManifest(model, target)
	if err != nil {
		return "", err
	}
	data, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return "", err
	}
	return string(data) + "\n", nil
}

func packageAPIReferenceMarkdown(model AxRuntimeModel, target string) string {
	manifest, err := BuildAPIReferenceManifest(model, target)
	if err != nil {
		panic(err)
	}
	title := mapTarget(target, "Ax for Python", "Ax for Java", "Ax for C++", "Ax for Go", "Ax for Rust")
	fence := mapTarget(target, "python", "java", "cpp", "go", "rust")
	var lines []string
	lines = append(lines,
		"# "+title+" API Reference",
		"",
		"This generated API reference is emitted by AxIR from compiler-owned metadata. Do not edit it by hand; change the AxIR generator and regenerate packages instead.",
		"",
		"## Package",
		"",
		fmt.Sprintf("- Target: `%s`", manifest.Target),
		fmt.Sprintf("- Package: `%s`", manifest.PackageName),
		fmt.Sprintf("- AxIR contract: `%s`", manifest.AxIRVersion),
	)
	for _, section := range manifest.Sections {
		lines = append(lines, "", "## "+section.Title, "", section.Summary, "")
		for _, symbol := range section.Symbols {
			lines = append(lines,
				"### `"+symbol.PublicName+"`",
				"",
				symbol.Description,
				"",
				fmt.Sprintf("- Canonical Ax concept: `%s`", symbol.CanonicalName),
				fmt.Sprintf("- Kind: `%s`", symbol.Kind),
				fmt.Sprintf("- Form: `%s`", symbol.Form),
				fmt.Sprintf("- Returns: `%s`", symbol.Returns),
			)
			if len(symbol.ImportantOptions) > 0 {
				lines = append(lines, "- Important options: "+strings.Join(symbol.ImportantOptions, ", "))
			}
			if symbol.Example != "" {
				lines = append(lines, "", "```"+fence, symbol.Example, "```")
			}
			lines = append(lines, "")
		}
	}
	return strings.TrimRight(strings.Join(lines, "\n"), "\n") + "\n"
}

func ConformanceCoverageManifestJSON(model AxRuntimeModel, target string) (string, error) {
	coverage, err := BuildConformanceCoverageManifest(model, target)
	if err != nil {
		return "", err
	}
	data, err := json.MarshalIndent(coverage, "", "  ")
	if err != nil {
		return "", err
	}
	return string(data) + "\n", nil
}

func mustCapabilityManifest(model AxRuntimeModel, target string) string {
	text, err := CapabilityManifestJSON(model, target)
	if err != nil {
		panic(err)
	}
	return text
}

func mustAPIReferenceManifest(model AxRuntimeModel, target string) string {
	text, err := APIReferenceManifestJSON(model, target)
	if err != nil {
		panic(err)
	}
	return text
}

func mustConformanceCoverageManifest(model AxRuntimeModel, target string) string {
	text, err := ConformanceCoverageManifestJSON(model, target)
	if err != nil {
		panic(err)
	}
	return text
}

func packageNameForTarget(target string) string {
	switch target {
	case "python":
		return "axllm"
	case "java":
		return "dev.axllm:ax"
	case "cpp":
		return "axllm"
	case "go":
		return "github.com/ax-llm/ax/packages/go"
	case "rust":
		return "axllm"
	default:
		return target
	}
}

type packageReadmeConfig struct {
	Title            string
	Language         string
	Intro            string
	Install          string
	QuickStart       string
	PackageFacts     string
	NoKeyExamples    string
	ProviderExamples string
	RuntimeProfiles  string
}

func packageREADME(model AxRuntimeModel, target string) string {
	manifest, err := BuildCapabilityManifest(model, target)
	if err != nil {
		panic(err)
	}
	network := "available"
	if target == "cpp" {
		network = "available through the built-in libcurl HttpTransport when the CMake package finds CURL; custom Transport remains supported"
	} else if !manifest.RealNetworkSupport {
		network = "not implemented; use the scripted transport/Transport boundary"
	}
	cfg := packageReadmeConfigForTarget(target, network)
	return readmeLines(
		"# "+cfg.Title,
		"",
		cfg.Intro,
		"",
		"## Quick Start",
		"",
		cfg.Install,
		"",
		cfg.QuickStart,
		"",
		"## What You Can Build",
		"",
		"- Signatures and schemas: describe inputs and outputs once, then reuse that shape for validation, prompts, tools, and typed results.",
		"- AxGen: run structured generation with retries, tool calls, field processors, assertions, traces, usage, and provider-backed output parsing.",
		"- AxAI: select named deployment profiles independently from model IDs, resolve model-aware structured-output modes, and attach renewable request credentials through one provider boundary.",
		"- Audio and realtime: `.chat()` accepts `input_audio` content parts, `transcribe()`/`speak()` do batch speech-to-text and text-to-speech, and realtime-capable models stream audio over a WebSocket — transparently through `chat()` or via the productized `realtime_chat()` driver (Go: `RealtimeChat`).",
		"- Gemini Live 1 and Live Duplex 1 use persistent WebSocket sessions with scoped credentials, media, tool results, and usage events. See [Ax audio documentation](https://github.com/ax-llm/ax/blob/main/docs/AUDIO.md#generated-packages).",
		"- Meta Muse: `meta` (Responses), `meta-chat` (Chat Completions), and `meta-messages` (Messages) default to `muse-spark-1.3` with `MODEL_API_KEY`. Muse Image uses chat and `results[].images`; Muse Voice uses batch transcription or realtime streaming chat. Contributor models expose provider-training data-use metadata and are never defaults. Glimmer uses the existing self-hosted profiles; Ax does not manage weights.",
		"- Jev, OpenAI Decisions, and Google Gemini Decisions: use required boolean/class/rubric score signatures with (evidence) to retain probabilities, native values, optional confidence, and trusted provenance through AxGen. Generative models use the same contract with elicited evidence. Rerank query/document pairs by the continuous rubric score while preserving candidate IDs.",
		"- Native decision clients: use explicit provider request shapes for advanced criteria, structured state, ordered questions, and provider-specific media. Normal evidence-bearing signatures support scores and answered/refused outcomes without calling these clients directly.",
		"- AxAgent and RLM: let an agent plan and execute actor-code steps while Ax keeps envelopes, state, logs, traces, context, discovery, recall, and final typed responses aligned.",
		"- AxFlow: compose AxGen, AxAgent, and nested flows into a portable program graph.",
		"- Optimizers: save, load, apply, and evaluate optimizer artifacts, including the generated GEPA engine.",
		"- Evaluation: "+mapTarget(target, "novel_f1_score", "Ax.novelF1Score", "axllm::novel_f1_score", "NovelF1Score", "novel_f1_score")+" scores multiset word overlap after excluding history and stopwords, with matching Unicode normalization and finite empty-input scores. "+mapTarget(target, "f1_score", "Ax.f1Score", "axllm::f1_score", "F1Score", "f1_score")+" is the ordinary F1 over every normalized token.",
		"",
		"## Package Shape",
		"",
		cfg.PackageFacts,
		"",
		"Shared Ax behavior is Core-owned. The generated target code stays focused on idiomatic wrappers, transports, dynamic value helpers, and host-runtime boundaries. Authentication-required profiles accept a static key or a credential callback; the callback is invoked on every request attempt and its headers override static profile authentication.",
		"",
		"## Examples",
		"",
		"`no-key` examples are deterministic local smokes. They are the fastest way to see the package work without any provider account:",
		"",
		cfg.NoKeyExamples,
		"",
		"`provider-api` examples make a real provider call. OpenAI examples require `OPENAI_API_KEY`; each Vertex command below lists its native-routing or OpenAI-compatible endpoint variables:",
		"",
		cfg.ProviderExamples,
		"",
		"## Runtime Profiles And RLM Agents",
		"",
		"AxAgent uses an RLM executor loop. On each turn, the model writes a small actor-code step, and Ax sends that step into an `AxCodeRuntime` session. Think of the runtime as the agent's REPL: it keeps session state, exposes safe host callbacks, returns envelopes such as `final(...)`, `askClarification(...)`, `discover(...)`, `recall(...)`, and `used(...)`, and lets the agent continue from the result.",
		"",
		"The TypeScript package ships `AxJSRuntime` as the reference JavaScript implementation of that REPL contract. Generated runtime profiles are adapters for the same `AxCodeRuntime` / `AxCodeSession` boundary. They exist so RLM agents can execute actor code in a host runtime that fits the target package.",
		"",
		"This package is not a TypeScript transpiler. AxIR compiles shared Ax semantics into native package code; it does not run your original Ax TypeScript application inside a "+cfg.Language+" runtime. Application code is still written in the language you are using here.",
		"",
		cfg.RuntimeProfiles,
		"",
		"Optional runtime profiles are dependency-bearing and opt-in. Adapter policy owns sandboxing, dependency loading, hard cancellation, process security, and host permissions. The shared Ax contract still owns envelopes, state, logs, traces, and the model-visible protocol.",
		"",
		"## Contract Snapshot",
		"",
		fmt.Sprintf("- Compiler contract version: %s", manifest.AxIRVersion),
		fmt.Sprintf("- Package: %s", manifest.PackageName),
		fmt.Sprintf("- Supported conformance suites: %s", strings.Join(manifest.SupportedSuites, ", ")),
		fmt.Sprintf("- Provider mode: %s", manifest.ProviderMode),
		fmt.Sprintf("- Scripted transport support: %t", manifest.ScriptedTransportSupport),
		fmt.Sprintf("- Real network support: %s", network),
	) + "\n"
}

func packageReadmeConfigForTarget(target string, network string) packageReadmeConfig {
	switch target {
	case "python":
		return packageReadmeConfig{
			Title:    "Ax for Python",
			Language: "Python",
			Intro:    "Build Ax programs from Python without giving up the Ax model: typed signatures, structured generation, provider routing, RLM agents, flows, and optimizer artifacts all come from the same shared compiler contract. The package feels like Python, but the behavior stays aligned with the main Ax implementation.",
			Install: readmeLines(
				"```bash",
				"pip install axllm",
				"```",
				"",
				"Realtime audio over WebSocket is an opt-in extra (pulls `websocket-client`):",
				"",
				"```bash",
				"pip install axllm[realtime]",
				"```",
				"",
				"Training an agent's model on its own runs (`axllm.train`) needs no extra; each training engine is one:",
				"",
				"```bash",
				"pip install axllm[trl]     # Hugging Face TRL: SFT and GRPO",
				"pip install axllm[verl]    # verl agent loop (Linux, GPUs)",
				"pip install axllm[tinker]  # Tinker: SDK training loops and the cookbook adapter",
				"```",
			),
			QuickStart: readmeLines(
				"```python",
				"from axllm import s",
				"",
				"sig = s(\"question:string -> answer:string\")",
				"schema = sig.to_json_schema(\"outputs\")",
				"assert \"answer\" in schema[\"properties\"]",
				"```",
			),
			PackageFacts: readmeLines(
				"- Import package: `axllm`",
				"- Distribution metadata: `pyproject.toml`, `MANIFEST.in`, and `axllm/py.typed`",
				"- Base dependencies: none",
				"- Network support: "+network,
			),
			NoKeyExamples: readmeLines(
				"- `python examples/signature_schema.py`: signature parsing and JSON schema generation",
				"- `python examples/model_catalog.py`: model catalog, named profiles, thinking levels, and service tiers",
				"- `python examples/axgen_scripted_client_tool.py`: AxGen with a scripted client, a tool, and a caching function",
				"- `python examples/provider_mapping_no_key.py`: provider mapping through a scripted transport",
				"- `python examples/runtime_hooks_no_key.py`: runtime-hook globals and typed program surfaces through a scripted transport",
				"- `python examples/adaptive_balancer_no_key.py`: adaptive balancer state, scoring, and stable route keys without a provider key",
				"- `python examples/provider_stream_no_key.py`: provider streaming through a scripted SSE transport",
				"- `python examples/cancellation_no_key.py`: one-shot provider cancellation with no transport attempt",
				"- `python examples/axflow_program_graph.py`: AxFlow program graph and a caching function, whose hits run no node and record no span",
				"- `python examples/flow_mermaid.py`: portable Mermaid flow parsing and canonical round-trip",
				"- `python examples/audio_responses_mapping.py`: OpenAI Responses speak/transcribe mapping through a scripted transport",
				"- `python examples/realtime_audio_events.py`: Grok/Gemini realtime audio setup, input, and event folding",
				"- `python examples/realtime_audio_turn.py`: drive a full realtime audio turn through the productized `realtime_chat()` driver (offline, scripted transport)",
				"- `python examples/runtime_adapter.py`: custom `AxCodeRuntime` session",
				"- `python examples/runtime_protocol.py`: process runtime protocol against the AxJS reference adapter",
				"- `python examples/optimizer_artifact.py`: optimizer artifact save/load/apply lifecycle",
				"- `python examples/gepa_local_optimizer.py`: local GEPA optimizer artifact generation",
				"- `python examples/ace_playbook.py`: grow an evolving context playbook with `playbook()` (offline, scripted client)",
				"- `python examples/agent_training_no_key.py`: collect scored agent runs for training (a GRPO group with advantages, SFT rows, and a step-by-step episode) with a scripted policy and support model",
				"- `python examples/tinker_sdk_no_key.py`: SFT, a GRPO step and a checkpoint served as an Ax client with `axllm.train.tinker_sdk`, against stand-in Tinker clients (needs `axllm[tinker]` and a tiny cached tokenizer; skips without them)",
				"- `python examples/program_training_no_key.py`: collect scored AxGen and AxFlow runs for training (a GRPO group of an AxGen with refused and accepted turns, SFT rows, and a flow with one node trained and the other answered by a support model)",
				"- `python examples/agent_playbook.py`: attach a seeded agent playbook, exercise stage instructions and citations, learn from run-end failures, and verify accept/rollback evolution (offline, scripted client)",
				"- `python examples/mcp_scripted_tools.py`: MCP tool discovery and invocation through a scripted transport",
				"- `python examples/mcp_modern_roundtrip.py`: modern MCP discovery, cache, task, and roots MRTR over an in-process HTTP loopback",
				"- `python examples/context_cache_recovery.py`: Gemini managed-context-cache create, refresh/recreate, rejection invalidation, and uncached fallback",
			),
			ProviderExamples: readmeLines(
				"- `OPENAI_API_KEY=... python examples/axgen_openai_api.py`: GPT-5.6 prompt-cached AxGen with the OpenAI Chat API",
				"- `GOOGLE_VERTEX_ACCESS_TOKEN=... GOOGLE_PROJECT_ID=... GOOGLE_REGION=... python examples/vertex_gemini_api.py`: Gemini through Vertex routing",
				"- `OPENAI_API_KEY=... python examples/flow_openai_api.py`: AxFlow with a real OpenAI-compatible provider API",
				"- `TINKER_API_KEY=... python examples/tinker_sdk_real_run.py --fetch-prices`: GRPO for an agent on Tinker; the default model is Tinker's free tier, and it prints a cost estimate and asks before creating any client",
			),
			RuntimeProfiles: readmeLines(
				"Optional profile files in this package:",
				"",
				"- `javascript-quickjs`: JavaScript actor code in QuickJS via the optional `runtime-quickjs` extra. The process adapter also supports a QuickJS protocol server.",
				"- `python-pyodide`: Python actor code through a Pyodide JSONL protocol server.",
				"",
				"See `examples/runtime_profiles/README.md` for setup, policy, and verification details.",
			),
		}
	case "java":
		return packageReadmeConfig{
			Title:    "Ax for Java",
			Language: "Java",
			Intro:    "Bring Ax into Java services and JVM applications with a small native API: signatures, structured generation, providers, RLM agents, flows, and optimizer artifacts are generated from the shared Ax compiler contract and exposed as ordinary Java classes.",
			Install: readmeLines(
				"Add the dependency from Maven Central:",
				"",
				"```xml",
				"<dependency>",
				"  <groupId>dev.axllm</groupId>",
				"  <artifactId>ax</artifactId>",
				"  <version>"+generatedPackageVersion()+"</version>",
				"</dependency>",
				"```",
				"",
				"Or with Gradle:",
				"",
				"```groovy",
				"implementation 'dev.axllm:ax:"+generatedPackageVersion()+"'",
				"```",
				"",
				"Realtime audio over WebSocket uses the JDK's built-in `java.net.http` WebSocket — no extra dependency.",
			),
			QuickStart: readmeLines(
				"```java",
				"import dev.axllm.ax.*;",
				"import java.util.*;",
				"",
				"AxSignature sig = Ax.s(\"question:string -> answer:string\");",
				"Map<String, Object> schema = sig.toJsonSchema(\"outputs\", Map.of());",
				"System.out.println(schema.get(\"properties\"));",
				"```",
			),
			PackageFacts: readmeLines(
				"- Java package: `dev.axllm.ax`",
				"- Maven artifact metadata: `dev.axllm:ax`",
				"- Build metadata: `pom.xml`, `build.gradle`, and `settings.gradle`",
				"- Optional QuickJS metadata stays under `examples/runtime_profiles/`",
				"- Network support: "+network,
			),
			NoKeyExamples: readmeLines(
				"- `examples/SignatureSchemaExample.java`: signature parsing and JSON schema generation",
				"- `examples/ModelCatalogExample.java`: model catalog, named profiles, thinking levels, and service tiers",
				"- `examples/AxGenScriptedClientToolExample.java`: AxGen with a scripted client and tool",
				"- `examples/AxGenStreamingNoKeyExample.java`: `streamingForward` deltas with streaming assertions, streaming and feedback field processors, transforms, early close, and cancellation through a scripted streaming client and a scripted OpenAI SSE transport, and `AxCachingFunction` hits, which send no request and record no span or metric, from the constructor, the forward call and `AxGlobals.setCachingFunction`",
				"- `examples/ProviderMappingNoKeyExample.java`: provider mapping through a scripted transport",
				"- `examples/RuntimeHooksNoKeyExample.java`: runtime-hook globals and typed program surfaces through a scripted transport",
				"- `examples/AdaptiveBalancerNoKeyExample.java`: adaptive balancer state, scoring, and stable route keys without a provider key",
				"- `examples/ProviderStreamNoKeyExample.java`: provider streaming through a scripted SSE transport",
				"- `examples/CancellationNoKeyExample.java`: one-shot provider cancellation with no transport attempt",
				"- `examples/AxFlowProgramGraphExample.java`: AxFlow program graph and a caching function, whose hits run no node and record no span",
				"- `examples/FlowMermaidExample.java`: portable Mermaid flow parsing and canonical round-trip",
				"- `examples/AudioResponsesMappingExample.java`: OpenAI Responses speak/transcribe mapping through a scripted transport",
				"- `examples/RealtimeAudioEventsExample.java`: Grok/Gemini realtime audio setup, input, and event folding",
				"- `examples/RealtimeAudioTurnExample.java`: drive a full realtime audio turn through `realtimeChat` (offline, scripted transport)",
				"- `examples/RuntimeAdapterExample.java`: custom `AxCodeRuntime` session",
				"- `examples/RuntimeProtocolExample.java`: process runtime protocol against the AxJS reference adapter",
				"- `examples/OptimizerArtifactExample.java`: optimizer artifact save/load/apply lifecycle",
				"- `examples/GEPALocalOptimizerExample.java`: local GEPA optimizer artifact generation",
				"- `examples/ACEPlaybookExample.java`: grow an evolving context playbook with `Ax.playbook()` (offline, scripted client)",
				"- `examples/AgentPlaybookExample.java`: attach a seeded agent playbook, exercise stage instructions and citations, learn from run-end failures, and verify accept/rollback evolution (offline, scripted client)",
				"- `examples/AxMCPScriptedToolsExample.java`: MCP tool discovery and invocation through a scripted transport",
				"- `examples/AxMCPModernRoundtripExample.java`: modern MCP discovery, cache, task, and roots MRTR over an in-process HTTP loopback",
				"- `examples/ContextCacheRecoveryExample.java`: Gemini managed-context-cache recovery through a scripted transport",
			),
			ProviderExamples: readmeLines(
				"- `OPENAI_API_KEY=... javac -cp . dev/axllm/ax/*.java examples/AxGenOpenAIExample.java && java -cp .:examples AxGenOpenAIExample`: GPT-5.6 prompt-cached AxGen with the OpenAI Chat API",
				"- `GOOGLE_VERTEX_ACCESS_TOKEN=... GOOGLE_PROJECT_ID=... GOOGLE_REGION=... javac -cp . dev/axllm/ax/*.java examples/VertexGeminiExample.java && java -cp .:examples VertexGeminiExample`: Gemini through Vertex routing",
				"- `OPENAI_API_KEY=... javac -cp . dev/axllm/ax/*.java examples/FlowOpenAIExample.java && java -cp .:examples FlowOpenAIExample`: AxFlow with a real OpenAI-compatible provider API",
			),
			RuntimeProfiles: readmeLines(
				"Optional profile files in this package:",
				"",
				"- `javascript-quickjs`: JavaScript actor code in QuickJS through Chicory.",
				"- `python-pyodide`: Python actor code through a Pyodide JSONL protocol server.",
				"",
				"See `examples/runtime_profiles/README.md` for setup, policy, and verification details.",
			),
		}
	case "cpp":
		return packageReadmeConfig{
			Title:    "Ax for C++",
			Language: "C++",
			Intro:    "Use Ax from C++ when you want structured LLM programs close to your runtime: signatures, typed dynamic values, provider transports, RLM agents, flows, and optimizer artifacts are generated into a compact C++17 library.",
			Install: readmeLines(
				"Add Ax to your CMake project with `FetchContent`:",
				"",
				"```cmake",
				"include(FetchContent)",
				"FetchContent_Declare(axllm GIT_REPOSITORY https://github.com/ax-llm/ax GIT_TAG main SOURCE_SUBDIR packages/cpp)",
				"FetchContent_MakeAvailable(axllm)",
				"target_link_libraries(your_app PRIVATE axllm::axllm)",
				"```",
				"",
				"Realtime audio over WebSocket is opt-in; enable it (fetches IXWebSocket) by setting the CMake option before `FetchContent_MakeAvailable`:",
				"",
				"```cmake",
				"set(AXLLM_ENABLE_REALTIME ON)",
				"```",
			),
			QuickStart: readmeLines(
				"```cpp",
				"#include \"axllm/axllm.hpp\"",
				"",
				"auto sig = axllm::s(\"question:string -> answer:string\");",
				"auto schema = axllm::to_json_schema(axllm::Core::get(sig, \"outputs\"));",
				"```",
			),
			PackageFacts: readmeLines(
				"- Library target: `axllm::axllm`",
				"- Public files: `axllm/axllm.hpp`, `axllm/axllm.cpp`, and `CMakeLists.txt`",
				"- Built-in HTTP transport: enabled when CMake finds CURL; custom `Transport` remains supported",
				"- Optional QuickJS sources are not part of the default CMake build",
				"- Network support: "+network,
			),
			NoKeyExamples: readmeLines(
				"- `examples/signature_schema.cpp`: signature parsing and JSON schema generation",
				"- `examples/model_catalog.cpp`: model catalog, named profiles, thinking levels, and service tiers",
				"- `examples/axgen_scripted_client_tool.cpp`: AxGen with a scripted client and tool",
				"- `examples/axgen_streaming_no_key.cpp`: `streaming_forward` field deltas with a streaming assertion, feedback, streaming and transform field processors, stopping, cancellation, and run control through a scripted SSE transport, and `AxCachingFunction` hits from the generator, a per-call `caching_function` handle and `set_caching_function`",
				"- `examples/provider_mapping_no_key.cpp`: provider mapping through a scripted transport",
				"- `examples/runtime_hooks_no_key.cpp`: runtime-hook globals and typed program surfaces through a scripted transport",
				"- `examples/adaptive_balancer_no_key.cpp`: adaptive balancer state, scoring, and stable route keys without a provider key",
				"- `examples/provider_stream_no_key.cpp`: provider streaming through a scripted SSE transport",
				"- `examples/cancellation_no_key.cpp`: one-shot provider cancellation with no transport attempt",
				"- `examples/axflow_program_graph.cpp`: AxFlow program graph",
				"- `examples/flow_mermaid.cpp`: portable Mermaid flow parsing and canonical round-trip",
				"- `examples/audio_responses_mapping.cpp`: OpenAI Responses speak/transcribe mapping through a scripted transport",
				"- `examples/realtime_audio_events.cpp`: Grok/Gemini realtime audio setup, input, and event folding",
				"- `examples/realtime_audio_turn.cpp`: drive a full realtime audio turn through `realtime_chat` (offline, scripted transport)",
				"- `examples/runtime_adapter.cpp`: custom `AxCodeRuntime` session",
				"- `examples/runtime_protocol.cpp`: process runtime protocol against the AxJS reference adapter",
				"- `examples/optimizer_artifact.cpp`: optimizer artifact save/load/apply lifecycle",
				"- `examples/gepa_local_optimizer.cpp`: local GEPA optimizer artifact generation",
				"- `examples/ace_playbook.cpp`: grow an evolving context playbook with `playbook()` (offline, scripted client)",
				"- `examples/agent_playbook.cpp`: attach a seeded agent playbook, exercise stage instructions and citations, learn from run-end failures, and verify accept/rollback evolution (offline, scripted client)",
				"- `examples/mcp_scripted_tools.cpp`: MCP tool discovery and invocation through a scripted transport",
				"- `examples/mcp_modern_roundtrip.cpp`: modern MCP discovery, cache, task, and roots MRTR over an in-process HTTP loopback",
				"- `examples/context_cache_recovery.cpp`: Gemini managed-context-cache recovery through a scripted transport",
			),
			ProviderExamples: readmeLines(
				"- `OPENAI_API_KEY=... ./build/axgen_openai_api`: GPT-5.6 prompt-cached AxGen with the OpenAI Chat API after building examples",
				"- `GOOGLE_VERTEX_ACCESS_TOKEN=... GOOGLE_PROJECT_ID=... GOOGLE_REGION=... ./build/vertex_gemini_api`: Gemini through Vertex routing after building examples",
				"- `OPENAI_API_KEY=... ./build/flow_openai_api`: AxFlow with a real OpenAI-compatible provider API after building examples",
			),
			RuntimeProfiles: readmeLines(
				"Optional profile files in this package:",
				"",
				"- `javascript-quickjs`: JavaScript actor code through the QuickJS C API.",
				"- `python-pyodide`: Python actor code through a Pyodide JSONL protocol server.",
				"",
				"See `examples/runtime_profiles/README.md` for setup, policy, and verification details.",
			),
		}
	case "go":
		return packageReadmeConfig{
			Title:    "Ax for Go",
			Language: "Go",
			Intro:    "Write Ax programs in Go with the same contract used by the main Ax library: signatures, structured generation, provider clients, RLM agents, flows, and optimizer artifacts compiled into a native Go module.",
			Install: readmeLines(
				"```bash",
				"go get github.com/ax-llm/ax/packages/go",
				"```",
				"",
				"Realtime audio over WebSocket needs Go 1.23+; the module pulls in `github.com/coder/websocket` automatically.",
			),
			QuickStart: readmeLines(
				"```go",
				"package main",
				"",
				"import ax \"github.com/ax-llm/ax/packages/go\"",
				"",
				"func main() {",
				"    sig := ax.NewSignature(\"question:string -> answer:string\")",
				"    _ = sig.ToJSONSchema(nil)",
				"}",
				"```",
			),
			PackageFacts: readmeLines(
				"- Module: `github.com/ax-llm/ax/packages/go`",
				"- Import alias used in examples: `ax`",
				"- Base package uses the Go standard library for HTTP/process boundaries",
				"- Optional JavaScript actor execution lives in `runtime/goja` and is opt-in by import",
				"- An `AIClient` decorator must forward the optional `GetFeatures(model) map[string]Value` method when the wrapped client implements it; otherwise AxGen uses permissive fallback capabilities",
				"- Failures carry an `AxError` envelope: `ax.AsAxError(err)` or `errors.As(err, &ax.AxError{})` reaches the provider `Status` and `Code`, and `ax.IsRetryable(err)` reports transient failures; `Error()` renders the message alone, so never classify on its wording",
				"- Network support: "+network,
			),
			NoKeyExamples: readmeLines(
				"- `go run ./examples/signature_schema`: signature parsing and JSON schema generation",
				"- `go run ./examples/model_catalog`: model catalog, named profiles, thinking levels, and service tiers",
				"- `go run ./examples/axgen_scripted_client_tool`: AxGen with a scripted client and tool",
				"- `go run ./examples/provider_mapping_no_key`: provider mapping through a scripted transport",
				"- `go run ./examples/runtime_hooks_no_key`: runtime-hook globals and typed program surfaces through a scripted transport",
				"- `go run ./examples/vertex_gemma_maas_no_key`: Vertex Gemma MaaS JSON-object, thinking, reasoning replay, and renewable-header mapping through a scripted transport",
				"- `go run ./examples/adaptive_balancer_no_key`: adaptive balancer state, scoring, and stable route keys without a provider key",
				"- `go run ./examples/provider_stream_no_key`: provider streaming through a scripted SSE transport",
				"- `go run ./examples/cancellation_no_key`: context cancellation with no transport attempt",
				"- `go run ./examples/axflow_program_graph`: AxFlow program graph",
				"- `go run ./examples/flow_mermaid`: portable Mermaid flow parsing and canonical round-trip",
				"- `go run ./examples/audio_responses_mapping`: OpenAI Responses speak/transcribe mapping through a scripted transport",
				"- `go run ./examples/realtime_audio_events`: Grok/Gemini realtime audio setup, input, and event folding",
				"- `go run ./examples/realtime_audio_turn`: drive a full realtime audio turn through `RealtimeChat` (offline, scripted transport)",
				"- `go run ./examples/runtime_adapter`: custom `AxCodeRuntime` session",
				"- `go run ./examples/runtime_protocol`: process runtime protocol against the AxJS reference adapter",
				"- `go run ./examples/optimizer_artifact`: optimizer artifact save/load/apply lifecycle",
				"- `go run ./examples/gepa_local_optimizer`: local GEPA optimizer artifact generation",
				"- `go run ./examples/ace_playbook`: grow an evolving context playbook with `Playbook()` (offline, scripted client)",
				"- `go run ./examples/agent_playbook`: attach a seeded agent playbook, exercise stage instructions and citations, learn from run-end failures, and verify accept/rollback evolution (offline, scripted client)",
				"- `go run ./examples/mcp_scripted_tools`: MCP tool discovery and invocation through a scripted transport",
				"- `go run ./examples/mcp_modern_roundtrip`: modern MCP discovery, cache, task, and roots MRTR over an in-process HTTP loopback",
				"- `go run ./examples/context_cache_recovery`: Gemini managed-context-cache recovery through a scripted transport",
			),
			ProviderExamples: readmeLines(
				"- `OPENAI_API_KEY=... go run ./examples/axgen_openai_api`: GPT-5.6 prompt-cached AxGen with the OpenAI Chat API",
				"- `VERTEX_AI_API_URL=... GOOGLE_VERTEX_ACCESS_TOKEN=... go run ./examples/vertex_gemini_api`: Vertex OpenAI-compatible MaaS with renewable credentials",
				"- From the repo root, `OPENAI_API_KEY=... npm run example -- go flow_openai_api.go`: AxFlow with a real OpenAI-compatible provider API",
			),
			RuntimeProfiles: readmeLines(
				"Optional profile files in this package:",
				"",
				"- `javascript-goja`: Go-native JavaScript actor code through the generated `runtime/goja` package.",
				"",
				"Verify it with `axir verify --targets go --runtime-profiles javascript-goja` when the AxIR toolchain is available.",
			),
		}
	case "rust":
		return packageReadmeConfig{
			Title:    "Ax for Rust",
			Language: "Rust",
			Intro:    "Write Ax programs in Rust with native Result-based errors, serde_json dynamic values at Ax boundaries, blocking provider transport, protocol-first RLM runtime sessions, and shared Ax semantics generated from the compiler contract.",
			Install: readmeLines(
				"```bash",
				"cargo add axllm",
				"```",
				"",
				"Or add to your `Cargo.toml`:",
				"",
				"```toml",
				"axllm = \""+generatedPackageVersion()+"\"",
				"```",
				"",
				"Enable realtime audio over WebSocket with the `realtime` feature (pulls `tungstenite`):",
				"",
				"```bash",
				"cargo add axllm --features realtime",
				"```",
			),
			QuickStart: readmeLines(
				"```rust",
				"use axllm::{s, AxResult};",
				"",
				"fn main() -> AxResult<()> {",
				"    let sig = s(\"question:string -> answer:string\")?;",
				"    let schema = sig.to_json_schema(\"outputs\");",
				"    assert!(schema[\"properties\"].get(\"answer\").is_some());",
				"    Ok(())",
				"}",
				"```",
			),
			PackageFacts: readmeLines(
				"- Crate: `axllm`",
				"- Dynamic value boundary: `serde_json::Value`",
				"- Error boundary: `Result<T, AxError>`",
				"- Built-in HTTP transport: blocking `reqwest` with rustls TLS",
				"- Runtime execution: process/JSONL protocol through `ProcessCodeRuntime`; embedded QuickJS is opt-in with the `runtime-quickjs` Cargo feature",
				"- Network support: "+network,
			),
			NoKeyExamples: readmeLines(
				"- `cargo run --example signature_schema`: signature parsing and JSON schema generation",
				"- `cargo run --example model_catalog`: model catalog, named profiles, thinking levels, and service tiers",
				"- `cargo run --example provider_mapping_no_key`: provider mapping through a scripted transport",
				"- `cargo run --example runtime_hooks_no_key`: runtime-hook globals and typed program surfaces through a scripted transport",
				"- `cargo run --example adaptive_balancer_no_key`: adaptive balancer state, scoring, and stable route keys without a provider key",
				"- `cargo run --example provider_stream_no_key`: provider streaming through a scripted SSE transport",
				"- `cargo run --example cancellation_no_key`: one-shot provider cancellation with no transport attempt",
				"- `cargo run --example axgen_scripted_client_tool`: AxGen with a scripted client and tool",
				"- `cargo run --example axgen_streaming_no_key`: `streaming_forward` field deltas, streaming assertions, field processor feedback, field transforms, and `AxFlow::streaming_forward` through a scripted streaming client",
				"- `cargo run --example axflow_program_graph`: AxFlow program graph and a caching function, whose hits run no node and record no span",
				"- `cargo run --example flow_mermaid`: portable Mermaid flow parsing and canonical round-trip",
				"- `cargo run --example audio_responses_mapping`: OpenAI Responses speak/transcribe mapping through a scripted transport",
				"- `cargo run --example realtime_audio_events`: Grok/Gemini realtime audio setup, input, and event folding",
				"- `cargo run --example realtime_audio_turn`: drive a full realtime audio turn through `realtime_chat` (offline, scripted transport)",
				"- `cargo run --example runtime_adapter`: custom `AxCodeRuntime` session",
				"- `cargo run --example runtime_protocol`: process runtime protocol against the AxJS reference adapter",
				"- `cargo run --example javascript_quickjs --features runtime-quickjs`: embedded QuickJS actor runtime profile",
				"- `cargo run --example optimizer_artifact`: optimizer artifact lifecycle smoke",
				"- `cargo run --example gepa_local_optimizer`: local GEPA optimizer artifact generation",
				"- `cargo run --example ace_playbook`: grow an evolving context playbook with `playbook()` (offline, scripted client)",
				"- `cargo run --example agent_playbook`: attach a seeded agent playbook, exercise stage instructions and citations, learn from run-end failures, and verify accept/rollback evolution (offline, scripted client)",
				"- `cargo run --example mcp_scripted_tools`: MCP tool discovery and invocation through a scripted transport",
				"- `cargo run --example mcp_modern_roundtrip`: modern MCP discovery, cache, task, and roots MRTR over an in-process HTTP loopback",
				"- `cargo run --example context_cache_recovery`: Gemini managed-context-cache recovery through a scripted transport",
			),
			ProviderExamples: readmeLines(
				"- `OPENAI_API_KEY=... cargo run --example axgen_openai_api`: GPT-5.6 prompt-cached AxGen with the OpenAI Chat API",
				"- `GOOGLE_VERTEX_ACCESS_TOKEN=... GOOGLE_PROJECT_ID=... GOOGLE_REGION=... cargo run --example vertex_gemini_api`: Gemini through Vertex routing",
				"- `OPENAI_API_KEY=... cargo run --example flow_openai_api`: AxFlow with a real OpenAI-compatible provider API",
			),
			RuntimeProfiles: readmeLines(
				"Runtime profiles are target-specific and opt in to their engine dependencies:",
				"",
				"- `ProcessCodeRuntime` speaks the shared AxCodeRuntime JSONL protocol.",
				"- `javascript-quickjs` is an embedded JavaScript actor runtime backed by `rquickjs` and gated by Cargo feature `runtime-quickjs`.",
				"",
				"Verify it with `axir verify --targets rust --runtime-profiles javascript-quickjs` when the AxIR toolchain is available.",
			),
		}
	default:
		return packageReadmeConfig{
			Title:            "Ax for " + target,
			Language:         target,
			Intro:            "Build Ax programs in this generated language package with shared Ax semantics.",
			Install:          "",
			QuickStart:       "",
			PackageFacts:     "- Package: `" + packageNameForTarget(target) + "`\n- Network support: " + network,
			NoKeyExamples:    "- See `examples/`.",
			ProviderExamples: "- Set `OPENAI_API_KEY` before running provider API examples.",
			RuntimeProfiles:  "- See `examples/runtime_profiles/` when present.",
		}
	}
}

func readmeLines(lines ...string) string {
	return strings.Join(lines, "\n")
}

func renderJavaQuickJSSession() string {
	encoded := base64.StdEncoding.EncodeToString([]byte(quickJSWasm))
	var chunks []string
	// A JVM string constant can contain at most 65,535 bytes.
	const chunkSize = 12000
	for offset := 0; offset < len(encoded); offset += chunkSize {
		chunks = append(chunks, javaStringLiteral(encoded[offset:min(offset+chunkSize, len(encoded))]))
	}
	template := strings.NewReplacer(
		"{{AX_QUICKJS_WASM_DATA}}", strings.Join(chunks, ",\n        "),
		"{{AX_QUICKJS_LICENSE}}", strings.TrimSpace(strings.ReplaceAll(quickJSWasmLicense, " \n", "\n")),
	).Replace(javaQuickJSCodeSession)
	return renderRuntimeHostNamespaces(template, javaStringLiteral)
}

func renderRuntimeHostNamespaces(template string, quoteString func(string) string) string {
	template = strings.ReplaceAll(template, "{{AX_HOST_NAMESPACES_RAW}}", runtimeHostNamespaces)
	template = strings.ReplaceAll(template, "{{AX_HOST_NAMESPACES_QUOTED}}", quoteString(runtimeHostNamespaces))
	// The JS runtimes' shared support (scripts/axir-runtime-support.mjs):
	// TypeScript's action-log code analysis and snapshot entries.
	runtimeSource := runtimeSupport + "\n" + runtimeObservationBoundaries
	template = strings.ReplaceAll(template, "{{AX_RUNTIME_SUPPORT_RAW}}", runtimeSource)
	return strings.ReplaceAll(template, "{{AX_RUNTIME_SUPPORT_QUOTED}}", quoteString(runtimeSource))
}
