import { fileURLToPath } from 'node:url';

import type { AxChatRequest, AxFunction } from '../../../src/ax/index.js';
import { BridgeInfrastructureError, JsonlBridge } from '../jsonl-bridge.js';
import type { BenchmarkAdapter } from '../types.js';

type InitialState = {
  messages: { role: 'system' | 'user'; content: string }[];
  functions: NonNullable<AxChatRequest['functions']>;
  provenance: Record<string, unknown>;
};
type UserState = {
  done: boolean;
  userMessage?: string;
  request?: AxChatRequest;
};

/** Official role prompts stay inside the private bridge/simulator boundary. */
export function createAdapter(
  options: Record<string, unknown> = {}
): BenchmarkAdapter {
  const python = String(
    options.python ?? '/tmp/ax-heldout/toolsandbox/venv/bin/python'
  );
  const catalog = String(
    options.catalog ?? '/tmp/ax-heldout/toolsandbox/catalog.json'
  );
  const worldTime = String(options.worldTime ?? '2026-11-14 20:00:00+00:00');
  const timezone = String(options.timezone ?? 'America/Los_Angeles');
  return {
    name: 'toolsandbox-local',
    async open({ taskId, seed, signal, simulateUser }) {
      const bridge = new JsonlBridge({
        command: python,
        args: [
          fileURLToPath(new URL('./bridge.py', import.meta.url)),
          '--catalog',
          catalog,
          '--world-time',
          worldTime,
          '--timezone',
          timezone,
        ],
      });
      try {
        const initial = await bridge.request<InitialState>(
          'start',
          { taskId, seed },
          { signal }
        );
        let terminal = false;
        let sealed = false;
        const functions: AxFunction[] = initial.functions.map((spec) => ({
          ...spec,
          func: async (arguments_: unknown) => {
            if (sealed)
              throw new BridgeInfrastructureError(
                'The episode has been evaluated.'
              );
            const response = await bridge.request<{
              result: unknown;
              done: boolean;
            }>(
              'tool',
              {
                name: spec.name,
                arguments: arguments_ ?? {},
              },
              { signal }
            );
            terminal = response.done;
            return response.result;
          },
        }));
        return {
          task: initial.messages
            .filter((message) => message.role === 'user')
            .map((message) => message.content)
            .join('\n\n'),
          notes: initial.messages
            .filter((message) => message.role === 'system')
            .map((message) => message.content)
            .join('\n\n'),
          functions,
          isTerminal: () => terminal,
          provenance: {
            ...initial.provenance,
            worldTimeUtc: worldTime,
            worldTimezone: timezone,
            concurrency: 1,
            scope: 'local-only exposed tool sets',
            simulatorProtocol:
              'upstream OpenAIAPIUser roles, prompts, visibility, and allowed tools',
          },
          async respond(answer, { signal: responseSignal }) {
            if (sealed)
              throw new BridgeInfrastructureError(
                'The episode has been evaluated.'
              );
            let state = await bridge.request<UserState>(
              'agent_message',
              { answer },
              { signal: responseSignal }
            );
            while (state.request && !state.done) {
              const result = (await simulateUser(state.request)).results[0];
              if (!result)
                throw new Error('ToolSandbox simulator returned no result');
              const calls = result.functionCalls?.map((call) => ({
                name: call.function.name,
                arguments:
                  typeof call.function.params === 'string'
                    ? JSON.parse(call.function.params)
                    : (call.function.params ?? {}),
              }));
              state = await bridge.request<UserState>(
                'user_response',
                {
                  ...(calls?.length ? { calls } : { content: result.content }),
                },
                { signal: responseSignal }
              );
            }
            terminal = state.done;
            return {
              done: state.done,
              ...(state.userMessage !== undefined
                ? { userMessage: state.userMessage }
                : {}),
            };
          },
          evaluate: () => {
            sealed = true;
            return bridge.request('evaluate');
          },
          close: () => {
            sealed = true;
            return bridge.close();
          },
        };
      } catch (error) {
        await bridge.close();
        throw error;
      }
    },
  };
}
