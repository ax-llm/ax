import { AxExecutionDeniedError } from '../../ai/executionGuard.js';
import type { AxAIService } from '../../ai/types.js';
import type {
  AxProgramForwardOptions,
  AxProgramUsage,
} from '../../dsp/types.js';
import { axRerank } from '../../flow/decisions.js';
import { mergeAbortSignals } from '../../util/abort.js';
import { AxAIServiceAbortedError } from '../../util/apicall.js';
import type { AxModuleRankInput } from './relevanceRanker.js';
import type { AxAgentCatalogSkill } from './skillsTypes.js';

import { takeSubquerySlot } from './runtimeExecutionLlmQuery.js';
import type { AxLlmQueryBudgetState } from './types.js';

interface Hints {
  modules: { namespace: string; score: number }[];
  tools?: string[];
  skills: { id: string; name: string; score: number }[];
  memories: { id: string; snippet: string; score: number }[];
}

/** Keep a small lexical shortlist plus room for semantic matches in small
 * catalogs. Only preview text crosses the decision provider boundary. */
export async function rankAgentCapabilities(
  model: Readonly<AxAIService>,
  task: string,
  local: Hints,
  config: {
    modules: readonly AxModuleRankInput[];
    functions: readonly {
      name: string;
      namespace?: string;
      description?: string;
      _alwaysInclude?: boolean;
    }[];
    skills: readonly AxAgentCatalogSkill[];
    memories: readonly { id: string; content: string }[];
    topK: number;
    budget?: AxLlmQueryBudgetState;
    decisionTimeoutMs?: number;
    abortSignal?: AbortSignal;
    options?: Readonly<AxProgramForwardOptions<string>>;
    recordUsage: (usage: readonly AxProgramUsage[]) => void;
  }
): Promise<Hints> {
  if (!task.trim() || config.topK < 1) return local;
  const { options, abortSignal, topK } = config;
  const result: Hints = { modules: [], skills: [], memories: [] };
  type Candidate = { id: string; text: string; add: (score: number) => void };
  const candidates: Candidate[] = [];
  function shortlist<T>(
    items: readonly T[],
    ids: string[],
    key: (it: T) => string
  ) {
    const byId = new Map(items.map((it) => [key(it), it]));
    return [...new Set([...ids, ...byId.keys()])]
      .slice(0, 4)
      .flatMap((id) => byId.get(id) ?? []);
  }
  for (const m of shortlist(
    config.modules,
    local.modules.map((r) => r.namespace),
    (m) => m.namespace
  )) {
    candidates.push({
      id: `module/${m.namespace}`,
      text: [
        'Tool module',
        m.namespace,
        m.title,
        m.selectionCriteria,
        m.description,
        m.functionNames?.join(' '),
      ]
        .filter(Boolean)
        .join(' ')
        .slice(0, 512),
      add: (score) => {
        if (result.modules.length < topK)
          result.modules.push({ namespace: m.namespace, score });
      },
    });
  }
  for (const skill of shortlist(
    config.skills,
    local.skills.map((r) => r.id),
    (s) => s.id
  )) {
    candidates.push({
      id: `skill/${skill.id}`,
      text: ['Skill', skill.name, skill.description]
        .filter(Boolean)
        .join(' ')
        .slice(0, 384),
      add: (score) => {
        if (result.skills.length < topK)
          result.skills.push({ id: skill.id, name: skill.name, score });
      },
    });
  }
  for (const memory of shortlist(
    config.memories,
    local.memories.map((r) => r.id),
    (m) => m.id
  )) {
    const snippet = memory.content.replace(/\s+/g, ' ').trim().slice(0, 160);
    candidates.push({
      id: `memory/${memory.id}`,
      text: `Memory ${snippet}`,
      add: (score) => {
        if (result.memories.length < topK)
          result.memories.push({ id: memory.id, snippet, score });
      },
    });
  }
  if (!candidates.length || (config.budget && takeSubquerySlot(config.budget)))
    return local;
  const deadline = AbortSignal.timeout(config.decisionTimeoutMs ?? 2000);
  try {
    const shared = {
      usageContext: options?.usageContext,
      abortSignal: mergeAbortSignals(abortSignal, deadline),
      traceContext: options?.traceContext,
      rateLimiter: options?.rateLimiter,
      tracer: options?.tracer,
      meter: options?.meter,
      executionPath: `${options?.executionPath ?? 'root/executor'}/relevance`,
      onRun: (r: import('../../flow/types.js').AxFlowRunReport) =>
        config.recordUsage(r.usage),
    };
    const query = task.slice(0, 2048);
    const ranked = await axRerank(model, query, candidates, shared);
    for (const { item, probability } of ranked) item.add(probability);
    // Narrow to the winning namespaces before comparing individual tools.
    // Discovery and permission checks still run through the usual harness.
    const tools = result.modules
      .flatMap(({ namespace }) =>
        config.functions
          .filter(
            (fn) =>
              !fn._alwaysInclude && (fn.namespace ?? 'utils') === namespace
          )
          .map((fn) => ({
            id: `${namespace}.${fn.name}`,
            text: [namespace, fn.name, fn.description].join(' ').slice(0, 512),
          }))
      )
      .slice(0, 12);
    if (
      tools.length > 1 &&
      (!config.budget || !takeSubquerySlot(config.budget))
    ) {
      const choices = await axRerank(model, query, tools, {
        ...shared,
        topK,
        executionPath: `${shared.executionPath}/tools`,
      });
      result.tools = choices.map(({ item }) => item.id);
    }
    return result;
  } catch (error) {
    // Advisory only. Cancellation and explicit execution denials are binding.
    abortSignal?.throwIfAborted();
    if (
      error instanceof AxExecutionDeniedError ||
      (error instanceof AxAIServiceAbortedError && !deadline.aborted)
    )
      throw error;
    return local;
  }
}
