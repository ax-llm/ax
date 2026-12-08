#!/usr/bin/env node
// Generates the JavaScript every port's JS code runtime loads next to its
// bootstrap (tools/axir/internal/axir/templates/runtime/runtimeSupport.js):
//
// - __ax_analyze_code(code): TypeScript's action-log code analysis
//   (src/ax/util/jsAnalysis.ts, transpiled, plus the helpers
//   src/ax/agent/contextManager.ts builds on it): the top-level variables a
//   turn writes, the ones it reads, and the qualified calls it makes. The
//   agent derives each live variable's provenance from them, as TS's
//   buildRuntimeStateProvenance does.
// - __ax_inspect_entries(skipNames): TypeScript's AxJSRuntime snapshot
//   entries (src/ax/funcs/worker.runtime.ts _buildStructuredGlobalsSnapshot):
//   each user global's type, constructor, size, preview and restorability.
//
//   node scripts/axir-runtime-support.mjs write   # regenerate
//   node scripts/axir-runtime-support.mjs check   # fail when stale
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildSync, transformSync } from 'esbuild';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const outPath = path.join(
  repoRoot,
  'tools/axir/internal/axir/templates/runtime/runtimeSupport.js'
);

// src/ax/agent/contextManager.ts: JS_KEYWORDS, extractReferencedIdentifiers,
// extractReadIdentifiers and extractDirectQualifiedCallableUsages.
const CONTEXT_MANAGER_HELPERS = `
const JS_KEYWORDS = new Set([
  'var', 'let', 'const', 'function', 'return', 'if', 'else', 'for', 'while',
  'do', 'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally',
  'throw', 'new', 'delete', 'typeof', 'void', 'in', 'of', 'instanceof',
  'this', 'class', 'extends', 'super', 'import', 'export', 'default', 'from',
  'as', 'async', 'await', 'yield', 'true', 'false', 'null', 'undefined',
  'console', 'log'
]);
function extractReferencedIdentifiers(code) {
  const sanitized = stripJsStringsAndComments(code);
  const identRegex = /\\b([a-zA-Z_$][a-zA-Z0-9_$]*)\\b/g;
  const ids = new Set();
  let match = identRegex.exec(sanitized);
  while (match !== null) {
    if (match[1] && !JS_KEYWORDS.has(match[1])) {
      ids.add(match[1]);
    }
    match = identRegex.exec(sanitized);
  }
  return ids;
}
function extractReadIdentifiers(code) {
  const reads = extractReferencedIdentifiers(code);
  for (const declared of extractTopLevelDeclaredNames(code)) {
    reads.delete(declared);
  }
  return reads;
}
function extractDirectQualifiedCallableUsages(code) {
  const sanitized = stripJsStringsAndComments(code);
  const usages = new Set();
  const callPattern = /\\b([a-zA-Z_$][a-zA-Z0-9_$]*)\\.([a-zA-Z_$][a-zA-Z0-9_$]*)\\s*\\(/g;
  let match = callPattern.exec(sanitized);
  while (match) {
    const namespace = match[1];
    const name = match[2];
    if (namespace && name) {
      usages.add(namespace + '.' + name);
    }
    match = callPattern.exec(sanitized);
  }
  return [...usages];
}
`;

// src/ax/funcs/worker.runtime.ts: the snapshot entry helpers. Engines without
// structuredClone decide restorability with a structured-clone check of their
// own: functions and symbols, anywhere in the value, are not restorable.
const INSPECT_HELPERS = `
const truncateInspectText = (text, maxChars) =>
  text.length <= maxChars ? text : text.slice(0, maxChars - 3) + '...';
const previewInspectAtom = (value) => {
  if (value === null) {
    return 'null';
  }
  if (value === undefined) {
    return 'undefined';
  }
  const valueType = typeof value;
  if (typeof value === 'string') {
    return JSON.stringify(truncateInspectText(value, 40));
  }
  if (valueType === 'number' || valueType === 'boolean' || valueType === 'bigint') {
    return String(value);
  }
  if (valueType === 'symbol') {
    return String(value);
  }
  if (valueType === 'function') {
    const fnName = value.name && typeof value.name === 'string' ? value.name : '';
    return '[function ' + (fnName || 'anonymous') + ']';
  }
  if (Array.isArray(value)) {
    return '[array(' + value.length + ')]';
  }
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : String(value);
  }
  if (value instanceof Error) {
    return (value.name || 'Error') + ': ' + (value.message || '');
  }
  if (typeof Map !== 'undefined' && value instanceof Map) {
    return '[map(' + value.size + ')]';
  }
  if (typeof Set !== 'undefined' && value instanceof Set) {
    return '[set(' + value.size + ')]';
  }
  const ctorName =
    value && typeof value === 'object' && 'constructor' in value && value.constructor &&
    typeof value.constructor.name === 'string'
      ? value.constructor.name
      : '';
  return ctorName && ctorName !== 'Object' ? '[' + ctorName + ']' : '[object]';
};
const describeInspectType = (value) => {
  if (value === null) {
    return { type: 'null' };
  }
  if (Array.isArray(value)) {
    return { type: 'array', ctor: 'Array' };
  }
  if (typeof Map !== 'undefined' && value instanceof Map) {
    return { type: 'map', ctor: 'Map' };
  }
  if (typeof Set !== 'undefined' && value instanceof Set) {
    return { type: 'set', ctor: 'Set' };
  }
  if (value instanceof Date) {
    return { type: 'date', ctor: 'Date' };
  }
  if (value instanceof Error) {
    return {
      type: 'error',
      ctor: typeof value.name === 'string' && value.name.trim() ? value.name : 'Error',
    };
  }
  const valueType = typeof value;
  if (valueType !== 'object') {
    return { type: valueType };
  }
  const ctor =
    value && typeof value === 'object' && 'constructor' in value && value.constructor &&
    typeof value.constructor.name === 'string'
      ? value.constructor.name
      : undefined;
  return { type: 'object', ctor };
};
const describeInspectSize = (value, type) => {
  if (type === 'string') {
    return value.length + ' chars';
  }
  if (type === 'array') {
    return value.length + ' items';
  }
  if (type === 'map' || type === 'set') {
    return value.size + ' items';
  }
  if (type === 'object' && value && typeof value === 'object') {
    return Object.keys(value).length + ' keys';
  }
  return undefined;
};
const previewInspectValue = (value, type, ctor) => {
  if (type === 'array') {
    const items = value.slice(0, 3).map((item) => previewInspectAtom(item));
    return '[' + items.join(', ') + (value.length > 3 ? ', ...' : '') + ']';
  }
  if (type === 'map') {
    const items = Array.from(value.entries())
      .slice(0, 3)
      .map((pair) => previewInspectAtom(pair[0]) + ' => ' + previewInspectAtom(pair[1]));
    return 'Map(' + value.size + ') {' + items.join(', ') + (value.size > 3 ? ', ...' : '') + '}';
  }
  if (type === 'set') {
    const items = Array.from(value.values())
      .slice(0, 5)
      .map((item) => previewInspectAtom(item));
    return 'Set(' + value.size + ') {' + items.join(', ') + (value.size > 5 ? ', ...' : '') + '}';
  }
  if (type === 'date' || type === 'error' || type === 'function') {
    return previewInspectAtom(value);
  }
  if (type === 'object' && value && typeof value === 'object') {
    const keys = Object.keys(value);
    const shown = keys.slice(0, 4);
    const prefix = ctor && ctor !== 'Object' ? ctor + ' ' : '';
    return prefix + '{' + shown.join(', ') + (keys.length > shown.length ? ', ...' : '') + '}';
  }
  return previewInspectAtom(value);
};
const canCloneValue = (value, seen) => {
  const valueType = typeof value;
  if (valueType === 'function' || valueType === 'symbol') {
    return false;
  }
  if (value === null || valueType !== 'object') {
    return true;
  }
  if (seen.indexOf(value) >= 0) {
    return true;
  }
  seen.push(value);
  if (value instanceof Date || value instanceof RegExp || value instanceof Error) {
    return true;
  }
  if (typeof Map !== 'undefined' && value instanceof Map) {
    for (const pair of value.entries()) {
      if (!canCloneValue(pair[0], seen) || !canCloneValue(pair[1], seen)) return false;
    }
    return true;
  }
  if (typeof Set !== 'undefined' && value instanceof Set) {
    for (const item of value.values()) {
      if (!canCloneValue(item, seen)) return false;
    }
    return true;
  }
  for (const key of Object.keys(value)) {
    if (!canCloneValue(value[key], seen)) return false;
  }
  return true;
};
`;

const TURN_HELPERS = String.raw`
let activeTurn;
const AsyncFunction = (async function () {}).constructor;
const rejectedPromises = new Map();
const NativePromise = Promise;
const nativeThen = NativePromise.prototype.then;

// A resolver retained in the session cannot wake continuations from a prior
// turn. Function values remain reusable when called by the next turn itself.
globalThis.Promise = new Proxy(NativePromise, {
  construct(target, args, newTarget) {
    const executor = args[0];
    const owner = activeTurn;
    if (!owner || typeof executor !== 'function') return Reflect.construct(target, args, newTarget);
    return Reflect.construct(target, [function (resolve, reject) {
      executor(
        value => { if (activeTurn === owner) resolve(value); },
        error => { if (activeTurn === owner) reject(error); }
      );
    }], newTarget);
  }
});
NativePromise.prototype.then = function (onFulfilled, onRejected) {
  const owner = activeTurn;
  const own = callback => typeof callback === 'function' && owner
    ? function (value) { if (activeTurn === owner) return callback(value); }
    : callback;
  return nativeThen.call(this, own(onFulfilled), own(onRejected));
};

// src/ax/agent/completion.ts: final/respond/askClarification (and the
// guideAgent protocol call) record the completion and then throw
// AxAgentProtocolCompletionSignal, so the first one reached ends the
// program. A completion recorded earlier in the turn also wins over a later
// error (runtimeExecutionHelpers.ts executeActorCode).
class AxAgentProtocolCompletionSignal extends Error {
  constructor(type) {
    super('AxAgent protocol completion: ' + type);
    this.name = 'AxAgentProtocolCompletionSignal';
    this.type = type;
  }
}
const TERMINAL_COMPLETIONS = new Set(['final', 'respond', 'askClarification', 'guide_agent']);
function isCompletionSignal(error) {
  return error instanceof AxAgentProtocolCompletionSignal;
}
function hasTerminalCompletion() {
  const completed = globalThis.__ax_completion;
  return !!completed && TERMINAL_COMPLETIONS.has(completed.type || completed.kind);
}
globalThis.__ax_completion_signal = function (value) {
  globalThis.__ax_completion = value;
  return new AxAgentProtocolCompletionSignal(value.type || value.kind);
};

globalThis.__ax_track_rejection = function (promise, reason, handled) {
  if (handled) rejectedPromises.delete(promise);
  else if (!isCompletionSignal(reason)) rejectedPromises.set(promise, reason);
};
globalThis.__ax_clear_rejections = function () { rejectedPromises.clear(); };
globalThis.__ax_detached_error = function () {
  const first = rejectedPromises.values().next();
  rejectedPromises.clear();
  if (first.done) return null;
  const reason = first.value;
  return String(reason);
};

globalThis.__ax_end_turn = function () {
  if (activeTurn) activeTurn.finished = true;
};

globalThis.__ax_before_action = function (name) {
  if (!activeTurn || activeTurn.finished) {
    throw new Error('Host calls require an active runtime execution');
  }
  activeTurn.observations.assertCanAct(undefined, name);
  activeTurn.callables.add(name);
};
globalThis.__ax_pause_discovery = function () {
  activeTurn.observations.finishDiscovery();
};
globalThis.__ax_complete_action = function (value) {
  const name = value.type || value.kind;
  __ax_before_action(name);
  if (TERMINAL_COMPLETIONS.has(name)) throw __ax_completion_signal(value);
  globalThis.__ax_completion = value;
  if (name === 'discover' || name === 'recall') __ax_pause_discovery();
  return value;
};
globalThis.__ax_pause_metadata = function () {
  if (!activeTurn || !activeTurn.observations.wasBlocked()) return null;
  return {
    callables: Array.from(activeTurn.callables),
    initializedBindings: Array.from(activeTurn.initialized),
  };
};
globalThis.__ax_host_arguments = function (name, args) {
  if (!activeTurn.agentCallables.has(name)) return args;
  return { __axAgentInvocation: true, args };
};
globalThis.__ax_host_result = function (name, outcome) {
  if (!activeTurn.agentCallables.has(name) || !outcome || outcome.__axAgentOutcome !== true) {
    return outcome;
  }
  if (outcome.discover) {
    activeTurn.callables.delete(name);
    activeTurn.callables.add('discover');
    globalThis.__ax_completion = { kind: 'discover', discover: outcome.discover };
    activeTurn.observations.finishDiscovery();
  }
  for (const callable of outcome.callables || []) {
    activeTurn.callables.add(callable);
  }
  for (const observation of outcome.observations || []) {
    activeTurn.observations.recordResult(observation.name, observation.value);
  }
  if (outcome.error !== undefined) throw new Error(outcome.error);
  return outcome.value;
};
globalThis.__ax_turn_output = function (stdout, isError) {
  if (!activeTurn || activeTurn.outputLimit === undefined) return stdout;
  return activeTurn.observations.render(activeTurn.outputLimit, stdout, isError);
};
globalThis.__ax_finish_payload = function (payload, logs) {
  const completed = globalThis.__ax_completion;
  const result = completed && completed.kind === 'discover' && !(payload && payload.is_error)
    ? completed
    : payload === undefined ? { kind: 'result', result: null } : payload;
  const pause = __ax_pause_metadata();
  if (pause) result.pause = pause;
  const failed = result.is_error === true;
  if (!failed && logs && logs.length) result.logs = logs;
  const printed = (result.logs || []).join('\n');
  const output = __ax_turn_output(printed, failed);
  if (output !== printed) {
    result.output = output;
    if (!output) delete result.logs;
  }
  return result;
};
globalThis.__ax_run_turn = async function (source, options) {
  const settings = options || {};
  const turn = {
    callables: new Set(),
    initialized: new Set(),
    observations: new AxObservationSupport.TurnObservations(),
    agentCallables: new Set(settings.agentCallables || []),
    outputLimit: typeof settings.observationChars === 'number' ? settings.observationChars : undefined,
    finished: false,
  };
  activeTurn = turn;
  const declared = extractTopLevelDeclaredNames(source)
    .filter(function (name) { return !name.startsWith('__ax_'); });
  const globalWrites = extractTopLevelDurableWriteTargets(source)
    .filter(function (name) {
      return !name.startsWith('__ax_') && !declared.includes(name);
    });
  const previousGlobals = new Map(globalWrites.map(function (name) {
    return [name, Object.getOwnPropertyDescriptor(globalThis, name)];
  }));
  let persist = '__axSaveTurn';
  while (source.includes(persist)) persist += '_';
  const writes = declared.map(function (name) {
    return 'try { ' + persist + '(' + JSON.stringify(name) + ', ' +
      name + '); } catch (_) {}';
  }).join('\n');
  const body = 'with (globalThis) { let ' + persist + '_save; try { ' + persist +
    '_save = () => { ' + writes + ' };\n' + source +
    '\n} finally { ' + persist + '(); ' + persist + '_save(); } }';
  const save = function (name, value) {
    if (name === undefined) {
      turn.finished = true;
    } else if (value !== undefined && declared.includes(name)) {
      globalThis[name] = value;
      turn.initialized.add(name);
    }
  };
  try {
    return await new AsyncFunction(persist, body)(save);
  } catch (error) {
    if (turn.observations.isPause(error)) return undefined;
    if (isCompletionSignal(error) || hasTerminalCompletion()) return undefined;
    throw error;
  } finally {
    turn.finished = true;
    for (const name of globalWrites) {
      const after = Object.getOwnPropertyDescriptor(globalThis, name);
      const before = previousGlobals.get(name);
      if (after && 'value' in after && (!before || !Object.is(before.value, after.value))) {
        turn.initialized.add(name);
      }
    }
  }
};
`;

function buildSupport() {
  const source = readFileSync(
    path.join(repoRoot, 'src/ax/util/jsAnalysis.ts'),
    'utf8'
  );
  const { code } = transformSync(source, {
    loader: 'ts',
    format: 'esm',
    target: 'es2015',
  });
  const analysis = code.replace(/\nexport \{[\s\S]*?\};\s*$/, '\n').trimEnd();
  if (analysis.includes('export ')) {
    throw new Error('jsAnalysis.ts transpiled with an unexpected export form');
  }
  const observationSupport = buildSync({
    absWorkingDir: repoRoot,
    entryPoints: ['src/ax/agent/agentInternal/turnObservations.ts'],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'AxObservationSupport',
    platform: 'neutral',
    target: 'es2015',
    charset: 'ascii',
  }).outputFiles[0].text.trimEnd();
  const body = [
    '// Generated by scripts/axir-runtime-support.mjs from',
    '// src/ax/util/jsAnalysis.ts, src/ax/agent/contextManager.ts and',
    '// src/ax/funcs/worker.runtime.ts. Do not edit by hand.',
    '(function () {',
    analysis,
    CONTEXT_MANAGER_HELPERS.trim(),
    INSPECT_HELPERS.trim(),
    observationSupport,
    TURN_HELPERS.trim(),
    `globalThis.__ax_analyze_code = function (code) {
  const text = typeof code === 'string' ? code : '';
  return JSON.stringify({
    producedVars: extractTopLevelDurableWriteTargets(text),
    readVars: [...extractReadIdentifiers(text)],
    callables: extractDirectQualifiedCallableUsages(text),
  });
};
// src/ax/agent/agentInternal/sharedSession.ts buildDistillerFinalWrapperCode:
// in the distiller phase, final(task, evidence) with an evidence object
// keeps it as the distilledContext global, which the executor inherits with
// the session. The runtime calls this after installing its final primitive;
// a merge patch (the executor phase) sets __ax_phase to 'executor'.
globalThis.__ax_install_final_evidence = function () {
  const hostFinal = globalThis.final;
  if (typeof hostFinal !== 'function' || hostFinal.__ax_final_evidence === true) {
    return;
  }
  const wrapped = function () {
    // Keep the evidence before calling final: final throws the completion
    // signal, so nothing after the call runs (as in buildDistillerFinalWrapperCode).
    const context = arguments[1];
    if (
      globalThis.__ax_phase !== 'executor' &&
      arguments.length === 2 &&
      context !== null &&
      typeof context === 'object' &&
      !Array.isArray(context)
    ) {
      globalThis.distilledContext = context;
    }
    return hostFinal.apply(this, arguments);
  };
  wrapped.__ax_final_evidence = true;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'final') || {};
  try {
    if (descriptor.configurable === false) {
      globalThis.final = wrapped;
    } else {
      Object.defineProperty(globalThis, 'final', {
        value: wrapped,
        writable: descriptor.writable !== false,
        enumerable: descriptor.enumerable === true,
        configurable: true,
      });
    }
  } catch (_error) {
    // A final the runtime cannot replace keeps its behavior.
  }
};
globalThis.__ax_inspect_entries = function (skipNames) {
  const skip = new Set(Array.isArray(skipNames) ? skipNames : []);
  const scope = globalThis;
  const entries = Object.getOwnPropertyNames(scope)
    .filter((name) => !skip.has(name) && !name.startsWith('_'))
    .sort()
    .map((name) => {
      try {
        const descriptor = Object.getOwnPropertyDescriptor(scope, name);
        if (!descriptor) {
          return undefined;
        }
        if ('get' in descriptor && typeof descriptor.get === 'function' && !('value' in descriptor)) {
          return { name, type: 'accessor', preview: '[getter omitted]', restorable: false };
        }
        const value = 'value' in descriptor ? descriptor.value : scope[name];
        const meta = describeInspectType(value);
        const size = describeInspectSize(value, meta.type);
        const preview = previewInspectValue(value, meta.type, meta.ctor);
        const entry = { name, type: meta.type };
        if (meta.ctor) entry.ctor = meta.ctor;
        if (size) entry.size = size;
        if (preview) entry.preview = truncateInspectText(preview, 96);
        entry.restorable = canCloneValue(value, []);
        return entry;
      } catch (_error) {
        return { name, type: 'unknown', preview: '[unavailable]', restorable: false };
      }
    })
    .filter((entry) => entry !== undefined);
  return JSON.stringify(entries);
};`,
    '})();',
    '',
  ].join('\n');
  // Every port embeds this in a raw or quoted string: keep it ASCII, with no
  // sequence that ends a Rust raw string or a C++ raw string.
  if (/[^\t\n\r -~]/.test(body)) {
    throw new Error('runtime support JavaScript must be ASCII');
  }
  if (body.includes('"#') || body.includes(')JS"')) {
    throw new Error('runtime support JavaScript ends a raw string');
  }
  return body;
}

const mode = process.argv[2] ?? 'check';
const next = buildSupport();
if (mode === 'write') {
  writeFileSync(outPath, next);
  console.log(`wrote ${path.relative(repoRoot, outPath)}`);
} else {
  const current = readFileSync(outPath, 'utf8');
  if (current !== next) {
    console.error(
      `${path.relative(repoRoot, outPath)} is stale; run node scripts/axir-runtime-support.mjs write`
    );
    process.exit(1);
  }
  console.log('runtime support JavaScript is up to date');
}
