package axir

import (
	"encoding/json"
	"strings"
	"testing"
)

const inputShapeSchema = `{
  "options": {
    "constructor.catalog": {"required": false, "kind": "array", "items": {"kind": "ref", "type": "Entry"}},
    "constructor.inline": {"required": false, "kind": "array", "items": {"kind": "ref", "type": "Entry"}}
  },
  "types": {
    "Entry": {"kind": "object", "fields": {
      "id": {"required": true, "kind": "union", "of": [{"kind": "string"}, {"kind": "number"}]},
      "name": {"required": true, "kind": "string"},
      "content": {"required": false, "kind": "string"}
    }}
  }
}`

// The factory reads both options, the camelCase key first and a snake_case
// alias whose default is the camelCase value, as agent.axir does.
const inputShapeFactory = `  op core.func @factory {
    type signature = "(json) -> json"
    body @entry(%options: json) {
      %empty = core.list
      %catalog_camel = core.get %options["catalog"] default %empty
      %catalog_raw = core.get %options["catalog_snake"] default %catalog_camel
      %catalog = core.call @normalize_catalog(%catalog_raw)
      %inline = core.get %options["inline"] default %empty
      %kept = core.call @normalize_inline(%inline)
      %out = core.map
      core.set %out["catalog"] = %catalog
      core.set %out["inline"] = %kept
      core.return %out
    }
  }

  op core.func @normalize_catalog {
    type signature = "(json) -> json"
    body @entry(%catalog: json) {
      %out = core.list
      core.for %raw in %catalog {
        %normalized = core.call @normalize_entry(%raw)
        %valid = core.type_is %normalized type "object"
        core.if %valid {
          core.append %out, %normalized
        }
      }
      core.return %out
    }
  }

  op core.func @normalize_inline {
    type signature = "(json) -> json"
    body @entry(%items: json) {
      %out = core.list
      core.for %item in %items {
        %doc = core.map
        %name = core.get %item["name"] default null
        %name_ok = core.type_is %name type "string"
        core.if %name_ok {
          core.set %doc["name"] = %name
          core.append %out, %doc
        }
      }
      core.return %out
    }
  }
`

// Like the pre-#943 skills catalog: the entry needs name and content.
const strictEntry = `  op core.func @normalize_entry {
    type signature = "(json) -> json"
    body @entry(%entry: json) {
      %is_map = core.type_is %entry type "object"
      core.if %is_map {
      } else {
        %none = core.call intrinsic.none()
        core.return %none
      }
      %name_raw = core.get %entry["name"] default null
      %content = core.get %entry["content"] default null
      %id = core.get %entry["id"] default null
      %name_is_string = core.type_is %name_raw type "string"
      %content_is_string = core.type_is %content type "string"
      %id_is_string = core.type_is %id type "string"
      %valid_types = core.call intrinsic.and(%name_is_string, %content_is_string)
      core.if %valid_types {
      } else {
        %none = core.call intrinsic.none()
        core.return %none
      }
      %id_bad = core.call intrinsic.not(%id_is_string)
      core.if %id_bad {
        %none = core.call intrinsic.none()
        core.return %none
      }
      %name = core.string_trim %name_raw
      %name_empty = core.call intrinsic.eq(%name, "")
      core.if %name_empty {
        %none = core.call intrinsic.none()
        core.return %none
      }
      %out = core.map
      core.set %out["name"] = %name
      core.return %out
    }
  }
`

// Like the fixed normalizer: content is copied only when it is a string.
const lenientEntry = `  op core.func @normalize_entry {
    type signature = "(json) -> json"
    body @entry(%entry: json) {
      %name_raw = core.get %entry["name"] default null
      %name_is_string = core.type_is %name_raw type "string"
      core.if %name_is_string {
      } else {
        %none = core.call intrinsic.none()
        core.return %none
      }
      %out = core.map
      core.set %out["name"] = %name_raw
      %content = core.get %entry["content"] default null
      %content_is_string = core.type_is %content type "string"
      core.if %content_is_string {
        core.set %out["content"] = %content
      }
      core.return %out
    }
  }
`

func inputShapeFixture(t *testing.T, entry string) (Bundle, ShapeSchema) {
	t.Helper()
	bundle, _ := parseTypeFixture(t, typeFixture(inputShapeFactory+"\n"+entry))
	var schema ShapeSchema
	if err := json.Unmarshal([]byte(inputShapeSchema), &schema); err != nil {
		t.Fatal(err)
	}
	return bundle, schema
}

func findingsFor(report InputShapeReport, path string) []InputShapeFinding {
	var out []InputShapeFinding
	for _, f := range report.Findings {
		if f.Path == path {
			out = append(out, f)
		}
	}
	return out
}

func TestInputShapesFlagsDroppedOptionalField(t *testing.T) {
	bundle, schema := inputShapeFixture(t, strictEntry)
	report := CheckInputShapes(bundle, schema, []string{"constructor.catalog"})

	if len(report.Bindings) != 1 || report.Bindings[0].Op != "normalize_catalog" {
		t.Fatalf("bindings = %+v", report.Bindings)
	}
	if got := strings.Join(report.Bindings[0].Keys, ","); got != "catalog,catalog_snake" {
		t.Fatalf("keys = %s", got)
	}
	content := findingsFor(report, ".content")
	if len(content) != 1 || content[0].Severity != "error" || !strings.Contains(content[0].Message, "@normalize_catalog -> @normalize_entry drops the entry when \"content\" is missing, but TypeScript marks it optional") {
		t.Fatalf("content findings = %+v", content)
	}
	id := findingsFor(report, ".id")
	if len(id) != 1 || !strings.Contains(id[0].Message, "unless \"id\" is a string, but TypeScript also allows number") {
		t.Fatalf("id findings = %+v", id)
	}
	// name is required in TS: requiring it (non-empty) is not a finding.
	if got := findingsFor(report, ".name"); len(got) != 0 {
		t.Fatalf("name findings = %+v", got)
	}
}

func TestInputShapesAcceptsLenientNormalizer(t *testing.T) {
	bundle, schema := inputShapeFixture(t, lenientEntry)
	report := CheckInputShapes(bundle, schema, []string{"constructor.catalog"})
	if len(report.Findings) != 0 {
		t.Fatalf("findings = %+v", report.Findings)
	}
	if len(report.Checked) != 1 || !strings.Contains(report.Checked[0], "per entry: @normalize_entry") || !strings.Contains(report.Checked[0], "name:string") {
		t.Fatalf("summary = %v", report.Checked)
	}
}

func TestInputShapesInlineLoopGuard(t *testing.T) {
	bundle, schema := inputShapeFixture(t, lenientEntry)
	report := CheckInputShapes(bundle, schema, []string{"constructor.inline"})
	// name is required, so the inline guard is fine; setting a field on the
	// loop-local %doc must not count as keeping the entry.
	if len(report.Findings) != 0 {
		t.Fatalf("findings = %+v", report.Findings)
	}
	if len(report.Checked) != 1 || !strings.HasSuffix(report.Checked[0], "IR keeps an entry only with name:string") {
		t.Fatalf("summary = %v", report.Checked)
	}
	schema.Types["Entry"].Fields["name"] = ShapeNode{Kind: "string"}
	report = CheckInputShapes(bundle, schema, []string{"constructor.inline"})
	if got := findingsFor(report, ".name"); len(got) != 1 || !strings.Contains(got[0].Message, "@normalize_inline drops the entry when \"name\" is missing") {
		t.Fatalf("findings = %+v", report.Findings)
	}
}
