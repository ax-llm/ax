// Schema-driven differential input check: TypeScript vs the Python port.
//
// For each list-of-objects agent option in the option schema
// (ir/axcore/data/agent-option-schema.json), builds a base value from the
// schema, then variants: each field missing, null, wrong type or empty, an
// unknown extra field, the option under its snake_case key, and the option as
// an object instead of a list. Every variant runs through TypeScript's agent()
// and the generated Python port. The distiller hands straight on to the
// executor, and the first request of each of the two stages (every message)
// is compared. All five ports come from the same IR, so an IR logic
// difference shows in Python as it does in the others.
//
// Variants the TypeScript type allows ("in-type") must match: a difference
// fails the run. Variants outside the type are reported only. An option whose
// base value does not show in the first request fails too, so the check can
// never pass by looking at nothing.
//
//   npm run axir:input-diff                      # every list-of-objects option
//   npm run axir:input-diff -- constructor.skillsCatalog [--verbose] [--json]
//
// See docs/AXIR_INPUT_SHAPE_CHECKS.md.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AX_HOST_SNIPPET_MARKER,
  AX_INPUTS_PATCH_GLOBAL,
} from '../../../src/ax/agent/agentInternal/sharedSession.js';
import { agent } from '../../../src/ax/agent/index.js';
import type { AxCodeRuntime } from '../../../src/ax/agent/rlm.js';
import { AxMockAIService } from '../../../src/ax/ai/mock/api.js';

type Shape = {
  kind: string;
  required?: boolean;
  type?: string;
  values?: unknown[];
  of?: Shape[];
  items?: Shape;
  fields?: Record<string, Shape>;
};
type Schema = {
  options: Record<string, Shape>;
  types: Record<string, Shape>;
};
type Case = {
  name: string;
  signature: string;
  options: Record<string, unknown>;
  forwardOptions: Record<string, unknown>;
  input: Record<string, unknown>;
};
type Outcome = { request?: string; error?: string };
type Variant = {
  name: string;
  value: unknown;
  key?: string;
  inType: boolean;
};

const repoRoot = process.cwd();
const args = process.argv.slice(2).filter((arg) => arg !== '--');
const asJSON = args.includes('--json');
const verbose = args.includes('--verbose');

const schema = JSON.parse(
  readFileSync(
    join(repoRoot, 'ir/axcore/data/agent-option-schema.json'),
    'utf8'
  )
) as Schema;

// Options that need extra options or a different question before their value
// shows in the first requests. Every case also gets `directResponse: 'off'`.
const SEEDS: Record<
  string,
  { options?: Record<string, unknown>; question?: string }
> = {
  // The catalog reaches the executor as a relevance hint, which only lists
  // memories that match the task.
  'constructor.memoriesCatalog': {
    question: 'What does the amber content say?',
  },
};

function resolve(shape: Shape): Shape {
  let out = shape;
  for (let i = 0; out.kind === 'ref' && i < 16; i++) {
    const target = schema.types[out.type ?? ''];
    if (!target) break;
    out = { ...target, required: out.required };
  }
  return out;
}

function listElement(name: string): Shape | undefined {
  const list = resolve(schema.options[name] ?? { kind: 'any' });
  if (list.kind !== 'array' || !list.items) return undefined;
  const element = resolve(list.items);
  return element.kind === 'object' && Object.keys(element.fields ?? {}).length
    ? element
    : undefined;
}

// A sample value of a schema shape; `n` keeps entries distinct, and each
// entry's strings share a distinctive word that a seed question can match.
const ENTRY_WORDS = ['', 'amber', 'cobalt'];
function sample(shape: Shape, field: string, n: number): unknown {
  const s = resolve(shape);
  const word = ENTRY_WORDS[n] ?? `entry${n}`;
  switch (s.kind) {
    case 'string':
      return field === 'id' ? `${field}-${word}` : `${field} ${word}`;
    case 'number':
      return n;
    case 'boolean':
      return true;
    case 'enum':
      return s.values?.[0];
    case 'union':
      return sample(s.of?.[0] ?? { kind: 'string' }, field, n);
    case 'array':
      return [];
    case 'object':
      return Object.fromEntries(
        Object.entries(s.fields ?? {}).map(([k, v]) => [k, sample(v, k, n)])
      );
    default:
      return `${field} ${word}`;
  }
}

function wrongType(shape: Shape): unknown {
  const kind = resolve(shape).kind;
  return kind === 'number' || kind === 'boolean' ? 'not-a-number' : 42;
}

// inType: the TypeScript type allows the variant, so TS and the ports must
// agree. Outside the type, TS behaviour is whatever its code happens to do.
function variantsFor(
  element: Shape,
  key: string
): { base: Record<string, unknown>[]; variants: Variant[] } {
  // Variants change the first of two entries; the second is a control.
  const base = [sample(element, '', 1), sample(element, '', 2)] as Record<
    string,
    unknown
  >[];
  const variants: Variant[] = [{ name: 'base', value: base, inType: true }];
  const edit = (change: (entry: Record<string, unknown>) => void) => {
    const value = structuredClone(base);
    change(value[0]!);
    return value;
  };
  for (const [field, shape] of Object.entries(element.fields ?? {})) {
    const req = shape.required ? 'required' : 'optional';
    variants.push(
      {
        name: `${field} (${req}) missing`,
        value: edit((e) => {
          delete e[field];
        }),
        inType: !shape.required,
      },
      {
        name: `${field} (${req}) null`,
        value: edit((e) => {
          e[field] = null;
        }),
        inType: false,
      },
      {
        name: `${field} (${req}) wrong type`,
        value: edit((e) => {
          e[field] = wrongType(shape);
        }),
        inType: false,
      }
    );
    if (resolve(shape).kind === 'string')
      variants.push({
        name: `${field} (${req}) empty string`,
        value: edit((e) => {
          e[field] = '';
        }),
        inType: true,
      });
  }
  const snakeKey = key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
  variants.push({
    name: 'unknown extra field',
    value: base.map((e, i) => (i === 0 ? { ...e, extraField: 'x' } : e)),
    inType: true,
  });
  if (snakeKey !== key)
    variants.push({
      name: `snake_case key ${snakeKey}`,
      value: base,
      key: snakeKey,
      inType: false,
    });
  variants.push({
    name: 'option is an object, not a list',
    value: base[0],
    inType: false,
  });
  return { base, variants };
}

// The distiller's one turn, as the conformance fixtures script it: it hands
// the task straight to the executor, whose first request ends the run.
const DISTILL = 'final("Answer the question", {})';

function scriptedRuntime(): AxCodeRuntime {
  return {
    getUsageInstructions: () => '',
    createSession(globals) {
      return {
        async execute(code: string) {
          if (code.startsWith(AX_HOST_SNIPPET_MARKER)) return 'host-snippet';
          const final = globals?.final as
            | ((...args: unknown[]) => unknown)
            | undefined;
          await final?.('Answer the question', {});
          return 'done';
        },
        async patchGlobals(patch: Record<string, unknown>) {
          const { [AX_INPUTS_PATCH_GLOBAL]: staged, ...rest } = patch;
          Object.assign(globals ?? {}, rest);
          if (globals && staged && typeof staged === 'object') {
            globals.inputs = Object.assign(
              (globals.inputs as Record<string, unknown>) ?? {},
              staged
            );
          }
        },
        inspectGlobals: () => JSON.stringify({ entries: [] }),
        snapshotGlobals: () => ({ version: 1, entries: [], bindings: {} }),
        close() {},
      } as never;
    },
  } as AxCodeRuntime;
}

// Every message of a request, as `role:` then its content.
function renderRequest(
  messages: readonly { role: string; content?: unknown }[]
): string {
  return messages
    .map(
      (m) =>
        `${m.role}:\n${typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? null)}`
    )
    .join('\n');
}

async function runTS(c: Case): Promise<Outcome> {
  const requests: string[] = [];
  const ai = new AxMockAIService({
    features: { functions: false, streaming: false },
    chatResponse: async (req) => {
      requests.push(
        renderRequest(req.chatPrompt as { role: string; content?: unknown }[])
      );
      if (requests.length === 1)
        return {
          results: [
            {
              index: 0,
              content: JSON.stringify({ javascriptCode: DISTILL }),
              finishReason: 'stop' as const,
            },
          ],
        };
      throw new Error('scripted client exhausted');
    },
  });
  try {
    const ag = agent(c.signature, {
      ...c.options,
      ai,
      runtime: scriptedRuntime(),
    } as never);
    await ag.forward(ai, c.input as never, c.forwardOptions as never);
  } catch (error) {
    if (requests.length === 0)
      return { error: `${(error as Error).name}: ${(error as Error).message}` };
  }
  return requests.length
    ? { request: requests.slice(0, 2).join('\n--- next request ---\n') }
    : { error: 'no model request' };
}

function runPython(all: Case[]): Map<string, Outcome> {
  const result = spawnSync(
    'python3',
    [join(repoRoot, 'tools/axir/differential/python_first_request.py')],
    {
      input: JSON.stringify(all),
      env: { ...process.env, PYTHONPATH: join(repoRoot, 'packages/python') },
      maxBuffer: 256 * 1024 * 1024,
    }
  );
  if (result.status !== 0)
    throw new Error(`python port failed: ${result.stderr.toString()}`);
  const out = JSON.parse(result.stdout.toString()) as ({
    name: string;
  } & Outcome)[];
  return new Map(out.map(({ name, ...rest }) => [name, rest]));
}

// Lines a variant's requests add to or remove from the base requests of the
// same language. Comparing these changes, not the raw requests, keeps any
// base difference between the two harnesses out of the verdict.
function changeFromBase(base: string, variant: string): string[] {
  const count = (lines: string[]) => {
    const out = new Map<string, number>();
    for (const line of lines) out.set(line, (out.get(line) ?? 0) + 1);
    return out;
  };
  const before = count(base.split('\n'));
  const after = count(variant.split('\n'));
  const changes: string[] = [];
  for (const [line, n] of after)
    for (let i = before.get(line) ?? 0; i < n; i++) changes.push(`+ ${line}`);
  for (const [line, n] of before)
    for (let i = after.get(line) ?? 0; i < n; i++) changes.push(`- ${line}`);
  return changes.sort();
}

function firstDiff(a: string[], b: string[]): string {
  const onlyTS = a.filter((line) => !b.includes(line));
  const onlyPy = b.filter((line) => !a.includes(line));
  return [
    onlyTS.length ? `TS only: ${JSON.stringify(onlyTS.slice(0, 2))}` : '',
    onlyPy.length ? `Python only: ${JSON.stringify(onlyPy.slice(0, 2))}` : '',
  ]
    .filter(Boolean)
    .join('; ');
}

const named = args.filter((arg) => !arg.startsWith('--'));
const optionNames = named.length
  ? named
  : Object.keys(schema.options).filter((name) => listElement(name));

type Plan = {
  option: string;
  base: Record<string, unknown>[];
  variants: Variant[];
};
const plans: Plan[] = [];
const cases: Case[] = [];
for (const option of optionNames) {
  const element = listElement(option);
  if (!element)
    throw new Error(
      `${option}: not a list-of-objects option in the option schema`
    );
  const [stage, ...rest] = option.split('.');
  const key = rest.join('.');
  const { base, variants } = variantsFor(element, key);
  plans.push({ option, base, variants });
  for (const variant of variants) {
    const value = { [variant.key ?? key]: variant.value };
    const seed = SEEDS[option] ?? {};
    const shared = { directResponse: 'off', ...seed.options };
    cases.push({
      name: `${option} :: ${variant.name}`,
      signature: 'question:string -> answer:string',
      input: { question: seed.question ?? 'How long do refunds take?' },
      options: stage === 'forward' ? shared : { ...shared, ...value },
      forwardOptions: stage === 'forward' ? value : {},
    });
  }
}

const started = performance.now();
const tsOutcomes = new Map<string, Outcome>();
for (const c of cases) tsOutcomes.set(c.name, await runTS(c));
const tsMs = performance.now() - started;
const pyStarted = performance.now();
const pyOutcomes = runPython(cases);
const pyMs = performance.now() - pyStarted;

// Whether an entry shows in a request: by any of its sample string values
// (an id may default to the name, so one alone is not enough).
const shows = (entry: Record<string, unknown>, o: Outcome) =>
  Object.values(entry).some(
    (value) => typeof value === 'string' && o.request?.includes(value)
  );

const report = plans.map(({ option, base, variants }) => {
  const outcome = (lang: Map<string, Outcome>, variant: string) =>
    lang.get(`${option} :: ${variant}`) ?? { error: 'missing' };
  const tsBase = outcome(tsOutcomes, 'base');
  const pyBase = outcome(pyOutcomes, 'base');
  const problems: string[] = [];
  for (const [lang, o] of [
    ['TS', tsBase],
    ['Python', pyBase],
  ] as const) {
    if (o.error) problems.push(`${lang} base run failed: ${o.error}`);
    // The first entry is the one the variants change, so it must show.
    else if (!shows(base[0]!, o))
      problems.push(
        `${lang}: the base value does not show in the first requests; add a seed for ${option}`
      );
  }
  const describe = (o: Outcome) =>
    o.error
      ? `error (${o.error.slice(0, 60)})`
      : shows(base[0]!, o)
        ? 'entry kept'
        : 'entry dropped';
  const rows = variants.map((variant) => {
    const ts = outcome(tsOutcomes, variant.name);
    const py = outcome(pyOutcomes, variant.name);
    let same = ts.error !== undefined && py.error !== undefined;
    let diff = '';
    if (ts.request !== undefined && py.request !== undefined) {
      const tsChange = changeFromBase(tsBase.request ?? '', ts.request);
      const pyChange = changeFromBase(pyBase.request ?? '', py.request);
      same = JSON.stringify(tsChange) === JSON.stringify(pyChange);
      if (!same) diff = firstDiff(tsChange, pyChange);
    }
    return {
      variant: variant.name,
      inType: variant.inType,
      ts: describe(ts),
      python: describe(py),
      same,
      diff,
    };
  });
  return { option, problems, rows };
});

const inTypeFailures = report.flatMap(({ option, rows }) =>
  rows
    .filter((row) => row.inType && !row.same)
    .map((row) => `${option} :: ${row.variant}`)
);
const coverageFailures = report.flatMap(({ problems }) => problems);

if (asJSON) {
  console.log(JSON.stringify({ report, tsMs, pyMs }, null, 2));
} else {
  for (const { option, problems, rows } of report) {
    const offType = rows.filter((row) => !row.inType && !row.same).length;
    const failed = rows.filter((row) => row.inType && !row.same).length;
    console.log(
      `${option}: ${rows.length} variants, ${failed} in-type difference(s), ${offType} off-type difference(s)`
    );
    for (const problem of problems) console.log(`  FAIL  ${problem}`);
    for (const row of rows) {
      if (row.same && !verbose) continue;
      if (!row.inType && !verbose && row.same) continue;
      console.log(
        `  ${row.same ? 'same' : row.inType ? 'FAIL' : 'diff'}  ${row.inType ? 'in-type ' : 'off-type'}  ${row.variant.padEnd(34)} TS: ${row.ts.padEnd(16)} Python: ${row.python}${row.diff ? `\n        ${row.diff}` : ''}`
      );
    }
  }
  console.log(
    `${cases.length} variants: TS ${Math.round(tsMs)} ms, Python ${Math.round(pyMs)} ms (one process each)`
  );
  console.log(
    inTypeFailures.length || coverageFailures.length
      ? `FAILED: ${inTypeFailures.length} in-type difference(s), ${coverageFailures.length} coverage problem(s). Off-type differences are reported only.`
      : 'ok: no in-type differences between TypeScript and the Python port. Off-type differences are reported only.'
  );
}
process.exitCode = inTypeFailures.length || coverageFailures.length ? 1 : 0;
