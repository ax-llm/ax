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
