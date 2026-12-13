// cspell:ignore jev noul
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AxMockAIService } from '../ai/mock/api.js';
import { ai } from '../ai/wrap.js';
import { axGlobals } from '../dsp/globals.js';
import { ax } from '../dsp/template.js';
import type { AxGenOut } from '../dsp/types.js';
import { flow } from './flow.js';
import type { AxFlowOptions } from './types.js';

const ticket = { ticket: 'Checkout is down' };
const classify = 'ticket:string -> urgent:boolean';
const check = (options?: AxFlowOptions) =>
  flow<typeof ticket>(options)
    .node('triage', classify)
    .execute('triage', (state) => ({ ticket: state.ticket }))
    .returns((state) => state.triageResult);

function jev(answers: object = { urgent: { type: 'noul', noul: 0.9 } }) {
  const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) =>
    Response.json({
      model: 'jev-latest',
      answers,
      usage: { input_tokens: 10, output_tokens: 1 },
    })
  );
  return {
    service: ai({ name: 'typesafe', apiKey: 'test', options: { fetch } }),
    fetch,
  };
}

function writer(content = 'Urgent: false') {
  const service = new AxMockAIService<string>({
    features: { streaming: false, structuredOutputs: true, functions: true },
    chatResponse: { results: [{ index: 0, content }] },
  });
  const chat = vi.spyOn(service, 'chat');
  return { service, chat };
}

describe('AxFlow decision routing', () => {
  const original = axGlobals.decisionModel;
  afterEach(() => {
    axGlobals.decisionModel = original;
  });

  it('batches compatible fields and leaves a mixed node intact on the main service', async () => {
    const main = writer('Escalate: true\nReply: Investigating');
    const decisions = jev({
      urgent: { type: 'noul', noul: 0.9 },
      team: {
        type: 'choice',
        choice: 'support',
        confidence: 0.9,
        probabilities: { support: 0.9, billing: 0.1 },
      },
    });
    const wf = flow<typeof ticket>({ decisionModel: decisions.service })
      .node(
        'triage',
        'ticket:string -> urgent:boolean(evidence), team:class "support, billing"'
      )
      .node(
        'respond',
        'ticket:string, team:string -> escalate:boolean, reply:string'
      )
      .execute('triage', (state) => ({ ticket: state.ticket }))
      .execute('respond', (state) => ({
        ticket: state.ticket,
        team: state.triageResult.team,
      }))
      .returns((state) => ({ ...state.triageResult, ...state.respondResult }));
    const result = await wf.forward(main.service, ticket, {
      model: 'primary',
      modelConfig: { temperature: 0.3 },
    });
    expect(result).toMatchObject({
      urgent: {
        value: true,
        probability: 0.9,
        provenance: { source: 'native' },
      },
      team: 'support',
      escalate: true,
      reply: 'Investigating',
    });
    expect(decisions.fetch).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(decisions.fetch.mock.calls[0]![1]!.body as string)
    ).toMatchObject({
      model: 'jev-latest',
      questions: { urgent: { type: 'noul' }, team: { type: 'choice' } },
    });
    expect(main.chat).toHaveBeenCalledTimes(1);
    expect(main.chat.mock.calls[0]![0]).toMatchObject({
      model: 'primary',
      modelConfig: { temperature: 0.3 },
    });
    expect(wf.getChatLog().map((entry) => entry.name)).toEqual([
      'triage',
      'respond',
    ]);
  });

  it('uses call > flow > global, supports opt-out and leaves standalone generators alone', async () => {
    const main = writer();
    const global = jev();
    const local = jev();
    const call = jev();
    const wf = check();
    expect(await wf.forward(main.service, ticket)).toEqual({ urgent: false });
    axGlobals.decisionModel = global.service;
    expect(await wf.forward(main.service, ticket)).toEqual({ urgent: true });
    const routed = check({ decisionModel: local.service });
    await routed.forward(main.service, ticket);
    const stream = routed.streamingForward(main.service, ticket, {
      decisionModel: call.service,
    });
    expect((await stream.next()).value).toMatchObject({
      delta: { urgent: true },
    });
    expect(
      await routed.forward(main.service, ticket, { decisionModel: false })
    ).toEqual({ urgent: false });
    await check({ decisionModel: false }).forward(main.service, ticket);
    await ax(classify).forward(main.service, ticket);
    for (const provider of [global, local, call])
      expect(provider.fetch).toHaveBeenCalledTimes(1);
    expect(main.chat).toHaveBeenCalledTimes(4);
  });

  it('honors explicit services, pinned models and tools even in parallel', async () => {
    const main = writer();
    const explicit = writer();
    const decisions = jev();
    const wf = flow<typeof ticket>({ decisionModel: decisions.service })
      .node('custom', classify)
      .node('pinned', ax(classify, { model: 'pinned' }))
      .node(
        'tools',
        ax(classify, {
          functions: [
            {
              name: 'lookup',
              description: 'Check ticket',
              func: async () => 'ok',
            },
          ],
        })
      )
      .node('normal', classify)
      .execute('custom', (state) => ({ ticket: state.ticket }), {
        ai: explicit.service,
      })
      .execute('pinned', (state) => ({ ticket: state.ticket }))
      .execute('tools', (state) => ({ ticket: state.ticket }))
      .execute('normal', (state) => ({ ticket: state.ticket }))
      .returns((state) => state.normalResult);
    expect(await wf.forward(main.service, ticket)).toEqual({ urgent: true });
    expect(explicit.chat).toHaveBeenCalledTimes(1);
    expect(main.chat).toHaveBeenCalledTimes(2);
    expect(main.chat.mock.calls.some(([req]) => req.model === 'pinned')).toBe(
      true
    );
    expect(decisions.fetch).toHaveBeenCalledTimes(1);
  });

  it('checks box support for the actual provider and input', async () => {
    const target = { top: 0.2, bottom: 0.8, left: 0.1, right: 0.7 };
    const main = writer(JSON.stringify({ target }));
    const decisions = jev({
      target: { type: 'box', box: target, confidence: 0.9 },
    });
    const photo = { mimeType: 'image/png', data: 'aGVsbG8=' };
    const wf = flow<{ photo: typeof photo }>({
      decisionModel: decisions.service,
    })
      .node('locate', 'photo:image -> target:box')
      .execute('locate', (state) => ({ photo: state.photo }))
      .returns((state) => state.locateResult);
    expect(await wf.forward(main.service, { photo })).toEqual({ target });
    expect(decisions.fetch).toHaveBeenCalledTimes(1);
    for (const name of [
      'google-gemini-decisions',
      'openai-decisions',
    ] as const) {
      const fetch = vi.fn();
      const decisionModel = ai({ name, apiKey: 'test', options: { fetch } });
      expect(
        await wf.forward(main.service, { photo }, { decisionModel })
      ).toEqual({ target });
      expect(fetch).not.toHaveBeenCalled();
    }
    expect(main.chat).toHaveBeenCalledTimes(2);
  });

  it('isolates flow and scalar node caches by decision service', async () => {
    const main = writer();
    const decisions = jev();
    const store = new Map<string, AxGenOut>();
    const cachingFunction = (key: string, value?: AxGenOut) => {
      if (value === undefined) return store.get(key);
      store.set(key, value);
    };
    const wf = check();
    await wf.forward(main.service, ticket, { cachingFunction });
    for (const expected of [true, true, false]) {
      const decisionModel = expected
        ? decisions.service
        : jev({ urgent: { type: 'noul', noul: 0.1 } }).service;
      expect(
        await wf.forward(main.service, ticket, {
          cachingFunction,
          decisionModel,
        })
      ).toEqual({ urgent: expected });
    }
    expect(decisions.fetch).toHaveBeenCalledTimes(1);
    expect(main.chat).toHaveBeenCalledTimes(1);
  });

  it('keeps the run default stable through nested flows and changes to globals', async () => {
    const main = writer();
    const originalService = jev();
    const other = jev();
    axGlobals.decisionModel = originalService.service;
    const wf = flow<typeof ticket>()
      .node('child', check())
      .map((state) => {
        axGlobals.decisionModel = other.service;
        return state;
      })
      .execute('child', (state) => ({ ticket: state.ticket }))
      .returns((state) => state.childResult);
    expect(await wf.forward(main.service, ticket)).toEqual({ urgent: true });
    expect(originalService.fetch).toHaveBeenCalledTimes(1);
    expect(other.fetch).not.toHaveBeenCalled();
    expect(main.chat).not.toHaveBeenCalled();
  });

  it('routes a plain rubric score to Gemini Decisions', async () => {
    const main = writer();
    const fetch = vi.fn(async () =>
      Response.json({
        answers: {
          severity: {
            type: 'score',
            score: 0.8,
            confidence: 0.9,
            probabilities: { '0': 0.2, '1': 0.8 },
            legend: { '0': 'Minor', '1': 'Blocked' },
          },
        },
        usage: {
          total_input_tokens: 20,
          total_output_tokens: 0,
          total_tokens: 20,
          input_tokens_by_modality: [{ modality: 'text', tokens: 20 }],
        },
      })
    );
    const decisionModel = ai({
      name: 'google-gemini-decisions',
      apiKey: 'test',
      options: { fetch },
    });
    const wf = flow<typeof ticket>({ decisionModel })
      .node('scoreTicket', 'ticket:string -> severity:score "Minor, Blocked"')
      .execute('scoreTicket', (state) => ({ ticket: state.ticket }))
      .returns((state) => state.scoreTicketResult);
    expect(await wf.forward(main.service, ticket)).toEqual({ severity: 0.8 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(main.chat).not.toHaveBeenCalled();
  });

  it('propagates errors after routing without calling a second provider', async () => {
    const main = writer();
    const decisions = jev();
    decisions.fetch.mockResolvedValue(
      Response.json({ error: 'denied' }, { status: 401 })
    );
    await expect(
      check({ decisionModel: decisions.service }).forward(main.service, ticket)
    ).rejects.toThrow();
    expect(decisions.fetch).toHaveBeenCalledTimes(1);
    expect(main.chat).not.toHaveBeenCalled();
  });
});
