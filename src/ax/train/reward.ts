export type AxObjective = {
  direction: 'min' | 'max';
  value: number;
  scale: number;
};
export type AxVerdict = {
  checks: Record<string, boolean>;
  reward?: number;
  info?: Record<string, unknown>;
};

export type AxGrade = {
  info?: Record<string, unknown>;
  passed: boolean;
  score: number;
  checks: Record<string, boolean>;
  objectives: Record<string, AxObjective>;
};

/** A setup, transport or grader failure must never teach the model a negative example. */
export class AxEnvironmentError extends Error {
  override name = 'AxEnvironmentError';
}

export function minimize(value: number, scale = 1): AxObjective {
  return { direction: 'min', value, scale };
}
export function maximize(value: number, scale = 1): AxObjective {
  return { direction: 'max', value, scale };
}

/** By default, efficiency only ranks verified attempts. Reward never changes the checks. */
export function axGrade(
  checks: Record<string, boolean>,
  objectives: Record<string, AxObjective> = {},
  reward?: number
): AxGrade {
  if (
    !checks ||
    Array.isArray(checks) ||
    !Object.keys(checks).length ||
    Object.entries(checks).some(
      ([key, value]) => !key.trim() || typeof value !== 'boolean'
    )
  ) {
    throw new AxEnvironmentError(
      'verify must return nonempty named boolean checks'
    );
  }
  if (
    !objectives ||
    typeof objectives !== 'object' ||
    Array.isArray(objectives) ||
    Object.entries(objectives).some(
      ([key, value]) => !key.trim() || !value || typeof value !== 'object'
    )
  ) {
    throw new AxEnvironmentError(
      'objectives must be named minimize/maximize values'
    );
  }
  if (reward !== undefined && !Number.isFinite(reward))
    throw new AxEnvironmentError('reward must be finite');
  const passed = Object.values(checks).every(Boolean);
  const utilities = Object.values(objectives).map(
    ({ direction, value, scale }) => {
      if (
        !Number.isFinite(value) ||
        value < 0 ||
        !Number.isFinite(scale) ||
        scale <= 0 ||
        (direction !== 'min' && direction !== 'max')
      ) {
        throw new AxEnvironmentError(
          'Use a nonnegative objective, a positive scale and min or max'
        );
      }
      const cost = 1 / (1 + value / scale);
      return direction === 'min' ? cost : 1 - cost;
    }
  );
  const quality = utilities.length
    ? utilities.reduce((a, b) => a + b, 0) / utilities.length
    : 1;
  return {
    passed,
    score: reward ?? (passed ? 0.5 + quality / 2 : 0),
    checks: { ...checks },
    objectives: structuredClone(objectives),
  };
}
