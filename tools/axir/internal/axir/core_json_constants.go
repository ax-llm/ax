package axir

import "strings"

// Shared planning for json.parse of string literals. The C++ and Rust
// emitters parse such constants once per process and copy them per call.

// isConstantJSONParse reports a json.parse of a string literal, such as
// embedded `file` data, whose parse the C++ and Rust runtimes cache.
func isConstantJSONParse(stmt CoreStmt) bool {
	if CoreIntrinsic(stmt.Callee) != IntrinsicJSONParse || len(stmt.Args) != 1 {
		return false
	}
	switch arg := stmt.Args[0].(type) {
	case QuotedString:
		return true
	case string:
		return !strings.HasPrefix(arg, "%")
	}
	return false
}

type constantJSONGetPlan struct {
	// parses holds the indexes of constant json.parse statements to skip.
	parses map[int]bool
	// gets maps a core.get index to the parse statement it reads from.
	gets map[int]CoreStmt
}

// planConstantJSONGets pairs a constant json.parse with the single core.get
// that reads it in the same block, when the parsed value has no other use.
// The C++ and Rust runtimes then copy only the selected entry of their cached
// parse instead of the whole table (provider descriptors are parsed per call).
func planConstantJSONGets(stmts []CoreStmt) constantJSONGetPlan {
	plan := constantJSONGetPlan{parses: map[int]bool{}, gets: map[int]CoreStmt{}}
	for index, stmt := range stmts {
		if stmt.Result == "" || !isConstantJSONParse(stmt) {
			continue
		}
		getIndex := -1
		uses := 0
		for later := index + 1; later < len(stmts); later++ {
			uses += countCoreRefUses(stmts[later], stmt.Result)
			if stmts[later].Kind == "get" && stmts[later].Target == stmt.Result && getIndex < 0 {
				getIndex = later
			}
		}
		if uses != 1 || getIndex < 0 || coreAssignsRef(stmts[index+1:], stmt.Result) {
			continue
		}
		get := stmts[getIndex]
		if get.Result == "" || get.Key == stmt.Result {
			continue
		}
		plan.parses[index] = true
		plan.gets[getIndex] = stmt
	}
	return plan
}

func countCoreRefUses(stmt CoreStmt, ref string) int {
	count := 0
	for _, used := range stmt.ValueRefs() {
		if used == ref {
			count++
		}
	}
	for _, region := range stmt.Regions {
		for _, block := range region.Blocks {
			for _, child := range block.Stmts {
				count += countCoreRefUses(child, ref)
			}
		}
	}
	return count
}

func coreAssignsRef(stmts []CoreStmt, ref string) bool {
	for _, stmt := range stmts {
		if stmt.Result == ref || stmt.Item == ref {
			return true
		}
		for _, region := range stmt.Regions {
			for _, block := range region.Blocks {
				if coreAssignsRef(block.Stmts, ref) {
					return true
				}
			}
		}
	}
	return false
}
