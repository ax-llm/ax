// Code in this file wires the template sources under templates/ to the
// identifiers the emitters use. Template content lives in real files so
// it can be edited with normal tooling; go:embed keeps the bytes exact.
package axir

import _ "embed"

// templates/cpp

//go:embed templates/cpp/cppCancellationNoKey.cpp
var cppCancellationNoKeyExample string

//go:embed templates/cpp/cppAdaptiveBalancerNoKey.cpp
var cppAdaptiveBalancerNoKeyExample string

//go:embed templates/cpp/cppRuntimeHooksNoKey.cpp
var cppRuntimeHooksNoKeyExample string

//go:embed templates/cpp/cppConformance.cpp
var cppConformance string

//go:embed templates/cpp/cppHeader.hpp
var cppHeader string

//go:embed templates/cpp/cppRuntime.cpp
var cppRuntime string

//go:embed templates/cpp/cppSession.inc
var cppSession string

//go:embed templates/cpp/cppAstraSessionNoKey.cpp
var cppAstraSessionNoKeyExample string

// templates/go

//go:embed templates/go/goCancellationNoKeyExample.go.txt
var goCancellationNoKeyExample string

//go:embed templates/go/goAdaptiveBalancerNoKey.go.txt
var goAdaptiveBalancerNoKeyExample string

//go:embed templates/go/goRuntimeHooksNoKey.go.txt
var goRuntimeHooksNoKeyExample string

//go:embed templates/go/goACEPlaybookExample.go.txt
var goACEPlaybookExample string

//go:embed templates/go/goAgentPlaybookExample.go.txt
var goAgentPlaybookExample string

//go:embed templates/go/goAudioResponsesMappingExample.go.txt
var goAudioResponsesMappingExample string

//go:embed templates/go/goAudioHTTPRoundtripExample.go.txt
var goAudioHTTPRoundtripExample string

//go:embed templates/go/goStreamHTTPRoundtripExample.go.txt
var goStreamHTTPRoundtripExample string

//go:embed templates/go/goTimeoutHTTPRoundtripExample.go.txt
var goTimeoutHTTPRoundtripExample string

//go:embed templates/go/goTransportErrorsHTTPRoundtripExample.go.txt
var goTransportErrorsHTTPRoundtripExample string

//go:embed templates/go/goAxFlowOpenAIExample.go.txt
var goAxFlowOpenAIExample string

//go:embed templates/go/goAxFlowProgramGraphExample.go.txt
var goAxFlowProgramGraphExample string

//go:embed templates/go/goFlowMermaidExample.go.txt
var goFlowMermaidExample string

//go:embed templates/go/goAxGenOpenAIExample.go.txt
var goAxGenOpenAIExample string

//go:embed templates/go/goAxGenScriptedClientToolExample.go.txt
var goAxGenScriptedClientToolExample string

//go:embed templates/go/goConformance.go.txt
var goConformance string

//go:embed templates/go/goErrorBoundaryTest.go.txt
var goErrorBoundaryTest string

//go:embed templates/go/goOrderedValuesTest.go.txt
var goOrderedValuesTest string

//go:embed templates/go/goMod.mod
var goMod string

//go:embed templates/go/goOptimizerArtifactExample.go.txt
var goOptimizerArtifactExample string

//go:embed templates/go/goProviderMappingNoKeyExample.go.txt
var goProviderMappingNoKeyExample string

//go:embed templates/go/goProviderStreamNoKeyExample.go.txt
var goProviderStreamNoKeyExample string

//go:embed templates/go/goRealtimeAudioEventsExample.go.txt
var goRealtimeAudioEventsExample string

//go:embed templates/go/goRealtimeAudioTurnExample.go.txt
var goRealtimeAudioTurnExample string

//go:embed templates/go/goRuntime.go.txt
var goRuntime string

//go:embed templates/go/goSession.go.txt
var goSession string

//go:embed templates/go/goSessionTest.go.txt
var goSessionTest string

//go:embed templates/rust/rustSession.rs
var rustSession string

//go:embed templates/go/goRuntimeAdapterExample.go.txt
var goRuntimeAdapterExample string

//go:embed templates/go/goRuntimeProtocolExample.go.txt
var goRuntimeProtocolExample string

//go:embed templates/go/goSignatureSchemaExample.go.txt
var goSignatureSchemaExample string

//go:embed templates/go/goSum.sum
var goSum string

// templates/goja

//go:embed templates/goja/goGojaRuntime.go.txt
var goGojaRuntime string

//go:embed templates/goja/goGojaRuntimeTest.go.txt
var goGojaRuntimeTest string

//go:embed templates/goja/goJavaScriptGojaProfileExample.go.txt
var goJavaScriptGojaProfileExample string

// templates/java

//go:embed templates/java/javaCancellationNoKey.java
var javaCancellationNoKeyExample string

//go:embed templates/java/javaAdaptiveBalancerNoKey.java
var javaAdaptiveBalancerNoKeyExample string

//go:embed templates/java/javaRuntimeHooksNoKey.java
var javaRuntimeHooksNoKeyExample string

//go:embed templates/java/javaAiClient.java
var javaAiClient string

//go:embed templates/java/javaAnthropic.java
var javaAnthropic string

//go:embed templates/java/javaAx.java
var javaAx string

//go:embed templates/java/javaAxAIService.java
var javaAxAIService string

//go:embed templates/java/javaAxChatStream.java
var javaAxChatStream string

//go:embed templates/java/javaAxAIServiceError.java
var javaAxAIServiceError string

//go:embed templates/java/javaAxAIServiceAbortedError.java
var javaAxAIServiceAbortedError string

//go:embed templates/java/javaAxTokenLimitError.java
var javaAxTokenLimitError string

//go:embed templates/java/javaAxCancellationToken.java
var javaAxCancellationToken string

//go:embed templates/java/javaAxGlobals.java
var javaAxGlobals string

//go:embed templates/java/javaAxRuntimeHooks.java
var javaAxRuntimeHooks string

//go:embed templates/java/javaAxRateLimitInfo.java
var javaAxRateLimitInfo string

//go:embed templates/java/javaAxRequestExecutor.java
var javaAxRequestExecutor string

//go:embed templates/java/javaAxRateLimiter.java
var javaAxRateLimiter string

//go:embed templates/java/javaAxSpanStart.java
var javaAxSpanStart string

//go:embed templates/java/javaAxSpan.java
var javaAxSpan string

//go:embed templates/java/javaAxTracer.java
var javaAxTracer string

//go:embed templates/java/javaAxMetricInstrumentOptions.java
var javaAxMetricInstrumentOptions string

//go:embed templates/java/javaAxCounter.java
var javaAxCounter string

//go:embed templates/java/javaAxHistogram.java
var javaAxHistogram string

//go:embed templates/java/javaAxGauge.java
var javaAxGauge string

//go:embed templates/java/javaAxMeter.java
var javaAxMeter string

//go:embed templates/java/javaAxBeforeExecution.java
var javaAxBeforeExecution string

//go:embed templates/java/javaAxBeforeExecutionEvent.java
var javaAxBeforeExecutionEvent string

//go:embed templates/java/javaAxExecutionDeniedError.java
var javaAxExecutionDeniedError string

//go:embed templates/java/javaAxUsageEvent.java
var javaAxUsageEvent string

//go:embed templates/java/javaAxUsageObserver.java
var javaAxUsageObserver string

//go:embed templates/java/javaAxAgent.java
var javaAxAgent string

//go:embed templates/java/javaAxAgentClarificationException.java
var javaAxAgentClarificationException string

//go:embed templates/java/javaAxBalancer.java
var javaAxBalancer string

//go:embed templates/java/javaAxBalancerAdaptive.java
var javaAxBalancerAdaptive string

//go:embed templates/java/javaAxBalancerAdaptiveStrategy.java
var javaAxBalancerAdaptiveStrategy string

//go:embed templates/java/javaAxBalancerCandidateScore.java
var javaAxBalancerCandidateScore string

//go:embed templates/java/javaAxBalancerFailureReason.java
var javaAxBalancerFailureReason string

//go:embed templates/java/javaAxBalancerOptions.java
var javaAxBalancerOptions string

//go:embed templates/java/javaAxBalancerRouteStats.java
var javaAxBalancerRouteStats string

//go:embed templates/java/javaAxBalancerRoutingEvent.java
var javaAxBalancerRoutingEvent string

//go:embed templates/java/javaAxBalancerStatsKey.java
var javaAxBalancerStatsKey string

//go:embed templates/java/javaAxBalancerStatsObservation.java
var javaAxBalancerStatsObservation string

//go:embed templates/java/javaAxBalancerStatsStore.java
var javaAxBalancerStatsStore string

//go:embed templates/java/javaAxInMemoryBalancerStatsStore.java
var javaAxInMemoryBalancerStatsStore string

//go:embed templates/java/javaAxBaseAI.java
var javaAxBaseAI string

//go:embed templates/java/javaAxBootstrapFewShot.java
var javaAxBootstrapFewShot string

//go:embed templates/java/javaAxCodeRuntime.java
var javaAxCodeRuntime string

//go:embed templates/java/javaAxCodeSession.java
var javaAxCodeSession string

//go:embed templates/java/javaAxFlow.java
var javaAxFlow string

//go:embed templates/java/javaAxACE.java
var javaAxACE string

//go:embed templates/java/javaAxGEPA.java
var javaAxGEPA string

//go:embed templates/java/javaAxPlaybook.java
var javaAxPlaybook string

//go:embed templates/java/javaAxGen.java
var javaAxGen string

//go:embed templates/java/javaAxGenDelta.java
var javaAxGenDelta string

//go:embed templates/java/javaAxGenDeltaStream.java
var javaAxGenDeltaStream string

//go:embed templates/java/javaAxFieldProcessor.java
var javaAxFieldProcessor string

//go:embed templates/java/javaAxFieldProcessorContext.java
var javaAxFieldProcessorContext string

//go:embed templates/java/javaAxFieldProcessorMode.java
var javaAxFieldProcessorMode string

//go:embed templates/java/javaAxStreamingAssertion.java
var javaAxStreamingAssertion string

//go:embed templates/java/javaAxCachingFunction.java
var javaAxCachingFunction string

//go:embed templates/java/javaAxRunControl.java
var javaAxRunControl string

//go:embed templates/java/javaAxChatSession.java
var javaAxChatSession string

//go:embed templates/java/javaResponsesChatSession.java
var javaResponsesChatSession string

//go:embed templates/java/javaSessionRun.java
var javaSessionRun string

//go:embed templates/java/javaAstraSessionNoKeyExample.java
var javaAstraSessionNoKeyExample string

//go:embed templates/java/javaAxMemory.java
var javaAxMemory string

//go:embed templates/java/javaAxMultiServiceRouter.java
var javaAxMultiServiceRouter string

//go:embed templates/java/javaAxProgram.java
var javaAxProgram string

//go:embed templates/java/javaAxProviderRouter.java
var javaAxProviderRouter string

//go:embed templates/java/javaConformance.java
var javaConformance string

//go:embed templates/java/javaCore.java
var javaCore string

//go:embed templates/java/javaField.java
var javaField string

//go:embed templates/java/javaFieldType.java
var javaFieldType string

//go:embed templates/java/javaGoogleGemini.java
var javaGoogleGemini string

//go:embed templates/java/javaJson.java
var javaJson string

//go:embed templates/java/javaOpenAI.java
var javaOpenAI string

//go:embed templates/java/javaOpenAIResponses.java
var javaOpenAIResponses string

//go:embed templates/java/javaOptimizerEngine.java
var javaOptimizerEngine string

//go:embed templates/java/javaOptimizerEvaluator.java
var javaOptimizerEvaluator string

//go:embed templates/java/javaPromptTemplate.java
var javaPromptTemplate string

//go:embed templates/java/javaSignature.java
var javaSignature string

//go:embed templates/java/javaTool.java
var javaTool string

// templates/mcp

//go:embed templates/mcp/cppMCPHeader.hpp
var cppMCPHeader string

//go:embed templates/mcp/cppMCPScriptedToolsExample.cpp
var cppMCPScriptedToolsExample string

//go:embed templates/mcp/cppMCPSource.cpp
var cppMCPSource string

//go:embed templates/mcp/goMCP.go.txt
var goMCP string

//go:embed templates/mcp/goMCPScriptedToolsExample.go.txt
var goMCPScriptedToolsExample string

//go:embed templates/mcp/goMCPModernRoundtripExample.go.txt
var goMCPModernRoundtripExample string

//go:embed templates/mcp/goMCPSseRoundtripExample.go.txt
var goMCPSseRoundtripExample string

//go:embed templates/mcp/javaAxMCPClient.java
var javaAxMCPClient string

//go:embed templates/mcp/javaAxEventEnvelope.java
var javaAxEventEnvelope string

//go:embed templates/mcp/javaAxEventRoute.java
var javaAxEventRoute string

//go:embed templates/mcp/javaAxEventCommand.java
var javaAxEventCommand string

//go:embed templates/mcp/javaAxEventSource.java
var javaAxEventSource string

//go:embed templates/mcp/javaAxEventSink.java
var javaAxEventSink string

//go:embed templates/mcp/javaAxEventClock.java
var javaAxEventClock string

//go:embed templates/mcp/javaAxEventCancellationToken.java
var javaAxEventCancellationToken string

//go:embed templates/mcp/javaAxEventStore.java
var javaAxEventStore string

//go:embed templates/mcp/javaAxEventRuntime.java
var javaAxEventRuntime string

//go:embed templates/mcp/javaAxMCPEventSource.java
var javaAxMCPEventSource string

//go:embed templates/mcp/javaAxExecutionContext.java
var javaAxExecutionContext string

//go:embed templates/mcp/javaAxMCPContinuationState.java
var javaAxMCPContinuationState string

//go:embed templates/mcp/javaAxUCPBinding.java
var javaAxUCPBinding string

//go:embed templates/mcp/javaAxUCPClient.java
var javaAxUCPClient string

//go:embed templates/mcp/javaAxMCPOAuthOptions.java
var javaAxMCPOAuthOptions string

//go:embed templates/mcp/javaAxMCPScriptedTransport.java
var javaAxMCPScriptedTransport string

//go:embed templates/mcp/javaAxMCPStdioTransport.java
var javaAxMCPStdioTransport string

//go:embed templates/mcp/javaAxMCPStreamableHTTPTransport.java
var javaAxMCPStreamableHTTPTransport string

//go:embed templates/mcp/javaAxMCPTokenSet.java
var javaAxMCPTokenSet string

//go:embed templates/mcp/javaAxMCPTransport.java
var javaAxMCPTransport string

//go:embed templates/mcp/javaMCPScriptedToolsExample.java
var javaMCPScriptedToolsExample string

//go:embed templates/mcp/pyMCP.py
var pyMCP string

//go:embed templates/mcp/pyMCPScriptedToolsExample.txt
var pyMCPScriptedToolsExample string

//go:embed templates/mcp/rustMCP.rs
var rustMCP string

//go:embed templates/mcp/rustMCPScriptedToolsExample.rs
var rustMCPScriptedToolsExample string

//go:embed templates/mcp/rustMCPModernRoundtripExample.rs
var rustMCPModernRoundtripExample string

//go:embed templates/mcp/rustMCPSseRoundtripExample.rs
var rustMCPSseRoundtripExample string

// templates/package

//go:embed templates/package/cppCMakeConfig.cmake
var cppCMakeConfig string

//go:embed templates/package/cppCMakeLists.cmake
var cppCMakeLists string

//go:embed templates/package/javaBuildGradle.gradle
var javaBuildGradle string

//go:embed templates/package/javaPomXML.xml
var javaPomXML string

//go:embed templates/package/javaSettingsGradle.gradle
var javaSettingsGradle string

//go:embed templates/package/pyManifestIn.txt
var pyManifestIn string

//go:embed templates/package/licenseApache.txt
var packageApacheLicenseText string

//go:embed templates/package/licenseUnicode.txt
var packageUnicodeLicenseText string

var packageLicenseText = packageApacheLicenseText +
	"\nThird-party notice for Unicode data:\n\n" + packageUnicodeLicenseText

//go:embed templates/package/pyProjectToml.toml
var pyProjectToml string

// templates/pyodide

//go:embed templates/pyodide/cppPythonPyodideProfileExample.cpp
var cppPythonPyodideProfileExample string

//go:embed templates/pyodide/javaPythonPyodideProfileExample.java
var javaPythonPyodideProfileExample string

//go:embed templates/pyodide/pyPythonPyodideProfileExample.py
var pyPythonPyodideProfileExample string

//go:embed templates/pyodide/pyodidePackageJSON.json
var pyodidePackageJSON string

//go:embed templates/pyodide/pyodideProfileReadme.md
var pyodideProfileReadme string

//go:embed templates/pyodide/pyodideRuntimeHelper.sh
var pyodideRuntimeHelper string

//go:embed templates/pyodide/pyodideRuntimePolicyJSON.json
var pyodideRuntimePolicyJSON string

// templates/python

//go:embed templates/python/pyCancellationNoKey.py
var pyCancellationNoKeyExample string

//go:embed templates/python/pyAdaptiveBalancerNoKey.py
var pyAdaptiveBalancerNoKeyExample string

//go:embed templates/python/pyRuntimeHooksNoKey.py
var pyRuntimeHooksNoKeyExample string

//go:embed templates/python/pyAI.py
var pyAI string

//go:embed templates/python/pyAgent.py
var pyAgent string

//go:embed templates/python/pyConformance.py
var pyConformance string

//go:embed templates/python/pyFlow.py
var pyFlow string

//go:embed templates/python/pyGen.py
var pyGen string

//go:embed templates/python/pyInit.py
var pyInit string

//go:embed templates/python/pyOpenAIProvider.py
var pyOpenAIProvider string

//go:embed templates/python/pyPrompt.py
var pyPrompt string

//go:embed templates/python/pyProvidersInit.py
var pyProvidersInit string

//go:embed templates/python/pySchema.py
var pySchema string

//go:embed templates/python/pySignature.py
var pySignature string

//go:embed templates/python/pyTool.py
var pyTool string

// templates/quickjs

//go:embed templates/quickjs/wasm/quickjs.wasm.gz
var quickJSWasm string

//go:embed templates/quickjs/wasm/LICENSE
var quickJSWasmLicense string

//go:embed templates/quickjs/cppJavaScriptQuickJSProfileExample.cpp
var cppJavaScriptQuickJSProfileExample string

//go:embed templates/quickjs/cppQuickJSProfileReadme.md
var cppQuickJSProfileReadme string

//go:embed templates/quickjs/cppQuickJSRuntimeHeader.hpp
var cppQuickJSRuntimeHeader string

//go:embed templates/quickjs/cppQuickJSRuntimeSource.cpp
var cppQuickJSRuntimeSource string

//go:embed templates/quickjs/javaJavaScriptQuickJSProfileExample.java
var javaJavaScriptQuickJSProfileExample string

//go:embed templates/quickjs/javaQuickJSClasspathHelper.sh
var javaQuickJSClasspathHelper string

//go:embed templates/quickjs/javaQuickJSCodeRuntime.java
var javaQuickJSCodeRuntime string

//go:embed templates/quickjs/javaQuickJSCodeSession.java
var javaQuickJSCodeSession string

//go:embed templates/quickjs/javaQuickJSHostCallable.java
var javaQuickJSHostCallable string

//go:embed templates/quickjs/javaQuickJSProfileGradle.gradle
var javaQuickJSProfileGradle string

//go:embed templates/quickjs/javaQuickJSProfilePom.xml
var javaQuickJSProfilePom string

//go:embed templates/quickjs/javaQuickJSProfileReadme.md
var javaQuickJSProfileReadme string

//go:embed templates/quickjs/javaQuickJSProtocolServer.java
var javaQuickJSProtocolServer string

//go:embed templates/quickjs/pyJavaScriptQuickJSProfilePythonExample.py
var pyJavaScriptQuickJSProfilePythonExample string

//go:embed templates/quickjs/quickJSRuntimePolicyJSON.json
var quickJSRuntimePolicyJSON string

// templates/runtime

//go:embed templates/runtime/javaAxProcessCodeRuntime.java
var javaAxProcessCodeRuntime string

//go:embed templates/runtime/javaAxProcessCodeSession.java
var javaAxProcessCodeSession string

//go:embed templates/runtime/javaAxRuntimeCapabilities.java
var javaAxRuntimeCapabilities string

//go:embed templates/runtime/javaAxRuntimeEnvelope.java
var javaAxRuntimeEnvelope string

//go:embed templates/runtime/pyRuntime.py
var pyRuntime string

//go:embed templates/runtime/pyRuntimeQuickjs.py
var pyRuntimeQuickjs string

// templates/rust

//go:embed templates/rust/rustAdaptiveBalancerNoKey.rs
var rustAdaptiveBalancerNoKeyExample string

//go:embed templates/rust/rustRuntimeHooksNoKey.rs
var rustRuntimeHooksNoKeyExample string

//go:embed templates/rust/rustAudioResponsesMappingExample.rs
var rustAudioResponsesMappingExample string

//go:embed templates/rust/rustAudioHTTPRoundtripExample.rs
var rustAudioHTTPRoundtripExample string

//go:embed templates/rust/rustStreamHTTPRoundtripExample.rs
var rustStreamHTTPRoundtripExample string

//go:embed templates/rust/rustTimeoutHTTPRoundtripExample.rs
var rustTimeoutHTTPRoundtripExample string

//go:embed templates/rust/rustTransportErrorsHTTPRoundtripExample.rs
var rustTransportErrorsHTTPRoundtripExample string

//go:embed templates/rust/rustAxFlowOpenAIExample.rs
var rustAxFlowOpenAIExample string

//go:embed templates/rust/rustAxFlowProgramGraphExample.rs
var rustAxFlowProgramGraphExample string

//go:embed templates/rust/rustFlowMermaidExample.rs
var rustFlowMermaidExample string

//go:embed templates/rust/rustAxGenOpenAIExample.rs
var rustAxGenOpenAIExample string

//go:embed templates/rust/rustAxGenScriptedClientToolExample.rs
var rustAxGenScriptedClientToolExample string

//go:embed templates/rust/rustAxGenStreamingNoKeyExample.rs
var rustAxGenStreamingNoKeyExample string

//go:embed templates/rust/rustCargoToml.toml
var rustCargoToml string

//go:embed templates/rust/rustConformanceMain.rs
var rustConformanceMain string

//go:embed templates/rust/rustCancellationNoKeyExample.rs
var rustCancellationNoKeyExample string

//go:embed templates/rust/rustGEPALocalOptimizerExample.rs
var rustGEPALocalOptimizerExample string

//go:embed templates/rust/rustACEPlaybookExample.rs
var rustACEPlaybookExample string

//go:embed templates/rust/rustAgentPlaybookExample.rs
var rustAgentPlaybookExample string

//go:embed templates/rust/rustLib.rs
var rustLib string

//go:embed templates/rust/rustOptimizerArtifactExample.rs
var rustOptimizerArtifactExample string

//go:embed templates/rust/rustProviderMappingNoKeyExample.rs
var rustProviderMappingNoKeyExample string

//go:embed templates/rust/rustProviderStreamNoKeyExample.rs
var rustProviderStreamNoKeyExample string

//go:embed templates/rust/rustRealtimeAudioEventsExample.rs
var rustRealtimeAudioEventsExample string

//go:embed templates/rust/rustRealtimeAudioTurnExample.rs
var rustRealtimeAudioTurnExample string

//go:embed templates/rust/rustRuntimeAdapterExample.rs
var rustRuntimeAdapterExample string

//go:embed templates/rust/rustRuntimeProtocolExample.rs
var rustRuntimeProtocolExample string

//go:embed templates/rust/rustSignatureSchemaExample.rs
var rustSignatureSchemaExample string

// templates/rust_quickjs

//go:embed templates/rust_quickjs/rustJavaScriptQuickJSProfileExample.rs
var rustJavaScriptQuickJSProfileExample string

//go:embed templates/rust_quickjs/rustQuickJSRuntime.rs
var rustQuickJSRuntime string

//go:embed templates/rust_quickjs/rustRuntimeProfilesReadme.md
var rustRuntimeProfilesReadme string

//go:embed templates/python/pySession.py
var pySession string

//go:embed templates/python/pySessionNoKeyExample.py
var pySessionNoKeyExample string

//go:embed templates/runtime/hostNamespaces.js
var runtimeHostNamespaces string

//go:embed templates/runtime/runtimeSupport.js
var runtimeSupport string

//go:embed templates/runtime/observationBoundaries.js
var runtimeObservationBoundaries string

//go:embed templates/java/javaTypesafe.java
var javaTypesafe string

//go:embed templates/mcp/javaAxMCPWebSocketTransport.java
var javaAxMCPWebSocketTransport string

//go:embed templates/python/pyTypesafeMCPTest.py
var pyTypesafeMCPTest string

//go:embed templates/python/pyEnvironment.py
var pyEnvironment string

//go:embed templates/python/pyTrain.py
var pyTrain string

//go:embed templates/python/pyTrainTRL.py
var pyTrainTRL string

//go:embed templates/python/pyTrainVerl.py
var pyTrainVerl string

//go:embed templates/python/pyTrainVerlData.py
var pyTrainVerlData string

//go:embed templates/python/pyTrainTinker.py
var pyTrainTinker string

//go:embed templates/python/pyTrainTinkerSdk.py
var pyTrainTinkerSdk string

//go:embed templates/python/pyTrainTest.py
var pyTrainTest string

//go:embed templates/python/pyTrainTRLTest.py
var pyTrainTRLTest string

//go:embed templates/python/pyTrainVerlTest.py
var pyTrainVerlTest string

//go:embed templates/python/pyTrainTinkerTest.py
var pyTrainTinkerTest string

//go:embed templates/python/pyTrainTinkerSdkTest.py
var pyTrainTinkerSdkTest string

//go:embed templates/python/pyTinkerSdkNoKeyExample.py
var pyTinkerSdkNoKeyExample string

//go:embed templates/python/pyTinkerSdkRealRunExample.py
var pyTinkerSdkRealRunExample string

//go:embed templates/python/pyTrainingNoKeyExample.py
var pyTrainingNoKeyExample string

//go:embed templates/python/pyProgramTrainingNoKeyExample.py
var pyProgramTrainingNoKeyExample string

//go:embed templates/python/pyTrainRemote.py
var pyTrainRemote string

//go:embed templates/python/pyTrainRemoteTest.py
var pyTrainRemoteTest string

//go:embed templates/go/goTrainStep.go.txt
var goTrainStep string

//go:embed templates/go/goTrainStepTest.go.txt
var goTrainStepTest string

//go:embed templates/cpp/cppTrainStep.hpp
var cppTrainStepHeader string

//go:embed templates/cpp/cppTrainStep.cpp
var cppTrainStepSource string

//go:embed templates/cpp/cppTrainStepTest.cpp
var cppTrainStepTest string

//go:embed templates/java/javaAxStepServer.java
var javaAxStepServer string

//go:embed templates/java/javaAxStepServerTest.java
var javaAxStepServerTest string

//go:embed templates/rust/rustTrainStep.rs
var rustTrainStep string

//go:embed templates/rust/rustTrainStepTest.rs
var rustTrainStepTest string

//go:embed templates/go/goTypesafeMCPTest.go.txt
var goTypesafeMCPTest string

//go:embed templates/java/javaTypesafeMCPTest.java
var javaTypesafeMCPTest string

//go:embed templates/cpp/cppTypesafeMCPTest.cpp
var cppTypesafeMCPTest string

//go:embed templates/java/javaAxGenerateError.java
var javaAxGenerateError string

//go:embed templates/java/javaGoogleDecisions.java
var javaGoogleDecisions string

//go:embed templates/java/javaDecisions.java
var javaDecisions string

//go:embed templates/go/goEnvironment.go.txt
var goEnvironment string

//go:embed templates/java/javaAxEnvironment.java
var javaAxEnvironment string

//go:embed templates/cpp/cppEnvironment.hpp
var cppEnvironment string

//go:embed templates/rust/rustEnvironment.rs
var rustEnvironment string

//go:embed templates/rust/rustEnvironmentTest.rs
var rustEnvironmentTest string
