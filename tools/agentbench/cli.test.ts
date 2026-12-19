import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createModel, main } from './cli.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it.each(['deepseek-v4-flash', 'deepseek-v4-pro'])(
  'routes %s through DeepSeek and retains the common output budget',
  async (model) => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'offline-placeholder');
    let wire: Record<string, any> | undefined;
    let endpoint = '';
    const provider = createModel(`deepseek:${model}`, {
      fetch: async (url, init) => {
        endpoint = String(url);
        wire = JSON.parse(String(init?.body));
        return Response.json({
          id: 'offline-deepseek',
          object: 'chat.completion',
          created: 0,
          model,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'OK' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
        });
      },
    });
    await provider.chat(
      {
        chatPrompt: [{ role: 'user', content: 'Public probe' }],
        modelConfig: { maxTokens: 8192 },
      },
      { stream: false }
    );
    expect(new URL(endpoint).hostname).toBe('api.deepseek.com');
    expect(wire?.model).toBe(model);
    expect(wire?.max_tokens).toBe(8192);
    expect(wire?.max_completion_tokens).toBeUndefined();
    expect(wire?.messages).toEqual([{ role: 'user', content: 'Public probe' }]);
  }
);

it('preserves both simulator system instructions at their original wire positions', async () => {
  vi.stubEnv('OPENAI_APIKEY', 'offline-placeholder');
  let wire:
    | { input: { role: string; content: unknown }[]; instructions?: string }
    | undefined;
  const provider = createModel('openai:gpt-6.1-sol', {
    simulator: true,
    fetch: async (_url, init) => {
      wire = JSON.parse(String(init?.body));
      return Response.json({
        id: 'offline-response',
        model: 'gpt-6.1-sol',
        status: 'completed',
        output: [
          {
            type: 'message',
            id: 'message-1',
            role: 'assistant',
            status: 'completed',
            content: [{ type: 'output_text', text: 'Ready.' }],
          },
        ],
        usage: { input_tokens: 5, output_tokens: 1, total_tokens: 6 },
      });
    },
  });
  await provider.chat(
    {
      chatPrompt: [
        { role: 'system', content: 'EXAMPLE_GOAL' },
        { role: 'user', content: 'Example question.' },
        { role: 'assistant', content: 'Example answer.' },
        { role: 'system', content: 'ACTUAL_PRIVATE_GOAL' },
        { role: 'user', content: 'Current question.' },
      ],
    },
    { stream: false }
  );
  const content = wire!.input.map((message) =>
    typeof message.content === 'string'
      ? message.content
      : (message.content as { text: string }[])
          .map((part) => part.text)
          .join('')
  );
  expect(content).toEqual([
    'EXAMPLE_GOAL',
    'Example question.',
    'Example answer.',
    'ACTUAL_PRIVATE_GOAL',
    'Current question.',
  ]);
  expect(
    wire!.input.filter(
      (message) => message.role === 'system' || message.role === 'developer'
    )
  ).toHaveLength(2);
});
it('isolates cells in child processes and keeps failure details in private files', async () => {
  const originalExit = process.exitCode;
  const directory = await mkdtemp(join(tmpdir(), 'ax-agentbench-offline-'));
  const adapter = join(directory, 'adapter.mjs');
  await writeFile(
    adapter,
    'export const createAdapter = () => ({name:"offline",open:async()=>{throw new Error("PRIVATE_TASK_DETAILS");}});'
  );
  const manifest = join(directory, 'manifest.json');
  const control = join(directory, 'control');
  await mkdir(join(control, 'src/ax'), { recursive: true });
  await mkdir(join(control, 'tools/agentbench'), { recursive: true });
  await symlink(resolve('.git'), join(control, '.git'));
  await symlink(resolve('node_modules'), join(control, 'node_modules'));
  await writeFile(join(control, 'src/ax/marker.ts'), '// frozen control');
  await writeFile(join(control, 'package.json'), '{"type":"module"}');
  await writeFile(join(control, 'package-lock.json'), '{}');
  await writeFile(
    join(control, 'tools/agentbench/cli.ts'),
    `
    import {readFileSync, writeFileSync} from 'node:fs';
    import {resolve} from 'node:path';
    const spec = JSON.parse(readFileSync(process.argv[3], 'utf8'));
    writeFileSync(resolve(spec.outputDir, spec.runId + '.events.jsonl'), JSON.stringify({pid:process.pid, control:true}), {mode:0o600});
    console.error('FROZEN_CONTROL_WORKER');
    process.exit(2);
  `
  );
  await writeFile(
    manifest,
    JSON.stringify({
      version: 1,
      label: 'offline',
      adapters: { offline: { module: adapter } },
      models: ['offline:unavailable'],
      simulatorModel: 'offline:unavailable',
      arms: ['staged', 'hybrid'],
      armRoots: { staged: control },
      tasks: [{ suite: 'offline', taskId: 'public-id', seed: 1, attempt: 0 }],
      budgets: {
        modelRequests: 1,
        toolCalls: 1,
        outputTokens: 10,
        timeoutMs: 1000,
        settleTimeoutMs: 10,
        evaluationTimeoutMs: 10,
        dialogueTurns: 1,
        concurrency: 1,
        simulatorRequests: 1,
      },
      orderSeed: 3,
      concurrency: 2,
    })
  );
  const output = join(directory, 'results');
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await main(['--manifest', manifest, '--outdir', output]);
    const summary = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
    expect(summary.type).toBe('aggregate');
    expect(summary.workerFailures).toBe(2);
    expect(summary.expectedEpisodes).toBe(2);
    expect(summary.sourceUnchanged).toBe(true);
    expect(summary.sourceHashesByArm.staged).not.toBe(
      summary.sourceHashesByArm.hybrid
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain(
      'PRIVATE_TASK_DETAILS'
    );
    const files = await readdir(output);
    const traces = files.filter((file) => file.endsWith('.events.jsonl'));
    expect(traces).toHaveLength(2);
    const starts = await Promise.all(
      traces.map(async (file) =>
        JSON.parse((await readFile(join(output, file), 'utf8')).split('\n')[0]!)
      )
    );
    expect(new Set(starts.map((entry) => entry.pid)).size).toBe(2);
    expect(starts.every((entry) => entry.pid !== process.pid)).toBe(true);
    expect(starts.filter((entry) => entry.control)).toHaveLength(1);
    const failures = await Promise.all(
      files
        .filter((file) => file.endsWith('.worker-failure.json'))
        .map(async (file) =>
          JSON.parse(await readFile(join(output, file), 'utf8'))
        )
    );
    expect(failures.find((row) => row.arm === 'staged').sourceHash).toBe(
      summary.sourceHashesByArm.staged
    );
    expect((await stat(output)).mode & 0o777).toBe(0o700);
    for (const file of files)
      expect((await stat(join(output, file))).mode & 0o777).toBe(0o600);
  } finally {
    process.exitCode = originalExit;
  }
});
