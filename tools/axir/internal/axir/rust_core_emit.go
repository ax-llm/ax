package axir

import (
	"fmt"
	"strconv"
	"strings"
)

// coreIntrinsicRust maps intrinsic names to the Rust helper functions defined
// in the CoreValue runtime section of the rust template. Unlike the other
// targets, an unmapped intrinsic is a compile-time error so a module
// migration cannot silently emit calls to helpers that do not exist.
var coreIntrinsicRust = map[CoreIntrinsic]string{
	"intrinsic.not":                     "core_not",
	"intrinsic.and":                     "core_and",
	"intrinsic.or":                      "core_or",
	"intrinsic.same_reference":          "core_same_reference",
	"intrinsic.eq":                      "core_eq",
	"intrinsic.ne":                      "core_ne",
	"intrinsic.lt":                      "core_lt",
	"intrinsic.lte":                     "core_lte",
	"intrinsic.gt":                      "core_gt",
	"intrinsic.gte":                     "core_gte",
	"intrinsic.add":                     "core_add",
	"intrinsic.math.abs":                "core_math_abs",
	"intrinsic.string.codepoint_length": "core_string_codepoint_length",
	"intrinsic.string.utf16_units":      "core_string_utf16_units",
	"intrinsic.string.utf8_length":      "core_string_utf8_length",
	"intrinsic.math.is_finite":          "core_math_is_finite",
	"intrinsic.math.is_negative_zero":   "core_math_is_negative_zero",
	"intrinsic.math.floor":              "core_math_floor",
	"intrinsic.math.log":                "core_math_log",
	"intrinsic.math.exp":                "core_math_exp",
	"intrinsic.math.sqrt":               "core_math_sqrt",
	"intrinsic.math.cos":                "core_math_cos",
	"intrinsic.math.pow":                "core_math_pow",
	"intrinsic.math.random":             "core_math_random",
	"intrinsic.len":                     "core_len",
	"intrinsic.truthy":                  "core_truthy_value",
	"intrinsic.is_none":                 "core_is_none",
	"intrinsic.is_not_none":             "core_is_not_none",
	"intrinsic.none":                    "core_none",
	"intrinsic.coalesce":                "core_coalesce",
	"intrinsic.contains":                "core_contains",
	"intrinsic.list.get":                "core_list_get",
	"intrinsic.list.sorted_strings":     "core_sorted_strings",
	"intrinsic.record.new":              "core_record_new",

	"intrinsic.error.signature":        "core_signature_error",
	"intrinsic.error.runtime":          "core_runtime_error",
	"intrinsic.error.validation":       "core_validation_error",
	"intrinsic.error.decision_refusal": "core_decision_refusal_error",

	"intrinsic.string.format":                         "core_string_format",
	"intrinsic.string.replace":                        "core_string_replace",
	"intrinsic.string.slice":                          "core_string_slice",
	"intrinsic.string.default_if_empty":               "core_string_default_if_empty",
	"intrinsic.string.words":                          "core_string_words",
	"intrinsic.string.split_trim_nonempty":            "core_string_split_trim_nonempty",
	"intrinsic.string.split_outside_quotes":           "core_string_split_outside_quotes",
	"intrinsic.string.split_top_level":                "core_string_split_top_level",
	"intrinsic.string.extract_leading_group":          "core_string_extract_leading_group",
	"intrinsic.string.split_once":                     "core_string_split_once",
	"intrinsic.string.remove_suffix":                  "core_string_remove_suffix",
	"intrinsic.string.find_outside_quotes":            "core_string_find_outside_quotes",
	"intrinsic.string.extract_quoted_suffix":          "core_string_extract_quoted_suffix",
	"intrinsic.string.consume_optional_quoted_prefix": "core_string_consume_optional_quoted_prefix",
	"intrinsic.fields.from_map":                       "core_fields_from_map",
	"intrinsic.description.append":                    "core_description_append",
	"intrinsic.field.item":                            "core_field_item",
	"intrinsic.map.contains":                          "core_map_contains",
	"intrinsic.map.get":                               "core_map_get",
	"intrinsic.map.update":                            "core_map_update",
	"intrinsic.media.valid_image":                     "core_media_valid_image",
	"intrinsic.media.valid_audio":                     "core_media_valid_audio",
	"intrinsic.media.valid_file":                      "core_media_valid_file",
	"intrinsic.media.valid_url_shape":                 "core_media_valid_url_shape",
	"intrinsic.url.valid":                             "core_url_valid",
	"intrinsic.url.encode_component":                  "core_url_encode_component",
	"intrinsic.template.parse":                        "core_template_parse",
	"intrinsic.template.render_tree":                  "core_template_render_tree",
	"intrinsic.template.collect_vars":                 "core_template_collect_vars",
	"intrinsic.template.validate":                     "core_template_validate",
	"intrinsic.prompt.structured":                     "core_prompt_structured",
	"intrinsic.prompt.user_content":                   "core_prompt_user_content",
	"intrinsic.json.parse":                            "core_json_parse",
	"intrinsic.json.parse_strict":                     "core_json_parse_strict",
	"intrinsic.json.stringify":                        "core_json_stringify",
	"intrinsic.map.delete":                            "core_map_delete",
	"intrinsic.map.merge":                             "core_map_merge",
	"intrinsic.mul":                                   "core_mul",
	"intrinsic.string.lower":                          "core_string_lower",
	"intrinsic.string.starts_with":                    "core_string_starts_with",
	"intrinsic.string.drop_trailing_high_surrogate":   "core_string_drop_trailing_high_surrogate",
	"intrinsic.string.concat_stream_text":             "core_string_concat_stream_text",
	"intrinsic.string.ends_with":                      "core_string_ends_with",
	"intrinsic.string.index_of":                       "core_string_index_of",
	"intrinsic.ai.stream_open":                        "core_ai_stream_open",
	"intrinsic.ai.stream_next":                        "core_ai_stream_next",
	"intrinsic.ai.stream_close":                       "core_ai_stream_close",
	"intrinsic.axgen.emit_delta":                      "core_axgen_emit_delta",
	"intrinsic.axgen.call_processor":                  "core_axgen_call_processor",
	"intrinsic.axgen.check_streaming_assertion":       "core_axgen_check_streaming_assertion",
	"intrinsic.axgen.deprecation":                     "core_axgen_deprecation",
	"intrinsic.axgen.speak":                           "core_axgen_speak",
	"intrinsic.date.zone_offset":                      "core_date_zone_offset",
	"intrinsic.axgen.caching_function":                "core_axgen_caching_function",
	"intrinsic.axgen.cache_read":                      "core_axgen_cache_read",
	"intrinsic.axgen.cache_write":                     "core_axgen_cache_write",
	"intrinsic.axgen.function_result_formatter":       "core_axgen_function_result_formatter",
	"intrinsic.string.str":                            "core_string_str",
	"intrinsic.string.join":                           "core_string_join_intrinsic",
	"intrinsic.ai.error.auth":                         "core_ai_error_auth",
	"intrinsic.ai.error.refusal":                      "core_ai_error_refusal",
	"intrinsic.ai.error.response":                     "core_ai_error_response",
	"intrinsic.ai.error.status":                       "core_ai_error_status",
	"intrinsic.ai.error.token_limit":                  "core_ai_error_token_limit",
	"intrinsic.ai.warn_once":                          "core_ai_warn_once",
	"intrinsic.ai.error.stream":                       "core_ai_error_stream",
	"intrinsic.ai.error.timeout":                      "core_ai_error_timeout",
	"intrinsic.ai.error.unsupported":                  "core_ai_error_unsupported",
	"intrinsic.stream.event_content_parts":            "core_stream_event_content_parts",
	"intrinsic.agent.stage_chat_log":                  "core_agent_stage_chat_log",
	"intrinsic.run_control.aborted":                   "core_run_control_aborted",
	"intrinsic.flow.dispatch_group":                   "core_flow_dispatch_group",
	"intrinsic.flow.program_revision":                 "core_flow_program_revision",
	"intrinsic.flow.nested_state":                     "core_flow_nested_state",
	"intrinsic.flow.agent_state":                      "core_flow_agent_state",
	"intrinsic.flow.run_prepared_node":                "core_flow_run_prepared_node",
	"intrinsic.flow.forward_rewrite":                  "core_flow_forward_rewrite",
	"intrinsic.flow.now":                              "core_flow_now",
	"intrinsic.flow.child_report":                     "core_flow_child_report",
	"intrinsic.flow.caching_function":                 "core_flow_caching_function",
	"intrinsic.agent.stage_forward":                   "core_agent_stage_forward",
	"intrinsic.agent.native_stage_forward":            "core_agent_native_stage_forward",
	"intrinsic.agent.stage_streaming_forward":         "core_agent_stage_streaming_forward",
	"intrinsic.agent.stage_traces":                    "core_agent_stage_traces",
	"intrinsic.agent.stage_usage":                     "core_agent_stage_usage",
	"intrinsic.json.stable_stringify":                 "core_json_stable_stringify",
	"intrinsic.program.apply_components":              "core_program_apply_components",
	"intrinsic.flow.generator_options":                "core_flow_generator_options",
	"intrinsic.program.signature":                     "core_program_signature",
	"intrinsic.program.components":                    "core_program_components",
	"intrinsic.string.split":                          "core_string_split",
	"intrinsic.environment.diagnostic":                "core_environment_diagnostic",
	"intrinsic.agent.callable.invoke":                 "core_agent_callable_invoke",
	"intrinsic.agent.callable.invoke_group":           "core_agent_callable_invoke_group",
	"intrinsic.agent.clarification_error":             "core_agent_clarification_error",
	"intrinsic.agent.memory_search":                   "core_agent_memory_search",
	"intrinsic.agent.skill_search":                    "core_agent_skill_search",
	"intrinsic.agent.observer.notify":                 "core_agent_observer_notify",
	"intrinsic.agent.turn_record.emit":                "core_agent_turn_record_emit",
	"intrinsic.agent.transcribe":                      "core_agent_transcribe",
	"intrinsic.agent.runtime.create_session":          "core_agent_runtime_create_session",
	"intrinsic.agent.runtime.feedback":                "core_agent_runtime_observation_boundaries",
	"intrinsic.agent.runtime.is_executable":           "core_agent_runtime_is_executable",
	"intrinsic.agent.runtime.execute":                 "core_agent_runtime_execute",
	"intrinsic.agent.runtime.inspect":                 "core_agent_runtime_inspect",
	"intrinsic.agent.runtime.export_state":            "core_agent_runtime_export_state",
	"intrinsic.agent.runtime.restore_state":           "core_agent_runtime_restore_state",
	"intrinsic.agent.runtime.close":                   "core_agent_runtime_close",
	"intrinsic.agent.runtime.language":                "core_agent_runtime_language",
	"intrinsic.agent.runtime.usage_instructions":      "core_agent_runtime_usage_instructions",
	"intrinsic.agent.rerank":                          "core_agent_rerank",
	"intrinsic.agent.program_forward":                 "core_agent_program_forward",
	"intrinsic.json.pretty":                           "core_json_pretty",
	"intrinsic.regex.replace":                         "core_regex_replace",
	"intrinsic.string.lower_camel":                    "core_string_lower_camel",
	"intrinsic.string.title_from_camel":               "core_string_title_from_camel",
	"intrinsic.div":                                   "core_div",
	"intrinsic.exception.message":                     "core_exception_message",
	"intrinsic.exception.rewrap":                      "core_exception_rewrap",
	"intrinsic.exception.generate":                    "core_exception_generate",
	"intrinsic.crypto.sha256_hex":                     "core_crypto_sha256_hex",
	"intrinsic.exception.is_denied":                   "core_exception_is_denied",
	"intrinsic.exception.is_aborted":                  "core_exception_is_aborted",
	"intrinsic.exception.is_infrastructure":           "core_exception_is_infrastructure",
	"intrinsic.exception.is_refusal":                  "core_exception_is_refusal",
	"intrinsic.exception.is_validation":               "core_exception_is_validation",
	"intrinsic.map.keys":                              "core_map_keys",
	"intrinsic.map.values":                            "core_map_values",
	"intrinsic.retry.sleep":                           "core_retry_sleep",
	"intrinsic.object.call_method":                    "core_object_call_method",
	"intrinsic.tool.invoke":                           "core_tool_invoke",
	"intrinsic.ai.complete_once":                      "core_ai_complete_once",
	"intrinsic.ai.control_take_pending":               "core_ai_control_take_pending",
	"intrinsic.ai.control_pending_count":              "core_ai_control_pending_count",
	"intrinsic.ai.client_features":                    "core_ai_client_features",
	"intrinsic.axgen.apply_context_cache":             "core_axgen_apply_context_cache",
	"intrinsic.axgen.apply_field_processors":          "core_axgen_apply_field_processors",
	"intrinsic.axgen.memory_add_correction":           "core_axgen_memory_add_correction",
	"intrinsic.axgen.memory_add_function_result":      "core_axgen_memory_add_function_result",
	"intrinsic.axgen.memory_add_request":              "core_axgen_memory_add_request",
	"intrinsic.axgen.memory_add_response":             "core_axgen_memory_add_response",
	"intrinsic.axgen.memory_cleanup_corrections":      "core_axgen_memory_cleanup_corrections",
	"intrinsic.axgen.record_chat_log":                 "core_axgen_record_chat_log",
	"intrinsic.axgen.record_function_call":            "core_axgen_record_function_call",
	"intrinsic.axgen.record_trace":                    "core_axgen_record_trace",
	"intrinsic.axgen.render_demos":                    "core_axgen_render_demos",
	"intrinsic.axgen.render_examples":                 "core_axgen_render_examples",
	"intrinsic.axgen.run_assertions":                  "core_axgen_run_assertions",
	"intrinsic.axgen.run_streaming_assertions":        "core_axgen_run_streaming_assertions",
	"intrinsic.axgen.should_continue_steps":           "core_axgen_should_continue_steps",
}

// BuildRustCore emits every Core function into the rust template.
func BuildRustCore(model AxRuntimeModel) (string, error) {
	specs, err := BuildCoreFuncRegistry(model)
	if err != nil {
		return "", err
	}
	names := CoreFuncNames(specs)
	var b strings.Builder
	b.WriteString("// BEGIN AXIR CORE EMITTED FUNCTIONS\n")
	emitted := 0
	for _, spec := range specs {
		text, err := emitRustCoreFunction(names, model.Symbols[spec.Symbol], spec.Name)
		if err != nil {
			return "", err
		}
		b.WriteString(text)
		b.WriteByte('\n')
		emitted++
	}
	fmt.Fprintf(&b, "// END AXIR CORE EMITTED FUNCTIONS (%d of %d core functions)\n", emitted, len(specs))
	return mustInject(rustLib, "// AXIR_CORE_RUST_FUNCTIONS\n", b.String(), "rustLib")
}

type rustEmitCtx struct {
	names map[string]string
	// closureDepth > 0 means statements are inside a core.try closure, where
	// non-local exits travel through CoreFlow instead of plain return.
	closureDepth int
	// loopInClosure reports whether the innermost loop (if any) is inside the
	// current closure; break/continue inside it stay native.
	loopInClosure []bool
}

func (ctx *rustEmitCtx) inClosure() bool { return ctx.closureDepth > 0 }

func (ctx *rustEmitCtx) loopIsLocal() bool {
	if len(ctx.loopInClosure) == 0 {
		return false
	}
	return ctx.loopInClosure[len(ctx.loopInClosure)-1]
}

func emitRustCoreFunction(names map[string]string, op Operation, name string) (string, error) {
	body, err := BuildCoreBody(op)
	if err != nil {
		return "", fmt.Errorf("@%s: %w", op.Symbol, err)
	}
	if len(body.Blocks) == 0 {
		return "", fmt.Errorf("@%s has no Core body blocks", op.Symbol)
	}
	block := body.Blocks[0]
	locals := map[string]bool{}
	collectGoLocals(block, locals)
	var b strings.Builder
	b.WriteString("#[allow(unused_variables, unused_assignments, unused_mut, unreachable_code, clippy::all)]\n")
	fmt.Fprintf(&b, "fn %s(args: &[CoreValue]) -> Result<CoreValue, AxError> {\n", name)
	fmt.Fprintf(&b, "    axir_coverage_mark(%q);\n", name)
	declared := map[string]bool{}
	for i, arg := range block.Args {
		argName := rustName("%" + arg.Name)
		declared[argName] = true
		fmt.Fprintf(&b, "    let mut %s = core_arg(args, %d);\n", argName, i)
	}
	for _, local := range sortedKeys(locals) {
		if declared[local] {
			continue
		}
		fmt.Fprintf(&b, "    let mut %s = CoreValue::Null;\n", local)
	}
	ctx := &rustEmitCtx{names: names}
	lines, err := emitRustCoreStmts(ctx, block.Stmts)
	if err != nil {
		return "", fmt.Errorf("@%s: %w", op.Symbol, err)
	}
	for _, line := range lines {
		fmt.Fprintf(&b, "    %s\n", line)
	}
	b.WriteString("}\n")
	return b.String(), nil
}

func emitRustCoreStmt(ctx *rustEmitCtx, stmt CoreStmt) ([]string, error) {
	switch stmt.Kind {
	case "break":
		if ctx.inClosure() && !ctx.loopIsLocal() {
			return []string{"return Ok(CoreFlow::Break);"}, nil
		}
		return []string{"break;"}, nil
	case "continue":
		if ctx.inClosure() && !ctx.loopIsLocal() {
			return []string{"return Ok(CoreFlow::Continue);"}, nil
		}
		return []string{"continue;"}, nil
	case "call":
		callExpr, err := rustCallExpr(ctx, stmt)
		if err != nil {
			return nil, err
		}
		if stmt.Result != "" {
			return []string{fmt.Sprintf("%s = %s;", rustName(stmt.Result), callExpr)}, nil
		}
		return []string{callExpr + ";"}, nil
	case "const", "let":
		return []string{fmt.Sprintf("%s = %s;", rustName(stmt.Result), rustAttrValue(stmt.Op, "value"))}, nil
	case "get":
		defaultValue := "CoreValue::Null"
		if _, ok := Attr(stmt.Op, "default"); ok {
			defaultValue = rustAttrValue(stmt.Op, "default")
		}
		return []string{fmt.Sprintf("%s = core_get(&%s, &%s, %s);",
			rustName(stmt.Result), rustName(stmt.Target), rustLiteral(stmt.Key), defaultValue)}, nil
	case "map":
		return []string{fmt.Sprintf("%s = CoreValue::new_map();", rustName(stmt.Result))}, nil
	case "list":
		return []string{fmt.Sprintf("%s = CoreValue::new_list();", rustName(stmt.Result))}, nil
	case "append":
		return []string{fmt.Sprintf("core_append(&%s, %s)?;", rustName(stmt.Target), rustLiteral(stmt.Value))}, nil
	case "regex_match":
		return []string{fmt.Sprintf("%s = core_regex_match(%s, &%s)?;",
			rustName(stmt.Result), rustAttrValue(stmt.Op, "pattern"), rustName(valueRef(stmt.Value)))}, nil
	case "string_join":
		return []string{fmt.Sprintf("%s = core_string_join(&%s, &%s)?;",
			rustName(stmt.Result), rustAttrValue(stmt.Op, "sep"), rustName(valueRef(stmt.Value)))}, nil
	case "string_trim":
		return []string{fmt.Sprintf("%s = core_string_trim(&%s);", rustName(stmt.Result), rustName(valueRef(stmt.Value)))}, nil
	case "type_is":
		return []string{fmt.Sprintf("%s = core_type_is(&%s, %s);",
			rustName(stmt.Result), rustName(valueRef(stmt.Value)), rustAttrValue(stmt.Op, "type"))}, nil
	case "set":
		return []string{fmt.Sprintf("core_set(&%s, %s, %s)?;",
			rustName(stmt.Target), rustLiteral(stmt.Key), rustLiteral(stmt.Value))}, nil
	case "for":
		return emitRustFor(ctx, stmt)
	case "if":
		return emitRustIf(ctx, stmt)
	case "loop":
		return emitRustLoop(ctx, stmt)
	case "return":
		value := "CoreValue::Null"
		if _, ok := Attr(stmt.Op, "value"); ok {
			value = rustAttrValue(stmt.Op, "value")
		}
		if ctx.inClosure() {
			return []string{fmt.Sprintf("return Ok(CoreFlow::Return(%s));", value)}, nil
		}
		return []string{fmt.Sprintf("return Ok(%s);", value)}, nil
	case "raise":
		if _, ok := Attr(stmt.Op, "error"); ok {
			return []string{fmt.Sprintf("return Err(core_as_error(&%s));", rustName(valueRef(rawAttr(stmt.Op, "error"))))}, nil
		}
		return []string{fmt.Sprintf("return Err(AxError::runtime(%s));", rustStringLiteral(stmt.Message))}, nil
	case "try":
		return emitRustTry(ctx, stmt)
	default:
		return nil, fmt.Errorf("unsupported Rust Core op %q", stmt.Op.Name)
	}
}

func emitRustRegion(ctx *rustEmitCtx, body CoreBody) ([]string, error) {
	var lines []string
	for _, block := range body.Blocks {
		blockLines, err := emitRustCoreStmts(ctx, block.Stmts)
		if err != nil {
			return nil, err
		}
		for _, line := range blockLines {
			lines = append(lines, "    "+line)
		}
	}
	return lines, nil
}

// emitRustCoreStmts emits one block's statements. A constant json.parse read
// by a single core.get becomes one call that copies only that entry.
func emitRustCoreStmts(ctx *rustEmitCtx, stmts []CoreStmt) ([]string, error) {
	var lines []string
	constantGets := planConstantJSONGets(stmts)
	for index, stmt := range stmts {
		if constantGets.parses[index] {
			continue
		}
		if parse, ok := constantGets.gets[index]; ok {
			defaultValue := "CoreValue::Null"
			if _, ok := Attr(stmt.Op, "default"); ok {
				defaultValue = rustAttrValue(stmt.Op, "default")
			}
			lines = append(lines, fmt.Sprintf("%s = core_json_parse_constant_get(%s, &%s, %s)?;",
				rustName(stmt.Result), rustConstantJSONText(parse), rustLiteral(stmt.Key), defaultValue))
			continue
		}
		stmtLines, err := emitRustCoreStmt(ctx, stmt)
		if err != nil {
			return nil, err
		}
		lines = append(lines, stmtLines...)
	}
	return lines, nil
}

// rustConstantJSONText renders the literal argument of a constant json.parse
// as a &'static str.
func rustConstantJSONText(stmt CoreStmt) string {
	switch arg := stmt.Args[0].(type) {
	case QuotedString:
		return rustStringLiteral(string(arg))
	case string:
		return rustStringLiteral(arg)
	}
	return `""`
}

func emitRustFor(ctx *rustEmitCtx, stmt CoreStmt) ([]string, error) {
	if stmt.Item == "" || stmt.Iter == "" {
		return nil, fmt.Errorf("core.for missing item or in")
	}
	item := rustName(stmt.Item)
	lines := []string{fmt.Sprintf("for %s in core_iter(&%s)? {", item, rustName(stmt.Iter))}
	lines = append(lines, fmt.Sprintf("    let mut %s = %s;", item, item))
	ctx.loopInClosure = append(ctx.loopInClosure, ctx.inClosure())
	body, err := emitRustRegion(ctx, firstRegionBody(stmt))
	ctx.loopInClosure = ctx.loopInClosure[:len(ctx.loopInClosure)-1]
	if err != nil {
		return nil, err
	}
	lines = append(lines, body...)
	lines = append(lines, "}")
	return lines, nil
}

func emitRustLoop(ctx *rustEmitCtx, stmt CoreStmt) ([]string, error) {
	lines := []string{"loop {"}
	ctx.loopInClosure = append(ctx.loopInClosure, ctx.inClosure())
	body, err := emitRustRegion(ctx, firstRegionBody(stmt))
	ctx.loopInClosure = ctx.loopInClosure[:len(ctx.loopInClosure)-1]
	if err != nil {
		return nil, err
	}
	lines = append(lines, body...)
	lines = append(lines, "}")
	return lines, nil
}

func emitRustIf(ctx *rustEmitCtx, stmt CoreStmt) ([]string, error) {
	if stmt.Cond == "" {
		return nil, fmt.Errorf("core.if missing condition")
	}
	if len(stmt.Regions) != 2 {
		return nil, fmt.Errorf("core.if must have then and else regions")
	}
	lines := []string{fmt.Sprintf("if core_truthy(&%s) {", rustName(stmt.Cond))}
	thenLines, err := emitRustRegion(ctx, stmt.Regions[0])
	if err != nil {
		return nil, err
	}
	lines = append(lines, thenLines...)
	elseLines, err := emitRustRegion(ctx, stmt.Regions[1])
	if err != nil {
		return nil, err
	}
	if len(elseLines) > 0 {
		lines = append(lines, "} else {")
		lines = append(lines, elseLines...)
	}
	lines = append(lines, "}")
	return lines, nil
}

func emitRustTry(ctx *rustEmitCtx, stmt CoreStmt) ([]string, error) {
	if len(stmt.Regions) != 2 {
		return nil, fmt.Errorf("core.try must have body and catch regions")
	}
	errName := rustName(AttrString(stmt.Op, "error"))
	var lines []string
	if errName == "" {
		errName = "v_core_err"
		lines = append(lines, "let mut v_core_err = CoreValue::Null;", "let _ = &v_core_err;")
	}
	lines = append(lines, "let __core_try: Result<CoreFlow, AxError> = (|| {")
	ctx.closureDepth++
	body, err := emitRustRegion(ctx, stmt.Regions[0])
	ctx.closureDepth--
	if err != nil {
		return nil, err
	}
	lines = append(lines, body...)
	lines = append(lines, "    Ok(CoreFlow::Normal)")
	lines = append(lines, "})();")
	lines = append(lines, "match __core_try {")
	lines = append(lines, "    Ok(CoreFlow::Normal) => {}")
	if ctx.inClosure() {
		lines = append(lines, "    Ok(CoreFlow::Return(value)) => return Ok(CoreFlow::Return(value)),")
		lines = append(lines, "    Ok(CoreFlow::Break) => return Ok(CoreFlow::Break),")
		lines = append(lines, "    Ok(CoreFlow::Continue) => return Ok(CoreFlow::Continue),")
	} else {
		lines = append(lines, "    Ok(CoreFlow::Return(value)) => return Ok(value),")
		breakLine := "    Ok(CoreFlow::Break) => break,"
		continueLine := "    Ok(CoreFlow::Continue) => continue,"
		if len(ctx.loopInClosure) == 0 {
			breakLine = "    Ok(CoreFlow::Break) => unreachable!(\"break outside loop\"),"
			continueLine = "    Ok(CoreFlow::Continue) => unreachable!(\"continue outside loop\"),"
		}
		lines = append(lines, breakLine, continueLine)
	}
	lines = append(lines, "    Err(__core_caught) => {")
	lines = append(lines, fmt.Sprintf("        %s = CoreValue::Error(std::rc::Rc::new(__core_caught));", errName))
	catch, err := emitRustRegion(ctx, stmt.Regions[1])
	if err != nil {
		return nil, err
	}
	for _, line := range catch {
		lines = append(lines, "    "+line)
	}
	lines = append(lines, "    }")
	lines = append(lines, "}")
	return lines, nil
}

func rustCallExpr(ctx *rustEmitCtx, stmt CoreStmt) (string, error) {
	if isConstantJSONParse(stmt) {
		return fmt.Sprintf("core_json_parse_constant(%s)?", rustConstantJSONText(stmt)), nil
	}
	args := make([]string, 0, len(stmt.Args))
	for _, arg := range stmt.Args {
		args = append(args, rustLiteral(arg))
	}
	argList := "&[" + strings.Join(args, ", ") + "]"
	callee := stmt.Callee
	if strings.HasPrefix(callee, "@") {
		symbol := Symbol(callee)
		name, ok := ctx.names[symbol]
		if !ok {
			return "", fmt.Errorf("call to unknown core symbol @%s", symbol)
		}
		return fmt.Sprintf("%s(%s)?", name, argList), nil
	}
	if strings.HasPrefix(callee, "intrinsic.") {
		helper, ok := coreIntrinsicRust[CoreIntrinsic(callee)]
		if !ok {
			return "", fmt.Errorf("intrinsic %q has no Rust helper yet; add it to coreIntrinsicRust and the CoreValue runtime", callee)
		}
		return fmt.Sprintf("%s(%s)?", helper, argList), nil
	}
	return "", fmt.Errorf("unsupported Rust callee %q", callee)
}

func firstRegionBody(stmt CoreStmt) CoreBody {
	if len(stmt.Regions) > 0 {
		return stmt.Regions[0]
	}
	return CoreBody{}
}

func valueRef(value interface{}) string {
	if text, ok := value.(string); ok {
		return text
	}
	return ""
}

func rawAttr(op Operation, name string) interface{} {
	attr, ok := Attr(op, name)
	if !ok {
		return nil
	}
	return attr.Value
}

func rustAttrValue(op Operation, name string) string {
	attr, ok := Attr(op, name)
	if !ok {
		return "CoreValue::Null"
	}
	return rustLiteral(attr.Value)
}

func rustLiteral(value interface{}) string {
	switch v := value.(type) {
	case string:
		if strings.HasPrefix(v, "%") {
			return rustName(v) + ".clone()"
		}
		return fmt.Sprintf("CoreValue::from(%s)", rustStringLiteral(v))
	case QuotedString:
		return fmt.Sprintf("CoreValue::from(%s)", rustStringLiteral(string(v)))
	case bool:
		return fmt.Sprintf("CoreValue::Bool(%t)", v)
	case float64:
		return fmt.Sprintf("CoreValue::Num(%sf64)", strconv.FormatFloat(v, 'g', -1, 64))
	case int:
		return fmt.Sprintf("CoreValue::Num(%df64)", v)
	case int64:
		return fmt.Sprintf("CoreValue::Num(%df64)", v)
	case nil:
		return "CoreValue::Null"
	default:
		return "CoreValue::Null"
	}
}

func rustStringLiteral(value string) string {
	return rustQuoteString(value)
}

func rustName(value string) string {
	if value == "" {
		return ""
	}
	return "v_" + strings.TrimPrefix(value, "%")
}
