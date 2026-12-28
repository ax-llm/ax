import type { AxModelUsage, AxUsageContext } from '../ai/types.js';
import { randomUUID } from './crypto.js';

// The run ID already travels through AxAgent, AxFlow, AxGen and their tools.
// Keep only counters while a measured policy is active, never request data.
const active = new Map<string, RunDiagnostics>();
export function diagnosticsFor(context?: Readonly<AxUsageContext>) {
  return context?.runId ? active.get(context.runId) : undefined;
}

export class RunDiagnostics {
  readonly runId = randomUUID();
  private readonly started = performance.now();
  private readonly models = new Set<string>();
  private calls = 0;
  private tokens = 0;
  private missingUsage = false;
  httpRetries = 0;
  toolCalls = 0;
  toolFailures = 0;
  toolRejections = 0;
  toolCompletions = 0;

  constructor() {
    active.set(this.runId, this);
  }

  record(usage?: Readonly<AxModelUsage>) {
    this.calls++;
    if (usage) this.models.add(usage.model);
    const tokens = usage?.tokens?.totalTokens;
    if (tokens == null || !Number.isFinite(tokens) || tokens < 0)
      this.missingUsage = true;
    else this.tokens += tokens;
  }

  close() {
    active.delete(this.runId);
    return {
      durationMs: Math.round(performance.now() - this.started),
      models: [...this.models],
      modelCalls: this.calls || null,
      tokens: this.calls && !this.missingUsage ? this.tokens : null,
      httpRetries: this.httpRetries,
      toolCalls: this.toolCalls,
      toolFailures: this.toolFailures,
      toolRejections: this.toolRejections,
      toolInterrupted:
        this.toolCalls - this.toolFailures - this.toolCompletions,
    };
  }
}
