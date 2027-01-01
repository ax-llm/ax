package goja

import (
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	ax "github.com/ax-llm/ax/packages/go"
	gojavm "github.com/dop251/goja"
)

type HostCallable func(ax.Value) (ax.Value, error)

type Option func(*Runtime)

type Runtime struct {
	mu            sync.RWMutex
	runtimePolicy map[string]ax.Value
	hostCallables map[string]HostCallable
}

func (*Runtime) SupportsObservationBoundaries() bool { return true }

type Session struct {
	mu              sync.Mutex
	vm              *gojavm.Runtime
	runtimePolicy   map[string]ax.Value
	reserved        map[string]bool
	reservedValues  map[string]ax.Value
	hostCallables   map[string]HostCallable
	markerCallables map[string]map[string]ax.Value
	completion      ax.Value
	closed          bool
	stdout          []string
	stderr          []string
	// turnLogs collects this turn's console output. The axir step normalizer
	// reads it off the result as `logs` and joins it into the output the model
	// sees, which is the entire observation loop of the REPL contract: without
	// it, console.log runs, captures into the session snapshot, and the model
	// is never shown a byte — measured downstream as blind re-fetching of
	// results already in hand. Reset each Execute; the TS, Python and C++
	// runtimes all surface per-turn logs this way.
	turnLogs []string
	// baseline names the globals present before the agent's code ran; the
	// snapshot entries leave them out, as TS's AxJSRuntime does.
	baseline []string
	// protectedJSON holds the current reserved values behind their getters.
	protectedJSON map[string]gojavm.Value
	turnOwner     turnOwner
}

// Goja restores the originating context for both await and Promise.then jobs.
type turnOwner struct {
	generation uint64
	reaction   uint64
	settling   uint64
	deadline   time.Time
}

func (o *turnOwner) Grab() any {
	if o.reaction != 0 {
		return o.reaction
	}
	return o.generation
}

func (o *turnOwner) Resumed(context any) {
	o.settling = 0
	o.reaction = context.(uint64)
}

func (o *turnOwner) Exited() {
	// Goja settles the reaction's result promise after calling Exited.
	o.settling = o.reaction
	o.reaction = 0
}

// usageInstructions is TypeScript's AxJSRuntime.getUsageInstructions() in its
// default stdout mode.
const usageInstructions = "- Don't wrap async code in (async()=>{ ... })() \u2014 the runtime automatically handles async execution.\n" +
	"- State is session-scoped: all top-level declarations (`var`, `let`, `const`) persist across calls.\n" +
	"- Bare assignment (e.g. `x = 1`) also persists via `globalThis`.\n" +
	"- Use `console.log(...)` output is captured as the execution result so use it to inspect intermediate values between steps instead of `return`."


func NewRuntime(options ...Option) *Runtime {
	r := &Runtime{
		runtimePolicy: defaultPolicy(nil),
		hostCallables: map[string]HostCallable{},
	}
	for _, option := range options {
		if option != nil {
			option(r)
		}
	}
	return r
}

func WithRuntimePolicy(policy map[string]ax.Value) Option {
	return func(r *Runtime) {
		r.runtimePolicy = mergePolicy(r.runtimePolicy, policy)
	}
}

func WithCallable(name string, handler HostCallable) Option {
	return func(r *Runtime) {
		r.RegisterCallable(name, handler)
	}
}

func (r *Runtime) RegisterCallable(name string, handler HostCallable) *Runtime {
	if strings.TrimSpace(name) == "" {
		panic("goja host callable name is required")
	}
	if handler == nil {
		panic("goja host callable handler is required")
	}
	if isBuiltInReservedName(name) {
		panic("goja host callable cannot replace reserved runtime primitive: " + name)
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.hostCallables[name] = handler
	return r
}

// RegisterHostCallable is a structural adapter for the agent wrapper, which
// cannot import this package (import cycle: goja imports axllm). The parameter
// is the literal func type func(ax.Value)(ax.Value,error) — identical to
// axllm's func(Value)(Value,error) since both Value aliases resolve to any — so
// the wrapper can register the built-in llmQuery primitive through a
// duck-typed interface without naming *goja.Runtime.
func (r *Runtime) RegisterHostCallable(name string, handler func(ax.Value) (ax.Value, error)) {
	r.RegisterCallable(name, HostCallable(handler))
}

func (r *Runtime) Language() string { return "JavaScript" }

func (r *Runtime) UsageInstructions() string {
	return usageInstructions
}

func (r *Runtime) RuntimePolicy() map[string]ax.Value {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return cloneMap(r.runtimePolicy)
}

// Each session runs the shared, immutable program in its own VM after
// installing its host callables. The runtime support installs analysis and
// snapshot helpers and the shared observation boundaries.
var sessionBootstrapProgram = sync.OnceValues(func() (*gojavm.Program, error) {
	const source = "var __ax_host_namespaces = Object.create(null);\nfunction __ax_bind_host_namespaces() {\n  const roots = [];\n  for (const name of Object.getOwnPropertyNames(globalThis)) {\n    if (name.indexOf('.') < 0) continue;\n    const callable = Object.getOwnPropertyDescriptor(globalThis, name);\n    if (!callable || typeof callable.value !== 'function') continue;\n    const parts = name.split('.');\n    if (parts.some(part => !part)) {\n      throw new Error('Invalid host callable namespace: ' + name);\n    }\n    let target = globalThis;\n    let path = '';\n    for (let index = 0; index < parts.length - 1; index++) {\n      const part = parts[index];\n      path += (index ? '.' : '') + part;\n      let entry = Object.getOwnPropertyDescriptor(target, part);\n      if (!entry) {\n        const value = Object.create(null);\n        Object.defineProperty(target, part, {value, enumerable: true});\n        __ax_host_namespaces[path] = value;\n        entry = {value};\n      }\n      if (entry.value !== __ax_host_namespaces[path]) {\n        throw new Error('Host callable namespace conflicts with a global: ' + path);\n      }\n      target = entry.value;\n    }\n    const leaf = parts[parts.length - 1];\n    const existing = Object.getOwnPropertyDescriptor(target, leaf);\n    if (existing && existing.value !== callable.value) {\n      throw new Error('Host callable name conflicts with a namespace: ' + name);\n    }\n    if (!existing) Object.defineProperty(target, leaf, {value: callable.value, enumerable: true});\n    if (roots.indexOf(parts[0]) < 0) roots.push(parts[0]);\n  }\n  if (Array.isArray(globalThis.__ax_session_reserved)) {\n    for (const root of roots) {\n      if (globalThis.__ax_session_reserved.indexOf(root) < 0) globalThis.__ax_session_reserved.push(root);\n    }\n  }\n  return roots;\n}\n" + "\n__ax_bind_host_namespaces();\n" + "// Generated by scripts/axir-runtime-support.mjs from\n// src/ax/util/jsAnalysis.ts and\n// src/ax/funcs/worker.runtime.ts. Do not edit by hand.\n(function () {\nfunction isIdentifierChar(ch) {\n  return !!ch && /[A-Za-z0-9_$]/.test(ch);\n}\nconst REGEX_PRECEDING_PUNCTUATION = /* @__PURE__ */ new Set([\n  \"(\",\n  \",\",\n  \"=\",\n  \":\",\n  \"[\",\n  \"!\",\n  \"&\",\n  \"|\",\n  \"?\",\n  \"{\",\n  \";\",\n  \"+\",\n  \"-\",\n  \"*\",\n  \"%\",\n  \"<\",\n  \">\",\n  \"~\",\n  \"^\",\n  \"/\"\n]);\nconst REGEX_PRECEDING_KEYWORDS = /* @__PURE__ */ new Set([\n  \"return\",\n  \"typeof\",\n  \"instanceof\",\n  \"in\",\n  \"new\",\n  \"delete\",\n  \"void\",\n  \"case\",\n  \"do\",\n  \"else\",\n  \"throw\"\n]);\nconst JS_UNICODE_ESCAPE = /\\\\u(?:[\\da-fA-F]{4}|\\{[\\da-fA-F]+\\})/y;\nfunction readJsIdentifier(code, start) {\n  var _a;\n  let end = start;\n  while (end < code.length) {\n    const ch = code[end];\n    const asciiIdentifier = end === start ? isIdentifierStart(ch) : isIdentifierChar(ch);\n    if (asciiIdentifier || ch.charCodeAt(0) > 127 && !/\\s/.test(ch)) {\n      end++;\n      continue;\n    }\n    if (ch === \"\\\\\") {\n      JS_UNICODE_ESCAPE.lastIndex = end;\n      const unicodeEscape = (_a = JS_UNICODE_ESCAPE.exec(code)) == null ? void 0 : _a[0];\n      if (unicodeEscape) {\n        end += unicodeEscape.length;\n        continue;\n      }\n    }\n    break;\n  }\n  return code.slice(start, end);\n}\nfunction isLineTerminator(ch) {\n  return ch === \"\\n\" || ch === \"\\r\" || ch === \"\\u2028\" || ch === \"\\u2029\";\n}\nfunction findRegexEnd(code, start) {\n  var _a, _b;\n  let inCharacterClass = false;\n  for (let i = start + 1; i < code.length; i++) {\n    const ch = (_a = code[i]) != null ? _a : \"\";\n    if (isLineTerminator(ch)) {\n      return -1;\n    }\n    if (ch === \"\\\\\") {\n      if (isLineTerminator(code[i + 1])) return -1;\n      i++;\n      continue;\n    }\n    if (inCharacterClass) {\n      if (ch === \"]\") {\n        inCharacterClass = false;\n      }\n      continue;\n    }\n    if (ch === \"[\") {\n      inCharacterClass = true;\n      continue;\n    }\n    if (ch === \"/\") {\n      let end = i + 1;\n      while (end < code.length && /[a-z]/i.test((_b = code[end]) != null ? _b : \"\")) {\n        end++;\n      }\n      return end;\n    }\n  }\n  return -1;\n}\nfunction isIdentifierStart(ch) {\n  return !!ch && /[A-Za-z_$]/.test(ch);\n}\nfunction stripJsStringsAndComments(code) {\n  var _a, _b;\n  let out = \"\";\n  let i = 0;\n  let state = \"normal\";\n  let escaped = false;\n  let expressionAllowed = true;\n  let previousToken = \"\";\n  while (i < code.length) {\n    const ch = (_a = code[i]) != null ? _a : \"\";\n    const next = (_b = code[i + 1]) != null ? _b : \"\";\n    if (state === \"lineComment\") {\n      if (ch === \"\\n\") {\n        out += \"\\n\";\n        state = \"normal\";\n      } else {\n        out += \" \";\n      }\n      i++;\n      continue;\n    }\n    if (state === \"blockComment\") {\n      if (ch === \"*\" && next === \"/\") {\n        out += \"  \";\n        i += 2;\n        state = \"normal\";\n      } else {\n        out += ch === \"\\n\" ? \"\\n\" : \" \";\n        i++;\n      }\n      continue;\n    }\n    if (state === \"single\" || state === \"double\" || state === \"template\") {\n      const quote = state === \"single\" ? \"'\" : state === \"double\" ? '\"' : \"`\";\n      if (escaped) {\n        out += ch === \"\\n\" ? \"\\n\" : \" \";\n        escaped = false;\n        i++;\n        continue;\n      }\n      if (ch === \"\\\\\") {\n        out += \" \";\n        escaped = true;\n        i++;\n        continue;\n      }\n      if (ch === quote) {\n        out += \" \";\n        state = \"normal\";\n        i++;\n        continue;\n      }\n      out += ch === \"\\n\" ? \"\\n\" : \" \";\n      i++;\n      continue;\n    }\n    if (ch === \"/\" && next === \"/\") {\n      out += \"  \";\n      i += 2;\n      state = \"lineComment\";\n      continue;\n    }\n    if (ch === \"/\" && next === \"*\") {\n      out += \"  \";\n      i += 2;\n      state = \"blockComment\";\n      continue;\n    }\n    if (ch === \"/\" && expressionAllowed) {\n      const end = findRegexEnd(code, i);\n      if (end !== -1) {\n        out += \" \".repeat(end - i);\n        i = end;\n        expressionAllowed = false;\n        previousToken = \"value\";\n        continue;\n      }\n    }\n    if (ch === \"'\") {\n      out += \" \";\n      i++;\n      state = \"single\";\n      expressionAllowed = false;\n      previousToken = \"value\";\n      continue;\n    }\n    if (ch === '\"') {\n      out += \" \";\n      i++;\n      state = \"double\";\n      expressionAllowed = false;\n      previousToken = \"value\";\n      continue;\n    }\n    if (ch === \"`\") {\n      out += \" \";\n      i++;\n      state = \"template\";\n      expressionAllowed = false;\n      previousToken = \"value\";\n      continue;\n    }\n    if (/\\s/u.test(ch)) {\n      out += ch;\n      i++;\n      continue;\n    }\n    const identifier = readJsIdentifier(code, i);\n    if (identifier) {\n      expressionAllowed = previousToken !== \".\" && REGEX_PRECEDING_KEYWORDS.has(identifier);\n      previousToken = identifier;\n      out += identifier;\n      i += identifier.length;\n      continue;\n    }\n    if ((ch === \"+\" || ch === \"-\") && next === ch) {\n      previousToken = ch + next;\n      out += previousToken;\n      i += 2;\n      continue;\n    }\n    if (code.startsWith(\"...\", i)) {\n      expressionAllowed = true;\n      previousToken = \"...\";\n      out += previousToken;\n      i += 3;\n      continue;\n    }\n    if (ch === \"?\" && next === \".\") {\n      expressionAllowed = false;\n      previousToken = \".\";\n      out += \"?.\";\n      i += 2;\n      continue;\n    }\n    expressionAllowed = REGEX_PRECEDING_PUNCTUATION.has(ch);\n    previousToken = ch.charCodeAt(0) === 35 ? \".\" : ch;\n    out += ch;\n    i++;\n  }\n  return out;\n}\nfunction extractTopLevelDeclaredNames(code, varEnds) {\n  function isIdentifierChar2(ch) {\n    return !!ch && /[A-Za-z0-9_$]/.test(ch);\n  }\n  const names = [];\n  const len = code.length;\n  let i = 0;\n  let braceDepth = 0;\n  const skipString = (quote) => {\n    i++;\n    if (quote === \"`\") {\n      let templateDepth = 0;\n      while (i < len) {\n        const ch = code[i];\n        if (ch === \"\\\\\") {\n          i += 2;\n          continue;\n        }\n        if (templateDepth > 0) {\n          if (ch === \"{\") {\n            templateDepth++;\n          } else if (ch === \"}\") {\n            templateDepth--;\n          }\n          i++;\n          continue;\n        }\n        if (ch === \"$\" && i + 1 < len && code[i + 1] === \"{\") {\n          templateDepth++;\n          i += 2;\n          continue;\n        }\n        if (ch === \"`\") {\n          i++;\n          return;\n        }\n        i++;\n      }\n      return;\n    }\n    while (i < len) {\n      const ch = code[i];\n      if (ch === \"\\\\\") {\n        i += 2;\n        continue;\n      }\n      if (ch === quote) {\n        i++;\n        return;\n      }\n      i++;\n    }\n  };\n  const skipLineComment = () => {\n    i += 2;\n    while (i < len && code[i] !== \"\\n\") {\n      i++;\n    }\n  };\n  const skipBlockComment = () => {\n    i += 2;\n    while (i < len) {\n      if (code[i] === \"*\" && i + 1 < len && code[i + 1] === \"/\") {\n        i += 2;\n        return;\n      }\n      i++;\n    }\n  };\n  const readWord = () => {\n    const start = i;\n    while (i < len && isIdentifierChar2(code[i])) {\n      i++;\n    }\n    return code.slice(start, i);\n  };\n  const skipWhitespace = () => {\n    const start = i;\n    while (i < len) {\n      const ch = code[i];\n      if (ch === \" \" || ch === \"\t\" || ch === \"\\n\" || ch === \"\\r\") {\n        i++;\n        continue;\n      }\n      if (ch === \"/\" && i + 1 < len) {\n        if (code[i + 1] === \"/\") {\n          skipLineComment();\n          continue;\n        }\n        if (code[i + 1] === \"*\") {\n          skipBlockComment();\n          continue;\n        }\n      }\n      break;\n    }\n    return i > start;\n  };\n  const extractDestructuredNames = (close) => {\n    let depth = 1;\n    while (i < len && depth > 0) {\n      skipWhitespace();\n      if (i >= len) return;\n      const ch = code[i];\n      if (ch === close) {\n        depth--;\n        i++;\n        continue;\n      }\n      if (ch === \"{\" || ch === \"[\") {\n        const nestedClose = ch === \"{\" ? \"}\" : \"]\";\n        i++;\n        extractDestructuredNames(nestedClose);\n        continue;\n      }\n      if (ch === \".\" && i + 2 < len && code[i + 1] === \".\" && code[i + 2] === \".\") {\n        i += 3;\n        skipWhitespace();\n        if (i < len && isIdentifierChar2(code[i])) {\n          const name = readWord();\n          if (name) names.push(name);\n        }\n        continue;\n      }\n      if (ch === \",\") {\n        i++;\n        continue;\n      }\n      if (ch === \"=\") {\n        i++;\n        let eqDepth = 0;\n        while (i < len) {\n          const current = code[i];\n          if (current === \"'\" || current === '\"' || current === \"`\") {\n            skipString(current);\n            continue;\n          }\n          if (current === \"(\" || current === \"[\" || current === \"{\") {\n            eqDepth++;\n            i++;\n            continue;\n          }\n          if (current === \")\" || current === \"]\" || current === \"}\") {\n            if (eqDepth > 0) {\n              eqDepth--;\n              i++;\n              continue;\n            }\n            break;\n          }\n          if (current === \",\" && eqDepth === 0) {\n            break;\n          }\n          i++;\n        }\n        continue;\n      }\n      if (isIdentifierChar2(ch)) {\n        const word = readWord();\n        skipWhitespace();\n        if (i < len && code[i] === \":\") {\n          i++;\n          skipWhitespace();\n          if (i < len) {\n            const current = code[i];\n            if (current === \"{\" || current === \"[\") {\n              const nestedClose = current === \"{\" ? \"}\" : \"]\";\n              i++;\n              extractDestructuredNames(nestedClose);\n            } else if (isIdentifierChar2(current)) {\n              const renamed = readWord();\n              if (renamed) names.push(renamed);\n            }\n          }\n        } else if (word) {\n          names.push(word);\n        }\n        continue;\n      }\n      i++;\n    }\n  };\n  const skipExpression = (group = false) => {\n    let depth = 0;\n    while (i < len) {\n      const ch = code[i];\n      if (ch === \"'\" || ch === '\"' || ch === \"`\") {\n        skipString(ch);\n        continue;\n      }\n      if (ch === \"/\" && i + 1 < len) {\n        if (code[i + 1] === \"/\") {\n          skipLineComment();\n          continue;\n        }\n        if (code[i + 1] === \"*\") {\n          skipBlockComment();\n          continue;\n        }\n      }\n      if (ch === \"(\" || ch === \"[\" || ch === \"{\") {\n        depth++;\n        i++;\n        continue;\n      }\n      if (ch === \")\" || ch === \"]\" || ch === \"}\") {\n        if (depth > 0) {\n          depth--;\n          i++;\n          if (group && depth === 0) return false;\n          continue;\n        }\n        return false;\n      }\n      if (ch === \",\" && depth === 0) {\n        i++;\n        return true;\n      }\n      if (ch === \";\" && depth === 0) {\n        i++;\n        return false;\n      }\n      if (ch === \"\\n\" && depth === 0) {\n        const savedIndex = i;\n        i++;\n        skipWhitespace();\n        if (i < len && code[i] === \",\") {\n          i++;\n          return true;\n        }\n        i = savedIndex;\n        return false;\n      }\n      i++;\n    }\n    return false;\n  };\n  const extractBindings = (hoisted) => {\n    while (i < len) {\n      skipWhitespace();\n      const ch = code[i];\n      const start = names.length;\n      if (ch === \"{\" || ch === \"[\") {\n        i++;\n        extractDestructuredNames(ch === \"{\" ? \"}\" : \"]\");\n      } else if (isIdentifierChar2(ch)) {\n        names.push(readWord());\n      } else {\n        return;\n      }\n      const more = skipExpression();\n      if (hoisted && varEnds) {\n        for (let index = start; index < names.length; index++) {\n          const name = names[index];\n          if (!varEnds.has(name)) varEnds.set(name, i);\n        }\n      }\n      if (!more) return;\n    }\n  };\n  const isStatementBoundary = (pos) => {\n    if (pos === 0) return true;\n    let j = pos - 1;\n    while (j >= 0) {\n      const ch = code[j];\n      if (ch === \" \" || ch === \"\t\" || ch === \"\\r\") {\n        j--;\n        continue;\n      }\n      return ch === \"\\n\" || ch === \";\" || ch === \"{\" || ch === \"}\";\n    }\n    return true;\n  };\n  while (i < len) {\n    const ch = code[i];\n    if (ch === \"'\" || ch === '\"' || ch === \"`\") {\n      skipString(ch);\n      continue;\n    }\n    if (ch === \"/\" && i + 1 < len) {\n      if (code[i + 1] === \"/\") {\n        skipLineComment();\n        continue;\n      }\n      if (code[i + 1] === \"*\") {\n        skipBlockComment();\n        continue;\n      }\n    }\n    if (ch === \"(\" || ch === \"[\" || ch === \"{\") {\n      skipExpression(true);\n      continue;\n    }\n    if (ch === \"}\") {\n      braceDepth--;\n      i++;\n      continue;\n    }\n    if (isIdentifierChar2(ch)) {\n      const wordStart = i;\n      const word = readWord();\n      if (/^(if|else|while|for|do|switch|try|catch|finally)$/.test(word)) {\n        skipWhitespace();\n        if (code[i] === \"(\") {\n          skipExpression(true);\n          skipWhitespace();\n        }\n        if (code[i] === \"{\") {\n          braceDepth++;\n          i++;\n        }\n      } else if ((word === \"var\" || braceDepth === 0 && (word === \"let\" || word === \"const\")) && i < len && (code[i] === \" \" || code[i] === \"\t\" || code[i] === \"\\n\") && isStatementBoundary(wordStart)) {\n        extractBindings(word === \"var\");\n      }\n      continue;\n    }\n    i++;\n  }\n  return [...new Set(names)];\n}\nfunction extractTopLevelDurableWriteTargets(code) {\n  const names = new Set(extractTopLevelDeclaredNames(code));\n  const sanitized = stripJsStringsAndComments(code);\n  const len = sanitized.length;\n  let i = 0;\n  let braceDepth = 0;\n  let parenDepth = 0;\n  const skipWhitespace = (index) => {\n    var _a;\n    let current = index;\n    while (current < len && /\\s/.test((_a = sanitized[current]) != null ? _a : \"\")) {\n      current++;\n    }\n    return current;\n  };\n  const previousNonWhitespaceIndex = (index) => {\n    var _a;\n    let current = index;\n    while (current >= 0 && /\\s/.test((_a = sanitized[current]) != null ? _a : \"\")) {\n      current--;\n    }\n    return current;\n  };\n  const isAssignmentOperatorAt = (index) => {\n    const threeChars = sanitized.slice(index, index + 3);\n    const twoChars = sanitized.slice(index, index + 2);\n    if (threeChars === \"===\" || twoChars === \"==\" || twoChars === \"=>\") {\n      return false;\n    }\n    return sanitized[index] === \"=\" || [\n      \"+=\",\n      \"-=\",\n      \"*=\",\n      \"/=\",\n      \"%=\",\n      \"&=\",\n      \"|=\",\n      \"^=\",\n      \"&&=\",\n      \"||=\",\n      \"??=\",\n      \"**=\",\n      \"<<=\",\n      \">>=\",\n      \">>>=\"\n    ].some((op) => sanitized.startsWith(op, index));\n  };\n  const readWord = (start) => {\n    let nextIndex = start;\n    while (nextIndex < len && isIdentifierChar(sanitized[nextIndex])) {\n      nextIndex++;\n    }\n    return { word: sanitized.slice(start, nextIndex), nextIndex };\n  };\n  const addIfBareAssignment = (word, start, end) => {\n    const prevIndex = previousNonWhitespaceIndex(start - 1);\n    const prev = prevIndex >= 0 ? sanitized[prevIndex] : void 0;\n    const nextIndex = skipWhitespace(end);\n    const isMemberAccess = prev === \".\" || prev === \"?\";\n    if (isMemberAccess) {\n      return;\n    }\n    const hasPrefixUpdate = sanitized.slice(Math.max(0, start - 2), start) === \"++\" || sanitized.slice(Math.max(0, start - 2), start) === \"--\";\n    const hasSuffixUpdate = sanitized.startsWith(\"++\", nextIndex) || sanitized.startsWith(\"--\", nextIndex);\n    if (hasPrefixUpdate || hasSuffixUpdate || isAssignmentOperatorAt(nextIndex)) {\n      names.add(word);\n    }\n  };\n  const addIfGlobalAssignment = (start, end) => {\n    const dotIndex = skipWhitespace(end);\n    if (sanitized[dotIndex] !== \".\") {\n      return;\n    }\n    const nameStart = skipWhitespace(dotIndex + 1);\n    if (!isIdentifierStart(sanitized[nameStart])) {\n      return;\n    }\n    const { word: propertyName, nextIndex } = readWord(nameStart);\n    const operatorIndex = skipWhitespace(nextIndex);\n    const hasPrefixUpdate = sanitized.slice(Math.max(0, start - 2), start) === \"++\" || sanitized.slice(Math.max(0, start - 2), start) === \"--\";\n    const hasSuffixUpdate = sanitized.startsWith(\"++\", operatorIndex) || sanitized.startsWith(\"--\", operatorIndex);\n    if (propertyName && (hasPrefixUpdate || hasSuffixUpdate || isAssignmentOperatorAt(operatorIndex))) {\n      names.add(propertyName);\n    }\n  };\n  while (i < len) {\n    const ch = sanitized[i];\n    if (ch === \"{\") {\n      braceDepth++;\n      i++;\n      continue;\n    }\n    if (ch === \"}\") {\n      braceDepth--;\n      i++;\n      continue;\n    }\n    if (ch === \"(\") {\n      parenDepth++;\n      i++;\n      continue;\n    }\n    if (ch === \")\") {\n      parenDepth--;\n      i++;\n      continue;\n    }\n    if (braceDepth === 0 && parenDepth === 0 && isIdentifierStart(ch)) {\n      const start = i;\n      const { word, nextIndex } = readWord(i);\n      i = nextIndex;\n      if (!word) {\n        continue;\n      }\n      if (word === \"globalThis\") {\n        addIfGlobalAssignment(start, nextIndex);\n        continue;\n      }\n      addIfBareAssignment(word, start, nextIndex);\n      continue;\n    }\n    i++;\n  }\n  return [...names];\n}\nconst JS_KEYWORDS = /* @__PURE__ */ new Set([\n  \"var\",\n  \"let\",\n  \"const\",\n  \"function\",\n  \"return\",\n  \"if\",\n  \"else\",\n  \"for\",\n  \"while\",\n  \"do\",\n  \"switch\",\n  \"case\",\n  \"break\",\n  \"continue\",\n  \"try\",\n  \"catch\",\n  \"finally\",\n  \"throw\",\n  \"new\",\n  \"delete\",\n  \"typeof\",\n  \"void\",\n  \"in\",\n  \"of\",\n  \"instanceof\",\n  \"this\",\n  \"class\",\n  \"extends\",\n  \"super\",\n  \"import\",\n  \"export\",\n  \"default\",\n  \"from\",\n  \"as\",\n  \"async\",\n  \"await\",\n  \"yield\",\n  \"true\",\n  \"false\",\n  \"null\",\n  \"undefined\",\n  \"console\",\n  \"log\"\n]);\nfunction extractReferencedIdentifiers(code) {\n  const sanitized = stripJsStringsAndComments(code);\n  const identRegex = /\\b([a-zA-Z_$][a-zA-Z0-9_$]*)\\b/g;\n  const ids = /* @__PURE__ */ new Set();\n  let match = identRegex.exec(sanitized);\n  while (match !== null) {\n    if (match[1] && !JS_KEYWORDS.has(match[1])) {\n      ids.add(match[1]);\n    }\n    match = identRegex.exec(sanitized);\n  }\n  return ids;\n}\nfunction extractReadIdentifiers(code) {\n  var _a;\n  const varEnds = /* @__PURE__ */ new Map();\n  const declared = new Set(extractTopLevelDeclaredNames(code, varEnds));\n  const source = stripJsStringsAndComments(code).replace(\n    /(^|[;{},\\n])\\s*(?:(?:const|let|var)\\s+|globalThis\\.)?[a-zA-Z_$][\\w$]*\\s*=(?!=|>)/g,\n    (target) => \" \".repeat(target.length)\n  );\n  const reads = /* @__PURE__ */ new Set();\n  const identifiers = /\\b[a-zA-Z_$][\\w$]*\\b/g;\n  for (let match = identifiers.exec(source); match; match = identifiers.exec(source)) {\n    const name = match[0];\n    if (JS_KEYWORDS.has(name)) continue;\n    if (declared.has(name) && match.index >= ((_a = varEnds.get(name)) != null ? _a : 0)) continue;\n    reads.add(name);\n  }\n  return reads;\n}\nfunction extractDirectQualifiedCallableUsages(code) {\n  const sanitized = stripJsStringsAndComments(code);\n  const usages = /* @__PURE__ */ new Set();\n  const callPattern = /\\b([a-zA-Z_$][a-zA-Z0-9_$]*)\\.([a-zA-Z_$][a-zA-Z0-9_$]*)\\s*\\(/g;\n  let match = callPattern.exec(sanitized);\n  while (match) {\n    const namespace = match[1];\n    const name = match[2];\n    if (namespace && name) {\n      usages.add(`${namespace}.${name}`);\n    }\n    match = callPattern.exec(sanitized);\n  }\n  return [...usages];\n}\nconst truncateInspectText = (text, maxChars) =>\n  text.length <= maxChars ? text : text.slice(0, maxChars - 3) + '...';\nconst previewInspectAtom = (value) => {\n  if (value === null) {\n    return 'null';\n  }\n  if (value === undefined) {\n    return 'undefined';\n  }\n  const valueType = typeof value;\n  if (typeof value === 'string') {\n    return JSON.stringify(truncateInspectText(value, 40));\n  }\n  if (valueType === 'number' || valueType === 'boolean' || valueType === 'bigint') {\n    return String(value);\n  }\n  if (valueType === 'symbol') {\n    return String(value);\n  }\n  if (valueType === 'function') {\n    const fnName = value.name && typeof value.name === 'string' ? value.name : '';\n    return '[function ' + (fnName || 'anonymous') + ']';\n  }\n  if (Array.isArray(value)) {\n    return '[array(' + value.length + ')]';\n  }\n  if (value instanceof Date) {\n    return Number.isFinite(value.getTime()) ? value.toISOString() : String(value);\n  }\n  if (value instanceof Error) {\n    return (value.name || 'Error') + ': ' + (value.message || '');\n  }\n  if (typeof Map !== 'undefined' && value instanceof Map) {\n    return '[map(' + value.size + ')]';\n  }\n  if (typeof Set !== 'undefined' && value instanceof Set) {\n    return '[set(' + value.size + ')]';\n  }\n  const ctorName =\n    value && typeof value === 'object' && 'constructor' in value && value.constructor &&\n    typeof value.constructor.name === 'string'\n      ? value.constructor.name\n      : '';\n  return ctorName && ctorName !== 'Object' ? '[' + ctorName + ']' : '[object]';\n};\nconst describeInspectType = (value) => {\n  if (value === null) {\n    return { type: 'null' };\n  }\n  if (Array.isArray(value)) {\n    return { type: 'array', ctor: 'Array' };\n  }\n  if (typeof Map !== 'undefined' && value instanceof Map) {\n    return { type: 'map', ctor: 'Map' };\n  }\n  if (typeof Set !== 'undefined' && value instanceof Set) {\n    return { type: 'set', ctor: 'Set' };\n  }\n  if (value instanceof Date) {\n    return { type: 'date', ctor: 'Date' };\n  }\n  if (value instanceof Error) {\n    return {\n      type: 'error',\n      ctor: typeof value.name === 'string' && value.name.trim() ? value.name : 'Error',\n    };\n  }\n  const valueType = typeof value;\n  if (valueType !== 'object') {\n    return { type: valueType };\n  }\n  const ctor =\n    value && typeof value === 'object' && 'constructor' in value && value.constructor &&\n    typeof value.constructor.name === 'string'\n      ? value.constructor.name\n      : undefined;\n  return { type: 'object', ctor };\n};\nconst describeInspectSize = (value, type) => {\n  if (type === 'string') {\n    return value.length + ' chars';\n  }\n  if (type === 'array') {\n    return value.length + ' items';\n  }\n  if (type === 'map' || type === 'set') {\n    return value.size + ' items';\n  }\n  if (type === 'object' && value && typeof value === 'object') {\n    return Object.keys(value).length + ' keys';\n  }\n  return undefined;\n};\nconst previewInspectValue = (value, type, ctor) => {\n  if (type === 'array') {\n    const items = value.slice(0, 3).map((item) => previewInspectAtom(item));\n    return '[' + items.join(', ') + (value.length > 3 ? ', ...' : '') + ']';\n  }\n  if (type === 'map') {\n    const items = Array.from(value.entries())\n      .slice(0, 3)\n      .map((pair) => previewInspectAtom(pair[0]) + ' => ' + previewInspectAtom(pair[1]));\n    return 'Map(' + value.size + ') {' + items.join(', ') + (value.size > 3 ? ', ...' : '') + '}';\n  }\n  if (type === 'set') {\n    const items = Array.from(value.values())\n      .slice(0, 5)\n      .map((item) => previewInspectAtom(item));\n    return 'Set(' + value.size + ') {' + items.join(', ') + (value.size > 5 ? ', ...' : '') + '}';\n  }\n  if (type === 'date' || type === 'error' || type === 'function') {\n    return previewInspectAtom(value);\n  }\n  if (type === 'object' && value && typeof value === 'object') {\n    const keys = Object.keys(value);\n    const shown = keys.slice(0, 4);\n    const prefix = ctor && ctor !== 'Object' ? ctor + ' ' : '';\n    return prefix + '{' + shown.join(', ') + (keys.length > shown.length ? ', ...' : '') + '}';\n  }\n  return previewInspectAtom(value);\n};\nconst canCloneValue = (value, seen) => {\n  const valueType = typeof value;\n  if (valueType === 'function' || valueType === 'symbol') {\n    return false;\n  }\n  if (value === null || valueType !== 'object') {\n    return true;\n  }\n  if (seen.indexOf(value) >= 0) {\n    return true;\n  }\n  seen.push(value);\n  if (value instanceof Date || value instanceof RegExp || value instanceof Error) {\n    return true;\n  }\n  if (typeof Map !== 'undefined' && value instanceof Map) {\n    for (const pair of value.entries()) {\n      if (!canCloneValue(pair[0], seen) || !canCloneValue(pair[1], seen)) return false;\n    }\n    return true;\n  }\n  if (typeof Set !== 'undefined' && value instanceof Set) {\n    for (const item of value.values()) {\n      if (!canCloneValue(item, seen)) return false;\n    }\n    return true;\n  }\n  for (const key of Object.keys(value)) {\n    if (!canCloneValue(value[key], seen)) return false;\n  }\n  return true;\n};\n\"use strict\";\nvar AxObservationSupport = (() => {\n  var __defProp = Object.defineProperty;\n  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;\n  var __getOwnPropNames = Object.getOwnPropertyNames;\n  var __hasOwnProp = Object.prototype.hasOwnProperty;\n  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;\n  var __export = (target, all) => {\n    for (var name in all)\n      __defProp(target, name, { get: all[name], enumerable: true });\n  };\n  var __copyProps = (to, from, except, desc) => {\n    if (from && typeof from === \"object\" || typeof from === \"function\") {\n      for (let key of __getOwnPropNames(from))\n        if (!__hasOwnProp.call(to, key) && key !== except)\n          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });\n    }\n    return to;\n  };\n  var __toCommonJS = (mod) => __copyProps(__defProp({}, \"__esModule\", { value: true }), mod);\n  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== \"symbol\" ? key + \"\" : key, value);\n  var __async = (__this, __arguments, generator) => {\n    return new Promise((resolve, reject) => {\n      var fulfilled = (value) => {\n        try {\n          step(generator.next(value));\n        } catch (e) {\n          reject(e);\n        }\n      };\n      var rejected = (value) => {\n        try {\n          step(generator.throw(value));\n        } catch (e) {\n          reject(e);\n        }\n      };\n      var step = (x) => x.done ? resolve(x.value) : Promise.resolve(x.value).then(fulfilled, rejected);\n      step((generator = generator.apply(__this, __arguments)).next());\n    });\n  };\n\n  // src/ax/agent/agentInternal/turnObservations.ts\n  var turnObservations_exports = {};\n  __export(turnObservations_exports, {\n    TurnObservations: () => TurnObservations\n  });\n\n  // src/ax/agent/truncate.ts\n  var ARRAY_TRUNCATION_THRESHOLD = 10;\n  var ARRAY_HEAD_ITEMS = 3;\n  var ARRAY_TAIL_ITEMS = 2;\n  var MAX_OBJECT_DEPTH = 3;\n  var STACK_HEAD_FRAMES = 3;\n  var STACK_TAIL_FRAMES = 1;\n  function smartStringify(value, maxChars) {\n    if (value === null || value === void 0) {\n      return String(value);\n    }\n    if (isErrorLike(value)) {\n      return stringifyErrorWithStack(value);\n    }\n    if (Array.isArray(value)) {\n      return stringifyArray(value, maxChars);\n    }\n    if (typeof value === \"object\") {\n      return depthLimitedStringify(value, MAX_OBJECT_DEPTH);\n    }\n    return JSON.stringify(value, null, 2);\n  }\n  function truncateStackTrace(stack) {\n    const lines = stack.split(\"\\n\");\n    const frameStart = lines.findIndex((l) => /^\\s+at\\s/.test(l));\n    if (frameStart < 0) return stack;\n    const preamble = lines.slice(0, frameStart);\n    const frames = lines.slice(frameStart);\n    const totalKeep = STACK_HEAD_FRAMES + STACK_TAIL_FRAMES;\n    if (frames.length <= totalKeep) return stack;\n    const head = frames.slice(0, STACK_HEAD_FRAMES);\n    const tail = frames.slice(-STACK_TAIL_FRAMES);\n    const hidden = frames.length - totalKeep;\n    return [\n      ...preamble,\n      ...head,\n      `    ... [${hidden} frames hidden]`,\n      ...tail\n    ].join(\"\\n\");\n  }\n  function isErrorLike(value) {\n    if (!value || typeof value !== \"object\") return false;\n    return \"stack\" in value && typeof value.stack === \"string\";\n  }\n  function stringifyErrorWithStack(err) {\n    const stack = err.stack;\n    if (!stack) {\n      return JSON.stringify(err, null, 2);\n    }\n    return truncateStackTrace(stack);\n  }\n  function stringifyArray(arr, maxChars) {\n    if (arr.length <= ARRAY_TRUNCATION_THRESHOLD) {\n      return depthLimitedStringify(arr, MAX_OBJECT_DEPTH);\n    }\n    const perItemBudget = Math.max(\n      80,\n      Math.floor(maxChars / (ARRAY_HEAD_ITEMS + ARRAY_TAIL_ITEMS + 1))\n    );\n    const head = arr.slice(0, ARRAY_HEAD_ITEMS).map((item) => {\n      const s = safeStringify(item);\n      return s.length > perItemBudget ? `${s.slice(0, perItemBudget - 3)}...` : s;\n    });\n    const tail = arr.slice(-ARRAY_TAIL_ITEMS).map((item) => {\n      const s = safeStringify(item);\n      return s.length > perItemBudget ? `${s.slice(0, perItemBudget - 3)}...` : s;\n    });\n    const hidden = arr.length - ARRAY_HEAD_ITEMS - ARRAY_TAIL_ITEMS;\n    return `[\n  ${head.join(\",\\n  \")},\n  ... [${hidden} hidden items],\n  ${tail.join(\",\\n  \")}\n]`;\n  }\n  function depthLimitedStringify(value, maxDepth) {\n    const ancestors = /* @__PURE__ */ new WeakSet();\n    const replacer = (depth) => {\n      return (_key, val) => {\n        if (val === null || typeof val !== \"object\") {\n          return val;\n        }\n        if (ancestors.has(val)) {\n          return \"[Circular]\";\n        }\n        if (depth >= maxDepth) {\n          if (Array.isArray(val)) {\n            return `[Array(${val.length})]`;\n          }\n          return \"[Object]\";\n        }\n        ancestors.add(val);\n        try {\n          if (Array.isArray(val)) {\n            return val.map((item, i) => {\n              const inner = replacer(depth + 1)(String(i), item);\n              return inner;\n            });\n          }\n          const result = {};\n          for (const [k, v] of Object.entries(val)) {\n            result[k] = replacer(depth + 1)(k, v);\n          }\n          return result;\n        } finally {\n          ancestors.delete(val);\n        }\n      };\n    };\n    try {\n      const processed = replacer(0)(\"\", value);\n      return JSON.stringify(processed, null, 2);\n    } catch (e) {\n      return String(value);\n    }\n  }\n  function safeStringify(value) {\n    try {\n      return JSON.stringify(value);\n    } catch (e) {\n      return String(value);\n    }\n  }\n  function truncateText(text, maxChars) {\n    if (text.length <= maxChars) {\n      return text;\n    }\n    return `${text.slice(0, maxChars)}\n...[truncated ${text.length - maxChars} chars]`;\n  }\n  function formatInterpreterOutput(result, maxRuntimeChars) {\n    if (result === void 0) {\n      return \"(no output)\";\n    }\n    if (typeof result === \"string\") {\n      return truncateText(result || \"(no output)\", maxRuntimeChars);\n    }\n    try {\n      return truncateText(\n        smartStringify(result, maxRuntimeChars),\n        maxRuntimeChars\n      );\n    } catch (e) {\n      return truncateText(String(result), maxRuntimeChars);\n    }\n  }\n\n  // src/ax/agent/agentInternal/turnObservations.ts\n  function fitObservationText(text, budget) {\n    if (budget <= 0) return \"\";\n    if (text.length <= budget) return text;\n    return budget <= 3 ? text.slice(0, budget) : `${text.slice(0, budget - 3)}...`;\n  }\n  var NOTICE_BREAK = \"\\n\";\n  function earlierCut(text) {\n    const host = /\\n\\.\\.\\.\\[truncated (\\d+) chars\\]$/.exec(text);\n    if (host) {\n      const head = text.slice(0, host.index);\n      return { head, total: head.length + Number(host[1]), unit: \"chars\" };\n    }\n    const own = /\\s\\[truncated from (\\d+) (chars|bytes)(?:; [^\\]\\n]*)?\\]$/.exec(\n      text\n    );\n    if (own) {\n      return {\n        head: text.slice(0, own.index),\n        total: Number(own[1]),\n        unit: own[2]\n      };\n    }\n    return { head: text, total: text.length, unit: \"chars\" };\n  }\n  function fitPrintedOutput(text, budget, isError) {\n    if (budget <= 0) return \"\";\n    if (text.length <= budget) return text;\n    const { head, total, unit } = earlierCut(text);\n    const advice = isError ? \"\" : \"; log a slice or fewer fields instead\";\n    const full = `${NOTICE_BREAK}[truncated from ${total} ${unit}${advice}]`;\n    const notice = full.length < budget ? full : `${NOTICE_BREAK}[truncated]`;\n    if (notice.length >= budget) return fitObservationText(text, budget);\n    let end = budget - notice.length;\n    const last = head.charCodeAt(end - 1);\n    if (last >= 55296 && last <= 56319) end--;\n    return `${head.slice(0, end)}${notice}`;\n  }\n  function allocatePreviewSpace(needs, budget) {\n    const sorted = needs.map((need, index) => ({ need, index })).sort((a, b) => a.need - b.need);\n    const allocations = new Array(needs.length);\n    let remaining = Math.max(0, budget);\n    for (const [position, { need, index }] of sorted.entries()) {\n      const share = Math.floor(remaining / (sorted.length - position));\n      allocations[index] = Math.min(need, share);\n      remaining -= allocations[index];\n    }\n    return allocations;\n  }\n  function formatObservationValue(value, budget, prepared, preferCompact = false) {\n    if (value === null || typeof value !== \"object\") {\n      return fitObservationText(\n        prepared != null ? prepared : formatInterpreterOutput(value, budget),\n        budget\n      );\n    }\n    const active = /* @__PURE__ */ new WeakSet();\n    const scalar = (text, available) => {\n      if (text.length <= available) return text;\n      if (available < 3) return fitObservationText(\"\\u2026\", available);\n      let value2;\n      try {\n        value2 = JSON.parse(text);\n      } catch (e) {\n        value2 = text;\n      }\n      if (typeof value2 !== \"string\") return '\"\\u2026\"';\n      let low = 0;\n      let high = value2.length;\n      while (low < high) {\n        const middle = Math.ceil((low + high) / 2);\n        if (JSON.stringify(`${value2.slice(0, middle)}\\u2026`).length <= available)\n          low = middle;\n        else high = middle - 1;\n      }\n      return JSON.stringify(`${value2.slice(0, low)}\\u2026`);\n    };\n    const compact = (value2) => {\n      try {\n        let size = 0;\n        let root = true;\n        return JSON.stringify(value2, function(key, item) {\n          const converted = typeof item === \"bigint\" ? String(item) : item;\n          const omitted = converted === void 0 || typeof converted === \"function\" || typeof converted === \"symbol\";\n          if (omitted && !Array.isArray(this)) return converted;\n          if (!root && !Array.isArray(this)) size += key.length + 3;\n          root = false;\n          size += typeof converted === \"string\" ? converted.length + 2 : converted !== null && typeof converted === \"object\" ? 2 : omitted || typeof converted === \"number\" && !Number.isFinite(converted) ? 4 : String(converted).length;\n          if (size > budget) throw new Error(\"Preview sizing budget reached\");\n          return converted;\n        });\n      } catch (e) {\n        return void 0;\n      }\n    };\n    const visit = (current, available, depth) => {\n      var _a;\n      if (available <= 0) return \"\";\n      if (current === null || typeof current !== \"object\")\n        return scalar(\n          (_a = compact(current)) != null ? _a : JSON.stringify(\n            typeof current === \"string\" && current.length > available ? `${current.slice(0, available)}\\u2026` : String(current)\n          ),\n          available\n        );\n      if (active.has(current)) return scalar('\"[Circular]\"', available);\n      const full = compact(current);\n      if (full !== void 0 && full.length <= available) {\n        if (preferCompact) return full;\n        const pretty = JSON.stringify(JSON.parse(full), null, 2);\n        return pretty.length <= available ? pretty : full;\n      }\n      if (depth >= 6)\n        return scalar(\n          JSON.stringify(\n            Array.isArray(current) ? `[Array(${current.length})]` : \"[Object]\"\n          ),\n          available\n        );\n      active.add(current);\n      try {\n        const array = Array.isArray(current);\n        let fields;\n        if (array) {\n          const values = current.length <= 6 ? current : [\n            ...current.slice(0, 3),\n            `[${current.length - 5} more items]`,\n            ...current.slice(-2)\n          ];\n          fields = values.map((item) => [\"\", item]);\n        } else {\n          const keys = Object.keys(current);\n          const selected = keys.length <= 12 ? keys : [...keys.slice(0, 6), ...keys.slice(-5)];\n          fields = selected.map((key) => [\n            `${JSON.stringify(key)}:`,\n            current[key]\n          ]);\n          if (selected.length < keys.length)\n            fields.splice(6, 0, [\n              '\"\\u2026\":',\n              `[${keys.length - selected.length} more fields]`\n            ]);\n        }\n        const overhead = 2 + Math.max(0, fields.length - 1) + fields.reduce((sum, [key]) => sum + key.length, 0);\n        const space = available - overhead;\n        if (space < fields.length * 3)\n          return scalar(\n            JSON.stringify(\n              array ? `[Array(${current.length})]` : \"[Object: inspect saved value]\"\n            ),\n            available\n          );\n        const needs = fields.map(\n          ([, item]) => {\n            var _a2, _b;\n            return Math.max(3, (_b = (_a2 = compact(item)) == null ? void 0 : _a2.length) != null ? _b : space);\n          }\n        );\n        const allocations = allocatePreviewSpace(needs, space);\n        const rendered = fields.map(\n          ([key, item], index) => `${key}${visit(item, allocations[index], depth + 1)}`\n        ).join(\",\");\n        return array ? `[${rendered}]` : `{${rendered}}`;\n      } finally {\n        active.delete(current);\n      }\n    };\n    try {\n      return visit(value, budget, 0);\n    } catch (e) {\n      return fitObservationText(\n        prepared != null ? prepared : formatInterpreterOutput(value, budget),\n        budget\n      );\n    }\n  }\n  var ObservationRequired = class extends Error {\n    constructor() {\n      super(\"Read the new observations before choosing another action.\");\n      this.name = \"AxAgentObservationRequired\";\n    }\n  };\n  var TurnObservations = class {\n    constructor() {\n      __publicField(this, \"generation\", 0);\n      __publicField(this, \"results\", []);\n      __publicField(this, \"discovery\", false);\n      __publicField(this, \"blocked\", false);\n      __publicField(this, \"blockedAction\");\n      __publicField(this, \"pending\", /* @__PURE__ */ new Map());\n      __publicField(this, \"blockedAttempts\", 0);\n      __publicField(this, \"onRepeatedBlock\");\n      __publicField(this, \"lastDispatch\");\n    }\n    // Track dispatch separately from results. Data calls don't create an\n    // observation, and the session can die before any result comes back.\n    markDispatched(name) {\n      this.lastDispatch = name;\n    }\n    getLastDispatch() {\n      return this.lastDispatch;\n    }\n    captureGeneration() {\n      return this.generation;\n    }\n    hasObservations() {\n      return this.discovery || this.results.length > 0;\n    }\n    invalidate() {\n      this.generation++;\n      this.reset();\n      const pending = [...this.pending.values()];\n      this.pending.clear();\n      for (const { finish } of pending) finish();\n    }\n    reset() {\n      this.blockedAttempts = 0;\n      this.lastDispatch = void 0;\n      this.results = [];\n      this.discovery = false;\n      this.blocked = false;\n      this.blockedAction = void 0;\n    }\n    wasBlocked() {\n      return this.blocked;\n    }\n    assertCanAct(currentHandler, attemptedAction) {\n      var _a, _b;\n      if (this.discovery || this.results.length > 0 || [...this.pending.values()].some(({ name }) => name !== currentHandler)) {\n        this.blocked = true;\n        (_a = this.blockedAction) != null ? _a : this.blockedAction = attemptedAction;\n        if (this.pending.size === 0 && ++this.blockedAttempts === 32)\n          (_b = this.onRepeatedBlock) == null ? void 0 : _b.call(this);\n        throw new ObservationRequired();\n      }\n    }\n    recordResult(name, value, generation = this.generation) {\n      if (generation !== this.generation) return;\n      this.results.push({ name, value });\n    }\n    /** Keep inspection calls without await from being overtaken by another action. */\n    beginCall(name) {\n      let finish;\n      const pending = new Promise((resolve) => {\n        finish = resolve;\n      });\n      this.pending.set(pending, { name, finish });\n      return () => {\n        this.pending.delete(pending);\n        finish();\n      };\n    }\n    waitForPending(signal) {\n      return __async(this, null, function* () {\n        signal == null ? void 0 : signal.throwIfAborted();\n        let onAbort;\n        try {\n          yield Promise.race([\n            Promise.all(this.pending.keys()),\n            new Promise((_resolve, reject) => {\n              if (!signal) return;\n              onAbort = () => {\n                var _a;\n                return reject((_a = signal.reason) != null ? _a : new Error(\"Aborted\"));\n              };\n              signal.addEventListener(\"abort\", onAbort, { once: true });\n            })\n          ]);\n        } finally {\n          if (signal && onAbort) signal.removeEventListener(\"abort\", onAbort);\n        }\n      });\n    }\n    finishDiscovery(generation = this.generation) {\n      if (generation !== this.generation) return;\n      this.discovery = true;\n      this.blocked = true;\n      throw new ObservationRequired();\n    }\n    isPause(error) {\n      return this.blocked && (error instanceof ObservationRequired || error instanceof Error && error.name === \"AxAgentObservationRequired\" || /^AxAgentObservationRequired(?::|\\n|$)/.test(String(error)));\n    }\n    render(maxChars, output = \"\", isError = false, interrupted = false) {\n      const limit = Math.max(0, Math.floor(maxChars));\n      const fit = fitObservationText;\n      if (!this.discovery && this.results.length === 0)\n        return fitPrintedOutput(output, limit, isError);\n      const resultTexts = this.results.map(\n        ({ value }) => formatObservationValue(value, limit, void 0, this.results.length > 1)\n      );\n      const printed = output.trim();\n      const matchesOutput = (texts) => texts.some((text) => text.trim() === printed) || texts.join(\"\\n\").trim() === printed;\n      const duplicate = !isError && !!printed && (matchesOutput(resultTexts) || this.results.length > 1 && printed.includes(\"\\n\") && matchesOutput(\n        this.results.map(\n          ({ value }) => formatObservationValue(value, limit)\n        )\n      ));\n      const additionalOutput = duplicate || output === \"(no output)\" ? \"\" : output;\n      const outputReserve = additionalOutput ? Math.min(additionalOutput.length, Math.floor(limit / 3)) : 0;\n      const observationBudget = Math.max(\n        0,\n        limit - outputReserve - (outputReserve > 0 ? 1 : 0)\n      );\n      const header = this.blocked && !this.discovery ? `[OBSERVATION] Execution paused${this.blockedAction ? ` before ${this.blockedAction}` : \"\"}. The blocked call and later statements did not execute. Read the results above, then continue from saved variables. Do not rerun the original block.` : \"[OBSERVATION] Review completed results. Reuse assigned values; blocked calls did not run.\";\n      const discoveryNote = this.discovery ? \"Discovery completed. Dependent tool calls did not execute. Read the new docs, skills, or memories and issue needed calls next turn.\" : \"\";\n      const metadata = interrupted ? \"\" : [discoveryNote, header].filter(Boolean).join(\"\\n\");\n      const entryBudget = Math.max(\n        0,\n        observationBudget - metadata.length - (this.results.length > 0 ? 1 : 0)\n      );\n      const allocations = allocatePreviewSpace(\n        this.results.map(\n          ({ name }, index) => name.length + 2 + resultTexts[index].length\n        ),\n        entryBudget - Math.max(0, this.results.length - 1)\n      );\n      const entries = this.results.map(({ name, value }, index) => {\n        const perEntryBudget = allocations[index];\n        const prefix = `${name}: `;\n        const budget = Math.max(0, perEntryBudget - prefix.length);\n        const prepared = resultTexts[index];\n        const preview = prepared.length <= budget ? prepared : formatObservationValue(value, budget, prepared);\n        return fit(prefix + preview, perEntryBudget);\n      });\n      const evidence = entryBudget > 0 ? entries.filter(Boolean).join(\"\\n\") : this.results.map(({ name }, index) => `${name}: ${resultTexts[index]}`).join(\"\\n\");\n      const observationText = fit(\n        [evidence, metadata].filter(Boolean).join(\"\\n\"),\n        observationBudget\n      );\n      const remaining = Math.max(0, limit - observationText.length - 1);\n      return [\n        observationText,\n        fitPrintedOutput(additionalOutput, remaining, isError)\n      ].filter(Boolean).join(\"\\n\");\n    }\n  };\n  return __toCommonJS(turnObservations_exports);\n})();\nlet activeTurn;\nconst AsyncFunction = (async function () {}).constructor;\nconst rejectedPromises = new Map();\nconst NativePromise = Promise;\nconst nativeThen = NativePromise.prototype.then;\n\n// A resolver retained in the session cannot wake continuations from a prior\n// turn. Function values remain reusable when called by the next turn itself.\nglobalThis.Promise = new Proxy(NativePromise, {\n  construct(target, args, newTarget) {\n    const executor = args[0];\n    const owner = activeTurn;\n    if (!owner || typeof executor !== 'function') return Reflect.construct(target, args, newTarget);\n    return Reflect.construct(target, [function (resolve, reject) {\n      executor(\n        value => { if (activeTurn === owner) resolve(value); },\n        error => { if (activeTurn === owner) reject(error); }\n      );\n    }], newTarget);\n  }\n});\nNativePromise.prototype.then = function (onFulfilled, onRejected) {\n  const owner = activeTurn;\n  const own = callback => typeof callback === 'function' && owner\n    ? function (value) { if (activeTurn === owner) return callback(value); }\n    : callback;\n  return nativeThen.call(this, own(onFulfilled), own(onRejected));\n};\n\n// src/ax/agent/completion.ts: final/respond/askClarification (and the\n// guideAgent protocol call) record the completion and then throw\n// AxAgentProtocolCompletionSignal, so the first one reached ends the\n// program. A completion recorded earlier in the turn also wins over a later\n// error (runtimeExecutionHelpers.ts executeActorCode).\nclass AxAgentProtocolCompletionSignal extends Error {\n  constructor(type) {\n    super('AxAgent protocol completion: ' + type);\n    this.name = 'AxAgentProtocolCompletionSignal';\n    this.type = type;\n  }\n}\nconst TERMINAL_COMPLETIONS = new Set(['final', 'respond', 'askClarification', 'guide_agent']);\nfunction isCompletionSignal(error) {\n  return error instanceof AxAgentProtocolCompletionSignal;\n}\nfunction hasTerminalCompletion() {\n  const completed = globalThis.__ax_completion;\n  return !!completed && TERMINAL_COMPLETIONS.has(completed.type || completed.kind);\n}\nglobalThis.__ax_completion_signal = function (value) {\n  globalThis.__ax_completion = value;\n  return new AxAgentProtocolCompletionSignal(value.type || value.kind);\n};\n\nglobalThis.__ax_track_rejection = function (promise, reason, handled) {\n  if (handled) rejectedPromises.delete(promise);\n  else if (!isCompletionSignal(reason)) rejectedPromises.set(promise, reason);\n};\nglobalThis.__ax_clear_rejections = function () { rejectedPromises.clear(); };\nglobalThis.__ax_detached_error = function () {\n  const first = rejectedPromises.values().next();\n  rejectedPromises.clear();\n  if (first.done) return null;\n  const reason = first.value;\n  return String(reason);\n};\n\nglobalThis.__ax_end_turn = function () {\n  if (activeTurn) {\n    activeTurn.finished = true;\n    activeTurn.observations.invalidate();\n  }\n};\n\nglobalThis.__ax_before_action = function (name) {\n  if (!activeTurn || activeTurn.finished) {\n    throw new Error('Host calls require an active runtime execution');\n  }\n  activeTurn.observations.assertCanAct(undefined, name);\n  if (!activeTurn.agentCallables.has(name)) activeTurn.callables.add(name);\n};\nglobalThis.__ax_pause_discovery = function () {\n  activeTurn.observations.finishDiscovery();\n};\nglobalThis.__ax_complete_action = function (value) {\n  const name = value.type || value.kind;\n  __ax_before_action(name);\n  if (TERMINAL_COMPLETIONS.has(name)) throw __ax_completion_signal(value);\n  globalThis.__ax_completion = value;\n  if (name === 'discover' || name === 'recall') __ax_pause_discovery();\n  return value;\n};\nglobalThis.__ax_pause_metadata = function () {\n  if (!activeTurn || !activeTurn.observations.wasBlocked()) return null;\n  return {\n    callables: Array.from(activeTurn.callables),\n    initializedBindings: Array.from(activeTurn.initialized),\n  };\n};\nglobalThis.__ax_host_arguments = function (name, args, positional) {\n  if (!activeTurn.agentCallables.has(name)) return args;\n  // Preserve positional calls including zero arguments or one array argument.\n  if (positional && name !== 'batch') {\n    const named = positional.length === 1 && args !== null &&\n      typeof args === 'object' && !Array.isArray(args);\n    if (!named) args = Array.from(positional);\n  }\n  return { __axAgentInvocation: true, args };\n};\nglobalThis.__ax_host_result = function (name, outcome) {\n  if (!activeTurn.agentCallables.has(name) || !outcome || outcome.__axAgentOutcome !== true) {\n    return outcome;\n  }\n  if (outcome.discover) {\n    activeTurn.callables.delete(name);\n    activeTurn.callables.add('discover');\n    globalThis.__ax_completion = { kind: 'discover', discover: outcome.discover };\n    activeTurn.observations.finishDiscovery();\n  }\n  for (const callable of outcome.callables || (outcome.discover ? [] : [name])) {\n    activeTurn.callables.add(callable);\n  }\n  for (const observation of outcome.observations || []) {\n    activeTurn.observations.recordResult(observation.name, observation.value);\n  }\n  if (outcome.error !== undefined) throw new Error(outcome.error);\n  return outcome.value;\n};\nglobalThis.__ax_turn_output = function (stdout, isError) {\n  if (!activeTurn || activeTurn.outputLimit === undefined) return stdout;\n  return activeTurn.observations.render(activeTurn.outputLimit, stdout, isError);\n};\nglobalThis.__ax_finish_payload = function (payload, logs) {\n  const completed = globalThis.__ax_completion;\n  const result = completed && completed.kind === 'discover' && !(payload && payload.is_error)\n    ? completed\n    : payload === undefined ? { kind: 'result', result: null } : payload;\n  const pause = __ax_pause_metadata();\n  if (pause) result.pause = pause;\n  if (activeTurn && activeTurn.agentCallables.size) {\n    result.recordedCallNames = Array.from(activeTurn.callables)\n      .filter(name => activeTurn.agentCallables.has(name));\n  }\n  const failed = result.is_error === true;\n  if (!failed && logs && logs.length) result.logs = logs;\n  const printed = (result.logs || []).join('\\n');\n  const output = __ax_turn_output(printed, failed);\n  if (output !== printed) {\n    result.output = output;\n    if (!output) delete result.logs;\n  }\n  return result;\n};\nglobalThis.__ax_run_turn = async function (source, options) {\n  const settings = options || {};\n  const turn = {\n    callables: new Set(),\n    initialized: new Set(),\n    observations: new AxObservationSupport.TurnObservations(),\n    agentCallables: new Set(settings.agentCallables || []),\n    outputLimit: typeof settings.observationChars === 'number' ? settings.observationChars : undefined,\n    finished: false,\n  };\n  if (activeTurn) activeTurn.observations.invalidate();\n  activeTurn = turn;\n  const declared = extractTopLevelDeclaredNames(source)\n    .filter(function (name) { return !name.startsWith('__ax_'); });\n  const globalWrites = extractTopLevelDurableWriteTargets(source)\n    .filter(function (name) {\n      return !name.startsWith('__ax_') && !declared.includes(name);\n    });\n  const previousGlobals = new Map(globalWrites.map(function (name) {\n    return [name, Object.getOwnPropertyDescriptor(globalThis, name)];\n  }));\n  let persist = '__axSaveTurn';\n  while (source.includes(persist)) persist += '_';\n  const writes = declared.map(function (name) {\n    return 'try { ' + persist + '(' + JSON.stringify(name) + ', ' +\n      name + '); } catch (_) {}';\n  }).join('\\n');\n  const body = 'with (globalThis) { let ' + persist + '_save; try { ' + persist +\n    '_save = () => { ' + writes + ' };\\n' + source +\n    '\\n} finally { ' + persist + '(); ' + persist + '_save(); } }';\n  const save = function (name, value) {\n    if (name === undefined) {\n      turn.finished = true;\n    } else if (value !== undefined && declared.includes(name)) {\n      globalThis[name] = value;\n      turn.initialized.add(name);\n    }\n  };\n  try {\n    return await new AsyncFunction(persist, body)(save);\n  } catch (error) {\n    if (turn.observations.isPause(error)) return undefined;\n    if (isCompletionSignal(error) || hasTerminalCompletion()) return undefined;\n    throw error;\n  } finally {\n    turn.finished = true;\n    for (const name of globalWrites) {\n      const after = Object.getOwnPropertyDescriptor(globalThis, name);\n      const before = previousGlobals.get(name);\n      if (after && 'value' in after && (!before || !Object.is(before.value, after.value))) {\n        turn.initialized.add(name);\n      }\n    }\n  }\n};\nglobalThis.__ax_analyze_code = function (code) {\n  const text = typeof code === 'string' ? code : '';\n  return JSON.stringify({\n    producedVars: extractTopLevelDurableWriteTargets(text),\n    readVars: [...extractReadIdentifiers(text)],\n    callables: extractDirectQualifiedCallableUsages(text),\n  });\n};\n// src/ax/agent/agentInternal/sharedSession.ts buildDistillerFinalWrapperCode:\n// in the distiller phase, final(task, evidence) with an evidence object\n// keeps it as the distilledContext global, which the executor inherits with\n// the session. The runtime calls this after installing its final primitive;\n// a merge patch (the executor phase) sets __ax_phase to 'executor'.\nglobalThis.__ax_install_final_evidence = function () {\n  const hostFinal = globalThis.final;\n  if (typeof hostFinal !== 'function' || hostFinal.__ax_final_evidence === true) {\n    return;\n  }\n  const wrapped = function () {\n    // Keep the evidence before calling final: final throws the completion\n    // signal, so nothing after the call runs (as in buildDistillerFinalWrapperCode).\n    const context = arguments[1];\n    if (\n      globalThis.__ax_phase !== 'executor' &&\n      arguments.length === 2 &&\n      context !== null &&\n      typeof context === 'object' &&\n      !Array.isArray(context)\n    ) {\n      globalThis.distilledContext = context;\n    }\n    return hostFinal.apply(this, arguments);\n  };\n  wrapped.__ax_final_evidence = true;\n  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'final') || {};\n  try {\n    if (descriptor.configurable === false) {\n      globalThis.final = wrapped;\n    } else {\n      Object.defineProperty(globalThis, 'final', {\n        value: wrapped,\n        writable: descriptor.writable !== false,\n        enumerable: descriptor.enumerable === true,\n        configurable: true,\n      });\n    }\n  } catch (_error) {\n    // A final the runtime cannot replace keeps its behavior.\n  }\n};\nglobalThis.__ax_inspect_entries = function (skipNames) {\n  const skip = new Set(Array.isArray(skipNames) ? skipNames : []);\n  const scope = globalThis;\n  const entries = Object.getOwnPropertyNames(scope)\n    .filter((name) => !skip.has(name) && !name.startsWith('_'))\n    .sort()\n    .map((name) => {\n      try {\n        const descriptor = Object.getOwnPropertyDescriptor(scope, name);\n        if (!descriptor) {\n          return undefined;\n        }\n        if ('get' in descriptor && typeof descriptor.get === 'function' && !('value' in descriptor)) {\n          return { name, type: 'accessor', preview: '[getter omitted]', restorable: false };\n        }\n        const value = 'value' in descriptor ? descriptor.value : scope[name];\n        const meta = describeInspectType(value);\n        const size = describeInspectSize(value, meta.type);\n        const preview = previewInspectValue(value, meta.type, meta.ctor);\n        const entry = { name, type: meta.type };\n        if (meta.ctor) entry.ctor = meta.ctor;\n        if (size) entry.size = size;\n        if (preview) entry.preview = truncateInspectText(preview, 96);\n        entry.restorable = canCloneValue(value, []);\n        return entry;\n      } catch (_error) {\n        return { name, type: 'unknown', preview: '[unavailable]', restorable: false };\n      }\n    })\n    .filter((entry) => entry !== undefined);\n  return JSON.stringify(entries);\n};\n})();\n\n// Shared by the embedded JavaScript runtimes. Core owns tool result policy\n// and the pending observation. The runtime owns the code boundary and REPL\n// bindings, including when generated code catches a pause.\nconst __ax_discovery_pause = Object.freeze(new Error(\"Discovery needs a new model turn.\"));\nlet __ax_discovery_paused = false;\nlet __ax_observation_callback = null;\n\nfunction __ax_reset_observation_turn(guard) {\n  __ax_discovery_paused = false;\n  __ax_observation_callback = guard;\n}\n\nfunction __ax_before_observation_action(action) {\n  if (__ax_discovery_paused) throw __ax_discovery_pause;\n  if (__ax_observation_callback) __ax_observation_callback({ action });\n}\n\nfunction __ax_pause_after_discovery(payload) {\n  if (__ax_observation_callback && (payload.kind === \"discover\" || payload.kind === \"recall\")) {\n    __ax_discovery_paused = true;\n    throw __ax_discovery_pause;\n  }\n}\n\nfunction __ax_persist_actor_body(code, suffix, observationBoundaries) {\n  if (!observationBoundaries || !suffix) return code + \"\\n\" + suffix;\n  // Capture lexical bindings from inside the try block. The existing suffix\n  // skips bindings that were never initialized because the actor paused.\n  let persist = \"__ax_persist_turn\";\n  while (code.includes(persist)) persist += \"_\";\n  return \"let \" + persist + \"; try { \" + persist + \" = () => { \" + suffix +\n    \" };\\n\" + code + \"\\n} finally { \" + persist + \"(); }\";\n}\n"
	return gojavm.Compile("", source, false)
})

func (r *Runtime) CreateSession(globals map[string]ax.Value, options map[string]ax.Value) (ax.CodeSession, error) {
	r.mu.RLock()
	hostCallables := map[string]HostCallable{}
	for name, handler := range r.hostCallables {
		hostCallables[name] = handler
	}
	policy := cloneMap(r.runtimePolicy)
	r.mu.RUnlock()
	policy = mergePolicy(policy, asMap(valueFromMap(options, "runtimePolicy")))
	session := &Session{
		vm:              gojavm.New(),
		runtimePolicy:   policy,
		reserved:        builtinReservedNames(),
		reservedValues:  map[string]ax.Value{},
		hostCallables:   hostCallables,
		markerCallables: map[string]map[string]ax.Value{},
	}
	session.installFreezeHelper()
	session.vm.SetAsyncContextTracker(&session.turnOwner)
	for _, name := range asStringSlice(valueFromMap(options, "reservedNames")) {
		session.reserved[name] = true
	}
	if globals == nil {
		globals = map[string]ax.Value{}
	}
	for key, value := range globals {
		if strings.HasPrefix(key, "__ax_") {
			continue
		}
		if marker := hostCallableMarker(value); marker != nil {
			if session.reserved[key] || isBuiltInReservedName(key) {
				return nil, ax.AxError{Category: "runtime", Message: "goja host callable conflicts with reserved runtime name: " + key}
			}
			session.markerCallables[key] = marker
			session.reserved[key] = true
			continue
		}
		safe, ok := jsonSafe(value)
		if !ok {
			continue
		}
		if session.reserved[key] {
			session.reservedValues[key] = safe
			session.defineProtectedJSON(key, safe)
			continue
		}
		_ = session.vm.Set(key, session.toJSONValue(safe))
	}
	for name := range hostCallables {
		// Reject only names the runtime itself installs (JS built-ins and
		// bootstrap primitives like final). Agent-declared reserved names such
		// as llmQuery are meant to be host-provided, so a host callable
		// claiming one is the provisioning mechanism, not a conflict — matching
		// the Python reference runtime.
		if isBuiltInReservedName(name) {
			return nil, ax.AxError{Category: "runtime", Message: "goja host callable conflicts with reserved runtime name: " + name}
		}
		session.reserved[name] = true
	}
	session.installBuiltins()
	for name := range hostCallables {
		if root, _, qualified := strings.Cut(name, "."); qualified {
			session.reserved[root] = true
		}
	}
	program, err := sessionBootstrapProgram()
	if err != nil {
		return nil, err
	}
	if _, err := session.vm.RunProgram(program); err != nil {
		return nil, err
	}
	if names, err := session.vm.RunString("JSON.stringify(Object.getOwnPropertyNames(globalThis))"); err == nil {
		_ = json.Unmarshal([]byte(names.String()), &session.baseline)
	}
	return session, nil
}

// codeAnalysis is TS's analysis of a turn's code: the top-level variables it
// writes and reads, and its qualified calls.
func (s *Session) codeAnalysis(code string) ax.Value {
	codeJSON, err := json.Marshal(code)
	if err != nil {
		return nil
	}
	value, err := s.vm.RunString("__ax_analyze_code(" + string(codeJSON) + ")")
	if err != nil || value == nil || gojavm.IsUndefined(value) {
		return nil
	}
	var parsed any
	if json.Unmarshal([]byte(value.String()), &parsed) != nil {
		return nil
	}
	return parsed
}

// inspectEntries is TS's AxJSRuntime snapshot entries of the user globals.
func (s *Session) inspectEntries() ax.Value {
	skip := append([]string{}, s.baseline...)
	for name := range s.reserved {
		skip = append(skip, name)
	}
	skipJSON, err := json.Marshal(skip)
	if err != nil {
		return []ax.Value{}
	}
	value, err := s.vm.RunString("__ax_inspect_entries(" + string(skipJSON) + ")")
	if err != nil || value == nil || gojavm.IsUndefined(value) {
		return []ax.Value{}
	}
	var parsed []any
	if json.Unmarshal([]byte(value.String()), &parsed) != nil {
		return []ax.Value{}
	}
	return parsed
}

func (s *Session) Execute(code string, options map[string]ax.Value) ax.Value {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return runtimeError("session closed", "session_closed")
	}
	analysis := s.codeAnalysis(code)
	s.turnOwner.generation++
	s.turnOwner.settling = 0
	result := s.executeLocked(code, options)
	logs := s.vm.ToValue(s.turnLogs)
	if finished, err := s.callTurnHook("__ax_finish_payload", s.vm.ToValue(result), logs); err == nil {
		result = normalizeExport(finished.Export())
	}
	if payload, ok := result.(map[string]ax.Value); ok && analysis != nil {
		payload["analysis"] = analysis
	}
	return result
}

func (s *Session) executeLocked(code string, options map[string]ax.Value) ax.Value {
	s.completion = nil
	s.turnLogs = nil
	s.installBuiltins()
	// final is a protected global here, so TS's distiller final (the
	// evidence kept as distilledContext) is the primitive's own
	// (keepFinalEvidence), not the support script's wrapper.
	if valueFromMap(options, "abort") == true {
		return runtimeError("goja execution aborted", "aborted")
	}
	if control, ok := valueFromMap(options, "control").(*ax.AxRunControl); ok && control != nil {
		stop := make(chan struct{})
		done := make(chan struct{})
		go func() {
			defer close(done)
			select {
			case <-control.Done():
				s.vm.Interrupt("goja execution aborted")
			case <-stop:
			}
		}()
		defer func() { close(stop); <-done; s.vm.ClearInterrupt() }()
		select {
		case <-control.Done():
			return runtimeError("goja execution aborted", "aborted")
		default:
		}
	}
	timeoutMs := intOption(valueFromMap(options, "timeoutMs"), intOption(valueFromMap(s.runtimePolicy, "timeoutMs"), 5000))
	if timeoutMs > 0 {
		s.turnOwner.deadline = time.Now().Add(time.Duration(timeoutMs) * time.Millisecond)
		defer func() { s.turnOwner.deadline = time.Time{} }()
		interrupted := make(chan struct{})
		timer := time.AfterFunc(time.Duration(timeoutMs)*time.Millisecond, func() {
			s.vm.Interrupt("goja execution timed out")
			close(interrupted)
		})
		defer func() {
			if !timer.Stop() {
				<-interrupted
				s.vm.ClearInterrupt()
			}
		}()
	}
	body, marshalErr := json.Marshal(code)
	if marshalErr != nil {
		return runtimeError("goja actor code is not executable", "runtime")
	}
	// The RLM prompt has the model write `await final(...)` / `await llmQuery(...)`, so actor
	// code uses top-level await — illegal in a plain Function body. Compile it as an async
	// function (AsyncFunction constructor) instead. A synchronous `throw` inside an async
	// function becomes a *rejected promise*, so attach a rejection handler that records
	// __ax_error; goja drains the promise job queue when RunString returns, so the handler runs
	// before we read the result. Without it the throw's error_category would be silently lost.
	// The synchronous host primitives that set the completion run before the first await
	// suspends, so the completion is captured too.
	var rejected []*gojavm.Promise
	unhandled := map[*gojavm.Promise]bool{}
	s.vm.SetPromiseRejectionTracker(func(promise *gojavm.Promise, operation gojavm.PromiseRejectionOperation) {
		if operation == gojavm.PromiseRejectionReject {
			owner := s.turnOwner.Grab().(uint64)
			if s.turnOwner.reaction == 0 && s.turnOwner.settling != 0 {
				owner = s.turnOwner.settling
			}
			if owner != s.turnOwner.generation {
				return
			}
			rejected = append(rejected, promise)
			unhandled[promise] = true
		} else {
			delete(unhandled, promise)
		}
	})
	defer s.vm.SetPromiseRejectionTracker(nil)
	settings, _ := json.Marshal(map[string]ax.Value{
		"agentCallables": valueFromMap(options, "agentCallables"),
		"observationChars": valueFromMap(options, "observationChars"),
	})
	_, err := s.vm.RunString("globalThis.__ax_completion = undefined; globalThis.__ax_error = undefined; globalThis.__ax_error_category = undefined; __ax_run_turn(" + string(body) + "," + string(settings) + ").then(function(){}, function(e){ globalThis.__ax_error = String((e && e.stack) ? e.stack : e); globalThis.__ax_error_category = String((e && (e.error_category || e.category)) || 'runtime'); });")
	// A timeout surfaces here as an uncatchable interrupt error (the `while (true) {}` path);
	// keep that check ahead of the rejection so it stays categorized as a timeout.
	if err != nil {
		if strings.Contains(err.Error(), "goja execution aborted") {
			return runtimeError("goja execution aborted", "aborted")
		}
		return runtimeError(err.Error(), errorCategory(err))
	}
	if actorError := s.vm.Get("__ax_error"); actorError != nil && !gojavm.IsUndefined(actorError) && !gojavm.IsNull(actorError) {
		category := "runtime"
		if actorCategory := s.vm.Get("__ax_error_category"); actorCategory != nil && !gojavm.IsUndefined(actorCategory) && !gojavm.IsNull(actorCategory) {
			category = fmt.Sprint(actorCategory.Export())
		}
		return runtimeError(fmt.Sprint(actorError.Export()), category)
	}
	// A completion recorded this turn wins over a rejection left behind,
	// such as the completion signal of an un-awaited final().
	for _, promise := range rejected {
		if unhandled[promise] && !terminalCompletion(s.completion) {
			return runtimeError(promise.Result().String(), "runtime")
		}
	}
	s.restoreReservedGlobals()
	s.installBuiltins()
	if s.completion == nil {
		return map[string]ax.Value{"kind": "result", "result": nil}
	}
	if safe, ok := jsonSafe(s.completion); ok {
		return safe
	}
	return runtimeError("goja actor output is not JSON-compatible", "runtime")
}

func (s *Session) Inspect(options map[string]ax.Value) ax.Value {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return runtimeError("session closed", "session_closed")
	}
	return s.snapshotBindings(false)
}

func (s *Session) SnapshotGlobals(options map[string]ax.Value) ax.Value {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return runtimeError("session closed", "session_closed")
	}
	bindings := s.snapshotBindings(true)
	return map[string]ax.Value{
		"version":  1,
		"entries":  s.inspectEntries(),
		"bindings": bindings,
		"globals":  bindings,
		"closed":   false,
	}
}

func (s *Session) PatchGlobals(snapshot ax.Value, options map[string]ax.Value) ax.Value {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return runtimeError("session closed", "session_closed")
	}
	// A merge patch (the agent's own globals for the executor, as TS's
	// patchGlobals) keeps the session's variables and updates its protected
	// values; any other patch replaces the user globals.
	merge := asMap(snapshot)["merge"] == true
	next := asMap(snapshot)
	if _, ok := next["bindings"]; ok {
		next = asMap(valueFromMap(next, "bindings"))
	}
	global := s.vm.GlobalObject()
	if merge {
		// The executor phase: the distiller's final no longer keeps evidence.
		_, _ = s.vm.RunString("globalThis.__ax_phase = 'executor'")
	}
	if !merge {
		for _, key := range global.Keys() {
			if s.reserved[key] || strings.HasPrefix(key, "__ax_") {
				continue
			}
			_ = global.Delete(key)
		}
	}
	for key, value := range next {
		if strings.HasPrefix(key, "__ax_") || hostCallableMarker(value) != nil {
			continue
		}
		safe, ok := jsonSafe(value)
		if !ok {
			continue
		}
		if s.reserved[key] {
			if merge {
				s.reservedValues[key] = safe
				s.defineProtectedJSON(key, safe)
			}
			continue
		}
		_ = s.vm.Set(key, safe)
	}
	s.restoreReservedGlobals()
	s.installBuiltins()
	bindings := s.snapshotBindings(true)
	return map[string]ax.Value{
		"version":  1,
		"entries":  s.inspectEntries(),
		"bindings": bindings,
		"globals":  bindings,
		"closed":   false,
	}
}

func (s *Session) Close() ax.Value {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	return map[string]ax.Value{"closed": true}
}

func (s *Session) installBuiltins() {
	s.installFreezeHelper()
	console := s.vm.NewObject()
	logTo := func(target *[]string) func(values ...gojavm.Value) {
		return func(values ...gojavm.Value) {
			s.appendDiagnostic(target, values...)
			s.appendDiagnostic(&s.turnLogs, values...)
		}
	}
	// warn/info/debug exist in every sibling runtime's console shim; leaving
	// them undefined here turned a model's console.info into a TypeError that
	// failed the whole turn.
	for _, name := range []string{"log", "warn", "info", "debug"} {
		_ = console.DefineDataProperty(name, s.vm.ToValue(logTo(&s.stdout)), gojavm.FLAG_FALSE, gojavm.FLAG_FALSE, gojavm.FLAG_TRUE)
	}
	_ = console.DefineDataProperty("error", s.vm.ToValue(logTo(&s.stderr)), gojavm.FLAG_FALSE, gojavm.FLAG_FALSE, gojavm.FLAG_TRUE)
	s.defineProtected("console", console)
	s.setPrimitive("final", func(args []ax.Value) ax.Value {
		return map[string]ax.Value{"type": "final", "args": args}
	})
	s.setPrimitive("respond", func(args []ax.Value) ax.Value {
		return map[string]ax.Value{"type": "respond", "args": args}
	})
	s.setPrimitive("askClarification", func(args []ax.Value) ax.Value {
		return map[string]ax.Value{"type": "askClarification", "args": args}
	})
	s.setPrimitive("discover", func(args []ax.Value) ax.Value {
		var request ax.Value
		if len(args) > 0 {
			request = args[0]
		}
		return map[string]ax.Value{"kind": "discover", "discover": request}
	})
	s.setPrimitive("recall", func(args []ax.Value) ax.Value {
		var request ax.Value
		if len(args) > 0 {
			request = args[0]
		}
		return map[string]ax.Value{"kind": "recall", "recall": request}
	})
	s.setPrimitive("used", func(args []ax.Value) ax.Value {
		payload := map[string]ax.Value{}
		if len(args) > 0 {
			if raw := asMap(args[0]); len(raw) > 0 {
				for key, value := range raw {
					payload[key] = value
				}
			} else {
				payload["id"] = args[0]
			}
		}
		if len(args) > 1 && args[1] != nil {
			payload["reason"] = fmt.Sprint(args[1])
		}
		return map[string]ax.Value{"kind": "used", "used": payload}
	})
	s.setPrimitive("reportSuccess", func(args []ax.Value) ax.Value {
		message := ""
		if len(args) > 0 {
			message = fmt.Sprint(args[0])
		}
		return map[string]ax.Value{"kind": "status", "status": map[string]ax.Value{"type": "success", "message": message}}
	})
	s.setPrimitive("reportFailure", func(args []ax.Value) ax.Value {
		message := ""
		if len(args) > 0 {
			message = fmt.Sprint(args[0])
		}
		return map[string]ax.Value{"kind": "status", "status": map[string]ax.Value{"type": "failed", "message": message}}
	})
	s.setPrimitive("guideAgent", func(args []ax.Value) ax.Value {
		guidance := ""
		if len(args) > 0 {
			guidance = fmt.Sprint(args[0])
		}
		return map[string]ax.Value{"type": "guide_agent", "guidance": guidance}
	})
	for name, handler := range s.hostCallables {
		callableName := name
		h := handler
		s.defineProtected(name, s.vm.ToValue(func(call gojavm.FunctionCall) gojavm.Value {
			nameValue := s.vm.ToValue(callableName)
			s.turnHook("__ax_before_action", nameValue)
			params := gojavm.Null()
			if len(call.Arguments) > 0 {
				params = call.Arguments[0]
			}
			wrapped := s.turnHook("__ax_host_arguments", nameValue, params, s.vm.ToValue(call.Arguments))
			arguments := normalizeExport(wrapped.Export())
			if envelope, ok := arguments.(map[string]ax.Value); ok && envelope["__axAgentInvocation"] == true {
				delete(envelope, "__axTurnDeadlineMs")
				if !s.turnOwner.deadline.IsZero() {
					envelope["__axTurnDeadlineMs"] = s.turnOwner.deadline.UnixMilli()
				}
			}
			result, err := h(arguments)
			if err != nil {
				panic(s.hostCallableError(err, axErrorCategory(err)))
			}
			safe, ok := jsonSafe(result)
			if !ok {
				panic(s.hostCallableError(errors.New("host callable returned a non-JSON-compatible value"), "runtime"))
			}
			return s.turnHook("__ax_host_result", nameValue, s.vm.ToValue(safe))
		}))
	}
	for name, marker := range s.markerCallables {
		spec := marker
		callableName := name
		s.defineProtected(callableName, s.vm.ToValue(func(call gojavm.FunctionCall) gojavm.Value {
			s.turnHook("__ax_before_action", s.vm.ToValue(callableName))
			if errObj := asMap(valueFromMap(spec, "error")); len(errObj) > 0 {
				category := stringOption(valueFromMap(errObj, "category"), "runtime")
				message := stringOption(valueFromMap(errObj, "message"), stringOption(valueFromMap(errObj, "error"), "host callable failed: "+callableName))
				panic(s.hostCallableError(errors.New(message), category))
			}
			if result, ok := spec["result"]; ok {
				safe, _ := jsonSafe(result)
				return s.vm.ToValue(safe)
			}
			return s.vm.ToValue(map[string]ax.Value{"kind": "result", "result": nil})
		}))
	}
}

func (s *Session) hostCallableError(err error, category string) *gojavm.Object {
	if category == "" {
		category = "runtime"
	}
	value := s.vm.NewGoError(err)
	_ = value.Set("error_category", category)
	return value
}

func axErrorCategory(err error) string {
	var value ax.AxError
	if errors.As(err, &value) && value.Category != "" {
		return value.Category
	}
	var pointer *ax.AxError
	if errors.As(err, &pointer) && pointer != nil && pointer.Category != "" {
		return pointer.Category
	}
	return "runtime"
}

func (s *Session) setPrimitive(name string, builder func([]ax.Value) ax.Value) {
	s.defineProtected(name, s.vm.ToValue(func(call gojavm.FunctionCall) gojavm.Value {
		s.turnHook("__ax_before_action", s.vm.ToValue(name))
		if name == "final" {
			s.keepFinalEvidence(call.Arguments)
		}
		args := make([]ax.Value, 0, len(call.Arguments))
		for _, arg := range call.Arguments {
			args = append(args, normalizeExport(arg.Export()))
		}
		s.completion = builder(args)
		if terminalCompletion(s.completion) {
			// TS's AxAgentProtocolCompletionSignal: the first final /
			// respond / askClarification / guideAgent reached ends the
			// program; __ax_run_turn treats the signal as completion.
			panic(s.turnHook("__ax_completion_signal", s.vm.ToValue(s.completion)))
		}
		if name == "discover" || name == "recall" {
			s.turnHook("__ax_pause_discovery")
		}
		return s.vm.ToValue(s.completion)
	}))
}

func terminalCompletion(value ax.Value) bool {
	completion, ok := value.(map[string]ax.Value)
	if !ok {
		return false
	}
	switch completion["type"] {
	case "final", "respond", "askClarification", "guide_agent":
		return true
	}
	return false
}

func (s *Session) callTurnHook(name string, args ...gojavm.Value) (gojavm.Value, error) {
	hook, ok := gojavm.AssertFunction(s.vm.Get(name))
	if !ok {
		return nil, fmt.Errorf("missing runtime turn hook: %s", name)
	}
	return hook(gojavm.Undefined(), args...)
}

func (s *Session) turnHook(name string, args ...gojavm.Value) gojavm.Value {
	if name == "__ax_before_action" && s.turnOwner.Grab() != s.turnOwner.generation {
		panic(s.vm.NewTypeError("Host calls require the originating runtime execution"))
	}
	if name == "__ax_before_action" && !s.turnOwner.deadline.IsZero() && !time.Now().Before(s.turnOwner.deadline) {
		panic(s.hostCallableError(errors.New("Goja execution timed out"), "timeout"))
	}
	value, err := s.callTurnHook(name, args...)
	if err != nil {
		panic(err)
	}
	return value
}

func (s *Session) appendDiagnostic(target *[]string, values ...gojavm.Value) {
	parts := make([]string, 0, len(values))
	for _, value := range values {
		parts = append(parts, fmt.Sprint(normalizeExport(value.Export())))
	}
	limit := intOption(valueFromMap(s.runtimePolicy, "maxDiagnosticsBytes"), 16384)
	*target = append(*target, truncateDiagnostic(strings.Join(parts, " "), limit))
	// Drop the oldest entries when the budget is exceeded, but never the entry
	// just written: it is the one the actor asked to see this turn, and the
	// line above has already bounded it on its own.
	for len(strings.Join(*target, "\n")) > limit && len(*target) > 1 {
		*target = (*target)[1:]
	}
}

// truncateDiagnostic bounds one logged line, replacing the overflow with a note
// that says what happened and what to do instead.
//
// Trimming a line to fit is what "the runtime truncates long values" means to
// the actor writing the code: it inspects a large object, sees the head of it
// plus the notice, and narrows to a slice on the next turn. Dropping the line
// entirely — which is what the enclosing budget loop did to any single line
// over the limit — is indistinguishable from console.log doing nothing, and
// leaves nothing to learn from. Measured downstream: logging a 25KB discovery
// seed produced no output at all, and the actor re-fetched what it already had.
func truncateDiagnostic(line string, limit int) string {
	if limit <= 0 || len(line) <= limit {
		return line
	}
	const shortNotice = "[truncated]"
	if limit <= len(shortNotice) {
		return shortNotice[:limit]
	}
	notice := fmt.Sprintf(" [truncated from %d bytes; log a slice or fewer fields instead]", len(line))
	if len(notice) >= limit {
		notice = " " + shortNotice
	}
	prefixBytes := limit - len(notice)
	for prefixBytes > 0 && !utf8.RuneStart(line[prefixBytes]) {
		prefixBytes--
	}
	return line[:prefixBytes] + notice
}

func (s *Session) restoreReservedGlobals() {
	for name, value := range s.reservedValues {
		// A defined reserved value is already read-only and frozen; keep its
		// object identity across turns.
		if _, defined := s.protectedJSON[name]; defined {
			continue
		}
		s.defineProtectedJSON(name, value)
	}
}

func (s *Session) snapshotBindings(applyLimit bool) map[string]ax.Value {
	out := map[string]ax.Value{}
	global := s.vm.GlobalObject()
	for _, key := range global.Keys() {
		if s.reserved[key] || strings.HasPrefix(key, "__ax_") || isBuiltInReservedName(key) {
			continue
		}
		value := global.Get(key)
		if gojavm.IsUndefined(value) || gojavm.IsNull(value) {
			continue
		}
		if _, ok := gojavm.AssertFunction(value); ok {
			continue
		}
		safe, ok := jsonSafe(normalizeExport(value.Export()))
		if ok {
			out[key] = safe
		}
	}
	if len(s.stdout) > 0 {
		out["__ax_stdout"] = append([]string(nil), s.stdout...)
	}
	if len(s.stderr) > 0 {
		out["__ax_stderr"] = append([]string(nil), s.stderr...)
	}
	if applyLimit {
		maxBytes := intOption(valueFromMap(s.runtimePolicy, "maxSnapshotBytes"), 262144)
		encoded, _ := json.Marshal(out)
		if len(encoded) > maxBytes {
			trimmed := map[string]ax.Value{}
			keys := make([]string, 0, len(out))
			for key := range out {
				keys = append(keys, key)
			}
			sort.Strings(keys)
			for _, key := range keys {
				trimmed[key] = out[key]
				data, _ := json.Marshal(trimmed)
				if len(data) > maxBytes {
					delete(trimmed, key)
					trimmed["__ax_snapshot_truncated"] = true
					return trimmed
				}
			}
		}
	}
	return out
}

var freezeHelperProgram = sync.OnceValue(func() *gojavm.Program {
	return gojavm.MustCompile("", `
function __ax_deepFreeze(value) {
	if (value && typeof value === "object" && !Object.isFrozen(value)) {
		Object.freeze(value);
		for (const key of Object.getOwnPropertyNames(value)) {
			__ax_deepFreeze(value[key]);
		}
	}
	return value;
}
`, false)
})

func (s *Session) installFreezeHelper() {
	if _, ok := gojavm.AssertFunction(s.vm.Get("__ax_deepFreeze")); ok {
		return
	}
	_, _ = s.vm.RunProgram(freezeHelperProgram())
	if helper := s.vm.Get("__ax_deepFreeze"); !gojavm.IsUndefined(helper) {
		s.defineProtected("__ax_deepFreeze", helper)
	}
}

func (s *Session) defineProtected(name string, value gojavm.Value) {
	_ = s.vm.GlobalObject().DefineDataProperty(name, value, gojavm.FLAG_FALSE, gojavm.FLAG_FALSE, gojavm.FLAG_FALSE)
}

// defineProtectedJSON defines a reserved value (inputs and the input
// aliases) as a getter-only global the actor's code cannot write, delete or
// redefine. The host can still update it (the executor's merge patch): the
// getter reads the session's current value.
func (s *Session) defineProtectedJSON(name string, value ax.Value) {
	if s.protectedJSON == nil {
		s.protectedJSON = map[string]gojavm.Value{}
	}
	_, defined := s.protectedJSON[name]
	s.protectedJSON[name] = s.deepFreezeValue(s.toJSONValue(value))
	if defined {
		return
	}
	key := name
	getter := s.vm.ToValue(func(gojavm.FunctionCall) gojavm.Value {
		return s.protectedJSON[key]
	})
	_ = s.vm.GlobalObject().DefineAccessorProperty(key, getter, nil, gojavm.FLAG_FALSE, gojavm.FLAG_FALSE)
}

// keepFinalEvidence is TS's distiller final: final(task, evidence) keeps
// the evidence object as the distilledContext global the executor inherits.
// The executor's own final does not.
func (s *Session) keepFinalEvidence(arguments []gojavm.Value) {
	if len(arguments) != 2 {
		return
	}
	if phase := s.vm.Get("__ax_phase"); phase != nil && !gojavm.IsUndefined(phase) && phase.String() == "executor" {
		return
	}
	evidence, ok := arguments[1].(*gojavm.Object)
	if !ok || evidence.ClassName() == "Array" {
		return
	}
	if _, isFunction := gojavm.AssertFunction(evidence); isFunction {
		return
	}
	_ = s.vm.Set("distilledContext", evidence)
}

func (s *Session) toJSONValue(value ax.Value) gojavm.Value {
	safe, ok := jsonSafe(value)
	if !ok {
		return gojavm.Undefined()
	}
	data, err := json.Marshal(safe)
	if err != nil {
		return gojavm.Undefined()
	}
	quoted, err := json.Marshal(string(data))
	if err != nil {
		return gojavm.Undefined()
	}
	parsed, err := s.vm.RunString("JSON.parse(" + string(quoted) + ")")
	if err != nil {
		return gojavm.Undefined()
	}
	return parsed
}

func (s *Session) deepFreezeValue(value gojavm.Value) gojavm.Value {
	s.installFreezeHelper()
	fn, ok := gojavm.AssertFunction(s.vm.Get("__ax_deepFreeze"))
	if !ok {
		return value
	}
	frozen, err := fn(gojavm.Undefined(), value)
	if err != nil {
		return value
	}
	return frozen
}

func defaultPolicy(overrides map[string]ax.Value) map[string]ax.Value {
	policy := map[string]ax.Value{
		"allowFilesystem":       false,
		"allowNetwork":          false,
		"allowProcess":          false,
		"allowNativeHostAccess": false,
		"allowModuleLoading":    false,
		"maxSnapshotBytes":      262144,
		"maxDiagnosticsBytes":   16384,
		"timeoutMs":             5000,
	}
	for key, value := range overrides {
		policy[key] = value
	}
	return policy
}

func mergePolicy(base map[string]ax.Value, override map[string]ax.Value) map[string]ax.Value {
	policy := defaultPolicy(base)
	for key, value := range override {
		policy[key] = value
	}
	return policy
}

func builtinReservedNames() map[string]bool {
	names := map[string]bool{}
	for name := range builtinReservedNameSet {
		names[name] = true
	}
	return names
}

var builtinReservedNameSet = func() map[string]bool {
	names := map[string]bool{}
	for _, name := range []string{
		"Object", "Function", "Array", "Number", "parseFloat", "parseInt", "Infinity", "NaN",
		"undefined", "Boolean", "String", "Symbol", "Date", "Promise", "RegExp", "Error",
		"AggregateError", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError",
		"URIError", "globalThis", "JSON", "Math", "Reflect", "Proxy", "eval", "isFinite",
		"isNaN", "decodeURI", "decodeURIComponent", "encodeURI", "encodeURIComponent",
		"console", "inputs", "final", "respond", "askClarification", "discover", "recall", "used", "reportSuccess",
		"reportFailure", "guideAgent", "fetch", "require", "process", "module", "exports",
		"prototype", "__proto__", "constructor", "__ax_deepFreeze",
	} {
		names[name] = true
	}
	return names
}()

func isBuiltInReservedName(name string) bool { return builtinReservedNameSet[name] }

func hostCallableMarker(value ax.Value) map[string]ax.Value {
	marker := asMap(value)
	if marker["__ax_host_callable"] == true || marker["native"] == true {
		return marker
	}
	return nil
}

func runtimeError(message string, category string) map[string]ax.Value {
	if category == "" {
		category = "runtime"
	}
	return map[string]ax.Value{"kind": "error", "is_error": true, "error_category": category, "error": message}
}

func errorCategory(err error) string {
	text := strings.ToLower(err.Error())
	if strings.Contains(text, "timeout") || strings.Contains(text, "timed out") || strings.Contains(text, "interrupted") {
		return "timeout"
	}
	return "runtime"
}

func valueFromMap(values map[string]ax.Value, key string) ax.Value {
	if values == nil {
		return nil
	}
	return values[key]
}

func cloneMap(values map[string]ax.Value) map[string]ax.Value {
	out := map[string]ax.Value{}
	for key, value := range values {
		out[key] = value
	}
	return out
}

func asMap(value ax.Value) map[string]ax.Value {
	if value == nil {
		return map[string]ax.Value{}
	}
	if values, ok := value.(map[string]ax.Value); ok {
		out := map[string]ax.Value{}
		for key, item := range values {
			out[key] = normalizeExport(item)
		}
		return out
	}
	return map[string]ax.Value{}
}

func asStringSlice(value ax.Value) []string {
	switch values := value.(type) {
	case []string:
		return append([]string(nil), values...)
	case []ax.Value:
		out := make([]string, 0, len(values))
		for _, item := range values {
			out = append(out, fmt.Sprint(item))
		}
		return out
	default:
		return nil
	}
}

func intOption(value ax.Value, fallback int) int {
	switch v := value.(type) {
	case int:
		if v > 0 {
			return v
		}
	case int64:
		if v > 0 {
			return int(v)
		}
	case float64:
		if v > 0 {
			return int(v)
		}
	case string:
		var parsed int
		if _, err := fmt.Sscanf(v, "%d", &parsed); err == nil && parsed > 0 {
			return parsed
		}
	}
	return fallback
}

func stringOption(value ax.Value, fallback string) string {
	if value == nil {
		return fallback
	}
	text := fmt.Sprint(value)
	if text == "" {
		return fallback
	}
	return text
}

func normalizeExport(value any) ax.Value {
	if value == nil {
		return nil
	}
	data, err := json.Marshal(value)
	if err != nil {
		return value
	}
	var parsed any
	if err := json.Unmarshal(data, &parsed); err != nil {
		return value
	}
	return parsed
}

func jsonSafe(value ax.Value) (ax.Value, bool) {
	normalized := normalizeExport(value)
	data, err := json.Marshal(normalized)
	if err != nil {
		return nil, false
	}
	var parsed any
	if err := json.Unmarshal(data, &parsed); err != nil {
		return nil, false
	}
	return parsed, true
}
