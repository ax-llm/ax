import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const script = await readFile(
  new URL('../static/js/block-lab.js', import.meta.url),
  'utf8'
);

function sampleLab(name, initial, selectors) {
  const state = new Map(selectors.map((selector) => [selector, { style: {} }]));
  const result = { value: '' };
  let update;
  const input = {
    value: initial,
    addEventListener: (event, callback) => {
      assert.equal(event, 'input');
      update = callback;
    },
  };
  state.set('[data-lab-input]', input);
  state.set('[data-lab-result]', result);
  const lab = {
    dataset: { lab: name },
    querySelector: (selector) => state.get(selector) ?? null,
  };
  runInNewContext(script, {
    document: {
      querySelector: (selector) => (selector === '[data-lab]' ? lab : null),
      querySelectorAll: () => [],
    },
  });
  return {
    select(value) {
      input.value = value;
      update();
    },
    field: (selector) => state.get(selector).textContent,
    result: () => result.value,
  };
}

test('MCP lesson distinguishes safe lookups from a blocked write', () => {
  const lab = sampleLab('mcp', 'stock', [
    '[data-tool]',
    '[data-policy]',
    '[data-dispatch]',
  ]);
  assert.equal(lab.field('[data-tool]'), 'check_stock');
  assert.equal(lab.field('[data-dispatch]'), 'Called');
  lab.select('delivery');
  assert.equal(lab.field('[data-tool]'), 'get_delivery_date');
  lab.select('place-order');
  assert.equal(lab.field('[data-dispatch]'), 'Blocked');
  assert.match(lab.result(), /No order was placed/);
  lab.select('stock');
  assert.equal(lab.field('[data-dispatch]'), 'Called');
});

test('Events lesson wakes only for a new authorized delivery', () => {
  const lab = sampleLab('events', 'new', [
    '[data-identity]',
    '[data-delivery]',
    '[data-route]',
  ]);
  assert.equal(lab.field('[data-route]'), 'Wake inventory agent');
  lab.select('duplicate');
  assert.equal(lab.field('[data-route]'), 'Already delivered');
  assert.match(lab.result(), /not repeated/);
  lab.select('anonymous');
  assert.equal(lab.field('[data-route]'), 'No matching authorized route');
  assert.match(lab.result(), /No model call/);
  lab.select('new');
  assert.equal(lab.field('[data-route]'), 'Wake inventory agent');
});

test('evaluation exposes a regression even with the same total', () => {
  const lab = sampleLab('evaluation', 'always', ['[data-before]', '[data-by]']);
  assert.match(lab.result(), /2 of 3/);
  assert.match(lab.field('[data-before]'), /Fail/);
  lab.select('strict');
  assert.match(lab.result(), /2 of 3/);
  assert.match(lab.field('[data-by]'), /Fail/);
  lab.select('meaning');
  assert.match(lab.result(), /3 of 3/);
  assert.match(lab.field('[data-before]'), /Pass/);
  assert.match(lab.field('[data-by]'), /Pass/);
});

test('playbooks illustrate how specific advice fails on new dates', () => {
  const lab = sampleLab('playbooks', 'specific', [
    '[data-monday]',
    '[data-sunday]',
  ]);
  assert.match(lab.field('[data-monday]'), /late/);
  lab.select('always');
  assert.match(lab.field('[data-monday]'), /on time/);
  assert.match(lab.field('[data-sunday]'), /late/);
  lab.select('general');
  assert.match(lab.field('[data-sunday]'), /on time/);
  assert.match(lab.result(), /Both promises work/);
});

test('trace savings reflect the selected step', () => {
  const lab = sampleLab('observability', 'order', [
    '[data-duration]',
    '[data-new-time]',
  ]);
  assert.equal(lab.field('[data-duration]'), '4.9 seconds');
  lab.select('stock');
  assert.equal(lab.field('[data-duration]'), '3 seconds');
  assert.match(lab.result(), /40%/);
  lab.select('reply');
  assert.equal(lab.field('[data-duration]'), '4.6 seconds');
});

test('the homepage ticket and Quick Start use the same OpenAI key', async () => {
  for (const lang of ['typescript', 'python', 'java', 'cpp', 'go', 'rust']) {
    const spec = JSON.parse(
      await readFile(
        new URL(`../content-src/languages/${lang}.json`, import.meta.url),
        'utf8'
      )
    );
    const [setup] = spec.quickStartRun.setup;
    const key = setup.match(/^export (\w+)=/)?.[1];
    assert.equal(key, 'OPENAI_API_KEY', lang);
    for (const code of [spec.snippets.quickStart, spec.snippets.ticket.code]) {
      assert.ok(code.join('\n').includes(key), lang);
    }
  }
});
