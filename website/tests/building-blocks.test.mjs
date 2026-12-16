import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const script = await readFile(
  new URL('../static/js/block-lab.js', import.meta.url),
  'utf8'
);

function sampleLab(name, initial, selectors) {
  const state = new Map(selectors.map((selector) => [selector, {}]));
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
