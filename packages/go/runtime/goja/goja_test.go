package goja

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"unicode/utf8"

	ax "github.com/ax-llm/ax/packages/go"
)

// Exercise the public agent boundary with a real provider HTTP failure and
// the Goja runtime used in issue #831, at each of the three agent stages.
func TestAgentProviderErrorKeepsGenerateTypeAndCause(t *testing.T) {
	for _, streaming := range []bool{false, true} {
		for failAt := 1; failAt <= 3; failAt++ {
			t.Run(fmt.Sprintf("stream=%v/stage=%d", streaming, failAt), func(t *testing.T) {
				var requests atomic.Int32
				server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					request := int(requests.Add(1))
					if request >= failAt {
						http.Error(w, "invalid api key", http.StatusUnauthorized)
						return
					}
					code := `await final("Find reference", {});`
					if request == 2 {
						code = `await final("Report reference", {answer: "REF-42"});`
					}
					content, _ := json.Marshal(map[string]string{"javascriptCode": code})
					w.Header().Set("Content-Type", "application/json")
					_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"role": "assistant", "content": string(content)}, "finish_reason": "stop"}}})
				}))
				defer server.Close()
				client := ax.NewOpenAICompatibleClient(ax.Object("base_url", server.URL, "api_key", "test", "model", "gpt-6-luna", "retry", ax.Object("max_retries", 0)))
				agent := ax.NewAgent("question:string -> answer:string", ax.Object("runtime", NewRuntime(), "directResponse", "off"))
				var err error
				if streaming {
					for _, streamErr := range agent.StreamingForward(context.Background(), client, ax.Object("question", "Find reference"), nil) {
						if streamErr != nil {
							err = streamErr
							break
						}
					}
				} else {
					_, err = agent.Forward(context.Background(), client, ax.Object("question", "Find reference"), nil)
				}
				var generated ax.AxGenerateError
				if !errors.As(err, &generated) {
					t.Fatalf("error = %T %v, want AxGenerateError", err, err)
				}
				var envelope ax.AxError
				if !errors.As(err, &envelope) || envelope.Status != http.StatusUnauthorized {
					t.Fatalf("provider envelope = %+v, want HTTP 401", envelope)
				}
				if cause := errors.Unwrap(err); cause == nil || !strings.Contains(cause.Error(), "invalid api key") {
					t.Fatalf("cause = %v, want the provider failure", cause)
				}
				if got := int(requests.Load()); got != failAt {
					t.Fatalf("made %d requests, want failure at stage %d", got, failAt)
				}
			})
		}
	}
}

func newTestSession(t *testing.T) *Session {
	t.Helper()
	runtime := NewRuntime()
	runtime.RegisterHostCallable("query_catalog", func(params ax.Value) (ax.Value, error) {
		return map[string]ax.Value{"cards": []ax.Value{map[string]ax.Value{"id": "table:app:main.accounts"}}}, nil
	})
	session, err := runtime.CreateSession(map[string]ax.Value{}, map[string]ax.Value{})
	if err != nil {
		t.Fatal(err)
	}
	return session.(*Session)
}

func payloadMap(t *testing.T, v ax.Value) map[string]ax.Value {
	t.Helper()
	m, ok := v.(map[string]ax.Value)
	if !ok {
		t.Fatalf("payload is %T, want map: %v", v, v)
	}
	return m
}

func logsOf(t *testing.T, payload map[string]ax.Value) []string {
	t.Helper()
	raw, ok := payload["logs"]
	if !ok {
		return nil
	}
	list, ok := raw.([]ax.Value)
	if !ok {
		t.Fatalf("logs is %T, want list: %v", raw, raw)
	}
	out := make([]string, 0, len(list))
	for _, entry := range list {
		out = append(out, entry.(string))
	}
	return out
}

// The observation loop of the REPL contract: an intermediate step's console
// output must come back on the result as `logs`. Measured on 339 recorded
// episodes before this fix, 34 intermediate steps called console.log and every
// one received empty output, after which the model re-fetched data it already
// held.
func TestExecuteSurfacesConsoleLogsOnIntermediateStep(t *testing.T) {
	session := newTestSession(t)
	result := session.Execute(`const detail = await query_catalog({id: "table:app:main.accounts"});
console.log("cards:", detail.cards.length);`, nil)
	payload := payloadMap(t, result)
	logs := logsOf(t, payload)
	if len(logs) != 1 || !strings.Contains(logs[0], "cards:") || !strings.Contains(logs[0], "1") {
		t.Fatalf("intermediate step logs = %v, want the printed card count", logs)
	}
}

// Completion payloads carry the turn's logs too, mirroring the Python runtime.
func TestExecuteSurfacesConsoleLogsOnCompletion(t *testing.T) {
	session := newTestSession(t)
	result := session.Execute(`console.log("about to finalize");
await final("done", {ok: true});`, nil)
	payload := payloadMap(t, result)
	if logs := logsOf(t, payload); len(logs) != 1 || logs[0] != "about to finalize" {
		t.Fatalf("completion logs = %v", logs)
	}
}

// Logs are per turn: a second Execute must not replay the first turn's output.
func TestExecuteResetsLogsBetweenTurns(t *testing.T) {
	session := newTestSession(t)
	first := payloadMap(t, session.Execute(`console.log("turn one");`, nil))
	if logs := logsOf(t, first); len(logs) != 1 || logs[0] != "turn one" {
		t.Fatalf("first turn logs = %v", logs)
	}
	second := payloadMap(t, session.Execute(`const x = 1;`, nil))
	if logs := logsOf(t, second); logs != nil {
		t.Fatalf("silent second turn leaked logs = %v", logs)
	}
	third := payloadMap(t, session.Execute(`console.log("turn three");`, nil))
	if logs := logsOf(t, third); len(logs) != 1 || logs[0] != "turn three" {
		t.Fatalf("third turn logs = %v", logs)
	}
}

// A failed turn reports its error alone, matching the Python and C++ runtimes.
func TestExecuteErrorCarriesNoLogs(t *testing.T) {
	session := newTestSession(t)
	result := session.Execute(`console.log("before the throw");
throw new Error("boom");`, nil)
	payload := payloadMap(t, result)
	if payload["is_error"] != true {
		t.Fatalf("expected an error payload: %v", payload)
	}
	if _, ok := payload["logs"]; ok {
		t.Fatalf("error payload must not carry logs: %v", payload)
	}
}

func TestDetachedPromiseErrorsBelongToTheirTurn(t *testing.T) {
	session := newTestSession(t)
	first := payloadMap(t, session.Execute(`const kept = 42; void (async () => {
		await Promise.resolve();
		throw new Error("detached failure");
	})();`, nil))
	if first["is_error"] != true || !strings.Contains(fmt.Sprint(first["error"]), "detached failure") {
		t.Fatalf("first turn did not report its detached rejection: %v", first)
	}
	second := payloadMap(t, session.Execute(`console.log(kept);
		const rejection = Promise.reject(new Error("handled"));
		await Promise.resolve();
		await rejection.catch(() => {});
	`, nil))
	if logs := logsOf(t, second); second["is_error"] == true || len(logs) != 1 || logs[0] != "42" {
		t.Fatalf("second turn lost initialized state or reported a handled error: %v", second)
	}
}

func TestOldContinuationCannotDispatchDuringAnotherTurn(t *testing.T) {
	runtime := NewRuntime()
	var calls int
	runtime.RegisterHostCallable("external", func(ax.Value) (ax.Value, error) {
		calls++
		return nil, nil
	})
	session, err := runtime.CreateSession(nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	session.Execute(`const pending = new Promise(resolve => { releaseOld = resolve; });
		void pending.then(() => external({}));
	`, nil)
	next := payloadMap(t, session.Execute(`releaseOld(); await Promise.resolve(); external({});`, nil))
	if next["is_error"] == true || calls != 1 {
		t.Fatalf("second turn = %v, host dispatches = %d, want 1", next, calls)
	}
}

// Every sibling runtime's console shim defines warn/info/debug; an undefined
// method here turned a model's console.info into a TypeError that failed the
// whole turn.
func TestConsoleVariantsDoNotThrow(t *testing.T) {
	session := newTestSession(t)
	result := session.Execute(`console.warn("w"); console.info("i"); console.debug("d"); console.error("e");`, nil)
	payload := payloadMap(t, result)
	if payload["is_error"] == true {
		t.Fatalf("console variants threw: %v", payload)
	}
	logs := logsOf(t, payload)
	if len(logs) != 4 {
		t.Fatalf("console variants logs = %v, want all four captured", logs)
	}
}

// A single line over the diagnostics budget used to delete itself: the budget
// loop dropped entries until the total fit, and with one oversized entry that
// left nothing. To the actor that is indistinguishable from console.log doing
// nothing. Measured downstream: logging a 25KB discovery seed against the 16KB
// default produced no output at all, in 14 of 17 remaining blind steps.
func TestOversizedLogIsTruncatedNotDropped(t *testing.T) {
	session := newTestSession(t)
	result := session.Execute(`const big = "x".repeat(40000); console.log(big);`, nil)
	payload := payloadMap(t, result)
	logs := logsOf(t, payload)
	if len(logs) != 1 {
		t.Fatalf("oversized log produced %d entries, want it kept and trimmed: %v", len(logs), logs)
	}
	if !strings.Contains(logs[0], "truncated") || !strings.Contains(logs[0], "40000") {
		tail := logs[0]
		if len(tail) > 160 {
			tail = tail[len(tail)-160:]
		}
		t.Fatalf("truncated line must say what happened: %q", tail)
	}
	if len(logs[0]) > 16384 {
		t.Fatalf("truncated line is %d bytes, over the 16384 budget", len(logs[0]))
	}
	if !strings.HasPrefix(logs[0], "xxxx") {
		t.Fatalf("truncation must keep the head of the value: %q", logs[0][:40])
	}
}

// Many small lines still evict oldest-first, and the newest always survives.
func TestDiagnosticBudgetEvictsOldestAndKeepsNewest(t *testing.T) {
	session := newTestSession(t)
	result := session.Execute(`for (let i = 0; i < 40; i++) { console.log("line" + i + ":" + "y".repeat(1000)); }`, nil)
	payload := payloadMap(t, result)
	logs := logsOf(t, payload)
	if len(logs) == 0 {
		t.Fatal("budget eviction removed every line")
	}
	if !strings.HasPrefix(logs[len(logs)-1], "line39:") {
		t.Fatalf("newest line was evicted; last entry starts %q", logs[len(logs)-1][:12])
	}
	if total := len(strings.Join(logs, "\n")); total > 16384 {
		t.Fatalf("retained logs are %d bytes, over budget", total)
	}
}

func TestTruncateDiagnosticRespectsSmallBudgetsAndUTF8(t *testing.T) {
	line := strings.Repeat("界", 100)
	for _, limit := range []int{1, 5, 11, 12, 13, 17, 64} {
		got := truncateDiagnostic(line, limit)
		if len(got) > limit {
			t.Errorf("limit %d produced %d bytes: %q", limit, len(got), got)
		}
		if !utf8.ValidString(got) {
			t.Errorf("limit %d split a UTF-8 character: %q", limit, got)
		}
		if limit >= len("[truncated]") && !strings.Contains(got, "truncated") {
			t.Errorf("limit %d omitted the truncation marker: %q", limit, got)
		}
	}
	if got := truncateDiagnostic("short", 16); got != "short" {
		t.Errorf("short line changed to %q", got)
	}
}

func TestCodeAnalysisKeepsRegexAndDivisionBoundaries(t *testing.T) {
	session := newTestSession(t)
	cases := []struct {
		code string
		readsPayload bool
	}{
		{`const quote = /["']/; const parsed = JSON.parse(payload);`, true},
		{`const ratio = count++ / payload / 2;`, true},
		{`const ratio = "12" / payload / 2;`, true},
		{`const ratio = obj.of / payload / 2;`, true},
		{`const ratio = obj.#return / payload / 2;`, true},
		{`const ratio = 𐐀return / payload / 2;`, true},
		{`const ratio = \u{61}return / payload / 2;`, true},
		{`const pattern = /final(payload)|respond(other)/gi;`, false},
	}
	for _, tc := range cases {
		t.Run(tc.code, func(t *testing.T) {
			analysis := payloadMap(t, session.codeAnalysis(tc.code))
			encoded, err := json.Marshal(analysis["readVars"])
			if err != nil { t.Fatal(err) }
			if found := strings.Contains(string(encoded), `"payload"`); found != tc.readsPayload {
				t.Fatalf("readVars = %s, want reads payload = %v", encoded, tc.readsPayload)
			}
		})
	}
}

// plainGojaRuntime wraps Goja without declaring observation boundaries, the way
// a custom runtime built around the Goja session does (#930).
type plainGojaRuntime struct {
	inner   *Runtime
	options []map[string]ax.Value
}

func (r *plainGojaRuntime) Language() string          { return r.inner.Language() }
func (r *plainGojaRuntime) UsageInstructions() string { return r.inner.UsageInstructions() }
func (r *plainGojaRuntime) CreateSession(globals map[string]ax.Value, options map[string]ax.Value) (ax.CodeSession, error) {
	session, err := r.inner.CreateSession(globals, options)
	if err != nil {
		return nil, err
	}
	return &plainGojaSession{CodeSession: session, runtime: r}, nil
}

type plainGojaSession struct {
	ax.CodeSession
	runtime *plainGojaRuntime
}

func (s *plainGojaSession) Execute(code string, options map[string]ax.Value) ax.Value {
	seen := make(map[string]ax.Value, len(options))
	for key, value := range options {
		seen[key] = value
	}
	s.runtime.options = append(s.runtime.options, seen)
	return s.CodeSession.Execute(code, options)
}

// promptAfterLongLog runs one actor step that prints 20,000 characters and
// returns the text of the next model request, which shows that step's output.
func promptAfterLongLog(t *testing.T, runtime ax.CodeRuntime) string {
	t.Helper()
	var requests atomic.Int32
	var next string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if requests.Add(1) > 1 {
			var body struct {
				Messages []struct {
					Content string `json:"content"`
				} `json:"messages"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			if next == "" {
				for _, message := range body.Messages {
					next += message.Content + "\n"
				}
			}
			http.Error(w, "stop after the observed request", http.StatusUnauthorized)
			return
		}
		content, _ := json.Marshal(map[string]string{"javascriptCode": `console.log("x".repeat(20000));`})
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"role": "assistant", "content": string(content)}, "finish_reason": "stop"}}})
	}))
	defer server.Close()
	client := ax.NewOpenAICompatibleClient(ax.Object("base_url", server.URL, "api_key", "test", "model", "gpt-6-luna", "retry", ax.Object("max_retries", 0)))
	agent := ax.NewAgent("question:string -> answer:string", ax.Object("runtime", runtime, "directResponse", "off"))
	_, _ = agent.Forward(context.Background(), client, ax.Object("question", "Find reference"), nil)
	if next == "" {
		t.Fatal("the agent made no request after the long step")
	}
	return next
}

// printedRun returns how many of the printed x's the prompt kept and the text
// that follows them.
func printedRun(prompt string) (int, string) {
	start := strings.Index(prompt, "xxxxxxxxxx")
	if start < 0 {
		return 0, ""
	}
	end := start
	for end < len(prompt) && prompt[end] == 'x' {
		end++
	}
	rest := prompt[end:]
	if len(rest) > 120 {
		rest = rest[:120]
	}
	return end - start, rest
}

// A step output over the observation limit is cut to it and says so: from what
// size, and what to do next. A bare "..." left the model with output that just
// stopped (#930).
func TestLongStepOutputSaysItWasCutAndHow(t *testing.T) {
	kept, rest := printedRun(promptAfterLongLog(t, NewRuntime()))
	const notice = "\n[truncated from 20000 bytes; log a slice or fewer fields instead]"
	if kept == 0 || kept+len(notice) > 12000 || !strings.HasPrefix(rest, notice) {
		t.Fatalf("kept %d characters then %q, want a cut within the 12000 default ending with %q", kept, rest, notice)
	}
}

// A runtime that does not declare observation boundaries keeps its own output
// limit, Goja's 16,384-byte line bound here, as before 25.4.14 (#930).
func TestRuntimeWithoutObservationBoundariesKeepsItsOwnOutputLimit(t *testing.T) {
	runtime := &plainGojaRuntime{inner: NewRuntime()}
	kept, rest := printedRun(promptAfterLongLog(t, runtime))
	if len(runtime.options) == 0 {
		t.Fatal("the runtime was never asked to execute")
	}
	for _, options := range runtime.options {
		for _, key := range []string{"observationChars", "agentCallables"} {
			if value, ok := options[key]; ok {
				t.Fatalf("execute options carried %s = %v to a runtime without observation boundaries", key, value)
			}
		}
	}
	const notice = " [truncated from 20000 bytes; log a slice or fewer fields instead]"
	if kept+len(notice) != 16384 || !strings.HasPrefix(rest, notice) {
		t.Fatalf("kept %d characters then %q, want Goja's own 16384-byte cut and its notice", kept, rest)
	}
}

func completionArgs(t *testing.T, result ax.Value) (string, []ax.Value) {
	t.Helper()
	payload := payloadMap(t, result)
	if payload["is_error"] == true {
		t.Fatalf("turn failed: %v", payload)
	}
	args, _ := payload["args"].([]ax.Value)
	return fmt.Sprint(payload["type"]), args
}

// TS's final() throws AxAgentProtocolCompletionSignal, so the first final()
// reached ends the program. A later fallback final() must not replace it
// (issue #967).
func TestFirstFinalEndsTheProgram(t *testing.T) {
	session := newTestSession(t)
	result := session.Execute(`if (true) { await final('FIRST', {a: 1}); }
console.log('after final');
await final({status: 'blocked', answer: 'SECOND'});`, nil)
	kind, args := completionArgs(t, result)
	if kind != "final" || len(args) == 0 || args[0] != "FIRST" {
		t.Fatalf("completion = %v %v, want the FIRST final", kind, args)
	}
	if logs, ok := payloadMap(t, result)["logs"]; ok {
		t.Fatalf("code after final() ran: logs = %v", logs)
	}
}

func TestAskClarificationAndRespondEndTheProgram(t *testing.T) {
	for _, code := range []string{
		`await askClarification('Which account?'); await final('LATER');`,
		`await respond('Answer directly'); await final('LATER');`,
	} {
		session := newTestSession(t)
		kind, _ := completionArgs(t, session.Execute(code, nil))
		if kind == "final" {
			t.Fatalf("%s: a later final() replaced the first completion", code)
		}
	}
}

// As in TS, the signal is catchable, and a completion recorded earlier in the
// turn wins over a later error or an un-awaited final()'s rejection.
func TestCompletionSignalIsCatchableAndWinsOverLaterErrors(t *testing.T) {
	session := newTestSession(t)
	kind, args := completionArgs(t, session.Execute(`let caught = '';
try { await final('KEPT'); } catch (e) { caught = e.name; }
console.log(caught);
throw new Error('later failure');`, nil))
	if kind != "final" || args[0] != "KEPT" {
		t.Fatalf("completion = %v %v, want KEPT", kind, args)
	}
	session = newTestSession(t)
	kind, args = completionArgs(t, session.Execute(`void (async () => { await final('DETACHED'); })();
await query_catalog({});`, nil))
	if kind != "final" || args[0] != "DETACHED" {
		t.Fatalf("completion = %v %v, want DETACHED", kind, args)
	}
}

// The distiller's final(task, evidence) still keeps the evidence even though
// final() no longer returns.
func TestFinalStillKeepsDistillerEvidence(t *testing.T) {
	session := newTestSession(t)
	completionArgs(t, session.Execute(`await final('hand off', {rows: [1, 2]});`, nil))
	next := payloadMap(t, session.Execute(`console.log(String(distilledContext.rows.length));`, nil))
	if logs := logsOf(t, next); len(logs) != 1 || logs[0] != "2" {
		t.Fatalf("distilledContext after final = %v", next)
	}
}

func TestSessionBootstrapKeepsStateAndHostBindingsIsolated(t *testing.T) {
	for i := 0; i < 8; i++ {
		t.Run(fmt.Sprint(i), func(t *testing.T) {
			t.Parallel()
			runtime := NewRuntime(WithCallable("lookup.value", func(ax.Value) (ax.Value, error) {
				return i, nil
			}))
			session, err := runtime.CreateSession(nil, nil)
			if err != nil {
				t.Fatal(err)
			}
			defer session.Close()
			for turn := 1; turn <= 2; turn++ {
				result := session.Execute(`
globalThis.marker = (globalThis.marker || 0) + 1;
console.log(marker);
console.log(lookup.value({}));`, nil)
				logs := logsOf(t, payloadMap(t, result))
				if len(logs) != 2 || logs[0] != fmt.Sprint(turn) || logs[1] != fmt.Sprint(i) {
					t.Fatalf("session logs = %v, want marker %d and callable result %d", logs, turn, i)
				}
			}
			if session.(*Session).codeAnalysis("const counter = 1;") == nil {
				t.Fatal("missing session analysis")
			}
		})
	}
}
