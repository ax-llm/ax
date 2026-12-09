import type { AxStageIdentity, AxUsageContext } from '../../ai/types.js';

/**
 * Builds the identity `AxAgent` attaches to a stage's model calls.
 *
 * Both pipeline paths run a stage at `<agent path>/<stage>` (the flow names its
 * nodes after the stages, and the streaming path does the same by hand), so
 * the agent's own path is the stage path without its last segment. A stage run
 * on its own, outside a pipeline, reports `root`.
 */
export function buildAgentStageIdentity(
  stage: string,
  turn: number,
  options:
    | Readonly<{ executionPath?: string; usageContext?: AxUsageContext }>
    | undefined
): AxStageIdentity {
  const path = options?.executionPath;
  const suffix = `/${stage}`;
  const agentId = !path
    ? 'root'
    : path.endsWith(suffix)
      ? path.slice(0, -suffix.length) || 'root'
      : path;
  const runId = options?.usageContext?.runId;
  return {
    agentId,
    stage,
    componentId: `agent.stage.${stage}`,
    turn,
    ...(runId !== undefined ? { runId } : {}),
  };
}

/**
 * Counts a run's summarizer calls. `AxAgent` puts a fresh one in each run's
 * options; the symbol survives the option spreads down to the actor loops and
 * is ignored by JSON and cache keys.
 */
export const axAgentSummarizerTurns = Symbol('ax.agentSummarizerTurns');

export type AxAgentSummarizerTurns = { next: number };

/**
 * Builds the identity of the agent's own helper calls, the trajectory and
 * tombstone summarizers: stage `summarizer`, with the agent id of the stage
 * that asked for the summary and a turn that counts the run's summarizer
 * calls from 0.
 */
export function buildAgentSummarizerIdentity(
  options:
    | Readonly<{
        executionPath?: string;
        usageContext?: AxUsageContext;
        [axAgentSummarizerTurns]?: AxAgentSummarizerTurns;
      }>
    | undefined
): AxStageIdentity {
  const counter = options?.[axAgentSummarizerTurns];
  const turn = counter ? counter.next++ : 0;
  const path = options?.executionPath;
  const stagePath = /\/(?:distiller|executor|responder)$/;
  const agentId = !path ? 'root' : path.replace(stagePath, '') || 'root';
  const runId = options?.usageContext?.runId;
  return {
    agentId,
    stage: 'summarizer',
    componentId: 'agent.stage.summarizer',
    turn,
    ...(runId !== undefined ? { runId } : {}),
  };
}
