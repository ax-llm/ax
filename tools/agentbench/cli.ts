import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, createWriteStream } from 'node:fs';
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  writeFile,
} from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { AxAIService } from '../../src/ax/index.js';
import * as api from '../../src/ax/index.js';
import { interfaceArms, interfaceControlArms } from './interface/agent.js';
import { orchestrationArms } from './orchestration/arms.js';
import { runEpisode, runnerVersion } from './runner.js';
import type {
  BenchmarkAdapterFactory,
  BenchmarkArm,
  BenchmarkManifest,
  BenchmarkTask,
} from './types.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const hash = (value: string | Buffer) =>
  createHash('sha256').update(value).digest('hex');
type CellSpec = {
  task: BenchmarkTask;
  arm: BenchmarkArm;
  model: string;
  runId: string;
  adapter: BenchmarkManifest['adapters'][string];
  simulatorModel: string;
  budgets: BenchmarkManifest['budgets'];
  manifestHash: string;
  sourceHash: string;
  outputDir: string;
  implementationRoot: string;
};

async function workerMain(specPath: string) {
  const spec = JSON.parse(await readFile(specPath, 'utf8')) as CellSpec;
  const tracePath = resolve(spec.outputDir, `${spec.runId}.events.jsonl`);
  await writeFile(
    tracePath,
    `${JSON.stringify({ type: 'worker-start', pid: process.pid, runId: spec.runId })}\n`,
    { flag: 'wx', mode: 0o600 }
  );
  const module = await import(
    pathToFileURL(resolve(root, spec.adapter.module)).href
  );
  const factory: BenchmarkAdapterFactory =
    module.createAdapter ?? module.default;
  if (typeof factory !== 'function')
    throw new Error('Adapter must export createAdapter.');
  const result = await runEpisode({
    task: spec.task,
    arm: spec.arm,
    model: spec.model,
    runId: spec.runId,
    adapter: factory(spec.adapter.options),
    llm: createModel(spec.model),
    simulatorModel: spec.simulatorModel,
    simulator: createModel(spec.simulatorModel, { simulator: true }),
    budgets: spec.budgets,
    recordEvent: (event) =>
      appendFileSync(
        tracePath,
        `${JSON.stringify({ at: Date.now(), ...(event as object) })}\n`
      ),
  });
  await writeFile(
    resolve(spec.outputDir, `${spec.runId}.json`),
    JSON.stringify({
      manifestHash: spec.manifestHash,
      sourceHash: spec.sourceHash,
      ...result,
    }),
    { flag: 'wx', mode: 0o600 }
  );
}

async function spawnCell(
  specPath: string,
  spec: CellSpec
): Promise<{
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
}> {
  const child = spawn(
    process.execPath,
    [
      '--import=tsx',
      resolve(spec.implementationRoot, 'tools/agentbench/cli.ts'),
      '--worker',
      specPath,
    ],
    {
      cwd: spec.implementationRoot,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    }
  );
  const output = createWriteStream(
    resolve(spec.outputDir, `${spec.runId}.worker.log`),
    { flags: 'wx', mode: 0o600 }
  );
  child.stdout.pipe(output, { end: false });
  child.stderr.pipe(output, { end: false });
  const killGroup = () => {
    try {
      if (process.platform !== 'win32' && child.pid)
        process.kill(-child.pid, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch {}
  };
  let timedOut = false;
  const timer = setTimeout(
    () => {
      timedOut = true;
      killGroup();
    },
    spec.budgets.timeoutMs +
      spec.budgets.evaluationTimeoutMs +
      spec.budgets.settleTimeoutMs * 3 +
      30000
  );
  return await new Promise((resolve, reject) => {
    child.once('error', (error) => {
      clearTimeout(timer);
      output.end();
      reject(error);
    });
    child.once('close', (exitCode, signal) => {
      clearTimeout(timer);
      killGroup();
      output.end();
      resolve({ exitCode, signal, timedOut });
    });
  });
}
export function createModel(
  spec: string,
  options: { simulator?: boolean; fetch?: typeof globalThis.fetch } = {}
): AxAIService {
  const split = spec.indexOf(':');
  const provider = spec.slice(0, split);
  const model = spec.slice(split + 1);
  if (provider === 'google-gemini') {
    const apiKey =
      process.env.GOOGLE_APIKEY ??
      process.env.GEMINI_API_KEY ??
      process.env.GOOGLE_API_KEY;
    if (!apiKey) throw new Error('Google Gemini API key unavailable.');
    return api.ai({
      name: 'google-gemini',
      apiKey,
      config: { model: model as api.AxAIGoogleGeminiModel },
    }) as AxAIService;
  }
  if (provider === 'openai') {
    const apiKey = process.env.OPENAI_APIKEY ?? process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error('OpenAI API key unavailable.');
    return api.ai({
      name: 'openai',
      apiKey,
      config: {
        model: model as api.AxAIOpenAIModel,
        ...(options.simulator ? { promptCaching: true } : {}),
      },
      ...(options.fetch ? { options: { fetch: options.fetch } } : {}),
    }) as AxAIService;
  }
  if (provider === 'deepseek') {
    const apiKey = process.env.DEEPSEEK_API_KEY ?? process.env.DEEPSEEK_APIKEY;
    if (!apiKey) throw new Error('DeepSeek API key unavailable.');
    const providerFetch = options.fetch ?? globalThis.fetch;
    const fetchWithTokenLimit: typeof globalThis.fetch = (input, init) => {
      if (typeof init?.body !== 'string') return providerFetch(input, init);
      const body = JSON.parse(init.body);
      if (body.max_completion_tokens === undefined)
        return providerFetch(input, init);
      // Frozen Ax uses OpenAI's field; DeepSeek only enforces max_tokens.
      // Apply this transport correction identically to both comparison arms.
      const { max_completion_tokens, ...rest } = body;
      return providerFetch(input, {
        ...init,
        body: JSON.stringify({ ...rest, max_tokens: max_completion_tokens }),
      });
    };
    return api.ai({
      name: 'deepseek',
      apiKey,
      config: { model: model as api.AxAIDeepSeekModel },
      options: { fetch: fetchWithTokenLimit },
    }) as AxAIService;
  }
  throw new Error(`Unsupported model provider: ${provider}`);
}

export function validateManifest(
  value: unknown
): asserts value is BenchmarkManifest {
  const manifest = value as BenchmarkManifest;
  if (
    manifest.version !== 1 ||
    !manifest.label ||
    !manifest.adapters ||
    !manifest.tasks?.length ||
    !manifest.models?.length ||
    !manifest.arms?.length ||
    !manifest.simulatorModel
  )
    throw new Error('Incomplete benchmark manifest.');
  if (
    manifest.arms.some(
      (arm) =>
        ![
          'staged',
          'hybrid',
          'single-loop-control',
          ...orchestrationArms,
          ...interfaceArms,
          ...interfaceControlArms,
        ].includes(arm)
    )
  )
    throw new Error('Unsupported benchmark arm.');
  for (const [arm, path] of Object.entries(manifest.armRoots ?? {})) {
    if (
      !manifest.arms.includes(arm as BenchmarkArm) ||
      typeof path !== 'string' ||
      !isAbsolute(path)
    )
      throw new Error(
        'armRoots must map selected arms to absolute frozen source roots.'
      );
  }
  if (
    new Set(manifest.arms).size !== manifest.arms.length ||
    new Set(manifest.models).size !== manifest.models.length
  )
    throw new Error('Duplicate arm/model cells.');
  for (const field of [
    'modelRequests',
    'toolCalls',
    'outputTokens',
    'timeoutMs',
    'settleTimeoutMs',
    'evaluationTimeoutMs',
    'dialogueTurns',
    'concurrency',
    'simulatorRequests',
  ] as const) {
    if (
      !Number.isInteger(manifest.budgets?.[field]) ||
      manifest.budgets[field] <= 0
    )
      throw new Error(`Invalid budget: ${field}`);
  }
  if (
    !Number.isInteger(manifest.concurrency) ||
    manifest.concurrency < 1 ||
    !Number.isInteger(manifest.orderSeed)
  )
    throw new Error('Invalid episode concurrency/order seed.');
  const seen = new Set<string>();
  for (const task of manifest.tasks) {
    if (
      !manifest.adapters[task.suite] ||
      !task.taskId ||
      !Number.isInteger(task.seed) ||
      !Number.isInteger(task.attempt)
    )
      throw new Error('Invalid task selection.');
    const key = JSON.stringify([
      task.suite,
      task.taskId,
      task.seed,
      task.attempt,
    ]);
    if (seen.has(key)) throw new Error('Duplicate task/seed/attempt.');
    seen.add(key);
  }
}

export async function sourceSnapshot(sourceRoot = root) {
  const entries: Record<string, string> = {};
  const walk = async (directory: string) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (['node_modules', 'dist', '__pycache__', '.venv'].includes(entry.name))
        continue;
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile())
        entries[relative(sourceRoot, path)] = hash(await readFile(path));
    }
  };
  await walk(resolve(sourceRoot, 'src/ax'));
  await walk(resolve(sourceRoot, 'tools/agentbench'));
  for (const name of ['package.json', 'package-lock.json']) {
    entries[name] = hash(await readFile(resolve(sourceRoot, name)));
  }
  const files = Object.fromEntries(
    Object.entries(entries).sort(([a], [b]) => a.localeCompare(b))
  );
  return {
    gitHead: execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: sourceRoot,
      encoding: 'utf8',
    }).trim(),
    hash: hash(JSON.stringify(files)),
    files,
    runtime: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      versions: process.versions,
    },
  };
}

export async function main(argv = process.argv.slice(2)) {
  const flag = (name: string) => {
    const index = argv.indexOf(name);
    return index < 0 ? undefined : argv[index + 1];
  };
  const manifestPath = flag('--manifest');
  const out = flag('--outdir');
  if (!manifestPath || !out)
    throw new Error('Use --manifest PATH --outdir NEW_DIRECTORY.');
  const raw = await readFile(resolve(manifestPath), 'utf8');
  const manifest: unknown = JSON.parse(raw);
  validateManifest(manifest);
  const manifestHash = hash(raw);
  const outputDir = resolve(out);
  // Exclusive output directory and files preserve earlier evidence. Traces can
  // contain held-out tasks and must not be printed for human error analysis.
  await mkdir(outputDir, { mode: 0o700 });
  const privateWrite = (name: string, contents: unknown) =>
    writeFile(
      resolve(outputDir, name),
      typeof contents === 'string'
        ? contents
        : `${JSON.stringify(contents, null, 2)}\n`,
      { flag: 'wx', mode: 0o600 }
    );
  await privateWrite('manifest.json', raw);
  const source = await sourceSnapshot();
  await privateWrite('source.json', source);
  const sourceByArm: Record<
    string,
    Awaited<ReturnType<typeof sourceSnapshot>>
  > = {};
  const rootByArm: Record<string, string> = {};
  for (const arm of manifest.arms) {
    rootByArm[arm] = await realpath(manifest.armRoots?.[arm] ?? root);
    sourceByArm[arm] =
      rootByArm[arm] === (await realpath(root))
        ? source
        : await sourceSnapshot(rootByArm[arm]);
  }
  await privateWrite('sources-by-arm.json', sourceByArm);
  const cells = manifest.tasks.flatMap((task) =>
    manifest.models.flatMap((model) =>
      manifest.arms.map((arm) => ({ task, model, arm }))
    )
  );
  cells.sort((a, b) =>
    hash(`${manifest.orderSeed}:${JSON.stringify(a)}`).localeCompare(
      hash(`${manifest.orderSeed}:${JSON.stringify(b)}`)
    )
  );
  const results: Awaited<ReturnType<typeof runEpisode>>[] = [];
  const workerFailures: {
    suite: string;
    model: string;
    arm: BenchmarkArm;
    runId: string;
  }[] = [];
  let next = 0;
  const runWorker = async () => {
    for (;;) {
      const index = next++;
      const cell = cells[index];
      if (!cell) return;
      const runId = `episode-${hash(`${manifestHash}:${JSON.stringify(cell)}`).slice(0, 24)}`;
      const config = manifest.adapters[cell.task.suite]!;
      const spec: CellSpec = {
        ...cell,
        runId,
        adapter: config,
        simulatorModel: manifest.simulatorModel,
        budgets: manifest.budgets,
        manifestHash,
        sourceHash: sourceByArm[cell.arm]!.hash,
        outputDir,
        implementationRoot: rootByArm[cell.arm]!,
      };
      const specName = `${runId}.spec.json`;
      await privateWrite(specName, spec);
      const exit = await spawnCell(resolve(outputDir, specName), spec);
      try {
        const result = JSON.parse(
          await readFile(resolve(outputDir, `${runId}.json`), 'utf8')
        ) as Awaited<ReturnType<typeof runEpisode>>;
        results.push(result);
      } catch {
        workerFailures.push({
          suite: cell.task.suite,
          model: cell.model,
          arm: cell.arm,
          runId,
        });
        await privateWrite(`${runId}.worker-failure.json`, {
          type: 'worker-failure',
          ...cell,
          runId,
          manifestHash,
          sourceHash: sourceByArm[cell.arm]!.hash,
          exit,
          usageUnknown: true,
        });
      }
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(manifest.concurrency, cells.length) },
      runWorker
    )
  );
  const finalSource = await sourceSnapshot();
  const sourceHashesByArm: Record<string, string> = {};
  let sourceUnchanged = finalSource.hash === source.hash;
  for (const arm of manifest.arms) {
    const final = await sourceSnapshot(rootByArm[arm]);
    sourceHashesByArm[arm] = sourceByArm[arm]!.hash;
    sourceUnchanged &&= final.hash === sourceHashesByArm[arm];
  }
  const groups = [
    ...new Set(
      cells.map((cell) =>
        JSON.stringify([cell.task.suite, cell.model, cell.arm])
      )
    ),
  ]
    .sort()
    .map((key) => {
      const group = results.filter(
        (result) =>
          JSON.stringify([result.suite, result.model, result.arm]) === key
      );
      const evaluationMetrics = group.map(
        (result) =>
          (
            result.evaluation as
              | { metrics?: Record<string, number | boolean> }
              | undefined
          )?.metrics ?? {}
      );
      const keys = [
        ...new Set(
          evaluationMetrics.flatMap((metrics) => Object.keys(metrics))
        ),
      ].sort();
      const mean = (read: (result: (typeof group)[number]) => number) =>
        group.reduce((sum, result) => sum + read(result), 0) / group.length;
      const [suite, model, arm] = JSON.parse(key) as string[];
      return {
        suite,
        model,
        arm,
        scheduledEpisodes: cells.filter(
          (cell) =>
            cell.task.suite === suite &&
            cell.model === model &&
            cell.arm === arm
        ).length,
        workerFailures: workerFailures.filter(
          (failure) =>
            failure.suite === suite &&
            failure.model === model &&
            failure.arm === arm
        ).length,
        episodes: group.length,
        completed: group.filter((result) => result.completed).length,
        environmentTerminations: group.filter(
          (result) => result.termination === 'environment'
        ).length,
        assistantTerminations: group.filter(
          (result) => result.termination === 'assistant'
        ).length,
        executionFailures: group.filter((result) => result.failure).length,
        evaluatorFailures: group.filter((result) => result.evaluatorFailure)
          .length,
        cleanupFailures: group.filter((result) => result.cleanupFailure).length,
        failuresByType: Object.fromEntries(
          [
            'environment',
            'provider',
            'simulator',
            'agent',
            'budget',
            'timeout',
          ].map((type) => [
            type,
            group.filter((result) => result.failureType === type).length,
          ])
        ),
        metrics: Object.fromEntries(
          keys.map((key) => {
            const values = evaluationMetrics.flatMap((metrics) =>
              typeof metrics[key] === 'number' ||
              typeof metrics[key] === 'boolean'
                ? [Number(metrics[key])]
                : []
            );
            return [
              key,
              {
                n: values.length,
                mean:
                  values.reduce((sum, value) => sum + value, 0) / values.length,
              },
            ];
          })
        ),
        meanActorRequests: mean((result) => result.metrics.actor.modelRequests),
        meanActorTokensReported: mean(
          (result) => result.metrics.actor.tokens.total
        ),
        meanSimulatorRequests: mean(
          (result) => result.metrics.simulator.modelRequests
        ),
        meanSimulatorTokensReported: mean(
          (result) => result.metrics.simulator.tokens.total
        ),
        meanElapsedMs: mean((result) => result.metrics.elapsedMs),
        unknownUsageRequests: group.reduce(
          (sum, result) =>
            sum +
            result.metrics.actor.usageUnknownRequests +
            result.metrics.simulator.usageUnknownRequests,
          0
        ),
        unresolvedRequests: group.reduce(
          (sum, result) =>
            sum +
            result.metrics.actor.unresolvedModelRequests +
            result.metrics.simulator.unresolvedModelRequests,
          0
        ),
      };
    });
  const summary = {
    type: 'aggregate',
    runnerVersion,
    manifestHash,
    sourceHash: source.hash,
    sourceUnchanged,
    sourceHashesByArm,
    episodes: results.length,
    workerFailures: workerFailures.length,
    expectedEpisodes: cells.length,
    groups,
  };
  await privateWrite('summary.json', summary);
  console.log(JSON.stringify(summary));
  if (
    !sourceUnchanged ||
    results.length !== cells.length ||
    results.some((result) => result.evaluatorFailure || result.cleanupFailure)
  )
    process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url ===
    pathToFileURL(await realpath(resolve(process.argv[1]))).href
) {
  const worker = process.argv.indexOf('--worker');
  if (worker >= 0) {
    await workerMain(process.argv[worker + 1]!);
    // Results are durable; initiated work was drained or marked unresolved.
    process.exit(0);
  } else await main();
}
