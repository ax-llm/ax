import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AxFunction } from '../../../src/ax/ai/types.js';
import { f, fn } from '../../../src/ax/dsp/sig.js';
import { JsonlBridge } from '../jsonl-bridge.js';
import type { BenchmarkAdapter, BenchmarkEvaluation } from '../types.js';

type OpenResult = {
  instruction: string;
  supervisor: Record<string, unknown>;
  datetime: string;
  apps: Record<string, string>;
  provenance: Record<string, unknown>;
};

/** The same documented public AppWorld API surface is used by both arms. */
export function createAdapter(
  options: Record<string, unknown> = {}
): BenchmarkAdapter {
  const root = String(options.root ?? '/tmp/ax-heldout/appworld');
  const python = String(options.python ?? join(root, 'venv/bin/python'));
  return {
    name: 'appworld',
    async open({ taskId, seed, runId, signal }) {
      const bridge = new JsonlBridge({
        command: python,
        args: ['-u', fileURLToPath(new URL('./bridge.py', import.meta.url))],
        cwd: root,
        env: {
          APPWORLD_ROOT: root,
          APPWORLD_CACHE: join(root, 'appworld-cache'),
          IPYTHONDIR: join(root, 'ipython', runId),
          PYTHONUNBUFFERED: '1',
        },
      });
      try {
        const opened = await bridge.request<OpenResult>(
          'open',
          { taskId, seed, runId },
          { signal }
        );
        let sealed = false;
        const requestTool = async (
          method: string,
          params: unknown,
          abortSignal?: AbortSignal
        ) => {
          if (sealed)
            return {
              isError: true,
              error: 'The episode has ended; no more calls are allowed.',
            };
          try {
            return await bridge.request(method, params, {
              signal: abortSignal ?? signal,
            });
          } catch (error) {
            if (error instanceof Error && error.name === 'BridgeToolError')
              return { isError: true, error: error.message };
            throw error;
          }
        };
        const functions: AxFunction[] = [
          fn('appworld_docs')
            .description(
              'Read official AppWorld API documentation. Omit app and api to list apps. Supply app to list its APIs. Supply both app and api for parameters and response documentation.'
            )
            .arg('app', f.string().optional())
            .arg('api', f.string().optional())
            .resultPolicy('inspect')
            .handler((args, extra) =>
              requestTool('docs', args, extra?.abortSignal)
            )
            .build(),
          fn('appworld_call')
            .description(
              'Call one documented public AppWorld API. Use app and api names from the documentation, and supply parameters as a JSON object with the documented argument names. This returns the API response directly. Finish through supervisor.complete_task, with answer when required.'
            )
            .arg('app', f.string())
            .arg('api', f.string())
            .arg(
              'parameters',
              f.json(
                'Documented API arguments as a JSON object; use {} for no arguments.'
              )
            )
            .resultPolicy('inspect')
            .handler((args, extra) =>
              requestTool('call', args, extra?.abortSignal)
            )
            .build(),
        ];
        return {
          task: opened.instruction,
          notes: [
            'You act on behalf of the supervisor inside AppWorld, a simulated world of apps. Use the documented APIs to carry out the task. Look up API documentation as needed. Call supervisor.complete_task when finished, supplying answer when the task asks for an answer.',
            `Current simulated date and time: ${opened.datetime}`,
            `Supervisor: ${JSON.stringify(opened.supervisor)}`,
            `Available apps: ${JSON.stringify(opened.apps)}`,
          ].join('\n'),
          functions,
          provenance: opened.provenance,
          async evaluate() {
            sealed = true;
            return bridge.request<BenchmarkEvaluation>('evaluate');
          },
          async close() {
            sealed = true;
            await bridge.close();
          },
        };
      } catch (error) {
        await bridge.close();
        throw error;
      }
    },
  };
}

export default createAdapter;
