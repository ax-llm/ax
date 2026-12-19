import type {
  AxAgentState,
  AxAgentStateActionLogEntry,
  AxAgentStateRuntimeEntry,
} from './AxAgent.js';
import type {
  ActionLogEntry,
  RuntimeStateVariableProvenance,
} from './contextManager.js';

function cloneStructured<T>(value: T): T {
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
}

export function cloneAgentState(state: Readonly<AxAgentState>): AxAgentState {
  return cloneStructured(state);
}

// Only stable facts cross both ways. Rebuild summaries and dependencies on
// restore, since older versions inferred tool calls and writes from source.
function copyAction(
  entry: AxAgentStateActionLogEntry
): AxAgentStateActionLogEntry {
  return {
    turn: entry.turn,
    code: entry.code,
    output: entry.output,
    tags: [...entry.tags],
    ...(entry.stepKind === 'finalize' &&
    !entry.tags.includes('error') &&
    !entry.tags.includes('paused')
      ? { stepKind: entry.stepKind }
      : {}),
    ...(entry.rank !== undefined ? { rank: entry.rank } : {}),
    ...(entry.tombstone ? { tombstone: entry.tombstone } : {}),
  };
}

export function serializeAgentStateActionLogEntries(
  entries: readonly ActionLogEntry[]
): AxAgentStateActionLogEntry[] {
  return entries.map((entry) => {
    const saved = copyAction(entry);
    if (entry.summary) saved.summary = entry.summary;
    if (entry.stateDelta) saved.stateDelta = entry.stateDelta;
    if (entry.producedVars) saved.producedVars = [...entry.producedVars];
    if (entry.referencedVars) saved.referencedVars = [...entry.referencedVars];
    if (entry.stepKind) saved.stepKind = entry.stepKind;
    if (entry.replayMode) saved.replayMode = entry.replayMode;
    if (entry._functionCalls?.length) {
      saved.recordedCallNames = [
        ...new Set(entry._functionCalls.map((call) => call.qualifiedName)),
      ];
    }
    return saved;
  });
}

export function deserializeAgentStateActionLogEntries(
  entries: readonly AxAgentStateActionLogEntry[] | undefined
): ActionLogEntry[] {
  return (entries ?? []).map((entry) => ({
    ...copyAction(entry),
    // A name alone cannot confirm a successful retry. Older snapshots have
    // no recorded names, so never reconstruct them from submitted branches.
    _functionCalls: (entry.recordedCallNames ?? []).map((qualifiedName) => ({
      qualifiedName,
    })),
  }));
}

export function runtimeStateProvenanceToRecord(
  provenance: ReadonlyMap<string, RuntimeStateVariableProvenance>
): Record<string, RuntimeStateVariableProvenance> {
  return Object.fromEntries(
    [...provenance.entries()].map(([name, meta]) => [
      name,
      {
        ...meta,
      },
    ])
  );
}

export function buildRuntimeRestoreNotice(
  entries: readonly AxAgentStateRuntimeEntry[],
  options?: Readonly<{
    includeLiveRuntimeState?: boolean;
  }>
): string {
  const snapshotOnlyCount = entries.filter(
    (entry) => entry.restorable === false
  ).length;
  const lines = [
    'Runtime Restore:',
    '- Runtime state was restored from a previous call.',
    '- Continue from restored values unless recomputation is actually needed.',
  ];
  if (options?.includeLiveRuntimeState !== false) {
    lines.splice(
      2,
      0,
      '- The liveRuntimeState field reflects the restored bindings.'
    );
  }
  if (snapshotOnlyCount > 0) {
    lines.push(
      `- ${snapshotOnlyCount} prior value${snapshotOnlyCount === 1 ? ' was' : 's were'} snapshot-only and could not be restored.`
    );
  }
  return lines.join('\n');
}
