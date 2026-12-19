import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createAdapter } from './adapter.js';

const root = process.env.APPWORLD_ROOT ?? '/tmp/ax-heldout/appworld';
const catalog = JSON.parse(
  await readFile(join(root, 'catalog.json'), 'utf8')
) as {
  catalogs: { split: string; tasks: { taskId: string }[] }[];
};
const taskId = catalog.catalogs.find((entry) => entry.split === 'dev')?.tasks[0]
  ?.taskId;
assert.ok(taskId, 'Generate a catalog containing the dev split first.');
const session = await createAdapter({ root }).open({
  taskId,
  seed: 100,
  runId: `adapter-dev-smoke-${Date.now()}`,
  signal: AbortSignal.timeout(60_000),
  simulateUser: async () => {
    throw new Error('AppWorld does not use a user simulator.');
  },
});
try {
  assert.ok(session.task.length > 0);
  assert.equal(session.functions.length, 2);
  const docs = session.functions.find((tool) => tool.name === 'appworld_docs')!;
  const call = session.functions.find((tool) => tool.name === 'appworld_call')!;
  assert.ok(Array.isArray(await docs.func({})));
  assert.deepEqual(
    await call.func({ app: 'admin', api: 'private', parameters: {} }),
    {
      isError: true,
      error: 'Unknown public app/API. Look up its documentation first.',
    }
  );
  assert.ok(Array.isArray(await docs.func({ app: 'supervisor' })));
  const grade = await session.evaluate();
  assert.ok(Number(grade.metrics.numTests) > 0);
  assert.equal(
    grade.metrics.numTests,
    Number(grade.metrics.passedTests) + Number(grade.metrics.failedTests)
  );
  assert.equal(((await docs.func({})) as { isError: boolean }).isError, true);
  console.log(
    JSON.stringify({
      smoke: 'appworld-dev',
      passed: true,
      tools: session.functions.length,
      grader: 'canonical-counts-only',
    })
  );
} finally {
  await session.close();
}
