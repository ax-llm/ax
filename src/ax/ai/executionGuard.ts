import { axGlobals } from '../dsp/globals.js';
import type { AxBeforeExecutionEvent } from './types.js';
import { axFreezeUsageContext } from './usage.js';

export class AxExecutionDeniedError extends Error {
  constructor(operation: AxBeforeExecutionEvent['operation'], cause?: unknown) {
    super(`Ax execution denied for ${operation}`, { cause });
    this.name = 'AxExecutionDeniedError';
  }
}

export async function axCheckExecution(
  event: Omit<AxBeforeExecutionEvent, 'context'> & {
    context?: AxBeforeExecutionEvent['context'];
  }
): Promise<void> {
  const guard = axGlobals.beforeExecution;
  if (!guard) return;

  let allowed: Awaited<ReturnType<typeof guard>>;
  try {
    allowed = await guard(
      Object.freeze({
        ...event,
        context: axFreezeUsageContext(event.context ?? {}),
      })
    );
  } catch (error) {
    throw new AxExecutionDeniedError(event.operation, error);
  }
  if (allowed === false) throw new AxExecutionDeniedError(event.operation);
}
