import { describe, expect, it } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import type { AxChatResponse, AxStageIdentity } from '../ai/types.js';
import { AxJSRuntime } from '../funcs/jsRuntime.js';
import {
  axAgentSummarizerTurns,
  buildAgentStageIdentity,
  buildAgentSummarizerIdentity,
} from './agentInternal/stageIdentity.js';
import type { AxTurnRecord } from './agentInternal/turnRecords.js';
import { agent } from './index.js';

function reply(content: string): AxChatResponse {
  return { results: [{ index: 0, content, finishReason: 'stop' }] };
}

/** Runs the three-stage agent and records the identity each request carried. */
async function runAgent(options?: { runId?: string; streaming?: boolean }) {
  const identities: (AxStageIdentity | undefined)[] = [];
  let executorCalls = 0;
  const ai = new AxMockAIService<string>({
    features: { functions: false, streaming: false },
    chatResponse: async ({ chatPrompt }, chatOptions) => {
      identities.push(chatOptions?.stageIdentity);
      const system = String(chatPrompt[0]?.content ?? '');
      if (system.includes('You (`distiller`)')) {
        return reply('Javascript Code: await final("Report the value", {})');
      }
      if (system.includes('You (`executor`)')) {
        executorCalls++;
        return reply(
          executorCalls === 1
            ? 'Javascript Code: console.log(1 + 1)'
            : 'Javascript Code: await final("Report the value", { value: 2 })'
        );
      }
      return reply('Answer: 2');
    },
  });
  const program = agent('task:string -> answer:string', {
    functionDiscovery: false,
    directResponse: 'off',
    maxTurns: 5,
  });
  const forwardOptions = options?.runId
    ? { usageContext: { runId: options.runId } }
    : undefined;
  if (options?.streaming) {
    for await (const _ of program.streamingForward(
      ai,
      { task: 'Add one and one.' },
      forwardOptions
    )) {
      // drain
    }
  } else {
    await program.forward(ai, { task: 'Add one and one.' }, forwardOptions);
  }
  return identities;
}

describe('stage identity on model requests', () => {
  it('names the stage, component and turn of every request in order', async () => {
    const identities = await runAgent({ runId: 'run-1' });
    expect(identities).toEqual([
      {
        agentId: 'root',
        stage: 'distiller',
        componentId: 'agent.stage.distiller',
        turn: 0,
        runId: 'run-1',
      },
      {
        agentId: 'root',
        stage: 'executor',
        componentId: 'agent.stage.executor',
        turn: 0,
        runId: 'run-1',
      },
      {
        agentId: 'root',
        stage: 'executor',
        componentId: 'agent.stage.executor',
        turn: 1,
        runId: 'run-1',
      },
      {
        agentId: 'root',
        stage: 'responder',
        componentId: 'agent.stage.responder',
        turn: 0,
        runId: 'run-1',
      },
    ]);
  });

  it('is the same when the responder streams, and omits an unset run id', async () => {
    const identities = await runAgent({ streaming: true });
    expect(identities.map((identity) => identity?.stage)).toEqual([
      'distiller',
      'executor',
      'executor',
      'responder',
    ]);
    expect(identities.map((identity) => identity?.turn)).toEqual([0, 0, 1, 0]);
    for (const identity of identities) {
      expect(identity?.agentId).toBe('root');
      expect(identity && 'runId' in identity).toBe(false);
    }
  });

  it('reads a child agent id from its execution path', () => {
    expect(
      buildAgentStageIdentity('executor', 2, {
        executionPath: 'root/researcher/executor',
      })
    ).toEqual({
      agentId: 'root/researcher',
      stage: 'executor',
      componentId: 'agent.stage.executor',
      turn: 2,
    });
    expect(buildAgentStageIdentity('responder', 0, undefined).agentId).toBe(
      'root'
    );
  });

  it("names the summarizer stage of the agent's own trajectory summaries", async () => {
    for (const streaming of [false, true]) {
      const identities: (AxStageIdentity | undefined)[] = [];
      let executorCalls = 0;
      const ai = new AxMockAIService<string>({
        features: { functions: false, streaming: false },
        chatResponse: async ({ chatPrompt }, chatOptions) => {
          identities.push(chatOptions?.stageIdentity);
          const system = String(chatPrompt[0]?.content ?? '');
          if (system.includes('trajectory summarizer')) {
            return reply('Checkpoint Summary: Objective: none');
          }
          if (system.includes('You (`distiller`)')) {
            return reply(
              'Javascript Code: await final("Report the value", {})'
            );
          }
          if (system.includes('You (`executor`)')) {
            executorCalls++;
            return reply(
              executorCalls <= 6
                ? `Javascript Code: console.log('${executorCalls}${'x'.repeat(3000)}')`
                : 'Javascript Code: await final("Report the value", { value: 2 })'
            );
          }
          return reply('Answer: 2');
        },
      });
      const program = agent('task:string -> answer:string', {
        functionDiscovery: false,
        directResponse: 'off',
        maxTurns: 10,
        runtime: new AxJSRuntime(),
        contextPolicy: { preset: 'lean', budget: 'compact' },
      });
      const values = { task: 'Add one and one.' };
      const records: AxTurnRecord[] = [];
      const forwardOptions = {
        usageContext: { runId: 'run-1' },
        onTurnRecord: (record: AxTurnRecord) => {
          records.push(record);
        },
      };
      if (streaming) {
        for await (const _ of program.streamingForward(
          ai,
          values,
          forwardOptions
        )) {
          // drain
        }
      } else {
        await program.forward(ai, values, forwardOptions);
      }
      const summarizer = identities.filter(
        (identity) => identity?.stage === 'summarizer'
      );
      expect(summarizer.length).toBeGreaterThan(0);
      expect(identities.every((identity) => identity !== undefined)).toBe(true);
      // Every call, the summarizer's too, has its turn record, in call order.
      expect(records.map((record) => record.identity)).toEqual(identities);
      const summaryRecord = records.find(
        (record) => record.identity.stage === 'summarizer'
      );
      expect(summaryRecord?.reply).toBe('Checkpoint Summary: Objective: none');
      expect(summaryRecord?.accepted).toBe(true);
      summarizer.forEach((identity, turn) => {
        expect(identity).toEqual({
          agentId: 'root',
          stage: 'summarizer',
          componentId: 'agent.stage.summarizer',
          turn,
          runId: 'run-1',
        });
      });
    }
  });

  it("reads the summarizer's agent id from the stage that asked for it", () => {
    const options = {
      executionPath: 'root/researcher/distiller',
      [axAgentSummarizerTurns]: { next: 3 },
    };
    expect(buildAgentSummarizerIdentity(options)).toEqual({
      agentId: 'root/researcher',
      stage: 'summarizer',
      componentId: 'agent.stage.summarizer',
      turn: 3,
    });
    expect(buildAgentSummarizerIdentity(options).turn).toBe(4);
    expect(buildAgentSummarizerIdentity(undefined).agentId).toBe('root');
  });
});
