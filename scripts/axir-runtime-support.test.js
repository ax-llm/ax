import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { describe, expect, it } from 'vitest';

import { extractReadIdentifiers } from '../src/ax/agent/contextManager.ts';
import { extractTopLevelDurableWriteTargets } from '../src/ax/util/jsAnalysis.ts';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const supportPath = path.join(
  repoRoot,
  'tools/axir/internal/axir/templates/runtime/runtimeSupport.js'
);

function loadSupport() {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(supportPath, 'utf8'), context);
  return context;
}

const CODE_SAMPLES = [
  'page = []',
  'var page = await more(page)',
  'page += 1',
  "const kept = 41; var items = [1, 2, 3, 4]; bare = { a: 1, b: 'x' }; let label = 'refunds'; console.log('seen', kept, items.length)",
  'const { a, b: renamed, ...rest } = source; const [first, , third] = list;',
  "globalThis.total = sum(values); count += 1; items.push(value); // note = 'x'",
  'for (const row of rows) { const inner = row.id; } result = rows.map((r) => r.id);',
  'const r = await crm.lookup({ id: "c-7" }); final("Report", { tier: r.tier });',
  `const quote = /["']/; const parsed = JSON.parse(payload);`,
  'const ratio = count++ / denominator / 2;',
  'const ratio = "12" / final({ answer: payload }) / 2;',
  'const ratio = obj.of / denominator / 2;',
  'const ratio = obj.#return / denominator / 2;',
  'const ratio = 𐐀return / denominator / 2;',
  String.raw`const ratio = \u{61}return / denominator / 2;`,
  'const pattern = /final(payload)|respond(other)/gi;',
];

describe('axir runtime support JavaScript', () => {
  it('is generated from the current TypeScript sources', () => {
    execFileSync(
      process.execPath,
      [path.join(repoRoot, 'scripts/axir-runtime-support.mjs'), 'check'],
      { cwd: repoRoot, stdio: 'pipe' }
    );
  });

  it("analyzes code as TypeScript's action log does", () => {
    const context = loadSupport();
    for (const code of CODE_SAMPLES) {
      const analysis = JSON.parse(context.__ax_analyze_code(code));
      expect(analysis.producedVars).toEqual(
        extractTopLevelDurableWriteTargets(code)
      );
      expect(analysis.readVars).toEqual([...extractReadIdentifiers(code)]);
    }
  });

  it('retains guarded var initializers across a failed turn', async () => {
    const context = loadSupport();
    const init =
      'if (typeof rows === "undefined") { var rows = [], cursor = 0; }';
    await expect(
      context.__ax_run_turn(
        `${init}
      while (cursor < 2) {
        const item = await Promise.resolve(cursor);
        rows.push(item);
        cursor++;
      }
      await Promise.reject(new Error("offline"));
    `
      )
    ).rejects.toThrow('offline');
    await context.__ax_run_turn(`${init}rows.push(cursor);`);
    expect(context.rows).toEqual([0, 1, 2]);
    expect(context.cursor).toBe(2);
    expect(context.item).toBeUndefined();
  });

  it("describes globals as TypeScript's AxJSRuntime snapshot does", () => {
    const context = loadSupport();
    const baseline = vm.runInContext(
      'Object.getOwnPropertyNames(globalThis)',
      context
    );
    vm.runInContext(
      "var kept = 41; var items = [1, 2, 3, 4]; var bare = { a: 1, b: 'x' }; var label = 'refunds'; function helper() {}",
      context
    );
    const entries = JSON.parse(context.__ax_inspect_entries(baseline));
    expect(entries).toEqual([
      {
        name: 'bare',
        type: 'object',
        ctor: 'Object',
        size: '2 keys',
        preview: '{a, b}',
        restorable: true,
      },
      {
        name: 'helper',
        type: 'function',
        preview: '[function helper]',
        restorable: false,
      },
      {
        name: 'items',
        type: 'array',
        ctor: 'Array',
        size: '4 items',
        preview: '[1, 2, 3, ...]',
        restorable: true,
      },
      { name: 'kept', type: 'number', preview: '41', restorable: true },
      {
        name: 'label',
        type: 'string',
        size: '7 chars',
        preview: '"refunds"',
        restorable: true,
      },
    ]);
  });

  it('retains only initialized bindings and pauses before the next host action', async () => {
    const context = loadSupport();
    const requests = [];
    context.dispatch = (name, args) => {
      requests.push([name, args]);
      return {
        __axAgentOutcome: true,
        value: { id: 4 },
        observations: [{ name, value: { id: 4 } }],
      };
    };
    vm.runInContext(
      `function tool(args) {
        __ax_before_action('tools.read');
        return __ax_host_result('tools.read', dispatch('tools.read', __ax_host_arguments('tools.read', args)));
      }
      function final() { __ax_complete_action({ type: 'final' }); }`,
      context
    );
    await context.__ax_run_turn(
      'const info = await tool({id: 4}); final(); const neverCreated = 1;',
      { agentCallables: ['tools.read'], observationChars: 500 }
    );
    expect(requests).toEqual([
      ['tools.read', { __axAgentInvocation: true, args: { id: 4 } }],
    ]);
    expect(context.__ax_pause_metadata()).toEqual({
      callables: ['tools.read'],
      initializedBindings: ['info'],
    });
    expect(context.info).toEqual({ id: 4 });
    expect(context.neverCreated).toBeUndefined();
    expect(context.__ax_completion).toBeUndefined();
    expect(context.__ax_turn_output('')).toContain('"id": 4');
  });

  it('preserves positional arguments across the native host boundary', async () => {
    const context = loadSupport();
    const options = { agentCallables: ['db.read', 'batch'] };
    await context.__ax_run_turn('', options);
    const args = (...values) =>
      context.__ax_host_arguments('db.read', values[0], values).args;
    expect(args()).toEqual([]);
    expect(args({ id: 7 })).toEqual({ id: 7 });
    expect(args(7, 'red')).toEqual([7, 'red']);
    expect(args([7, 9])).toEqual([[7, 9]]);
    const list = [{ name: 'db.read', args: [7] }];
    expect(context.__ax_host_arguments('batch', list, [list]).args).toEqual(
      list
    );
    expect(context.__ax_host_arguments('llmQuery', 'task', ['task'])).toBe(
      'task'
    );
  });

  it('records only dispatched calls and resets observation state each turn', async () => {
    const context = loadSupport();
    const options = {
      agentCallables: ['db.read', 'db.write'],
      observationChars: 500,
    };
    context.read = () => {
      context.__ax_before_action('db.read');
      return context.__ax_host_result('db.read', {
        __axAgentOutcome: true,
        value: 4,
        callables: ['db.read'],
        observations: [{ name: 'db.read', value: 4 }],
      });
    };
    await context.__ax_run_turn(
      'var value = await read(); __ax_before_action("db.write")',
      options
    );
    const first = context.__ax_finish_payload(undefined, []);
    expect(first.recordedCallNames).toEqual(['db.read']);
    expect(first.pause.initializedBindings).toEqual(['value']);
    context.__ax_end_turn();
    await context.__ax_run_turn(
      'if (false) __ax_before_action("db.write");',
      options
    );
    const second = context.__ax_finish_payload(undefined, []);
    expect(second.recordedCallNames).toEqual([]);
    expect(second.pause).toBeUndefined();
  });

  it('allocates nested batch previews without cutting off shorter siblings', async () => {
    const context = loadSupport();
    const value = { nested: { large: 'x'.repeat(600), tail: 42 }, ready: true };
    context.invoke = () => ({
      __axAgentOutcome: true,
      value: [value, { ok: true }],
      observations: [
        { name: 'batch[0] tools.search', value },
        { name: 'batch[1] tools.read', value: { ok: true } },
      ],
    });
    await context.__ax_run_turn(
      "const results = __ax_host_result('batch', invoke());",
      { agentCallables: ['batch'], observationChars: 320 }
    );
    const output = context.__ax_turn_output('');
    expect(output.length).toBeLessThanOrEqual(320);
    expect(output).toContain('"tail":42');
    expect(output).toContain('"ready":true');
    expect(output).toContain('batch[1] tools.read: {"ok":true}');
    expect(context.results[0].nested.large).toHaveLength(600);
  });
});
