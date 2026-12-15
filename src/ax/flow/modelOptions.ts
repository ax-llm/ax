import type { AxProgramForwardOptions } from '../dsp/types.js';

// A node running on another service keeps run controls and telemetry, but
// must select its own model and generation settings. Local overrides win.
export function withoutPrimaryModelOptions<
  T extends AxProgramForwardOptions<any>,
>(options: T, local?: Readonly<AxProgramForwardOptions<any>>): T {
  const scoped = { ...options };
  for (const key of [
    'model',
    'modelConfig',
    'thinkingTokenBudget',
    'showThoughts',
    'serviceTier',
    'useExpensiveModel',
  ] as const) {
    if (local?.[key] === undefined) delete scoped[key];
  }
  return scoped;
}
