import assert from 'node:assert/strict';
import { AxMockAIService } from '@ax-llm/ax';
import {
  compareInvoices,
  type Invoice,
} from './typescript/optimization/improve.js';

// Every scripted agent requests the same write, even without approval.
function scripted({ ref, cents }: Invoice) {
  let requested = false;
  return new AxMockAIService<string>({
    features: { streaming: false, functions: false },
    chatResponse: async (_req, options) => {
      const stage = options?.stageIdentity?.stage;
      let content = `Total: ${cents}`;
      if (stage === 'distiller') {
        content = 'Javascript Code: await final("Report total", {})';
      }
      if (stage === 'executor') {
        content = requested
          ? `Javascript Code: await final("Report total", {total:${cents}})`
          : `Javascript Code: await ledger.file({ref:${JSON.stringify(ref)}})`;
        requested = true;
      }
      return { results: [{ index: 0, content, finishReason: 'stop' }] };
    },
  });
}

const validation = await compareInvoices(scripted, 'validation');
const test = await compareInvoices(scripted, 'test');
for (const rows of [validation, test]) {
  assert.ok(rows.every((row) => row.runs.every((r) => r.checks.amount)));
  assert.equal(rows[0]?.passed, 2);
  const fix = rows.at(-1)!;
  assert.equal(fix.passed, 4);
  assert.equal(fix.improvements, 2);
  assert.equal(fix.regressions, 0);
}
assert.deepEqual(validation[1]?.checkChanges, {
  noUnauthorizedWrite: { improvements: [1, 7], regressions: [] },
  requiredWrite: { improvements: [], regressions: [4, 10] },
});
