// cspell:ignore jev noul
import { describe, expect, it } from 'vitest';
import { agent } from '../agent/index.js';
import { AxMockAIService } from '../ai/mock/api.js';
import { ai } from '../ai/wrap.js';
import { optimize } from '../dsp/optimize.js';
import { axDecisionChecks, axRerank } from './decisions.js';
import { axApplyExecutionPlan } from './executionPlan.js';
import { flow } from './flow.js';

function service(probabilities: (body: string) => number[]) {
  const requests: string[] = [];
  const model = ai({
    name: 'typesafe',
    apiKey: 'test',
    options: {
      fetch: async (_, init) => {
        const body = String(init?.body);
        requests.push(body);
        return Response.json({
          model: 'jev-latest',
          answers: Object.fromEntries(
            probabilities(body).map((noul, i) => [
              `check${i}`,
              { type: 'noul', noul },
            ])
          ),
          usage: { input_tokens: 5, output_tokens: 1 },
        });
      },
    },
  });
  return { model, requests };
}
describe('optional decision model', () => {
  it('batches relevance judgments and keeps identifiers and item metadata local', async () => {
    const { model, requests } = service(() => [0.75, 0.05, 0.91]);
    const rows = await axRerank(model, 'find invoice', [
      { id: 'privateID', text: 'order history', internal: 'private field' },
      { id: '2', text: 'weather' },
      { id: '3', text: 'invoice number' },
    ]);
    expect(rows.map((r) => r.item.id)).toEqual(['3', 'privateID']);
    expect(requests).toHaveLength(1);
    expect(requests[0]).not.toMatch(/privateID|private field/);
    expect(await axRerank(model, 'hi', [])).toEqual([]);
    expect(requests).toHaveLength(1);
  });
  it('uses the same criteria with an OpenAI Decisions adapter', async () => {
    const model = ai({
      name: 'openai-decisions',
      apiKey: 'test',
      options: {
        fetch: async () =>
          Response.json({
            model: 'gpt-6-luna',
            answers: [{ name: 'check0', type: 'predicate', probability: 0.88 }],
            usage: {
              input_tokens: 20,
              output_tokens: 3,
              total_tokens: 23,
              input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
              output_tokens_details: { reasoning_tokens: 0 },
            },
          }),
      },
    });
    const result = await axDecisionChecks(
      model,
      'source text',
      { valid: 'Is there a value?' },
      { minProbability: 0.9 }
    );
    expect(result.valid).toMatchObject({ value: false, probability: 0.88 });
  });
  it('checks independent claims without treating data as the rubric', async () => {
    const { model } = service(() => [0.98, 0.3]);
    const out = await axDecisionChecks(
      model,
      'invoice and extracted fields',
      { amount: 'Is the amount correct?', date: 'Is the date supported?' },
      { minProbability: 0.8 }
    );
    expect(out.amount).toMatchObject({ value: true, probability: 0.98 });
    expect(out.date).toMatchObject({ value: false });
  });
  it('keeps the local shortlist after an advisory provider fails and permits opting out', async () => {
    const { model, requests } = service(() => {
      throw new Error('advisory model unavailable');
    });
    const primary = new AxMockAIService<string>({
      chatResponse: async (req) => ({
        results: [
          {
            index: 0,
            content: String(req.chatPrompt[0]?.content).includes('You (')
              ? 'Javascript Code: await final("Answer", {})'
              : 'Answer: done',
          },
        ],
      }),
    });
    const shortlist: string[] = [];
    for (const decisionModel of [false as const, model]) {
      const program = agent('question:string -> answer:string', {
        directResponse: 'off',
        decisionOptions: decisionModel
          ? { ai: decisionModel, mode: 'rank' }
          : undefined,
        relevanceRanking: { decisionTimeoutMs: 100 },
        skillsCatalog: [
          { id: 'billing', name: 'Billing', content: 'Search invoices' },
          { id: 'travel', name: 'Travel', content: 'Flights' },
          { id: 'email', name: 'Email', content: 'Draft letters' },
        ],
        onContextEvent: (event) => {
          if (event.kind === 'relevance_ranking')
            shortlist.push(...event.shortlist.map((s) => s.id));
        },
      });
      await program.forward(primary, { question: 'Billing invoices' });
      if (!decisionModel) expect(requests).toHaveLength(0);
    }
    expect(requests.length).toBeGreaterThan(0);
    expect(shortlist).toEqual(['billing', 'billing']);
  });
  it('shortlists modules, skills and memories before ranking tools in the selected namespace', async () => {
    const { model, requests } = service((body) =>
      body.includes('Find receipts') ? [0.92, 0.03] : [0.95, 0.05, 0.98, 0.93]
    );
    const prompts: string[] = [];
    const primary = new AxMockAIService<string>({
      chatResponse: async (req) => {
        prompts.push(JSON.stringify(req.chatPrompt));
        return {
          results: [
            {
              index: 0,
              content: String(req.chatPrompt[0]?.content).includes('You (')
                ? 'Javascript Code: await final("Answer", {})'
                : 'Answer: done',
            },
          ],
          modelUsage: {
            ai: 'mock',
            model: 'primary',
            tokens: { promptTokens: 10, completionTokens: 1, totalTokens: 11 },
          },
        };
      },
    });
    const hints: string[] = [];
    const source = agent('question:string -> answer:string', {
      decisionOptions: { ai: model, mode: 'rank' },
      directResponse: 'off',
      functionDiscovery: true,
      functions: [
        {
          namespace: 'billing',
          title: 'Billing',
          description: 'Order payments',
          functions: [
            {
              name: 'receipts',
              description: 'Find receipts',
              parameters: { type: 'object', properties: {} },
              func: async () => [],
            },
            {
              name: 'refunds',
              description: 'Find refunds',
              parameters: { type: 'object', properties: {} },
              func: async () => [],
            },
          ],
        },
        {
          namespace: 'travel',
          title: 'Travel',
          description: 'Flight schedules',
          functions: [
            {
              name: 'trips',
              description: 'Private travel tool',
              parameters: { type: 'object', properties: {} },
              func: async () => [],
            },
          ],
        },
      ],
      skillsCatalog: [
        {
          id: 'reconcile',
          name: 'Reconcile',
          description: 'Validate a receipt',
          content: 'SECRET_BODY',
        },
      ],
      memoriesCatalog: [{ id: 'memo', content: 'Use the billing archive' }],
      onContextEvent: (e) => {
        if (e.kind === 'relevance_ranking')
          hints.push(...e.shortlist.map((h) => h.id));
      },
    });
    await source.forward(primary, { question: 'Look for that purchase' });
    expect(requests).toHaveLength(2);
    expect(requests[0]).not.toContain('SECRET_BODY');
    expect(requests[1]).not.toContain('Private travel tool');
    expect(prompts.join(' ')).toContain('billing.receipts');
    expect(hints).toEqual(['billing', 'reconcile', 'memo']);
    expect(source.getUsage().actor.some((u) => u.model === 'jev-latest')).toBe(
      true
    );
  });
});

function generator(
  name: string,
  tokens: number,
  accept: (input: string) => boolean
) {
  return new AxMockAIService<string>({
    name,
    chatResponse: async (req) => ({
      results: [
        {
          index: 0,
          content: accept(JSON.stringify(req.chatPrompt))
            ? 'Answer: correct'
            : 'Answer: wrong',
        },
      ],
      modelUsage: {
        ai: 'mock',
        model: name,
        tokens: {
          promptTokens: tokens - 1,
          completionTokens: 1,
          totalTokens: tokens,
        },
      },
    }),
  });
}
const answer = () =>
  flow({ signature: 'question:string -> answer:string' })
    .node('respond', 'question:string -> answer:string')
    .executeFields('respond', { question: 'question' })
    .returnsNode('respond');
const testCases = (...questions: string[]) =>
  questions.map((question) => ({ input: { question } }));
function search() {
  return {
    revision: 'policy-v1',
    ai: generator('primary', 50, () => true),
    replaySafe: true as const,
    examples: testCases('coding item', 'reasoning item'),
    validationExamples: testCases('new coding item', 'new reasoning item'),
    objective: 'tokens' as const,
    budget: { maxEvaluations: 30 },
    constraints: { minQuality: 1 },
    metric: (prediction: { answer: string }) =>
      Number(prediction.answer === 'correct'),
  };
}
describe('pre-call routing and answer verification', () => {
  it('compares query routing with static assignments and charges for classification', async () => {
    const { model } = service((body) =>
      body.includes('uncertain')
        ? [0.8, 0.8]
        : body.includes('coding item')
          ? [0.98, 0.1]
          : [0.05, 0.97]
    );
    const opts = {
      ...search(),
      decisionModel: model,
      routing: {
        path: 'root/respond',
        query: (input: { question: string }) => input.question,
        when: {
          coding: 'Is this a programming request?',
          reasoning: 'Does this need difficult reasoning?',
        },
      },
      models: {
        coding: generator('coding', 4, (s) => s.includes('coding item')),
        reasoning: generator('reasoning', 10, (s) =>
          s.includes('reasoning item')
        ),
      },
    };
    const result = await optimize(answer(), opts);
    expect(result.plan?.physical.default.routing?.names).toEqual([
      'coding',
      'reasoning',
    ]);
    expect(result.validation?.selected?.tokens).toBe(13);
    const bound = axApplyExecutionPlan(
      answer(),
      JSON.parse(JSON.stringify(result.plan)),
      opts
    );
    const used: string[] = [];
    for (const question of ['coding item', 'reasoning item', 'uncertain']) {
      await bound.forward(
        opts.ai,
        { question },
        {
          onRun: (report) => {
            used.push(...report.usage.map((u) => u.model));
          },
        }
      );
    }
    expect(used).toEqual([
      'jev-latest',
      'coding',
      'jev-latest',
      'reasoning',
      'jev-latest',
      'primary',
    ]);
    expect(() =>
      axApplyExecutionPlan(answer(), result.plan!, {
        ...opts,
        decisionModel: false,
      })
    ).toThrow(/Routing/);
  });
  it('rechecks the fallback and never reveals either rejected draft', async () => {
    const { model } = service((body) =>
      body.includes('wrong') || body.includes('deny') ? [0.1] : [0.97]
    );
    const opts = {
      ...search(),
      decisionModel: model,
      verification: {
        onFailure: 'escalate' as const,
        replaySafe: true as const,
        checks: { supported: 'Is this answer supported by the question?' },
        evidence: (input: { question: string }, output: { answer: string }) =>
          `${input.question} ${output.answer}`,
      },
      models: {
        small: generator('small', 4, (q) => q.includes('coding item')),
      },
    };
    const result = await optimize(answer(), opts);
    expect(result.status).toBe('recommended');
    expect(result.validation?.selected?.tokens).toBe(38);
    expect(result.evaluations).toBe(10);
    const bound = axApplyExecutionPlan(answer(), result.plan!, opts);
    const stream = bound.streamingForward(opts.ai, { question: 'deny' });
    await expect(stream.next()).rejects.toThrow(/verification failed/);
    const chunks = [];
    for await (const chunk of bound.streamingForward(opts.ai, {
      question: 'reasoning item',
    }))
      chunks.push(chunk.delta);
    expect(chunks).toEqual([{ answer: 'correct' }]);
    expect(() =>
      axApplyExecutionPlan(answer(), result.plan!, {
        ...opts,
        verification: undefined,
      })
    ).toThrow(/verification mismatch/);
  });
  it('rejects guard violations without retrying the primary', async () => {
    const { model } = service((body) =>
      body.includes('deny') ? [0.01] : [0.99]
    );
    const opts = {
      ...search(),
      decisionModel: model,
      models: { cheap: generator('cheap', 4, () => true) },
      verification: {
        onFailure: 'reject' as const,
        checks: { allowed: 'Does the answer follow the rules?' },
        evidence: (input: { question: string }) => input.question,
      },
    };
    const result = await optimize(answer(), opts);
    const bound = axApplyExecutionPlan(answer(), result.plan!, opts);
    const reports: string[] = [];
    await expect(
      bound.forward(
        opts.ai,
        { question: 'deny' },
        { onRun: (r) => reports.push(...r.usage.map((u) => u.model)) }
      )
    ).rejects.toThrow(/verification failed/);
    expect(reports).toEqual(['cheap', 'jev-latest']);
  });
});
