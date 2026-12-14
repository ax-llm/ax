import type {
  AxChatLogEntry,
  AxProgramTrace,
  AxProgramUsage,
} from '../dsp/types.js';
import { mergeProgramUsage } from '../dsp/util.js';
import type { AxFlowProgress, AxFlowRunReport } from './types.js';

/** Private to a single forward, including all of its branch and loop iterations. */
export class FlowRun {
  readonly started = Date.now();
  readonly usage = new Map<string, AxProgramUsage[]>();
  readonly traces = new Map<string, AxProgramTrace<any, any>[]>();
  readonly chat: AxChatLogEntry[] = [];
  readonly events: AxFlowProgress[] = [];
  constructor(
    readonly runId: string,
    private readonly notify?: (event: AxFlowProgress) => void
  ) {}
  emit(event: AxFlowProgress) {
    this.events.push(event);
    this.notify?.(event);
  }
  recordUsage(name: string, usage: AxProgramUsage[]) {
    this.usage.set(name, [...(this.usage.get(name) ?? []), ...usage]);
  }
  recordTraces(name: string, traces: AxProgramTrace<any, any>[]) {
    this.traces.set(name, [...(this.traces.get(name) ?? []), ...traces]);
  }
  recordChatLog(_name: string, entries: AxChatLogEntry[]) {
    this.chat.push(...entries);
  }
  report(status: AxFlowRunReport['status']): AxFlowRunReport {
    return {
      runId: this.runId,
      durationMs: Date.now() - this.started,
      status,
      events: [...this.events],
      usage: mergeProgramUsage([...this.usage.values()].flat()),
    };
  }
}
