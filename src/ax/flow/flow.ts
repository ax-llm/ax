import { withoutPrimaryModelOptions } from './modelOptions.js';
/* eslint-disable @typescript-eslint/no-explicit-any, functional/prefer-immutable-types */

import type { Meter, Tracer } from '@opentelemetry/api';
import {
  context,
  type Context as OtelContext,
  SpanKind,
  trace,
} from '@opentelemetry/api';
import { axCheckExecution } from '../ai/executionGuard.js';
import type {
  AxAIService,
  AxFunction,
  AxFunctionHandler,
} from '../ai/types.js';
import { axMergeUsageContexts } from '../ai/usage.js';
import { AxGen } from '../dsp/generate.js';
import { axGlobals } from '../dsp/globals.js';
import type { AxOptimizableComponent } from '../dsp/optimizable.js';
import type { AxOptimizedProgram } from '../dsp/optimizer.js';
import { AxProgram } from '../dsp/program.js';
import type { AxFieldType } from '../dsp/sig.js';
import { type AxField, AxSignature, f } from '../dsp/sig.js';
import { ax } from '../dsp/template.js';
import type {
  AxChatLogEntry,
  AxGenDeltaOut,
  AxGenIn,
  AxGenOut,
  AxGenStreamingOut,
  AxNamedProgramInstance,
  AxProgramDemos,
  AxProgramForwardOptions,
  AxProgrammable,
  AxProgramTrace,
  AxProgramUsage,
  ParseSignature,
} from '../dsp/types.js';
import { mergeProgramUsage } from '../dsp/util.js';
import {
  type AxMCPExecutionContext,
  axResolveMCPExecutionContext,
} from '../mcp/execution.js';
import { mergeAbortSignals } from '../util/abort.js';
import { createHash, randomUUID } from '../util/crypto.js';
import {
  axGetRuntimeHookFrame,
  axRuntimeHookFrame,
  axStartSpanFailOpen,
} from '../util/telemetry.js';
import { processBatches } from './batchUtil.js';
import { projectFields } from './contract.js';
import {
  analyzeStateDependencyMetadata,
  deriveReadsState,
} from './dependencyAnalyzer.js';
import { AxFlowExecutionPlanner } from './executionPlanner.js';
import {
  changedEntries,
  checkAbortSignal,
  executeFlowSteps,
  executeNodeProgram,
  flowNodeTurnsKey,
  labelsNodeStages,
} from './executor.js';
import {
  type AxFlowLoggerFunction,
  axCreateFlowColorLogger,
  createTimingLogger,
} from './logger.js';
import {
  type AxFlowMermaidBindings,
  type AxFlowMermaidRenderOptions,
  compileFlowFromMermaid,
  renderFlowMermaid,
} from './mermaid.js';
import {
  type AxFlowMetricsInstruments,
  getOrCreateFlowMetricsInstruments,
  recordFlowMetric,
} from './metrics.js';
import { FlowRun } from './run.js';
import {
  type AxFlowBlockLabel,
  type AxFlowExecutionContext,
  type AxFlowStep,
  type AxFlowStepMeta,
  createFlowStep,
} from './steps.js';
import { AxFlowSubContextImpl } from './subContext.js';
import type {
  AddNodeResult,
  AxFlowable,
  AxFlowBindings,
  AxFlowDynamicContext,
  AxFlowExecutionPlanGroup,
  AxFlowExecutionPlanStep,
  AxFlowForwardOptions,
  AxFlowOperation,
  AxFlowOptions,
  AxFlowState,
  AxFlowTypedParallelBranch,
  AxFlowTypedSubContext,
  GetGenIn,
  GetGenOut,
  InferAxGen,
} from './types.js';

const terminalStream = Symbol('ax.flow.terminalStream');
type TerminalStream = {
  step: AxFlowStep;
  send: (delta: AxGenDeltaOut<any>) => Promise<void>;
};

type BranchBuildContext = {
  predicate: (state: AxFlowState) => unknown;
  // The user's unwrapped predicate — step meta keeps this one so
  // introspection (toString) can read its source.
  sourcePredicate: (state: AxFlowState) => unknown;
  parentSteps: AxFlowStep[];
  branches: Map<unknown, AxFlowStep[]>;
  currentBranchValue?: unknown;
};

type LoopBuildContext<TState extends AxFlowState> = {
  parentSteps: AxFlowStep[];
  bodySteps: AxFlowStep[];
  condition: (state: TState) => boolean;
  maxIterations: number;
};

// Aggregate declared I/O of closure-captured sub-steps (branch bodies, while
// bodies) so the enclosing control step can declare its own reads/writes and
// signature inference sees through it. A read satisfied by a write anywhere in
// the same body is internal — at runtime it comes from a sibling step or a
// prior iteration, never from flow input. Predicate/condition reads are
// deliberately not included: bodies built from map steps declare no writes, so
// those reads would surface as phantom flow inputs.
function collectSubStepIO(bodies: ReadonlyArray<readonly AxFlowStep[]>): {
  reads: string[];
  writes: string[];
} {
  const reads = new Set<string>();
  const writes = new Set<string>();
  for (const body of bodies) {
    const bodyWrites = new Set(body.flatMap((step) => [...step.writes]));
    for (const step of body) {
      for (const read of step.reads) {
        if (!bodyWrites.has(read)) reads.add(read);
      }
    }
    for (const write of bodyWrites) writes.add(write);
  }
  return { reads: [...reads], writes: [...writes] };
}

// A branch may match no arm. Keep the pre-branch fields and make each
// arm's additions optional at the join. Each arm starts from the same base.
declare const branchState: unique symbol;
type Arm<Base, Previous> = {
  [branchState]: { base: Base; previous: Previous };
};
type NextArm<S extends AxFlowState> =
  S extends Arm<infer B extends AxFlowState, infer P>
    ? B & Arm<B, P & Omit<S, keyof B | typeof branchState>>
    : S & Arm<S, {}>;
type Joined<S extends AxFlowState> =
  S extends Arm<infer B extends AxFlowState, infer P>
    ? B & Partial<P & Omit<S, keyof B | typeof branchState>>
    : S;

export class AxFlow<
  IN extends Record<string, any>,
  OUT,
  TNodes extends Record<string, AxProgrammable<any, any>> = Record<
    string,
    never
  >,
  TState extends AxFlowState = IN,
> implements AxFlowable<IN, OUT>
{
  private readonly steps: AxFlowStep[] = [];
  private readonly declarativeNodes = new Set<string>();
  private terminal?: { execute: AxFlowStep; projection: AxFlowStep };
  private currentSteps: AxFlowStep[] = this.steps;
  private readonly nodeGenerators: Map<
    string,
    AxProgrammable<any, any, unknown>
  > = new Map();
  private readonly stepLabels = new Map<string, AxFlowBlockLabel>();
  private readonly loopStack: LoopBuildContext<any>[] = [];
  private branchContext: BranchBuildContext | null = null;
  private program?: AxProgram<IN, OUT>;
  private flowName?: string;
  private readonly contract?: AxSignature;
  private descriptionText?: string;
  private readonly autoParallelConfig: { enabled: boolean; batchSize: number };
  private readonly decisionModel?: AxFlowOptions['decisionModel'];
  private readonly flowLogger?: AxFlowLoggerFunction;
  private readonly timingLogger?: ReturnType<typeof createTimingLogger>;
  private readonly defaultAIOptions?: Readonly<
    Pick<
      AxProgramForwardOptions<string>,
      | 'mcp'
      | 'ucp'
      | 'mcpContext'
      | 'mcpInheritance'
      | 'eventContext'
      | 'eventInheritance'
      | 'usageContext'
    > & {
      rateLimiter?: AxProgramForwardOptions<string>['rateLimiter'];
      tracer?: Tracer;
      meter?: Meter;
    }
  >;
  private nodeUsage: Map<string, AxProgramUsage[]> = new Map();
  private nodeTraces: Map<string, AxProgramTrace<any, any>[]> = new Map();
  private nodeChatLog: AxChatLogEntry[] = [];
  private activeAbortControllers = new Set<AbortController>();
  private _stopRequested = false;

  private constructor(options?: AxFlowOptions) {
    if (options?.signature !== undefined) {
      this.contract = AxSignature.from(options.signature);
      this.contract.validate();
    }
    this.decisionModel = options?.decisionModel;
    this.autoParallelConfig = {
      enabled: options?.autoParallel !== false,
      batchSize: options?.batchSize || 10,
    };

    if (options?.logger) {
      this.flowLogger = options.logger;
    } else if (options?.debug === true) {
      this.flowLogger = axCreateFlowColorLogger();
    }

    this.timingLogger = this.flowLogger
      ? createTimingLogger(this.flowLogger)
      : undefined;

    if (
      options?.rateLimiter ||
      options?.tracer ||
      options?.meter ||
      options?.mcp ||
      options?.ucp ||
      options?.mcpContext ||
      options?.mcpInheritance ||
      options?.eventContext ||
      options?.eventInheritance ||
      options?.usageContext
    ) {
      this.defaultAIOptions = {
        rateLimiter: options.rateLimiter,
        tracer: options.tracer,
        meter: options.meter,
        mcp: options.mcp,
        ucp: options.ucp,
        mcpContext: options.mcpContext,
        mcpInheritance: options.mcpInheritance,
        eventContext: options.eventContext,
        eventInheritance: options.eventInheritance,
        usageContext: options.usageContext,
      };
    }
  }

  public static create<
    IN extends Record<string, any> = Record<string, unknown>,
    OUT = {},
    TNodes extends Record<string, AxProgrammable<any, any>> = Record<
      string,
      never
    >,
    TState extends AxFlowState = IN,
  >(options?: AxFlowOptions): AxFlow<IN, OUT, TNodes, TState> {
    return new AxFlow<IN, OUT, TNodes, TState>(options);
  }

  private toCamelCase(str: string): string {
    return str.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
  }

  public stop(): void {
    this._stopRequested = true;
    for (const controller of this.activeAbortControllers) {
      controller.abort('Stopped by user');
    }
  }

  private addStep(step: AxFlowStep): void {
    this.cacheNamespace = undefined;
    this.currentSteps.push(step);
    if (this.nodeGenerators.size > 0) {
      this.ensureProgram();
    }
  }

  // A signature cannot distinguish user closures or their captured values.
  private cacheNamespace?: string;
  private readonly cacheServices = new WeakMap<Readonly<AxAIService>, string>();

  // Custom services can share an ID while returning different decisions.
  private serviceCacheKey(service: Readonly<AxAIService>): string {
    let key = this.cacheServices.get(service);
    if (!key) {
      key = randomUUID();
      this.cacheServices.set(service, key);
    }
    return key;
  }

  private instanceKey(): string {
    this.cacheNamespace ??= randomUUID();
    return this.cacheNamespace;
  }

  private revision(): unknown[] {
    return [...this.nodeGenerators].map(([name, program]) => [
      name,
      program instanceof AxGen
        ? program._flowRevision()
        : program instanceof AxFlow
          ? [program.instanceKey(), program.revision()]
          : program.getSignature().hash(),
    ]);
  }

  private getCacheKey(
    values: IN,
    cachingFunction?: ((key: string, value?: AxGenOut) => unknown) | undefined
  ): string | undefined {
    if (!cachingFunction) return undefined;
    const hasher = createHash('sha256');
    hasher.update(this.instanceKey());
    hasher.update(this.program?.getSignature().hash() ?? 'axflow');

    const updateWithValue = (value: unknown): void => {
      const type = typeof value;
      hasher.update(`|${type}|`);
      if (value === null || value === undefined) {
        hasher.update('null');
        return;
      }
      if (type === 'string' || type === 'number' || type === 'boolean') {
        hasher.update(String(value));
        return;
      }
      if (Array.isArray(value)) {
        hasher.update('[');
        for (const item of value) updateWithValue(item);
        hasher.update(']');
        return;
      }
      if (
        type === 'object' &&
        'mimeType' in (value as Record<string, unknown>) &&
        'data' in (value as Record<string, unknown>)
      ) {
        const media = value as { mimeType?: string; data?: string };
        hasher.update(media.mimeType ?? '');
        hasher.update(
          createHash('sha256')
            .update(media.data ?? '')
            .digest('hex')
        );
        return;
      }
      if (type === 'object') {
        const record = value as Record<string, unknown>;
        for (const key of Object.keys(record).sort()) {
          hasher.update(`{${key}}`);
          updateWithValue(record[key]);
        }
        return;
      }
      hasher.update(String(value));
    };

    updateWithValue(this.revision());
    updateWithValue(values);
    return hasher.digest('hex');
  }

  private inferSignatureFromFlow(): AxSignature {
    const executionPlan = new AxFlowExecutionPlanner(
      this.steps
    ).getExecutionPlan();

    if (this.nodeGenerators.size === 0 && executionPlan.steps.length === 0) {
      return f()
        .input('userInput', f.string('User input to the flow'))
        .output('flowOutput', f.string('Output from the flow'))
        .build();
    }

    const produced = new Set<string>();
    const consumed = new Set<string>();
    for (const step of executionPlan.steps) {
      step.produces.forEach((field) => {
        produced.add(field);
      });
      step.dependencies.forEach((field) => {
        consumed.add(field);
      });
    }

    const inputNames = [...consumed].filter((field) => !produced.has(field));

    // A trailing returns step replaces the state wholesale at runtime, so when
    // it declares its writes (flow.fromMermaid's synthetic projection does) the
    // flow's outputs are exactly those fields. Hand-built returns steps don't
    // declare writes and keep the produced-but-unconsumed inference below.
    const lastStep = this.steps[this.steps.length - 1];
    const finalReturns =
      lastStep?.kind === 'returns' && lastStep.writes.length > 0
        ? lastStep
        : undefined;
    const outputNames = new Set<string>();
    if (finalReturns) {
      for (const field of finalReturns.writes) {
        outputNames.add(field);
      }
    } else {
      for (const field of produced) {
        const consumedLater = executionPlan.steps.some((step) =>
          step.dependencies.includes(field)
        );
        if (!consumedLater && !field.startsWith('_')) {
          outputNames.add(field);
        }
      }
    }

    const inferredSignature = AxSignature.from();

    if (inputNames.length > 0) {
      inferredSignature.setInputFields(
        inputNames.map((name): AxField => {
          const fields = [...this.nodeGenerators.values()].flatMap((node) =>
            node
              .getSignature()
              .getInputFields()
              .filter((field) => field.name === name)
          );
          const first = fields[0];
          if (first)
            return {
              ...first,
              isOptional: fields.every((field) => field.isOptional),
            };
          return {
            name,
            type: { name: 'string' },
            description: `Input field: ${name}`,
          };
        })
      );
    } else if (
      this.nodeGenerators.size > 0 &&
      executionPlan.steps.length === 0
    ) {
      const inputFields: AxField[] = [];
      for (const [nodeName, nodeGen] of this.nodeGenerators) {
        for (const field of nodeGen.getSignature().getInputFields()) {
          inputFields.push({
            ...field,
            name: this.toCamelCase(`${nodeName}_${field.name}`),
          });
        }
      }
      inferredSignature.setInputFields(
        inputFields.length > 0
          ? inputFields
          : [
              {
                name: 'userInput',
                type: { name: 'string' },
                description: 'User input to the flow',
              },
            ]
      );
    } else {
      inferredSignature.addInputField({
        name: 'userInput',
        type: { name: 'string' },
        description: 'User input to the flow',
      });
    }

    const outputFields: AxField[] = [];
    for (const outputName of outputNames) {
      if (outputName.endsWith('Result')) {
        const nodeName = outputName.slice(0, -'Result'.length);
        const nodeGen = this.nodeGenerators.get(nodeName);
        if (nodeGen) {
          outputFields.push(
            ...nodeGen
              .getSignature()
              .getOutputFields()
              .map((field) => ({
                ...field,
                name: this.toCamelCase(`${nodeName}_${field.name}`),
              }))
          );
          continue;
        }
      }
      const projectedField = finalReturns
        ? this.findProjectedOutputField(outputName, finalReturns.reads)
        : undefined;
      if (projectedField) {
        outputFields.push({ ...projectedField });
        continue;
      }
      outputFields.push({
        name: outputName,
        type: { name: 'string' },
        description: `Output field: ${outputName}`,
      });
    }

    if (outputFields.length === 0 && this.nodeGenerators.size > 0) {
      for (const [nodeName, nodeGen] of this.nodeGenerators) {
        for (const field of nodeGen.getSignature().getOutputFields()) {
          outputFields.push({
            ...field,
            name: this.toCamelCase(`${nodeName}_${field.name}`),
          });
        }
      }
    }

    inferredSignature.setOutputFields(
      outputFields.length > 0
        ? outputFields
        : [
            {
              name: 'flowOutput',
              type: { name: 'string' },
              description: 'Output from the flow',
            },
          ]
    );

    return inferredSignature;
  }

  // A flat output declared by a returns projection carries the type of the
  // node output field it projects; the projection's declared reads name the
  // candidate producer nodes (as `<node>Result` state keys).
  private findProjectedOutputField(
    name: string,
    projectionReads: readonly string[]
  ): AxField | undefined {
    for (const read of projectionReads) {
      if (!read.endsWith('Result')) continue;
      const producer = read.slice(0, -'Result'.length);
      const field = this.nodeGenerators
        .get(producer)
        ?.getSignature()
        .getOutputFields()
        .find((candidate) => candidate.name === name);
      if (field) return field;
    }
    return undefined;
  }

  private ensureProgram(): void {
    const signature = this.contract ?? this.inferSignatureFromFlow();
    if (this.descriptionText !== undefined)
      signature.setDescription(this.descriptionText);
    if (!this.program) {
      this.program = new AxProgram<IN, OUT>(signature);
      for (const [nodeName, nodeProgram] of this.nodeGenerators) {
        this.program.register(nodeProgram as any, nodeName);
      }
      return;
    }
    this.program.setSignature(signature);
  }

  public getId(): string {
    this.ensureProgram();
    return this.program!.getId();
  }

  public setId(id: string): void {
    this.ensureProgram();
    this.program!.setId(id);
  }

  public namedPrograms(): Array<{ id: string; signature?: string }> {
    this.ensureProgram();
    return this.program!.namedPrograms();
  }

  public namedProgramInstances(): AxNamedProgramInstance<IN, OUT>[] {
    this.ensureProgram();
    return this.program!.namedProgramInstances();
  }

  public getTraces(): AxProgramTrace<IN, OUT>[] {
    const allTraces: AxProgramTrace<IN, OUT>[] = [];
    for (const traces of this.nodeTraces.values()) {
      allTraces.push(...(traces as AxProgramTrace<IN, OUT>[]));
    }
    return allTraces;
  }

  public setDemos(
    demos: readonly AxProgramDemos<
      IN,
      OUT,
      keyof TNodes extends never ? string : `${string}.${string & keyof TNodes}`
    >[],
    options?: { modelConfig?: Record<string, unknown> }
  ): void {
    this.ensureProgram();
    this.cacheNamespace = undefined;
    this.program!.setDemos(demos, options);
  }

  public description(name: string, description: string): this {
    this.ensureProgram();
    this.flowName = name;
    this.descriptionText = description;
    this.program!.setDescription(description);
    return this;
  }

  public toFunction(): AxFunction {
    this.ensureProgram();
    const sig = this.program!.getSignature();
    const baseName =
      this.flowName ??
      (sig.getDescription()?.trim().split('\n')[0] || 'axFlow');
    const name = this.toCamelCase(baseName.replace(/\s+/g, '_'));

    const handler: AxFunctionHandler = async (args?: any, extra?) => {
      const ai = extra?.ai;
      if (!ai) throw new Error('AI service is required to run the flow');

      const ret = await this.forward(ai, (args ?? {}) as IN);
      const outFields = sig.getOutputFields();
      const resultObj = (ret ?? {}) as Record<string, unknown>;
      return Object.keys(resultObj)
        .map((key) => {
          const field = outFields.find((of) => of.name === key);
          const title = (field as any)?.title;
          return title
            ? `${title}: ${resultObj[key]}`
            : `${key}: ${resultObj[key]}`;
        })
        .join('\n');
    };

    return {
      name,
      description: sig.getDescription() ?? 'Execute this AxFlow',
      parameters: sig.toInputJSONSchema(),
      func: handler,
    };
  }

  public getUsage(): AxProgramUsage[] {
    return mergeProgramUsage([...this.nodeUsage.values()].flat());
  }

  public getChatLog(): readonly AxChatLogEntry[] {
    return this.nodeChatLog;
  }

  public resetUsage(): void {
    this.nodeUsage.clear();
    for (const nodeProgram of this.nodeGenerators.values()) {
      if (
        'resetUsage' in nodeProgram &&
        typeof nodeProgram.resetUsage === 'function'
      ) {
        nodeProgram.resetUsage();
      }
    }
  }

  public resetTraces(): void {
    this.nodeTraces.clear();
  }

  public resetChatLog(): void {
    this.nodeChatLog = [];
  }

  public getUsageReport(): Record<string, AxProgramUsage[]> {
    const report: Record<string, AxProgramUsage[]> = {};
    for (const [nodeName, usage] of this.nodeUsage) {
      report[nodeName] = mergeProgramUsage(usage);
    }
    return report;
  }

  public getNodePrograms(): ReadonlyArray<{
    name: string;
    program: AxProgrammable<any, any>;
  }> {
    return [...this.nodeGenerators].map(([name, program]) => ({
      name,
      program,
    }));
  }

  /**
   * The node names, in the order they were defined. Each node's model calls
   * report its name as their stage, so these are the stages a trainer can
   * choose from.
   */
  public getNodeNames(): string[] {
    return [...this.nodeGenerators.keys()];
  }

  /**
   * What a reply to `node` has to carry for the node to accept it: its
   * program's reply contract.
   */
  public getReplyContract(node: string): unknown {
    const program = this.nodeGenerators.get(node);
    if (!program) {
      throw new Error(`Node '${node}' not found`);
    }
    const contract = (program as { getReplyContract?: () => unknown })
      .getReplyContract;
    if (typeof contract !== 'function') {
      throw new Error(`Node '${node}' has no reply contract`);
    }
    return contract.call(program);
  }

  public setNodeInstruction(name: string, instruction: string): boolean {
    const prog = this.nodeGenerators.get(name);
    if (!prog) return false;
    const setInstruction = (prog as any).setInstruction;
    if (typeof setInstruction !== 'function') return false;
    try {
      setInstruction.call(prog, instruction);
      this.cacheNamespace = undefined;
      return true;
    } catch {
      return false;
    }
  }

  public setAllNodeInstructions(map: Readonly<Record<string, string>>): void {
    for (const [name, instruction] of Object.entries(map)) {
      this.setNodeInstruction(name, instruction);
    }
  }

  public getTracesReport(): Record<string, AxProgramTrace<any, any>[]> {
    const report: Record<string, AxProgramTrace<any, any>[]> = {};
    for (const [nodeName, traces] of this.nodeTraces) {
      report[nodeName] = traces;
    }
    return report;
  }

  /** @internal The agent's completion hook observes the fully merged responder. */
  public _streamTerminalNode(name: keyof TNodes & string): this {
    const execute = this.steps.findLast((step) => step.kind === 'execute');
    const projection = this.steps.at(-1);
    if (execute?.nodeName !== name || projection?.kind !== 'returns')
      throw new Error('Missing terminal streaming node');
    this.terminal = { execute, projection };
    return this;
  }

  public async *streamingForward<T extends Readonly<AxAIService>>(
    ai: T,
    values: IN,
    options?: Readonly<Omit<AxFlowForwardOptions<T>, 'stream'>>
  ): AxGenStreamingOut<OUT> {
    if (
      !this.terminal ||
      this.steps.at(-1) !== this.terminal.projection ||
      (options?.sampleCount ?? 1) !== 1
    ) {
      const result = await this.forward(ai, values, options);
      yield { version: 1, index: 0, delta: result };
      return;
    }
    // Backpressure keeps the producer tied to the consumer. Cancellation
    // wakes a blocked writer and aborts the underlying provider request.
    const channel = new TransformStream<
      AxGenDeltaOut<OUT>,
      AxGenDeltaOut<OUT>
    >();
    const reader = channel.readable.getReader();
    const writer = channel.writable.getWriter();
    const controller = new AbortController();
    let emitted = false;
    let resume: (() => void) | undefined;
    const streaming = {
      ...options,
      abortSignal: mergeAbortSignals(options?.abortSignal, controller.signal),
      [terminalStream]: {
        step: this.terminal.execute,
        send: async (delta: AxGenDeltaOut<OUT>) => {
          emitted = true;
          // A write completes as soon as the consumer reads. Wait for its
          // next pull before committing state or requesting another chunk.
          const pulled = new Promise<void>((resolve) => {
            resume = resolve;
          });
          await writer.write(delta);
          await pulled;
          controller.signal.throwIfAborted();
        },
      },
    };
    const producer = this.forward(ai, values, streaming)
      .then(async (result) => {
        if (!emitted)
          await writer.write({ version: 1, index: 0, delta: result });
        await writer.close();
      })
      .catch((error) => writer.abort(error));
    try {
      while (true) {
        const item = await reader.read();
        if (item.done) break;
        yield item.value;
        resume?.();
      }
    } finally {
      controller.abort();
      resume?.();
      await reader.cancel().catch(() => {});
      await producer;
    }
  }

  public async forward<T extends Readonly<AxAIService>>(
    ai: T,
    values: IN,
    options?: Readonly<AxFlowForwardOptions<T>>
  ): Promise<OUT> {
    const usageContext = axMergeUsageContexts(
      this.defaultAIOptions?.usageContext,
      options?.usageContext
    );
    const run = new FlowRun(
      usageContext?.runId ?? randomUUID(),
      options?.onProgress
    );
    let status: 'failed' | 'completed' | 'cached' | 'aborted' = 'failed';
    try {
      const value = await this.runFlow(ai, values, options, run);
      status = value.cached ? 'cached' : 'completed';
      return value.output;
    } finally {
      if (
        status === 'failed' &&
        (options?.abortSignal?.aborted || options?.control?.signal?.aborted)
      )
        status = 'aborted';
      this.nodeUsage = run.usage;
      this.nodeTraces = run.traces;
      this.nodeChatLog = run.chat;
      options?.onRun?.(run.report(status));
    }
  }

  private async runFlow<T extends Readonly<AxAIService>>(
    ai: T,
    supplied: IN,
    options: Readonly<AxFlowForwardOptions<T>> | undefined,
    run: FlowRun
  ): Promise<{ output: OUT; cached: boolean }> {
    const usageContext = axMergeUsageContexts(
      this.defaultAIOptions?.usageContext,
      options?.usageContext
    );
    const values = this.contract
      ? (projectFields(this.contract.getInputFields(), supplied, 'input') as IN)
      : supplied;
    const decisionModel =
      options?.decisionModel ??
      this.decisionModel ??
      axGlobals.decisionModel ??
      false;
    if (axGlobals.beforeExecution) {
      await axCheckExecution({
        operation: 'flow',
        programId: this.getId(),
        context: axMergeUsageContexts(
          ai.getOptions?.()?.usageContext,
          usageContext
        ),
        executionPath: options?.executionPath,
      });
    }
    const cache =
      !labelsNodeStages(this) ||
      options?.nodeModels ||
      options?.nodeDecisionModels
        ? undefined
        : (options?.cachingFunction ?? axGlobals.cachingFunction);
    // Keep both whole-flow and child cache entries isolated across routing policies.
    const serviceScope = cache
      ? `${this.serviceCacheKey(ai)}:${decisionModel ? this.serviceCacheKey(decisionModel) : 'off'}:${JSON.stringify(options?.model)}`
      : undefined;
    const cachingFunction =
      cache && serviceScope
        ? (key: string, ...args: [AxGenOut?]) =>
            cache(`flow-service:${serviceScope}:${key}`, ...args)
        : cache;
    // The key hashes the flow's signature. A flow without nodes creates its
    // program on its first run, so build it first: otherwise the first
    // call's key differs from every later call's and its entry is never read.
    if (cachingFunction && !options?.control) this.ensureProgram();
    const cacheKey = options?.control
      ? undefined
      : this.getCacheKey(values, cachingFunction);
    if (cachingFunction && cacheKey) {
      let cached: unknown;
      try {
        cached = await cachingFunction(cacheKey);
      } catch {}
      if (cached !== undefined) {
        const result = this.contract
          ? projectFields(this.contract.getOutputFields(), cached, 'output')
          : cached;
        run.emit({
          path: options?.executionPath ?? 'root',
          status: 'cached',
          tokens: 0,
        });
        return { output: result as OUT, cached: true };
      }
    }

    const flowStartTime = Date.now();
    this.timingLogger?.startTiming('flow-execution');
    let state: AxFlowState = {};
    let parentSpan: ReturnType<Tracer['startSpan']> | undefined;
    let runAbortController: AbortController | undefined;
    let flowMetrics: AxFlowMetricsInstruments | undefined;
    const flowMetricAttributes = { 'ax.program.type': 'AxFlow' };

    options?.control?.emit({
      type: 'started',
      path: options.executionPath ?? 'root',
    });
    try {
      this.ensureProgram();

      state = { ...values };

      const inheritedHookFrame = axGetRuntimeHookFrame(options);
      const globalHooks =
        inheritedHookFrame?.globals ??
        Object.freeze({
          rateLimiter: axGlobals.rateLimiter,
          tracer: axGlobals.tracer,
          meter: axGlobals.meter,
        });
      const propagatedRateLimiter =
        (options as any)?.rateLimiter ?? this.defaultAIOptions?.rateLimiter;
      const propagatedTracer: Tracer | undefined =
        (options as any)?.tracer ?? this.defaultAIOptions?.tracer;
      const propagatedMeter: Meter | undefined =
        (options as any)?.meter ?? this.defaultAIOptions?.meter;
      const aiOptions = ai.getOptions?.() ?? {};
      const tracer: Tracer | undefined =
        propagatedTracer ?? aiOptions.tracer ?? globalHooks.tracer;
      const meter: Meter | undefined =
        propagatedMeter ?? aiOptions.meter ?? globalHooks.meter;
      flowMetrics = getOrCreateFlowMetricsInstruments(meter);
      recordFlowMetric(flowMetrics?.requests, 1, flowMetricAttributes);
      const providedCtx: OtelContext | undefined = (options as any)
        ?.traceContext;

      const executionPlan = this.getExecutionPlan();
      this.flowLogger?.({
        name: 'FlowStart',
        timestamp: flowStartTime,
        inputFields: Object.keys(values),
        totalSteps: executionPlan.totalSteps,
        parallelGroups: executionPlan.parallelGroups,
        maxParallelism: executionPlan.maxParallelism,
        autoParallelEnabled: executionPlan.autoParallelEnabled,
      });

      let parentCtx: OtelContext | undefined = providedCtx;
      if (tracer) {
        const spanName = (options as any)?.traceLabel
          ? `AxFlow > ${(options as any).traceLabel}`
          : 'AxFlow';
        parentSpan = axStartSpanFailOpen(
          tracer,
          spanName,
          {
            kind: SpanKind.INTERNAL,
            attributes: {
              total_steps: executionPlan.totalSteps,
              parallel_groups: executionPlan.parallelGroups,
              max_parallelism: executionPlan.maxParallelism,
              auto_parallel_enabled: executionPlan.autoParallelEnabled,
            },
          },
          providedCtx ?? context.active()
        );
        if (parentSpan) {
          parentCtx = trace.setSpan(
            providedCtx ?? context.active(),
            parentSpan
          );
        }
      }

      runAbortController = new AbortController();
      this.activeAbortControllers.add(runAbortController);
      if (this._stopRequested) {
        runAbortController.abort('Stopped by user (pre-forward)');
      }
      const callerAbortSignal = mergeAbortSignals(
        (options as any)?.abortSignal,
        (options as any)?.abortController?.signal
      );
      const effectiveAbortSignal = mergeAbortSignals(
        runAbortController.signal,
        mergeAbortSignals(
          mergeAbortSignals(callerAbortSignal, options?.control?.signal),
          axGlobals.abortSignal
        )
      );

      const useAutoParallel =
        options?.autoParallel !== false && this.autoParallelConfig.enabled;

      const executeNestedSteps = async (
        steps: readonly AxFlowStep[],
        initialState: AxFlowState
      ) => {
        const result = await executeFlowSteps(
          steps,
          initialState,
          execContext,
          {
            autoParallel: useAutoParallel,
            batchSize: this.autoParallelConfig.batchSize,
            logger: this.flowLogger,
          }
        );
        return result.finalState;
      };

      const mcpExecutionContext = await axResolveMCPExecutionContext(
        options ?? {},
        this.defaultAIOptions ?? {}
      );
      const childMCPExecutionContext: AxMCPExecutionContext | undefined =
        mcpExecutionContext?.forChild();
      const mainOptions: AxFlowForwardOptions<AxAIService> = {
        ...(this.defaultAIOptions ?? {}),
        ...(options as any),
        usageContext,
        [axRuntimeHookFrame]: { globals: globalHooks },
        [flowNodeTurnsKey]: new Map<string, number>(),
        ...(childMCPExecutionContext
          ? { _mcpExecutionContext: childMCPExecutionContext }
          : {}),
      };
      if (cacheKey && cachingFunction) {
        mainOptions.cachingFunction = (key: string, ...args: [AxGenOut?]) =>
          cachingFunction(`flow:${this.cacheNamespace}:${key}`, ...args);
      }
      delete mainOptions.onRun;
      mainOptions.onProgress = (event) => run.emit(event);
      if (options?.nodeModels || options?.nodeDecisionModels)
        mainOptions.cachingFunction = () => undefined;
      delete mainOptions.decisionModel;
      delete mainOptions.mcp;
      delete mainOptions.ucp;
      if (mainOptions.eventInheritance === 'none') {
        delete mainOptions.eventContext;
      }
      if ((options as any)?.model) {
        mainOptions.model = String((options as any).model);
      }
      if (propagatedRateLimiter) {
        mainOptions.rateLimiter = propagatedRateLimiter;
      }
      if (propagatedTracer) mainOptions.tracer = propagatedTracer;
      if (propagatedMeter) mainOptions.meter = propagatedMeter;
      if (parentCtx) (mainOptions as any).traceContext = parentCtx;
      if (effectiveAbortSignal) mainOptions.abortSignal = effectiveAbortSignal;

      const execContext: AxFlowExecutionContext = {
        mainAi: ai,
        run,
        nodeModels: options?.nodeModels,
        decisionModel,
        mainOptions:
          Object.keys(mainOptions).length > 0 ? mainOptions : undefined,
        autoParallel: useAutoParallel,
        batchSize: this.autoParallelConfig.batchSize,
        executeSteps: executeNestedSteps,
        checkAbort: (location) =>
          checkAbortSignal(effectiveAbortSignal, location),
        captureRemoteTasks: () => mcpExecutionContext?.getTaskSnapshot(),
        cancelRemoteTasksSince: async (snapshot) => {
          if (mcpExecutionContext && snapshot) {
            await mcpExecutionContext.cancelTasksCreatedSince(
              snapshot as import('../mcp/execution.js').AxMCPTaskSnapshot
            );
          }
        },
      };

      const result = await executeFlowSteps(this.steps, state, execContext, {
        autoParallel: useAutoParallel,
        batchSize: this.autoParallelConfig.batchSize,
        logger: this.flowLogger,
      });
      state = this.contract
        ? projectFields(
            this.contract.getOutputFields(),
            result.finalState,
            'output'
          )
        : result.finalState;

      this.flowLogger?.({
        name: 'FlowComplete',
        timestamp: Date.now(),
        totalExecutionTime:
          this.timingLogger?.endTiming('flow-execution') ??
          Date.now() - flowStartTime,
        finalState: state,
        outputFields: Object.keys(state),
        stepsExecuted: result.stepsExecuted,
      });

      if (cachingFunction && cacheKey) {
        try {
          await cachingFunction(cacheKey, state as unknown as AxGenOut);
        } catch {}
      }

      options?.control?.emit({
        type: 'completed',
        path: options.executionPath ?? 'root',
      });
      return { output: state as OUT, cached: false };
    } catch (error) {
      const path = options?.executionPath ?? 'root';
      options?.control?.emit(
        options.abortSignal?.aborted || options.control.signal.aborted
          ? { type: 'aborted', path }
          : { type: 'failed', path, error }
      );
      recordFlowMetric(flowMetrics?.errors, 1, flowMetricAttributes);
      this.flowLogger?.({
        name: 'FlowError',
        timestamp: Date.now(),
        error: error instanceof Error ? error.message : String(error),
        state,
      });
      throw error;
    } finally {
      recordFlowMetric(
        flowMetrics?.duration,
        Date.now() - flowStartTime,
        flowMetricAttributes
      );
      parentSpan?.end();
      if (runAbortController) {
        this.activeAbortControllers.delete(runAbortController);
      }
      this._stopRequested = false;
    }
  }

  public node<TName extends string, TSig extends string>(
    name: TName,
    signature: TSig
  ): AxFlow<IN, OUT, TNodes & { [K in TName]: InferAxGen<TSig> }, TState>;

  public node<TName extends string>(
    name: TName,
    signature: AxSignature
  ): AxFlow<
    IN,
    OUT,
    TNodes & { [K in TName]: AxGen<AxGenIn, AxGenOut> },
    TState
  >;

  public node<
    TName extends string,
    TProgram extends new () => AxProgrammable<any, any>,
  >(
    name: TName,
    programClass: TProgram
  ): AxFlow<IN, OUT, TNodes & { [K in TName]: InstanceType<TProgram> }, TState>;

  public node<TName extends string, TProgram extends AxProgrammable<any, any>>(
    name: TName,
    programInstance: TProgram
  ): AxFlow<IN, OUT, TNodes & { [K in TName]: TProgram }, TState>;

  public node<TName extends string>(
    name: TName,
    nodeValue:
      | string
      | AxSignature
      | AxProgrammable<any, any>
      | (new () => AxProgrammable<any, any>)
  ): AxFlow<IN, OUT, TNodes & { [K in TName]: any }, TState> {
    if (this.nodeGenerators.has(name)) {
      throw new Error(
        `Node '${name}' is already defined. Use a unique node name in this flow.`
      );
    }

    let nodeGenerator: AxProgrammable<any, any, unknown>;
    if (typeof nodeValue === 'string' || nodeValue instanceof AxSignature) {
      if (!nodeValue) {
        throw new Error(
          `Invalid signature for node '${name}': signature cannot be empty`
        );
      }
      this.declarativeNodes.add(name);
      nodeGenerator = ax(nodeValue as any);
    } else if (typeof nodeValue === 'function') {
      nodeGenerator = new nodeValue() as AxProgrammable<any, any, unknown>;
    } else if (
      nodeValue &&
      typeof nodeValue === 'object' &&
      'forward' in nodeValue
    ) {
      nodeGenerator = nodeValue as AxProgrammable<any, any, unknown>;
    } else {
      throw new Error(
        `Invalid second argument for node '${name}': expected string, AxSignature, AxProgrammable instance, or constructor function`
      );
    }

    const hadProgram = !!this.program;
    this.nodeGenerators.set(name, nodeGenerator);
    this.ensureProgram();
    if (hadProgram) {
      this.program!.register(nodeGenerator as any, name);
    }
    return this as any;
  }

  public n<TName extends string, TSig extends string>(
    name: TName,
    signature: TSig
  ): AxFlow<IN, OUT, TNodes & { [K in TName]: InferAxGen<TSig> }, TState>;
  public n<TName extends string>(
    name: TName,
    signature: AxSignature
  ): AxFlow<
    IN,
    OUT,
    TNodes & { [K in TName]: AxGen<AxGenIn, AxGenOut> },
    TState
  >;
  public n<
    TName extends string,
    TProgram extends new () => AxProgrammable<any, any>,
  >(
    name: TName,
    programClass: TProgram
  ): AxFlow<IN, OUT, TNodes & { [K in TName]: InstanceType<TProgram> }, TState>;
  public n<TName extends string, TProgram extends AxProgrammable<any, any>>(
    name: TName,
    programInstance: TProgram
  ): AxFlow<IN, OUT, TNodes & { [K in TName]: TProgram }, TState>;
  public n<TName extends string>(
    name: TName,
    signatureOrAxGenOrClass:
      | string
      | AxSignature
      | AxProgrammable<any, any>
      | (new () => AxProgrammable<any, any>)
  ): any {
    return this.node(name, signatureOrAxGenOrClass as any);
  }

  public map<TNewState extends AxFlowState>(
    transform: (_state: TState) => TNewState
  ): AxFlow<IN, OUT, TNodes, TNewState>;
  public map<TNewState extends AxFlowState>(
    transform: (_state: TState) => Promise<TNewState>
  ): AxFlow<IN, OUT, TNodes, TNewState>;
  public map<TNewState extends AxFlowState>(
    transforms: Array<(_state: TState) => TNewState>,
    options: { parallel: true }
  ): AxFlow<IN, OUT, TNodes, TNewState>;
  public map<TNewState extends AxFlowState>(
    transforms: Array<(_state: TState) => Promise<TNewState>>,
    options: { parallel: true }
  ): AxFlow<IN, OUT, TNodes, TNewState>;
  public map<TNewState extends AxFlowState>(
    transform: (_state: TState) => TNewState | Promise<TNewState>,
    options?: { parallel?: boolean }
  ): AxFlow<IN, OUT, TNodes, TNewState>;
  public map<TNewState extends AxFlowState>(
    transformOrTransforms: any,
    options?: { parallel?: boolean }
  ): AxFlow<IN, OUT, TNodes, TNewState> {
    const step = createFlowStep({
      kind: 'map',
      isBarrier: true,
      meta: { kind: 'map' },
      run: async (state) => {
        if (options?.parallel) {
          const transforms = Array.isArray(transformOrTransforms)
            ? transformOrTransforms
            : [transformOrTransforms];
          const results = await processBatches(
            transforms,
            async (transform) => await transform(state as TState),
            this.autoParallelConfig.batchSize
          );
          return results.reduce<AxFlowState>(
            (acc, result) => ({ ...acc, ...changedEntries(state, result) }),
            state
          );
        }
        if (Array.isArray(transformOrTransforms)) {
          throw new Error('Array of transforms requires parallel: true option');
        }
        return await transformOrTransforms(state as TState);
      },
    });
    this.addStep(step);
    return this as unknown as AxFlow<IN, OUT, TNodes, TNewState>;
  }

  public m<TNewState extends AxFlowState>(
    transform: (_state: TState) => TNewState
  ): AxFlow<IN, OUT, TNodes, TNewState>;
  public m<TNewState extends AxFlowState>(
    transform: (_state: TState) => Promise<TNewState>
  ): AxFlow<IN, OUT, TNodes, TNewState>;
  public m<TNewState extends AxFlowState>(
    transforms: Array<(_state: TState) => TNewState>,
    options: { parallel: true }
  ): AxFlow<IN, OUT, TNodes, TNewState>;
  public m<TNewState extends AxFlowState>(
    transforms: Array<(_state: TState) => Promise<TNewState>>,
    options: { parallel: true }
  ): AxFlow<IN, OUT, TNodes, TNewState>;
  public m<TNewState extends AxFlowState>(
    transformOrTransforms:
      | ((_state: TState) => TNewState | Promise<TNewState>)
      | Array<(_state: TState) => TNewState | Promise<TNewState>>,
    options?: { parallel?: boolean }
  ): AxFlow<IN, OUT, TNodes, TNewState> {
    return this.map(transformOrTransforms as any, options);
  }

  /** An identity projection permits incremental output from a terminal generator. */
  public returnsNode<Name extends keyof TNodes & string>(
    name: Name
  ): AxFlow<IN, GetGenOut<TNodes[Name]>, TNodes, TState> {
    const execute = this.steps.at(-1);
    const program = this.nodeGenerators.get(name);
    if (
      this.currentSteps !== this.steps ||
      execute?.kind !== 'execute' ||
      execute.nodeName !== name ||
      !(program instanceof AxGen) ||
      execute.meta?.kind === 'each'
    ) {
      throw new Error(
        'returnsNode requires an immediately preceding generator execution'
      );
    }
    const outputs = program
      .getSignature()
      .getOutputFields()
      .filter((field) => !field.isInternal);
    const fields = outputs.map((field) => field.name);
    if (
      this.contract &&
      (fields.length !== this.contract.getOutputFields().length ||
        outputs.some(
          (field) =>
            !this.contract
              ?.getOutputFields()
              .some(
                (other) =>
                  other.name === field.name &&
                  JSON.stringify(other.type) === JSON.stringify(field.type)
              )
        ))
    ) {
      throw new Error('Terminal node outputs must match the public signature');
    }
    const key = `${name}Result`;
    const projection = createFlowStep({
      kind: 'returns',
      isBarrier: true,
      reads: [key],
      writes: fields,
      meta: { kind: 'returns', synthetic: true },
      run: (state) => state[key] as AxFlowState,
    });
    this.addStep(projection);
    this.terminal = { execute, projection };
    return this as unknown as AxFlow<
      IN,
      GetGenOut<TNodes[Name]>,
      TNodes,
      TState
    >;
  }

  public returns<TNewOut extends Record<string, unknown> & OUT>(
    transform: (_state: TState) => TNewOut
  ): AxFlow<IN, TNewOut, TNodes, TState> {
    this.addStep(
      createFlowStep({
        kind: 'returns',
        isBarrier: true,
        meta: { kind: 'returns' },
        run: (state) => transform(state as TState) as AxFlowState,
      })
    );
    return this as unknown as AxFlow<IN, TNewOut, TNodes, TState>;
  }

  public r<TNewOut extends Record<string, unknown> & OUT>(
    transform: (_state: TState) => TNewOut
  ): AxFlow<IN, TNewOut, TNodes, TState> {
    return this.returns(transform);
  }

  public label(label: string): this {
    if (this.branchContext?.currentBranchValue !== undefined) {
      throw new Error('Cannot create labels inside branch blocks');
    }
    this.stepLabels.set(label, {
      steps: this.currentSteps,
      index: this.currentSteps.length,
    });
    return this;
  }

  public l(label: string): this {
    return this.label(label);
  }

  private createExecuteStep<
    TNodeName extends keyof TNodes & string,
    TAI extends Readonly<AxAIService>,
  >(
    nodeName: TNodeName,
    mapping: (_state: TState) => GetGenIn<TNodes[TNodeName]>,
    dynamicContext?: AxFlowDynamicContext<TAI>
  ): AxFlowStep {
    const nodeProgram = this.nodeGenerators.get(nodeName);
    if (!nodeProgram) {
      throw new Error(
        `Node '${nodeName}' not found. Make sure to define it with .node() first.`
      );
    }

    const dependencyMetadata = dynamicContext?.reads
      ? { dependencies: [...dynamicContext.reads], isSafe: true }
      : analyzeStateDependencyMetadata(mapping);

    const step: AxFlowStep = createFlowStep({
      kind: 'execute',
      nodeName,
      pinned: Boolean(
        dynamicContext?.ai ||
          dynamicContext?.options?.model !== undefined ||
          (nodeProgram instanceof AxGen && nodeProgram._hasPinnedModel())
      ),
      reads: dependencyMetadata.dependencies,
      writes: [`${nodeName}Result`],
      isBarrier: !dependencyMetadata.isSafe,
      run: async (state, context) => {
        context.checkAbort(`flow-node-${nodeName}`);
        const path = `${context.mainOptions?.executionPath ?? 'root'}/${nodeName}`;
        const lookup = (
          routes?: AxFlowForwardOptions<AxAIService>['nodeModels']
        ) =>
          routes?.[path] ??
          routes?.[path.replace(/\/items\/[^/]+\//g, '/items/{id}/')];
        let candidate = step.pinned ? undefined : lookup(context.nodeModels);
        const decisionCandidate = step.pinned
          ? undefined
          : lookup(
              (context.mainOptions as AxFlowForwardOptions<AxAIService>)
                ?.nodeDecisionModels
            );
        let ai = dynamicContext?.ai ?? candidate ?? context.mainAi;
        let options = {
          ...(context.mainOptions ?? {}),
          ...(dynamicContext?.options ?? {}),
          usageContext: axMergeUsageContexts(
            context.mainOptions?.usageContext,
            dynamicContext?.options?.usageContext
          ),
        } as AxFlowForwardOptions<AxAIService>;
        if ((dynamicContext?.ai || candidate) && ai !== context.mainAi) {
          options = withoutPrimaryModelOptions(
            options,
            dynamicContext?.options
          );
        }
        if (context.nodeModels || decisionCandidate)
          options.cachingFunction = () => undefined;
        const nodeCache = options.cachingFunction;
        if (nodeCache) {
          options.cachingFunction = (key: string, ...args: [AxGenOut?]) =>
            nodeCache(`${nodeName.length}:${nodeName}:${key}`, ...args);
        }
        const nodeInputs = mapping(state as TState);
        if (nodeProgram instanceof AxFlow) {
          // Nested flows route their own generators, never their aggregate signature.
          options.decisionModel =
            nodeProgram.decisionModel ?? context.decisionModel;
        } else if (
          (context.decisionModel || candidate || decisionCandidate) &&
          !step.pinned &&
          nodeProgram instanceof AxGen
        ) {
          // Primary model settings are scoped to the primary service. Preserve
          // node-level overrides, along with run control, telemetry and usage.
          const decisionOptions = withoutPrimaryModelOptions(
            options,
            dynamicContext?.options
          );
          if (
            !candidate &&
            decisionCandidate &&
            (await nodeProgram._canUseDecisionModel(
              decisionCandidate,
              nodeInputs,
              decisionOptions
            ))
          )
            candidate = decisionCandidate;
          if (
            candidate ||
            (context.decisionModel &&
              (await nodeProgram._canUseDecisionModel(
                context.decisionModel,
                nodeInputs,
                decisionOptions
              )))
          ) {
            ai = candidate || context.decisionModel || context.mainAi;
            options = decisionOptions;
          }
        }
        const stream = (options as { [terminalStream]?: TerminalStream })[
          terminalStream
        ];
        const result = await executeNodeProgram({
          streamDelta: stream?.step === step ? stream.send : undefined,
          nodeName,
          nodeProgram,
          ai,
          inputs: nodeInputs as AxFlowState,
          options,
          recorder: context.run,
          route:
            nodeProgram instanceof AxFlow
              ? 'nested'
              : step.pinned
                ? 'pinned'
                : candidate
                  ? 'candidate'
                  : ai === context.decisionModel
                    ? 'decision'
                    : 'primary',
          labelStage: labelsNodeStages(this),
        });
        return {
          ...state,
          [`${nodeName}Result`]: result,
        };
      },
    });
    return step;
  }

  /** Declare simple wiring without inspecting a callback's source. */
  public executeFields<Name extends keyof TNodes & string>(
    name: Name,
    fields: AxFlowBindings<TState, GetGenIn<TNodes[Name]>>
  ) {
    const entries = Object.entries(fields) as [string, string][];
    const built = this.execute(
      name,
      (state) =>
        Object.fromEntries(
          entries.map(([input, key]) => [input, state[key]])
        ) as GetGenIn<TNodes[Name]>,
      { reads: entries.map(([, key]) => key) }
    );
    if (this.declarativeNodes.has(name)) {
      const step = this.currentSteps.at(-1)!;
      // Streaming keys the terminal generator by step identity.
      Object.assign(step, { bindings: Object.fromEntries(entries) });
    }
    return built;
  }

  /** Run one typed node per item, preserving order and a stable path per item. */
  public executeEach<Name extends keyof TNodes & string, Item>(
    name: Name,
    items: (state: TState) => readonly Item[],
    options: {
      id: (item: Item) => string;
      input: (item: Item, state: TState) => GetGenIn<TNodes[Name]>;
      concurrency?: number;
    }
  ): AxFlow<
    IN,
    OUT,
    TNodes,
    AddNodeResult<
      TState,
      Name,
      Array<{ id: string; output: GetGenOut<TNodes[Name]> }>
    >
  > {
    if (!this.nodeGenerators.has(name))
      throw new Error(`Unknown flow node ${name}`);
    const limit = options.concurrency ?? this.autoParallelConfig.batchSize;
    if (!Number.isSafeInteger(limit) || limit < 1)
      throw new Error('Expected positive integer concurrency');
    const resultKey = `${name}Result`;
    this.addStep(
      createFlowStep({
        kind: 'execute',
        nodeName: name,
        isBarrier: true,
        writes: [resultKey],
        meta: { kind: 'each', limit },
        run: async (state, context) => {
          const list = items(state as TState).map((item) => ({
            item,
            id: options.id(item),
          }));
          if (
            list.some(({ id }) => !id) ||
            new Set(list.map(({ id }) => id)).size !== list.length
          )
            throw new Error('Flow item IDs must be nonempty and unique');
          const abort = new AbortController();
          const signal = mergeAbortSignals(
            context.mainOptions?.abortSignal,
            abort.signal
          );
          const base = context.mainOptions?.executionPath ?? 'root';
          const snapshot = context.captureRemoteTasks?.();
          try {
            const results = await processBatches(
              list,
              async ({ item, id }) => {
                context.checkAbort('flow-item');
                checkAbortSignal(signal, 'flow-item');
                const step = this.createExecuteStep(name, (s) =>
                  options.input(item, s)
                );
                const output = await step.run(state, {
                  ...context,
                  mainOptions: {
                    ...context.mainOptions,
                    abortSignal: signal,
                    executionPath: `${base}/items/${encodeURIComponent(id)}`,
                  },
                });
                context.checkAbort('flow-item');
                return { id, output: output[resultKey] };
              },
              context.autoParallel ? limit : 1
            );
            return { ...state, [resultKey]: results };
          } catch (error) {
            abort.abort(error);
            if (snapshot !== undefined)
              await context.cancelRemoteTasksSince?.(snapshot);
            throw error;
          }
        },
      })
    );
    return this as unknown as AxFlow<
      IN,
      OUT,
      TNodes,
      AddNodeResult<
        TState,
        Name,
        Array<{ id: string; output: GetGenOut<TNodes[Name]> }>
      >
    >;
  }

  public execute<
    TNodeName extends keyof TNodes & string,
    TAI extends Readonly<AxAIService>,
  >(
    nodeName: TNodeName,
    mapping: (_state: TState) => GetGenIn<TNodes[TNodeName]>,
    dynamicContext?: AxFlowDynamicContext<TAI>
  ): AxFlow<
    IN,
    OUT,
    TNodes,
    AddNodeResult<TState, TNodeName, GetGenOut<TNodes[TNodeName]>>
  > {
    this.addStep(this.createExecuteStep(nodeName, mapping, dynamicContext));
    return this as AxFlow<
      IN,
      OUT,
      TNodes,
      AddNodeResult<TState, TNodeName, GetGenOut<TNodes[TNodeName]>>
    >;
  }

  public e<
    TNodeName extends keyof TNodes & string,
    TAI extends Readonly<AxAIService>,
  >(
    nodeName: TNodeName,
    mapping: (_state: TState) => GetGenIn<TNodes[TNodeName]>,
    dynamicContext?: AxFlowDynamicContext<TAI>
  ): AxFlow<
    IN,
    OUT,
    TNodes,
    AddNodeResult<TState, TNodeName, GetGenOut<TNodes[TNodeName]>>
  > {
    return this.execute(nodeName, mapping, dynamicContext);
  }

  public applyOptimization(optimizedProgram: AxOptimizedProgram<any>): void {
    this.ensureProgram();
    this.cacheNamespace = undefined;
    for (const node of this.nodeGenerators.values()) {
      node.applyOptimization?.(optimizedProgram);
    }
  }

  public getOptimizableComponents(): readonly AxOptimizableComponent[] {
    this.ensureProgram();
    return this.program!.getOptimizableComponents();
  }

  public applyOptimizedComponents(
    updates: Readonly<Record<string, string>>
  ): void {
    this.ensureProgram();
    this.cacheNamespace = undefined;
    this.program!.applyOptimizedComponents(updates);
  }

  public branch(predicate: (_state: TState) => unknown): this {
    if (this.branchContext) {
      throw new Error('Nested branches are not supported');
    }
    this.branchContext = {
      predicate: (state) => predicate(state as TState),
      sourcePredicate: predicate as (state: AxFlowState) => unknown,
      parentSteps: this.currentSteps,
      branches: new Map(),
    };
    return this;
  }

  public b(predicate: (_state: TState) => unknown): this {
    return this.branch(predicate);
  }

  public when(value: unknown): AxFlow<IN, OUT, TNodes, NextArm<TState>> {
    if (!this.branchContext) {
      throw new Error('when() called without matching branch()');
    }
    const branchSteps: AxFlowStep[] = [];
    this.branchContext.currentBranchValue = value;
    this.branchContext.branches.set(value, branchSteps);
    this.currentSteps = branchSteps;
    return this as unknown as AxFlow<IN, OUT, TNodes, NextArm<TState>>;
  }

  public w(value: unknown): AxFlow<IN, OUT, TNodes, NextArm<TState>> {
    return this.when(value);
  }

  public merge<TMergedState extends AxFlowState = Joined<TState>>(): AxFlow<
    IN,
    OUT,
    TNodes,
    TMergedState
  > {
    if (!this.branchContext) {
      throw new Error('merge() called without matching branch()');
    }
    const branchContext = this.branchContext;
    this.branchContext = null;
    this.currentSteps = branchContext.parentSteps;
    const branchIO = collectSubStepIO([...branchContext.branches.values()]);
    this.addStep(
      createFlowStep({
        kind: 'branch',
        isBarrier: true,
        reads: branchIO.reads,
        writes: branchIO.writes,
        meta: {
          kind: 'branch',
          predicate: branchContext.sourcePredicate,
          branches: [...branchContext.branches.entries()].map(
            ([value, steps]) => [value, steps] as const
          ),
        },
        run: async (state, context) => {
          const branchValue = branchContext.predicate(state);
          const branchSteps = branchContext.branches.get(branchValue);
          this.flowLogger?.({
            name: 'BranchEvaluation',
            timestamp: Date.now(),
            branchValue,
            hasMatchingBranch: !!branchSteps,
            branchStepsCount: branchSteps?.length ?? 0,
          } as any);
          const base = context.mainOptions?.executionPath ?? 'root';
          const arms = [...branchContext.branches.values()];
          context.run?.emit({
            path: base,
            status: 'branch',
            branchIndex: branchSteps ? arms.indexOf(branchSteps) : -1,
          });
          for (const arm of arms) {
            if (arm === branchSteps) continue;
            for (const step of arm)
              if (step.nodeName)
                context.run?.emit({
                  path: `${base}/${step.nodeName}`,
                  status: 'skipped',
                  tokens: 0,
                });
          }
          if (!branchSteps) return state;
          return await context.executeSteps(branchSteps, state);
        },
      })
    );
    return this as unknown as AxFlow<IN, OUT, TNodes, TMergedState>;
  }

  public mg<TMergedState extends AxFlowState = Joined<TState>>(): AxFlow<
    IN,
    OUT,
    TNodes,
    TMergedState
  > {
    return this.merge<TMergedState>();
  }

  public parallel(branches: AxFlowTypedParallelBranch<TNodes, TState>[]): {
    merge<T, TResultKey extends string>(
      resultKey: TResultKey,
      mergeFunction: (..._results: unknown[]) => T
    ): AxFlow<IN, OUT, TNodes, TState & { [K in TResultKey]: T }>;
  } {
    this.addStep(
      createFlowStep({
        kind: 'parallel',
        isBarrier: true,
        writes: ['_parallelResults'],
        meta: {
          kind: 'parallel',
          branchFns: branches as ReadonlyArray<
            (subContext: unknown) => unknown
          >,
        },
        run: async (state, context) => {
          const branchAbort = new AbortController();
          const taskSnapshot = context.captureRemoteTasks?.();
          const branchContext: AxFlowExecutionContext = {
            ...context,
            checkAbort: (location) => {
              context.checkAbort(location);
              checkAbortSignal(branchAbort.signal, location);
            },
            executeSteps: async (steps, initialState) =>
              (
                await executeFlowSteps(steps, initialState, branchContext, {
                  autoParallel: context.autoParallel,
                  batchSize: context.batchSize,
                  logger: this.flowLogger,
                })
              ).finalState,
            mainOptions: {
              ...context.mainOptions,
              abortSignal: mergeAbortSignals(
                context.mainOptions?.abortSignal,
                branchAbort.signal
              ),
            },
          };
          let results: AxFlowState[];
          try {
            results = await processBatches(
              branches,
              async (branchFn) => {
                const subContext = new AxFlowSubContextImpl<TNodes, TState>(
                  this.createExecuteStep.bind(this) as any
                );
                const populatedSubContext = branchFn(
                  subContext as AxFlowTypedSubContext<TNodes, TState>
                );
                return await populatedSubContext.executeSteps(state as TState, {
                  ...branchContext,
                  executeSteps: branchContext.executeSteps as any,
                });
              },
              this.autoParallelConfig.batchSize
            );
          } catch (error) {
            branchAbort.abort(error);
            if (taskSnapshot !== undefined) {
              await context.cancelRemoteTasksSince?.(taskSnapshot);
            }
            throw error;
          }
          return {
            ...state,
            _parallelResults: results,
          };
        },
      })
    );

    return {
      merge: <T, TResultKey extends string>(
        resultKey: TResultKey,
        mergeFunction: (...results: unknown[]) => T
      ): AxFlow<IN, OUT, TNodes, TState & { [K in TResultKey]: T }> => {
        this.addStep(
          createFlowStep({
            kind: 'parallelMerge',
            isBarrier: true,
            reads: ['_parallelResults'],
            writes: [resultKey],
            meta: { kind: 'parallelMerge', resultKey },
            run: (state) => {
              const results = state._parallelResults;
              if (!Array.isArray(results)) {
                throw new Error('No parallel results found for merge');
              }
              const newState = { ...state };
              delete newState._parallelResults;
              newState[resultKey] = mergeFunction(...results);
              return newState;
            },
          })
        );
        return this as AxFlow<
          IN,
          OUT,
          TNodes,
          TState & { [K in TResultKey]: T }
        >;
      },
    };
  }

  public p(branches: AxFlowTypedParallelBranch<TNodes, TState>[]): {
    merge<T, TResultKey extends string>(
      resultKey: TResultKey,
      mergeFunction: (..._results: unknown[]) => T
    ): AxFlow<IN, OUT, TNodes, TState & { [K in TResultKey]: T }>;
  } {
    return this.parallel(branches);
  }

  public feedback(
    condition: (_state: TState) => boolean,
    targetLabel: string,
    maxIterations = 10
  ): this {
    const label = this.stepLabels.get(targetLabel);
    if (!label) {
      throw new Error(
        `Label '${targetLabel}' not found. Make sure to define it with .label() before the feedback point.`
      );
    }
    if (label.steps !== this.currentSteps) {
      throw new Error(
        `Label '${targetLabel}' belongs to a different flow block`
      );
    }

    const bodySteps = this.currentSteps.slice(label.index);
    this.addStep(
      createFlowStep({
        kind: 'feedback',
        isBarrier: true,
        meta: {
          kind: 'feedback',
          bodySteps,
          targetLabel,
          condition: condition as (state: AxFlowState) => boolean,
          maxIterations,
        },
        run: async (state, context) => {
          let currentState = state;
          let iterations = 1;
          const iterationKey = `_feedback_${targetLabel}_iterations`;
          if (typeof currentState[iterationKey] !== 'number') {
            currentState = { ...currentState, [iterationKey]: 1 };
          }
          while (
            condition(currentState as TState) &&
            iterations < maxIterations
          ) {
            context.checkAbort(`flow-feedback-${targetLabel}`);
            iterations++;
            currentState = { ...currentState, [iterationKey]: iterations };
            currentState = await context.executeSteps(bodySteps, currentState);
          }
          return currentState;
        },
      })
    );
    return this;
  }

  public fb(
    condition: (_state: TState) => boolean,
    targetLabel: string,
    maxIterations = 10
  ): this {
    return this.feedback(condition, targetLabel, maxIterations);
  }

  public while(
    condition: (state: TState) => boolean,
    maxIterations = 100
  ): this {
    const bodySteps: AxFlowStep[] = [];
    this.loopStack.push({
      parentSteps: this.currentSteps,
      bodySteps,
      condition,
      maxIterations,
    });
    this.currentSteps = bodySteps;
    return this;
  }

  public wh(condition: (_state: TState) => boolean, maxIterations = 100): this {
    return this.while(condition, maxIterations);
  }

  public endWhile(): this {
    const loop = this.loopStack.pop();
    if (!loop) {
      throw new Error('endWhile() called without matching while()');
    }
    this.currentSteps = loop.parentSteps;
    const loopIO = collectSubStepIO([loop.bodySteps]);
    this.addStep(
      createFlowStep({
        kind: 'while',
        isBarrier: true,
        reads: loopIO.reads,
        writes: loopIO.writes,
        meta: {
          kind: 'while',
          bodySteps: loop.bodySteps,
          condition: loop.condition as (state: AxFlowState) => boolean,
          maxIterations: loop.maxIterations,
        },
        run: async (state, context) => {
          let currentState = state;
          let iterations = 0;
          while (
            loop.condition(currentState as TState) &&
            iterations < loop.maxIterations
          ) {
            context.checkAbort('flow-while');
            iterations++;
            currentState = await context.executeSteps(
              loop.bodySteps,
              currentState
            );
          }
          if (
            iterations >= loop.maxIterations &&
            loop.condition(currentState as TState)
          ) {
            throw new Error(
              `While loop exceeded maximum iterations (${loop.maxIterations}). Consider increasing maxIterations or ensuring the loop condition eventually becomes false.`
            );
          }
          return currentState;
        },
      })
    );
    return this;
  }

  public end(): this {
    return this.endWhile();
  }

  public derive<T>(
    outputFieldName: string,
    inputFieldName: string,
    transformFn: (value: any, index?: number, state?: TState) => T,
    options?: { batchSize?: number }
  ): this {
    this.addStep(
      createFlowStep({
        kind: 'derive',
        reads: [inputFieldName],
        writes: [outputFieldName],
        // A transform accepting state can depend on any earlier output.
        isBarrier: deriveReadsState(transformFn),
        run: async (state, context) => {
          const inputValue = state[inputFieldName];
          if (inputValue === undefined) {
            throw new Error(
              `Input field '${inputFieldName}' not found in state`
            );
          }
          const batchSize = options?.batchSize || context.batchSize;
          const result = Array.isArray(inputValue)
            ? await processBatches(
                inputValue,
                async (item, index) => {
                  context.checkAbort('flow-derive');
                  return transformFn(item, index, state as TState);
                },
                context.autoParallel ? batchSize : 1
              )
            : await transformFn(inputValue, undefined, state as TState);
          return {
            ...state,
            [outputFieldName]: result,
          };
        },
      })
    );
    return this;
  }

  private describeOperations(
    steps: readonly AxFlowStep[],
    base: string
  ): AxFlowOperation[] {
    return steps.map((step) => {
      const meta = step.meta;
      const node = step.nodeName
        ? this.nodeGenerators.get(step.nodeName)
        : undefined;
      const path = `${base}/${step.nodeName}`;
      const operation: AxFlowOperation = {
        kind: step.kind,
        reads: step.reads,
        writes: step.writes,
      };
      if (node) {
        const signature = node.getSignature();
        operation.path =
          meta?.kind === 'each' ? `${base}/items/{id}/${step.nodeName}` : path;
        if (meta?.kind === 'each') operation.concurrency = meta.limit;
        operation.signature = signature.toString();
        if (step.pinned) operation.pinned = true;
        if (step.bindings) operation.bindings = { ...step.bindings };
        if (!labelsNodeStages(this)) operation.target = 'agentStage';
        else if (node instanceof AxGen) operation.target = 'generator';
        operation.decisionEligible =
          node instanceof AxGen && signature.isDecisionModelCompatible();
        operation.effect = 'model';
        if (node instanceof AxFlow)
          operation.body = node.describeOperations(node.steps, path);
      } else if (meta?.kind === 'branch') {
        operation.guards = meta.branches.map(([value, arm]) => ({
          value,
          steps: this.describeOperations(arm, base),
        }));
        if (meta.decision) {
          const { nodeName, field } = meta.decision;
          operation.decisionField = `${nodeName}.${field}`;
          const type = this.nodeGenerators
            .get(nodeName)
            ?.getSignature()
            .getOutputFields()
            .find((f) => f.name === field)?.type;
          const possible: unknown[] =
            type?.name === 'boolean'
              ? [false, true]
              : [...(type?.options ?? [])];
          if (type?.evidence?.onRefusal === 'return') possible.push('refused');
          const retry = steps.find(
            (s) =>
              s.meta?.kind === 'feedback' &&
              s.meta.decision?.nodeName === nodeName
          )?.meta;
          if (retry?.kind === 'feedback' && retry.decision) {
            const index = possible.indexOf(retry.decision.value);
            if (index >= 0) possible[index] = 'exhausted';
          }
          operation.unhandled = possible.filter(
            (value) => !meta.branches.some(([label]) => label === value)
          );
        }
      } else if (meta?.kind === 'feedback' || meta?.kind === 'while') {
        operation.maxIterations = meta.maxIterations;
        operation.body = this.describeOperations(meta.bodySteps, base);
      } else {
        operation.effect =
          meta?.kind === 'map' && meta.pure ? 'pure' : 'opaque';
        if (meta?.kind === 'map') operation.name = meta.name;
      }
      return operation;
    });
  }

  public getExecutionPlan(options?: { detail?: boolean }): {
    signature?: string;
    operations?: readonly AxFlowOperation[];
    totalSteps: number;
    parallelGroups: number;
    maxParallelism: number;
    autoParallelEnabled: boolean;
    declarative?: boolean;
    steps?: AxFlowExecutionPlanStep[];
    groups?: AxFlowExecutionPlanGroup[];
  } {
    const plan = new AxFlowExecutionPlanner(this.steps).getExecutionPlan();
    return {
      ...plan,
      ...(options?.detail
        ? {
            signature: this.getSignature().toString(),
            operations: this.describeOperations(this.steps, 'root'),
            declarative: Boolean(
              this.contract &&
                !this.defaultAIOptions &&
                this.terminal &&
                this.terminal.projection === this.steps.at(-1) &&
                this.steps.slice(0, -1).every((step) => step.bindings)
            ),
          }
        : {}),
      autoParallelEnabled: this.autoParallelConfig.enabled,
    };
  }

  /**
   * Renders this flow as a mermaid flowchart in the AxFlow mermaid dialect:
   * node contracts are emitted as `%%ax nodeId: <signature>` comment
   * directives (invisible to mermaid renderers) and control flow becomes
   * nodes and edges — branch decisions render as diamonds with labeled
   * out-edges, feedback loops as back-edges with `max N` caps.
   *
   * `String(flow)` and template-literal interpolation yield the diagram —
   * mirroring `AxSignature.toString()` returning the signature string — and
   * `flow(String(f))` round-trips exactly. Pass options for render control,
   * e.g. `f.toString({ direction: 'LR' })` (like `Number.toString(radix)`).
   *
   * Flows built with opaque closures (map/derive/returns/custom conditions)
   * render with placeholder nodes plus `%% bind ...` comments naming what
   * must be supplied via bindings to re-import the diagram. A `while` loop
   * renders with its body inlined once and a back-edge (the zero-iteration
   * exit is not drawable).
   */
  public toString(options?: AxFlowMermaidRenderOptions): string {
    return renderFlowMermaid({
      steps: this.steps,
      nodePrograms: this.nodeGenerators,
      materializeParallelBranch: (branchFn) => {
        const subContext = new AxFlowSubContextImpl<TNodes, TState>(
          this.createExecuteStep.bind(this) as any
        );
        (branchFn as (sub: unknown) => unknown)(subContext);
        return subContext.getSteps();
      },
      options,
    });
  }

  public getSignature(): AxSignature {
    this.ensureProgram();
    return this.program!.getSignature();
  }

  public nodeExtended<TName extends string>(
    name: TName,
    baseSignature: string | AxSignature,
    extensions: {
      prependInputs?: Array<{ name: string; type: AxFieldType }>;
      appendInputs?: Array<{ name: string; type: AxFieldType }>;
      prependOutputs?: Array<{ name: string; type: AxFieldType }>;
      appendOutputs?: Array<{ name: string; type: AxFieldType }>;
    }
  ): AxFlow<
    IN,
    OUT,
    TNodes & { [K in TName]: AxGen<AxGenIn, AxGenOut> },
    TState
  > {
    const sig =
      typeof baseSignature === 'string'
        ? AxSignature.create(baseSignature)
        : baseSignature;
    let extendedSig = sig;
    for (const input of extensions.prependInputs ?? []) {
      extendedSig = extendedSig.prependInputField(input.name, input.type);
    }
    for (const input of extensions.appendInputs ?? []) {
      extendedSig = extendedSig.appendInputField(input.name, input.type);
    }
    for (const output of extensions.prependOutputs ?? []) {
      extendedSig = extendedSig.prependOutputField(output.name, output.type);
    }
    for (const output of extensions.appendOutputs ?? []) {
      extendedSig = extendedSig.appendOutputField(output.name, output.type);
    }
    return this.node(name, extendedSig);
  }

  public nx<TName extends string>(
    name: TName,
    baseSignature: string | AxSignature,
    extensions: {
      prependInputs?: Array<{ name: string; type: AxFieldType }>;
      appendInputs?: Array<{ name: string; type: AxFieldType }>;
      prependOutputs?: Array<{ name: string; type: AxFieldType }>;
      appendOutputs?: Array<{ name: string; type: AxFieldType }>;
    }
  ): AxFlow<
    IN,
    OUT,
    TNodes & { [K in TName]: AxGen<AxGenIn, AxGenOut> },
    TState
  > {
    return this.nodeExtended(name, baseSignature, extensions);
  }

  /**
   * Patches the most recently added step. Used by the mermaid compiler
   * (`flow(text)`) to record decision fields, synthetic-returns markers, and
   * the declared reads/writes of generated projection steps (so signature
   * inference sees through them) on steps it just emitted through the public
   * builder.
   * @internal
   */
  public static patchLastStep(
    target: AxFlow<any, any, any, any>,
    patch: {
      meta?: (
        existing: AxFlowStepMeta | undefined
      ) => AxFlowStepMeta | undefined;
      reads?: readonly string[];
      writes?: readonly string[];
    }
  ): void {
    const steps = target.currentSteps;
    const last = steps[steps.length - 1];
    if (last) {
      steps[steps.length - 1] = {
        ...last,
        ...(patch.meta ? { meta: patch.meta(last.meta) } : {}),
        ...(patch.reads ? { reads: [...patch.reads] } : {}),
        ...(patch.writes ? { writes: [...patch.writes] } : {}),
      };
    }
  }
}

function flowFn<const Sig extends string>(
  options: AxFlowOptions & { signature: Sig }
): AxFlow<ParseSignature<Sig>['inputs'], ParseSignature<Sig>['outputs'], {}>;
function flowFn<I extends AxFlowState, O extends AxFlowState>(
  options: AxFlowOptions & { signature: AxSignature<I, O> }
): AxFlow<I, O, {}>;
function flowFn<
  TInput extends Record<string, any> = Record<string, unknown>,
  TOutput = {},
>(options?: AxFlowOptions): AxFlow<TInput, TOutput, {}, TInput>;
function flowFn<
  TInput extends Record<string, any> = Record<string, any>,
  TOutput = Record<string, any>,
>(
  mermaid: string,
  bindings?: AxFlowMermaidBindings
): AxFlow<TInput, TOutput, any, any>;
function flowFn(
  optionsOrMermaid?: AxFlowOptions | string,
  bindings?: AxFlowMermaidBindings
): AxFlow<any, any, any, any> {
  if (typeof optionsOrMermaid === 'string') {
    return compileFlowFromMermaid(optionsOrMermaid, bindings, {
      createFlow: (options?: AxFlowOptions) =>
        AxFlow.create<any, any, any, any>(options),
      patchLastStep: (target, patch) =>
        AxFlow.patchLastStep(target as AxFlow<any, any, any, any>, patch),
    }) as AxFlow<any, any, any, any>;
  }
  return AxFlow.create<any, any, any, any>(optionsOrMermaid);
}

/**
 * Creates a new AxFlow builder. Passing a string compiles a mermaid
 * flowchart in the AxFlow dialect (see AxFlow.toString) into a runnable
 * flow — node contracts come from `%%ax nodeId: <signature>` directives or
 * from `bindings.nodes`, data wiring is by field name (a node input binds to
 * the nearest upstream producer of that field), labeled out-edges of a
 * decision node become branches, and back-edges become feedback/while
 * loops. `flow(String(otherFlow))` round-trips.
 */
export const flow = flowFn;
