import { logFunctionError, logFunctionResults } from '../ai/debug.js';
// Note: We intentionally avoid importing OpenTelemetry types directly here to
// keep this module portable across environments that may not resolve OTel types.
import type {
  AxAIService,
  AxChatRequest,
  AxChatResponseResult,
  AxFunction,
  AxFunctionResult,
  AxFunctionResultContent,
  AxLoggerFunction,
} from '../ai/types.js';
import { functionResultPartText } from '../ai/util.js';
import type { AxMemory } from '../mem/memory.js';
import { diagnosticsFor } from '../util/runDiagnostics.js';
import { axStartActiveSpanFailOpen } from '../util/telemetry.js';
import { ValidationError } from './errors.js';
import { axGlobals } from './globals.js';
import { validateJSONSchema } from './jsonSchema.js';
import type { AxStepContextImpl } from './stepContext.js';
import { AxFunctionError, axValidateToolArguments } from './toolArguments.js';
import type { AxFunctionCallTrace, AxProgramForwardOptions } from './types.js';

export class AxStopFunctionCallException extends Error {
  public readonly calls: ReadonlyArray<{
    func: Readonly<AxFunction>;
    args: unknown;
    result: unknown;
  }>;

  constructor(
    calls: ReadonlyArray<{
      func: Readonly<AxFunction>;
      args: unknown;
      result: unknown;
    }>
  ) {
    super(
      `Stop function executed: ${calls.map((c) => c.func.name).join(', ')}`
    );
    this.name = 'AxStopFunctionCallException';
    this.calls = calls;
  }
}

export { AxFunctionError };

type FunctionFieldErrors = ConstructorParameters<typeof AxFunctionError>[0];

export class FunctionError extends Error {
  constructor(
    private readonly fields: FunctionFieldErrors,
    private readonly func: Readonly<AxFunction>,
    private readonly funcId?: string
  ) {
    super();
  }

  getFunctionId = () => this.funcId;

  private getFieldDescription(fieldName: string): string {
    if (!this.func.parameters?.properties?.[fieldName]) {
      return '';
    }

    const fieldSchema = this.func.parameters.properties[fieldName];
    let description = fieldSchema.description;

    if (fieldSchema.enum?.length) {
      description += ` Allowed values are: ${fieldSchema.enum.join(', ')}`;
    }

    return description;
  }

  public getFixingInstructions = () => {
    const bulletPoints = this.fields.map((fieldError) => {
      const schemaDescription =
        this.getFieldDescription(fieldError.field) || '';
      return `- \`${fieldError.field}\` - ${fieldError.message} (${schemaDescription}).`;
    });

    return `Errors In Function Arguments: Fix the following invalid arguments to '${this.func.name}'\n${bulletPoints.join('\n')}`;
  };

  override toString(): string {
    return [
      `${this.name}: Function execution error in '${this.func.name}'`,
      ...this.fields.map((field) => {
        const description = this.getFieldDescription(field.field);
        return `  - ${field.field}: ${field.message}${description ? ` (${description})` : ''}`;
      }),
      this.funcId ? `  Function ID: ${this.funcId}` : '',
    ].join('\n');
  }

  [Symbol.for('nodejs.util.inspect.custom')](
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _depth: number,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _options: Record<string, unknown>
  ) {
    return this.toString();
  }
}

/**
 * A call to a tool name that is not registered. A tool name is model output,
 * and providers do not hold it to the declared tools, so the call is answered
 * with an error result like a failed tool, and the rest of its batch still runs.
 */
export class UnknownFunctionError extends ValidationError {
  constructor(name: string, available: readonly string[]) {
    super(
      `Function not found: ${name}. Available functions: ${available.join(', ') || '(none)'}. Call one of these exact function names.`
    );
    this.name = 'UnknownFunctionError';
  }
}

/** The error result a failed call is answered with, or undefined when the failure ends the run. */
const toolErrorResult = (e: unknown) =>
  e instanceof FunctionError
    ? e.getFixingInstructions()
    : e instanceof UnknownFunctionError
      ? e.message
      : undefined;

export type AxChatResponseFunctionCall = {
  id: string;
  name: string;
  args: string;
};

function parseFunctionResultContent(value: unknown):
  | {
      content: AxFunctionResultContent;
      formatted: string;
    }
  | undefined {
  if (!Array.isArray(value) || value.length === 0) return;

  const optionalString = (field: unknown): field is string | undefined =>
    field === undefined || typeof field === 'string';

  for (const part of value as readonly unknown[]) {
    if (!part || typeof part !== 'object') return;
    const fields = part as Record<string, unknown>;
    switch (fields.type) {
      case 'text':
        if (typeof fields.text !== 'string') return;
        break;
      case 'image':
        if (
          typeof fields.image !== 'string' ||
          typeof fields.mimeType !== 'string' ||
          !optionalString(fields.altText)
        )
          return;
        break;
      case 'audio':
        if (
          typeof fields.data !== 'string' ||
          !optionalString(fields.mimeType) ||
          !optionalString(fields.transcription)
        )
          return;
        break;
      case 'file':
        if (
          typeof fields.data !== 'string' ||
          typeof fields.mimeType !== 'string' ||
          !optionalString(fields.filename) ||
          !optionalString(fields.extractedText)
        )
          return;
        break;
      case 'url':
        if (
          typeof fields.url !== 'string' ||
          !optionalString(fields.title) ||
          !optionalString(fields.description) ||
          !optionalString(fields.cachedContent)
        )
          return;
        break;
      default:
        return;
    }
  }

  const content = value as AxFunctionResultContent;
  return {
    content,
    formatted: content.map(functionResultPartText).join('\n'),
  };
}

// The synthetic output tool has no host effect. AxGen validates its result
// against the signature, using the output retry budget and field diagnostics.
// Compare the handler itself so a user tool name cannot bypass validation.
export const structuredOutputHandler = async () => 'done';

export class AxFunctionProcessor {
  private funcList: Readonly<AxFunction[]> = [];

  constructor(funcList: Readonly<AxFunction[]>) {
    this.funcList = funcList;
  }

  private executeFunction = async <MODEL>(
    fnSpec: Readonly<AxFunction>,
    func: Readonly<AxChatResponseFunctionCall>,
    options?: Readonly<
      AxProgramForwardOptions<MODEL> & {
        traceId?: string;
        stopFunctionNames?: readonly string[];
        step?: AxStepContextImpl;
      }
    >
  ) => {
    let args: unknown;
    try {
      if (typeof func.args === 'string' && func.args.length > 0) {
        try {
          args = JSON.parse(func.args);
        } catch {
          throw new AxFunctionError([
            { field: 'arguments', message: 'Expected valid JSON' },
          ]);
        }
      } else {
        args = func.args;
      }

      // Some providers represent a call without arguments as an empty string.
      // Keep that form distinct from an explicit JSON null.
      if (fnSpec.parameters && fnSpec.func !== structuredOutputHandler) {
        if (func.args === '' || args === undefined) args = {};
        axValidateToolArguments(fnSpec.parameters, args);
      }
    } catch (error) {
      const metrics = diagnosticsFor(options?.usageContext);
      if (metrics && fnSpec.func !== structuredOutputHandler)
        metrics.toolRejections++;
      throw error;
    }

    const opt = options
      ? {
          sessionId: options.sessionId,
          traceId: options.traceId,
          ai: options.ai,
          step: options.step,
          ...(options.control
            ? {
                control: options.control,
                executionPath: `${options.executionPath ?? 'root'}/${fnSpec.name}`,
              }
            : {}),
          abortSignal: options.abortSignal,
          usageContext: options.usageContext,
          eventContext: options.eventContext,
          _mcpExecutionContext: options._mcpExecutionContext,
        }
      : undefined;

    const metrics =
      fnSpec.func === structuredOutputHandler
        ? undefined
        : diagnosticsFor(options?.usageContext);
    let res: unknown;
    if (metrics) metrics.toolCalls++;
    try {
      if (!fnSpec.parameters) {
        res =
          fnSpec.func.length === 1
            ? await fnSpec.func(opt)
            : await fnSpec.func();
      } else {
        res =
          fnSpec.func.length === 2
            ? await fnSpec.func(args, opt)
            : await fnSpec.func(args);
      }
      if (metrics) metrics.toolCompletions++;
    } catch (error) {
      if (metrics && !options?.abortSignal?.aborted) metrics.toolFailures++;
      throw error;
    }

    const typedResult = fnSpec.protocol
      ? undefined
      : parseFunctionResultContent(res);
    if (typedResult) {
      return { ...typedResult, rawResult: res, parsedArgs: args };
    }

    const formatter =
      options?.functionResultFormatter ?? axGlobals.functionResultFormatter;
    const formatted = formatter(res);
    return {
      formatted: String(formatted),
      rawResult: res,
      parsedArgs: args,
    } as const;
  };

  public executeWithDetails = async <MODEL>(
    func: Readonly<AxChatResponseFunctionCall>,
    options?: Readonly<
      AxProgramForwardOptions<MODEL> & {
        traceId?: string;
        stopFunctionNames?: readonly string[];
        step?: AxStepContextImpl;
      }
    >
  ): Promise<{
    formatted: string;
    content?: AxFunctionResultContent;
    rawResult: unknown;
    parsedArgs: unknown;
  }> => {
    const normalize = (s: string) =>
      s.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    const target = normalize(func.name);

    let fnSpec = this.funcList.find((v) => v.name === func.name);
    if (!fnSpec) {
      fnSpec = this.funcList.find((v) => normalize(v.name) === target);
    }
    if (!fnSpec) {
      const metrics = diagnosticsFor(options?.usageContext);
      if (metrics) metrics.toolRejections++;
      throw new UnknownFunctionError(
        func.name,
        this.funcList.map((v) => v.name)
      );
    }
    if (!fnSpec.func) {
      const metrics = diagnosticsFor(options?.usageContext);
      if (metrics) metrics.toolRejections++;
      throw new Error(`No handler for function: ${func.name}`);
    }

    try {
      return await this.executeFunction<MODEL>(fnSpec, func, options);
    } catch (e) {
      if (e instanceof AxFunctionError) {
        throw new FunctionError(e.getFields(), fnSpec, func.id);
      }
      throw e;
    }
  };

  public execute = async <MODEL>(
    func: Readonly<AxChatResponseFunctionCall>,
    options?: Readonly<
      AxProgramForwardOptions<MODEL> & {
        traceId?: string;
        stopFunctionNames?: readonly string[];
        step?: AxStepContextImpl;
      }
    >
  ): Promise<string> => {
    const result = await this.executeWithDetails<MODEL>(func, options);
    return result.formatted;
  };
}

export type AxInputFunctionType = (
  | AxFunction
  | {
      toFunction: () => AxFunction | AxFunction[];
    }
)[];

export const parseFunctions = (
  newFuncs: Readonly<AxInputFunctionType>,
  existingFuncs?: readonly AxFunction[]
): AxFunction[] => {
  if (newFuncs.length === 0) {
    return [...(existingFuncs ?? [])];
  }

  // biome-ignore lint/complexity/useFlatMap: cannot use flatMap here
  const functions = newFuncs
    .map((f) => {
      if ('toFunction' in f) {
        return f.toFunction();
      }
      return f;
    })
    .flat();

  for (const fn of functions.filter((v) => v.parameters)) {
    if (fn.parameters) {
      try {
        validateJSONSchema(fn.parameters);
      } catch (e) {
        if (e instanceof Error) {
          throw new Error(
            `Function '${fn.name}' parameters schema is invalid.\n` +
              `${e.message}\n` +
              'Tip: Arrays must include an "items" schema (e.g., { items: { type: "string" } } or items: { type: "object", properties: { ... } }).',
            { cause: e }
          );
        }
        throw e;
      }
    }
  }

  return [...(existingFuncs ?? []), ...functions];
};

type ProcessFunctionsArgs = {
  ai: Readonly<AxAIService>;
  functionList: Readonly<AxFunction[]>;
  functionCalls: readonly AxChatResponseFunctionCall[];
  mem: Readonly<Pick<AxMemory, 'addFunctionResults'>>;
  sessionId?: string;
  traceId?: string;
  traceContext?: any;
  tracer?: any;
  span?: any;
  excludeContentFromTrace?: boolean;
  index: number;
  functionResultFormatter?: (result: unknown) => string;
  logger: AxLoggerFunction;
  debug: boolean;
  stopFunctionNames?: readonly string[];
  step?: AxStepContextImpl;
  abortSignal?: AbortSignal;
  onFunctionCall?: (
    call: Readonly<AxFunctionCallTrace>
  ) => void | Promise<void>;
  mcpExecutionContext?: import('../mcp/execution.js').AxMCPExecutionContext;
  eventContext?: import('../event/types.js').AxEventContext;
  control?: import('./runControl.js').AxRunControl;
  executionPath?: string;
};

export const processFunctions = async ({
  ai,
  functionList,
  functionCalls,
  mem,
  sessionId,
  traceId,
  traceContext,
  tracer,
  span,
  index,
  functionResultFormatter,
  logger,
  debug,
  stopFunctionNames,
  step,
  abortSignal,
  onFunctionCall,
  mcpExecutionContext,
  eventContext,
  control,
  executionPath,
}: Readonly<ProcessFunctionsArgs>) => {
  const funcProc = new AxFunctionProcessor(functionList);
  const functionsExecuted = new Set<string>();
  const stopMatches: Array<{
    func: Readonly<AxFunction>;
    args: unknown;
    result: unknown;
  }> = [];

  const parseTraceArgs = (func: Readonly<AxChatResponseFunctionCall>) => {
    if (typeof func.args !== 'string') return func.args;
    try {
      return func.args.length > 0 ? JSON.parse(func.args) : {};
    } catch {
      return func.args;
    }
  };

  const emitFunctionTrace = async (
    startedAt: number,
    func: Readonly<AxChatResponseFunctionCall>,
    call: Omit<AxFunctionCallTrace, 'fn' | 'ms'>
  ): Promise<void> => {
    if (!onFunctionCall) return;
    const spec = findFunctionSpec(func.name);
    try {
      await onFunctionCall({
        fn: func.name,
        componentId: spec?.componentId,
        ms: Date.now() - startedAt,
        ...call,
      });
    } catch {}
  };

  const findFunctionSpec = (name: string): Readonly<AxFunction> | undefined => {
    const normalize = (s: string) =>
      s.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    const target = normalize(name);
    let spec = functionList.find((v) => v.name === name);
    if (!spec) spec = functionList.find((v) => normalize(v.name) === target);
    return spec;
  };

  const getProtocolResult = (name: string, value: unknown) => {
    const protocol = findFunctionSpec(name)?.protocol;
    return protocol ? { protocol, value } : undefined;
  };

  const getProtocolContent = (
    name: string,
    value: unknown
  ): AxFunctionResultContent | undefined => {
    if (findFunctionSpec(name)?.protocol?.kind !== 'mcp') return;
    const result = value as {
      content?: readonly import('../mcp/types.js').AxMCPContent[];
    };
    if (!Array.isArray(result?.content)) return;
    return result.content.map((content) => {
      if (content.type === 'text') return { type: 'text', text: content.text };
      if (content.type === 'image') {
        return {
          type: 'image',
          image: content.data,
          mimeType: content.mimeType,
        };
      }
      if (content.type === 'audio') {
        return {
          type: 'audio',
          data: content.data,
          mimeType: content.mimeType,
        };
      }
      if (content.type === 'resource_link') {
        return {
          type: 'url',
          url: content.uri,
          title: content.title ?? content.name,
          description: content.description,
        };
      }
      return 'text' in content.resource
        ? { type: 'text', text: content.resource.text }
        : {
            type: 'file',
            data: content.resource.blob,
            filename: content.resource.uri,
            mimeType: content.resource.mimeType ?? 'application/octet-stream',
          };
    });
  };

  // Map each function call to a promise that resolves to the function result or null
  const promises = functionCalls.map((func) => {
    if (!func.id) {
      throw new Error(`Function ${func.name} did not return an ID`);
    }

    const startedAt = Date.now();
    const activeTracer = tracer ?? ai.getOptions().tracer ?? axGlobals.tracer;

    if (!activeTracer) {
      return funcProc
        .executeWithDetails(func, {
          sessionId,
          ai,
          functionResultFormatter,
          traceId,
          stopFunctionNames,
          step,
          abortSignal,
          eventContext,
          control,
          executionPath,
          _mcpExecutionContext: mcpExecutionContext,
        })
        .then(({ formatted, content, rawResult, parsedArgs }) => {
          functionsExecuted.add(func.name.toLowerCase());
          step?._recordFunctionCall(func.name, parsedArgs, rawResult);
          void emitFunctionTrace(startedAt, func, {
            args: parsedArgs,
            result: rawResult,
            ok: true,
          });
          if (stopFunctionNames?.includes(func.name.toLowerCase())) {
            const spec = findFunctionSpec(func.name);
            if (spec) {
              stopMatches.push({
                func: spec,
                args: parsedArgs as any,
                result: rawResult,
              });
            }
          }
          if (span) {
            span.addEvent('function.call', { name: func.name });
          }
          const protocolResult = getProtocolResult(func.name, rawResult);
          const resultContent =
            content ?? getProtocolContent(func.name, rawResult);
          return {
            result: formatted ?? '',
            role: 'function' as const,
            functionId: func.id,
            index,
            ...(protocolResult ? { protocolResult } : {}),
            ...(resultContent ? { content: resultContent } : {}),
          };
        })
        .catch((e) => {
          const result = toolErrorResult(e);
          if (result === undefined) {
            void emitFunctionTrace(startedAt, func, {
              args: parseTraceArgs(func),
              result: e,
              ok: false,
            });
            throw e;
          }
          void emitFunctionTrace(startedAt, func, {
            args: parseTraceArgs(func),
            result,
            ok: false,
          });
          if (span) {
            const errorEventData = {
              name: func.name,
              error_type: e.name,
            };
            span.addEvent('function.error', errorEventData);
          }
          if (debug) {
            logFunctionError(e, index, result, logger);
          }
          return {
            functionId: func.id,
            isError: true,
            index,
            result,
            role: 'function' as const,
          };
        });
    }

    return axStartActiveSpanFailOpen(
      activeTracer,
      `Tool: ${func.name}`,
      {},
      traceContext,
      async (toolSpan: any) => {
        try {
          toolSpan?.setAttributes?.({
            'tool.name': func.name,
            'tool.mode': 'native',
            'function.id': func.id,
            'session.id': sessionId ?? '',
          });
          const { formatted, content, rawResult, parsedArgs } =
            await funcProc.executeWithDetails(func, {
              sessionId,
              ai,
              functionResultFormatter,
              traceId: toolSpan?.spanContext?.().traceId ?? traceId,
              stopFunctionNames,
              step,
              abortSignal,
              eventContext,
              control,
              executionPath,
              _mcpExecutionContext: mcpExecutionContext,
            });

          functionsExecuted.add(func.name.toLowerCase());
          step?._recordFunctionCall(func.name, parsedArgs, rawResult);
          await emitFunctionTrace(startedAt, func, {
            args: parsedArgs,
            result: rawResult,
            ok: true,
          });
          if (stopFunctionNames?.includes(func.name.toLowerCase())) {
            const spec = findFunctionSpec(func.name);
            if (spec) {
              stopMatches.push({
                func: spec,
                args: parsedArgs as any,
                result: rawResult,
              });
            }
          }

          toolSpan.addEvent('gen_ai.tool.message', { name: func.name });

          if (span) {
            span.addEvent('function.call', { name: func.name });
          }

          const protocolResult = getProtocolResult(func.name, rawResult);
          const resultContent =
            content ?? getProtocolContent(func.name, rawResult);
          return {
            result: formatted ?? '',
            role: 'function' as const,
            functionId: func.id,
            index,
            ...(protocolResult ? { protocolResult } : {}),
            ...(resultContent ? { content: resultContent } : {}),
          };
        } catch (e) {
          toolSpan?.recordException?.(e as Error);
          const result = toolErrorResult(e);
          if (result !== undefined) {
            await emitFunctionTrace(startedAt, func, {
              args: parseTraceArgs(func),
              result,
              ok: false,
            });
            const errorEventData = {
              name: func.name,
              error_type: (e as Error).name,
            };
            toolSpan?.addEvent?.('function.error', errorEventData);

            if (debug) {
              logFunctionError(e, index, result, logger);
            }

            return {
              functionId: func.id,
              isError: true,
              index,
              result,
              role: 'function' as const,
            };
          }
          await emitFunctionTrace(startedAt, func, {
            args: parseTraceArgs(func),
            result: e,
            ok: false,
          });
          throw e;
        } finally {
          toolSpan?.end?.();
        }
      }
    );
  });

  // Wait for all promises to resolve
  const results = await Promise.all(promises);
  const functionResults: AxFunctionResult[] = results.map((r) =>
    r.result === undefined || r.result === '' ? { ...r, result: 'done' } : r
  );

  mem.addFunctionResults(functionResults, sessionId);

  // Log successful function results if debug is enabled
  if (debug) {
    const successfulResults = functionResults.filter(
      (result: AxFunctionResult) => !result.isError
    );
    if (successfulResults.length > 0) {
      logFunctionResults(successfulResults, logger);
    }
  }

  if (stopMatches.length > 0) {
    throw new AxStopFunctionCallException(stopMatches);
  }

  return functionsExecuted;
};

export function parseFunctionCalls(
  ai: Readonly<AxAIService>,
  functionCalls: Readonly<AxChatResponseResult['functionCalls']>,
  _values: Record<string, unknown>,
  model?: string
): AxChatResponseFunctionCall[] | undefined {
  if (!functionCalls || functionCalls.length === 0) {
    return;
  }
  if (!ai.getFeatures(model).functions) {
    throw new Error('Functions are not supported by the AI service');
  }

  const funcs: AxChatResponseFunctionCall[] = functionCalls.map((f) => ({
    id: f.id,
    name: f.function.name,
    args: f.function.params as string,
  }));

  // for (const [i, f] of funcs.entries()) {
  //   values['functionName' + i] = f.name;
  //   values['functionArguments' + i] =
  //     typeof f.args === 'object' ? JSON.stringify(f.args) : f.args;
  // }
  return funcs;
}

type FunctionCall = AxChatRequest['functionCall'] | undefined;

/**
 * Resolves the functions and the function call for one AxGen step.
 *
 * A forced call ('required' or a named function) applies to the first step
 * only. Later steps drop it together with the tools, except those matching
 * `keepAfterFirstStep`, so the model can produce the final answer.
 */
export function createFunctionConfig(
  functionList?: AxInputFunctionType,
  definedFunctionCall?: FunctionCall,
  firstStep?: boolean,
  keepAfterFirstStep?: (fn: Readonly<AxFunction>) => boolean
): { functions: AxFunction[]; functionCall: FunctionCall } {
  const functionCall = definedFunctionCall;

  // biome-ignore lint/complexity/useFlatMap: you cannot use flatMap here
  const functions = (functionList ?? [])
    .map((f) => {
      if ('toFunction' in f) {
        return f.toFunction();
      }
      return f;
    })
    .flat();

  if (
    !firstStep &&
    (functionCall === 'required' || typeof functionCall === 'object')
  ) {
    return {
      functions: keepAfterFirstStep ? functions.filter(keepAfterFirstStep) : [],
      functionCall: undefined,
    };
  }

  return { functions, functionCall };
}
