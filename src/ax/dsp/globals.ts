import type { Meter, Tracer } from '@opentelemetry/api';

import type {
  AxAIService,
  AxBeforeExecution,
  AxLoggerFunction,
  AxRateLimiterFunction,
  AxUsageObserver,
} from '../ai/types.js';
import type { AxOptimizerLoggerFunction } from './optimizerTypes.js';
import type { AxGenOut } from './types.js';

export type AxFunctionResultFormatter = (result: unknown) => string;

export const axGlobals = {
  /** Default decision service for compatible AxFlow nodes, resolved once per run. */
  decisionModel: undefined as Readonly<AxAIService> | undefined,
  signatureStrict: true, // Controls reservedNames enforcement in signature parsing/validation
  tracer: undefined as Tracer | undefined, // Global OpenTelemetry tracer for all AI operations
  meter: undefined as Meter | undefined, // Global OpenTelemetry meter for metrics collection
  rateLimiter: undefined as AxRateLimiterFunction | undefined, // Global request wrapper for chat and embedding operations
  logger: undefined as AxLoggerFunction | undefined, // Global logger for all AI operations
  optimizerLogger: undefined as AxOptimizerLoggerFunction | undefined, // Global optimizer logger for all optimizer operations
  debug: undefined as boolean | undefined, // Global debug setting for all AI operations
  abortSignal: undefined as AbortSignal | undefined, // Global abort signal for requests
  customLabels: undefined as Record<string, string> | undefined, // Custom labels for OpenTelemetry metrics
  onUsage: undefined as AxUsageObserver | undefined, // Best-effort normalized usage observer
  beforeExecution: undefined as AxBeforeExecution | undefined,
  cachingFunction: undefined as
    | ((
        key: string,
        value?: AxGenOut
      ) => AxGenOut | undefined | Promise<AxGenOut | undefined>)
    | undefined,
  functionResultFormatter: ((result: unknown) => {
    return typeof result === 'string'
      ? result
      : result === undefined || result === null
        ? ''
        : JSON.stringify(result, null, 2);
  }) as AxFunctionResultFormatter, // Global function result formatter
};
