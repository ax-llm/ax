package axir

import (
	"strings"
	"testing"
)

// json.parse of a literal goes through the Rust runtime's per-thread cache,
// and a parse read by one core.get copies only that entry.
func TestRustEmitsCachedJSONConstants(t *testing.T) {
	model := auditModel(t)
	files := emitFilesForAudit(t, model, "rust", EmitRust)
	lib := files["src/lib.rs"]
	if strings.Contains(lib, `core_json_parse(&[CoreValue::from("{`) {
		t.Fatal("a constant JSON object is still parsed on every call")
	}
	start := strings.Index(lib, "\nfn provider_descriptor(")
	if start < 0 {
		t.Fatal("provider_descriptor not emitted")
	}
	body := lib[start : start+strings.Index(lib[start+1:], "\n}\n")+1]
	if !strings.Contains(body, "core_json_parse_constant_get(") {
		t.Fatalf("provider_descriptor should copy one descriptor from the cached table:\n%s", body[:min(len(body), 600)])
	}
	if !strings.Contains(lib, "core_json_parse_constant(") {
		t.Fatal("no whole-constant cached parses emitted")
	}
}
