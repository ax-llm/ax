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
