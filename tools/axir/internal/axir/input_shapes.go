package axir

// Input-shape check (prototype; see docs/AXIR_INPUT_SHAPE_CHECKS.md).
//
// IR ops take user options as untyped `json`, and the five ports read them
// from plain maps, so a port user can pass any shape. TypeScript users are
// held to the option types, and the cross-language fixtures are recorded by
// running TypeScript, so no fixture ever exercises a shape the types forbid.
// When an IR normalizer is stricter than the TypeScript type (for example it
// drops a list entry whose optional field is missing, ax-llm/ax#941), every
// port silently loses that input and no test notices.
//
// This check reads the option schema generated from the TypeScript types
// (ir/axcore/data/agent-option-schema.json), finds the IR ops each option
// flows into, and reports guards that drop an entry for lacking a field the
// schema calls optional, or for a value type the schema allows.

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strings"
)

// ShapeSchema mirrors ir/axcore/data/agent-option-schema.json.
type ShapeSchema struct {
	Options map[string]ShapeNode `json:"options"`
	Types   map[string]ShapeNode `json:"types"`
}

type ShapeNode struct {
	Kind     string               `json:"kind"`
	Required bool                 `json:"required"`
	Type     string               `json:"type,omitempty"`
	Values   []interface{}        `json:"values,omitempty"`
	Of       []ShapeNode          `json:"of,omitempty"`
	Items    *ShapeNode           `json:"items,omitempty"`
	Entries  *ShapeNode           `json:"entries,omitempty"`
	Fields   map[string]ShapeNode `json:"fields,omitempty"`
}

func LoadShapeSchema(file string) (ShapeSchema, error) {
	var schema ShapeSchema
	data, err := os.ReadFile(file)
	if err != nil {
		return schema, err
	}
	if err := json.Unmarshal(data, &schema); err != nil {
		return schema, fmt.Errorf("%s: %w", file, err)
	}
	return schema, nil
}

func (s ShapeSchema) resolve(node ShapeNode) ShapeNode {
	for i := 0; node.Kind == "ref" && i < 16; i++ {
		target, ok := s.Types[node.Type]
		if !ok {
			return node
		}
		required := node.Required
		node = target
		node.Required = required
	}
	return node
}

// irKinds returns the core.type_is names a schema value can satisfy.
func (s ShapeSchema) irKinds(node ShapeNode) map[string]bool {
	node = s.resolve(node)
	out := map[string]bool{}
	switch node.Kind {
	case "string", "number", "boolean", "null":
		out[node.Kind] = true
	case "array":
		out["list"] = true
	case "object", "map", "host_object", "function":
		out["object"] = true
	case "enum":
		for _, value := range node.Values {
			switch value.(type) {
			case string:
				out["string"] = true
			case float64:
				out["number"] = true
			case bool:
				out["boolean"] = true
			}
		}
	case "union":
		for _, part := range node.Of {
			for kind := range s.irKinds(part) {
				out[kind] = true
			}
		}
	default:
		out["*"] = true
	}
	return out
}

type InputShapeFinding struct {
	Severity string `json:"severity"`
	Option   string `json:"option,omitempty"`
	Path     string `json:"path,omitempty"`
	Message  string `json:"message"`
	File     string `json:"file,omitempty"`
	Line     int    `json:"line,omitempty"`
}

func (f InputShapeFinding) String() string {
	loc := ""
	if f.File != "" {
		loc = fmt.Sprintf("%s:%d: ", f.File, f.Line)
	}
	subject := f.Option
	if f.Path != "" {
		subject += " " + f.Path
	}
	if subject != "" {
		subject += ": "
	}
	return fmt.Sprintf("%s%s: %s%s", loc, f.Severity, subject, f.Message)
}

// OptionBinding is an IR op that receives an option value.
type OptionBinding struct {
	Option string   // schema key, e.g. constructor.skillsCatalog
	Keys   []string // map keys the IR reads it from (camelCase and aliases)
	Op     string   // callee symbol, without @
	Arg    int
	File   string
	Line   int
}

type InputShapeReport struct {
	Bindings []OptionBinding
	Findings []InputShapeFinding
	Checked  []string // human-readable summary lines
}

type funcOp struct {
	op   Operation
	file string
}

func indexFuncOps(bundle Bundle) map[string]funcOp {
	out := map[string]funcOp{}
	var walk func([]Operation, string)
	walk = func(ops []Operation, file string) {
		for _, op := range ops {
			if op.Symbol != "" && len(op.Regions) > 0 {
				out[Symbol(op.Symbol)] = funcOp{op: op, file: file}
			}
			walk(op.Ops, file)
		}
	}
	for _, module := range bundle.Modules {
		walk(module.Ops, module.File)
	}
	return out
}

func entryBlock(op Operation) (Block, bool) {
	for _, region := range op.Regions {
		if region.Name == "body" && len(region.Blocks) > 0 {
			return region.Blocks[0], true
		}
	}
	return Block{}, false
}

// forEachOp visits every op in a body, nested regions included.
func forEachOp(ops []Operation, visit func(Operation)) {
	for _, op := range ops {
		visit(op)
		for _, region := range op.Regions {
			for _, block := range region.Blocks {
				forEachOp(block.Ops, visit)
			}
		}
	}
}

func attrRef(op Operation, name string) string {
	attr, ok := Attr(op, name)
	if !ok {
		return ""
	}
	if s, ok := attr.Value.(string); ok && strings.HasPrefix(s, "%") {
		return s
	}
	return ""
}

func attrLiteralString(op Operation, name string) (string, bool) {
	attr, ok := Attr(op, name)
	if !ok {
		return "", false
	}
	switch v := attr.Value.(type) {
	case QuotedString:
		return string(v), true
	case string:
		if strings.HasPrefix(v, "%") || strings.HasPrefix(v, "@") {
			return "", false
		}
		return v, true
	}
	return "", false
}

func callArgs(op Operation) []interface{} {
	attr, ok := Attr(op, "args")
	if !ok {
		return nil
	}
	return attr.Values
}

func optionKey(option string) string {
	if i := strings.Index(option, "."); i >= 0 {
		return option[i+1:]
	}
	return option
}

func snakeCase(name string) string {
	var b strings.Builder
	for i, r := range name {
		if r >= 'A' && r <= 'Z' {
			if i > 0 {
				b.WriteByte('_')
			}
			b.WriteRune(r - 'A' + 'a')
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

// FindOptionBindings follows an option from the `core.get %x["key"]` that
// reads it (and the snake_case alias read whose default is that value) to
// the IR calls that receive it.
func FindOptionBindings(bundle Bundle, option string) []OptionBinding {
	key := optionKey(option)
	keys := map[string]bool{key: true, snakeCase(key): true}
	var out []OptionBinding
	seen := map[string]bool{}
	for name, fn := range indexFuncOps(bundle) {
		block, ok := entryBlock(fn.op)
		if !ok {
			continue
		}
		tracked := map[string]bool{}
		readKeys := map[string]bool{}
		forEachOp(block.Ops, func(op Operation) {
			switch op.Name {
			case "core.get":
				result := attrRef(op, "result")
				if k, ok := attrLiteralString(op, "key"); ok && keys[k] {
					tracked[result] = true
					readKeys[k] = true
				}
				if def := attrRef(op, "default"); def != "" && tracked[def] {
					tracked[result] = true
					if k, ok := attrLiteralString(op, "key"); ok {
						readKeys[k] = true
					}
				}
			case "core.let":
				if tracked[attrRef(op, "value")] {
					tracked[attrRef(op, "result")] = true
				}
			case "core.call":
				callee := AttrString(op, "callee")
				if !strings.HasPrefix(callee, "@") {
					return
				}
				for i, arg := range callArgs(op) {
					if s, ok := arg.(string); ok && tracked[s] {
						id := fmt.Sprintf("%s>%s#%d", name, callee, i)
						if seen[id] {
							continue
						}
						seen[id] = true
						var ks []string
						for k := range readKeys {
							ks = append(ks, k)
						}
						sort.Strings(ks)
						out = append(out, OptionBinding{
							Option: option, Keys: ks, Op: Symbol(callee), Arg: i,
							File: fn.file, Line: op.Line,
						})
					}
				}
			}
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Op != out[j].Op {
			return out[i].Op < out[j].Op
		}
		return out[i].Line < out[j].Line
	})
	return out
}

// guardTest describes what a boolean SSA value tests about the input.
type guardTest struct {
	field   string // "" means the whole value
	kind    string // core.type_is name, or "empty" for == ""
	negated bool
	call    string // set when the test is "callee(input) is an object"
}

// guardExpr is one test, or an and/or of tests (from intrinsic.and/or).
type guardExpr struct {
	op    string // "", "and", "or"
	atoms []guardTest
}

func single(t guardTest) guardExpr { return guardExpr{atoms: []guardTest{t}} }

func (e guardExpr) negate() guardExpr {
	out := guardExpr{op: e.op}
	switch e.op {
	case "and":
		out.op = "or"
	case "or":
		out.op = "and"
	}
	for _, atom := range e.atoms {
		atom.negated = !atom.negated
		out.atoms = append(out.atoms, atom)
	}
	return out
}

// mustHoldAtoms returns the atoms that must each hold `want` for the input
// to survive a guard that keeps it only when the expression equals `want`.
func (e guardExpr) mustHoldAtoms(want bool) ([]guardTest, []bool, bool) {
	switch {
	case e.op == "" || (e.op == "and" && want) || (e.op == "or" && !want):
		wants := make([]bool, len(e.atoms))
		for i := range wants {
			wants[i] = want
		}
		return e.atoms, wants, true
	}
	return nil, nil, false // an and that must be false (or an or that must be true): no single field is forced
}

// requirement is a condition an input must meet or the IR drops it.
type requirement struct {
	field string
	kind  string // type name the field must have, or "non-empty"
	via   []string
	file  string
	line  int
}

type guardScope struct {
	index   map[string]funcOp
	visited map[string]bool
}

// blockDrops reports whether a block's own ops end the value: return a none
// value (entry normalizers) or continue (inline loop guards).
func blockDrops(block Block, allowContinue bool) bool {
	none := map[string]bool{}
	for _, op := range block.Ops {
		switch op.Name {
		case "core.call":
			if AttrString(op, "callee") == "intrinsic.none" {
				none[attrRef(op, "result")] = true
			}
		case "core.return":
			value, present := attrMaybe(op, "value")
			if !present || value == nil {
				return true
			}
			if s, ok := value.(string); ok && none[s] {
				return true
			}
		case "core.continue":
			if allowContinue {
				return true
			}
		}
	}
	return false
}

func blockEmpty(block Block) bool { return len(block.Ops) == 0 }

func ifBranches(op Operation) (then Block, els Block) {
	for _, region := range op.Regions {
		if len(region.Blocks) == 0 {
			continue
		}
		switch region.Name {
		case "then":
			then = region.Blocks[0]
		case "else":
			els = region.Blocks[0]
		}
	}
	return then, els
}

// guardRequirements scans the unconditional ops of a block for guards on
// `input` that drop it, and returns what each guard requires.
//
// loopLocals is nil for an entry normalizer. For a loop body it holds the
// values defined inside the body, so that storing into one of them (setting
// a field on the entry being built) is not mistaken for keeping the entry.
func (g guardScope) guardRequirements(ops []Operation, input, file string, via []string, loopLocals map[string]bool) []requirement {
	allowContinue := loopLocals != nil
	fieldOf := map[string]string{} // SSA value -> input field it holds
	tests := map[string]guardExpr{}
	calls := map[string]string{} // SSA value -> callee applied to input
	var out []requirement
	var scan func([]Operation)
	scan = func(ops []Operation) {
		for _, op := range ops {
			result := attrRef(op, "result")
			switch op.Name {
			case "core.get":
				if attrRef(op, "target") == input {
					if k, ok := attrLiteralString(op, "key"); ok {
						fieldOf[result] = k
					}
				}
			case "core.string_trim":
				if f, ok := fieldOf[attrRef(op, "value")]; ok {
					fieldOf[result] = f
				}
			case "core.type_is":
				value := attrRef(op, "value")
				kind := AttrString(op, "type")
				if value == input {
					tests[result] = single(guardTest{kind: kind})
				} else if f, ok := fieldOf[value]; ok {
					tests[result] = single(guardTest{field: f, kind: kind})
				} else if callee, ok := calls[value]; ok && kind == "object" {
					tests[result] = single(guardTest{call: callee})
				}
			case "core.call":
				callee := AttrString(op, "callee")
				args := callArgs(op)
				switch {
				case callee == "intrinsic.not" && len(args) == 1:
					if s, ok := args[0].(string); ok {
						if t, ok := tests[s]; ok {
							tests[result] = t.negate()
						}
					}
				case (callee == "intrinsic.and" || callee == "intrinsic.or") && len(args) >= 2:
					combined := guardExpr{op: strings.TrimPrefix(callee, "intrinsic.")}
					complete := true
					for _, arg := range args {
						s, _ := arg.(string)
						t, ok := tests[s]
						if !ok || (t.op != "" && t.op != combined.op) {
							complete = false
							break
						}
						combined.atoms = append(combined.atoms, t.atoms...)
					}
					if complete {
						tests[result] = combined
					}
				case (callee == "intrinsic.eq" || callee == "intrinsic.ne") && len(args) == 2:
					if s, ok := args[0].(string); ok {
						if f, ok := fieldOf[s]; ok && args[1] == "" {
							tests[result] = single(guardTest{field: f, kind: "empty", negated: callee == "intrinsic.ne"})
						}
					}
				case strings.HasPrefix(callee, "@") && len(args) == 1 && args[0] == input:
					calls[result] = Symbol(callee)
				}
			case "core.if":
				t, ok := tests[attrRef(op, "condition")]
				if !ok {
					continue
				}
				then, els := ifBranches(op)
				var survivesWhen bool // value the condition must have for the input to survive
				keepsInside := false
				switch {
				case blockDrops(then, allowContinue):
					survivesWhen = false
				case blockEmpty(then) && blockDrops(els, allowContinue):
					survivesWhen = true
				case allowContinue && blockEmpty(els) && blockKeeps(then, loopLocals):
					// Loop body that only stores the entry inside the then
					// branch: entries failing the test are skipped.
					survivesWhen = true
					keepsInside = true
				default:
					continue
				}

				atoms, wants, ok := t.mustHoldAtoms(survivesWhen)
				if !ok {
					atoms = nil
				}
				for i, atom := range atoms {
					holds := wants[i]
					if atom.negated {
						holds = !holds
					}
					switch {
					case atom.call != "" && holds:
						out = append(out, g.entryRequirements(atom.call, append(append([]string{}, via...), atom.call))...)
					case atom.field == "":
						// whole-value type guard (entry must be an object): TS agrees.
					case atom.kind == "empty" && !holds:
						out = append(out, requirement{field: atom.field, kind: "non-empty", via: via, file: file, line: op.Line})
					case atom.kind != "empty" && holds:
						out = append(out, requirement{field: atom.field, kind: atom.kind, via: via, file: file, line: op.Line})
					}
				}
				if keepsInside {
					scan(then.Ops)
				}
			}
		}
	}
	scan(ops)
	return out
}

// blockKeeps reports whether a block (or a block nested in it) stores a
// value into a collection that outlives the loop body (core.set or
// core.append on a value not defined in the body): the keep path.
func blockKeeps(block Block, loopLocals map[string]bool) bool {
	keeps := false
	forEachOp(block.Ops, func(op Operation) {
		if op.Name == "core.set" || op.Name == "core.append" {
			if target := attrRef(op, "target"); target != "" && !loopLocals[target] {
				keeps = true
			}
		}
	})
	return keeps
}

// definedIn returns every value a block defines (op results, loop items).
func definedIn(ops []Operation) map[string]bool {
	out := map[string]bool{}
	forEachOp(ops, func(op Operation) {
		for _, name := range []string{"result", "item"} {
			if ref := attrRef(op, name); ref != "" {
				out[ref] = true
			}
		}
	})
	return out
}

// entryRequirements analyses an op that normalizes one entry and returns a
// none value for entries it drops.
func (g guardScope) entryRequirements(symbol string, via []string) []requirement {
	if g.visited[symbol] {
		return nil
	}
	g.visited[symbol] = true
	defer delete(g.visited, symbol)
	fn, ok := g.index[symbol]
	if !ok {
		return nil
	}
	block, ok := entryBlock(fn.op)
	if !ok || len(block.Args) == 0 {
		return nil
	}
	input := "%" + strings.TrimPrefix(block.Args[0].Name, "%")
	return g.guardRequirements(block.Ops, input, fn.file, via, nil)
}

// listElementRequirements analyses an op that takes a list option and keeps
// some of its entries: inline guards in `core.for` bodies, and per-entry
// normalizer calls whose non-object result is skipped.
func (g guardScope) listElementRequirements(symbol string, arg int, via []string) ([]requirement, []string) {
	fn, ok := g.index[symbol]
	if !ok {
		return nil, nil
	}
	block, ok := entryBlock(fn.op)
	if !ok || arg >= len(block.Args) {
		return nil, nil
	}
	list := "%" + strings.TrimPrefix(block.Args[arg].Name, "%")
	var out []requirement
	var normalizers []string
	forEachOp(block.Ops, func(op Operation) {
		if op.Name != "core.for" || attrRef(op, "in") != list {
			return
		}
		item := attrRef(op, "item")
		for _, region := range op.Regions {
			for _, body := range region.Blocks {
				out = append(out, g.guardRequirements(body.Ops, item, fn.file, via, definedIn(body.Ops))...)
				results := map[string]string{}
				forEachOp(body.Ops, func(inner Operation) {
					switch inner.Name {
					case "core.call":
						callee := AttrString(inner, "callee")
						args := callArgs(inner)
						if strings.HasPrefix(callee, "@") && len(args) == 1 && args[0] == item {
							results[attrRef(inner, "result")] = Symbol(callee)
						}
					case "core.type_is":
						if callee, ok := results[attrRef(inner, "value")]; ok && AttrString(inner, "type") == "object" {
							normalizers = append(normalizers, callee)
							out = append(out, g.entryRequirements(callee, append(append([]string{}, via...), callee))...)
						}
					}
				})
			}
		}
	})
	return out, normalizers
}

// CheckInputShapes runs the check for the given schema options (all array-
// of-object and object options when none are named).
func CheckInputShapes(bundle Bundle, schema ShapeSchema, options []string) InputShapeReport {
	var report InputShapeReport
	scope := guardScope{index: indexFuncOps(bundle), visited: map[string]bool{}}
	if len(options) == 0 {
		for name := range schema.Options {
			options = append(options, name)
		}
		sort.Strings(options)
	}
	for _, option := range options {
		node, ok := schema.Options[option]
		if !ok {
			report.Findings = append(report.Findings, InputShapeFinding{Severity: "error", Option: option, Message: "not in the option schema"})
			continue
		}
		node = schema.resolve(node)
		var element ShapeNode
		isList := false
		switch node.Kind {
		case "array":
			if node.Items == nil {
				continue
			}
			element = schema.resolve(*node.Items)
			isList = true
		case "object":
			element = node
		default:
			continue
		}
		if element.Kind != "object" {
			continue
		}
		bindings := FindOptionBindings(bundle, option)
		report.Bindings = append(report.Bindings, bindings...)
		var reqs []requirement
		var normalizers []string
		for _, b := range bindings {
			via := []string{b.Op}
			if isList {
				r, n := scope.listElementRequirements(b.Op, b.Arg, via)
				reqs = append(reqs, r...)
				normalizers = append(normalizers, n...)
			} else {
				reqs = append(reqs, scope.entryRequirements(b.Op, via)...)
			}
		}
		report.Findings = append(report.Findings, compareRequirements(schema, option, element, reqs, isList)...)
		if len(bindings) > 0 {
			var ops []string
			for _, b := range bindings {
				ops = append(ops, "@"+b.Op)
			}
			summary := fmt.Sprintf("%s -> %s", option, strings.Join(uniqueStrings(ops), ", "))
			if len(normalizers) > 0 {
				summary += fmt.Sprintf(" (per entry: @%s)", strings.Join(uniqueStrings(normalizers), ", @"))
			}
			var fields []string
			for _, r := range uniqueRequirements(reqs) {
				fields = append(fields, r.field+":"+r.kind)
			}
			if len(fields) > 0 {
				summary += "; IR keeps an entry only with " + strings.Join(fields, ", ")
			}
			report.Checked = append(report.Checked, summary)
		}
	}
	return report
}

func compareRequirements(schema ShapeSchema, option string, element ShapeNode, reqs []requirement, isList bool) []InputShapeFinding {
	var out []InputShapeFinding
	for _, r := range uniqueRequirements(reqs) {
		where := "@" + strings.Join(r.via, " -> @")
		dropping := "ignores the option"
		if isList {
			dropping = "drops the entry"
		}
		field, known := element.Fields[r.field]
		path := "." + r.field
		switch {
		case !known:
			out = append(out, InputShapeFinding{
				Severity: "warning", Option: option, Path: path, File: r.file, Line: r.line,
				Message: fmt.Sprintf("%s %s unless %q is %s, but the TypeScript type has no such field", where, dropping, r.field, r.kind),
			})
		case r.kind == "non-empty":
			if !field.Required {
				out = append(out, InputShapeFinding{
					Severity: "error", Option: option, Path: path, File: r.file, Line: r.line,
					Message: fmt.Sprintf("%s %s when %q is missing or empty, but TypeScript marks it optional", where, dropping, r.field),
				})
			}
		case !field.Required:
			out = append(out, InputShapeFinding{
				Severity: "error", Option: option, Path: path, File: r.file, Line: r.line,
				Message: fmt.Sprintf("%s %s when %q is missing, but TypeScript marks it optional", where, dropping, r.field),
			})
		default:
			kinds := schema.irKinds(field)
			if kinds["*"] {
				continue
			}
			var extra []string
			for kind := range kinds {
				if kind != r.kind {
					extra = append(extra, kind)
				}
			}
			sort.Strings(extra)
			if len(extra) > 0 {
				out = append(out, InputShapeFinding{
					Severity: "error", Option: option, Path: path, File: r.file, Line: r.line,
					Message: fmt.Sprintf("%s %s unless %q is a %s, but TypeScript also allows %s", where, dropping, r.field, r.kind, strings.Join(extra, ", ")),
				})
			}
		}
	}
	return out
}

func uniqueRequirements(reqs []requirement) []requirement {
	seen := map[string]bool{}
	var out []requirement
	for _, r := range reqs {
		key := r.field + "\x00" + r.kind + "\x00" + strings.Join(r.via, ">")
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, r)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].field < out[j].field })
	return out
}

func uniqueStrings(values []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, v := range values {
		if !seen[v] {
			seen[v] = true
			out = append(out, v)
		}
	}
	return out
}
