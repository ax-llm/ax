import type { AxStageIdentity } from '../../ai/types.js';
import {
  type AxModelCall,
  ModelCallRecorder,
  modelCallRecorderKey,
} from '../../dsp/modelCallRecorder.js';

/** What happened when the executor ran the code from an accepted reply. */
export type AxTurnRecordExecution = {
  /** The code as the runtime ran it. */
  code: string;
  /** The output the agent logged for it, as the next turn's prompt shows it. */
  output: string;
  isError: boolean;
};

/**
 * One model call an agent made, in the order the calls happened: which stage
 * made it, exactly what the model was given and wrote, and whether Ax took
 * the reply.
 */
export type AxTurnRecord = { identity: AxStageIdentity } & AxModelCall & {
    /** Executor and distiller calls whose code ran. */
    execution?: AxTurnRecordExecution;
  };

/**
 * Receives each turn record of an agent run as soon as Ax knows how the call
 * ended. Ax waits for it; an error it throws ends the run.
 */
export type AxAgentTurnRecordCallback = (
  record: Readonly<AxTurnRecord>
) => void | Promise<void>;

export function turnRecordCallback(
  options: unknown
): AxAgentTurnRecordCallback | undefined {
  const callback = (options as { onTurnRecord?: unknown } | undefined)
    ?.onTurnRecord;
  return typeof callback === 'function'
    ? (callback as AxAgentTurnRecordCallback)
    : undefined;
}

/**
 * Collects the model calls of one stage call (an executor turn, or the
 * responder) and hands them to `onTurnRecord`.
 */
export class StageTurnRecorder {
  private readonly calls = new ModelCallRecorder();

  constructor(
    private readonly onTurnRecord: AxAgentTurnRecordCallback,
    private readonly identity: AxStageIdentity
  ) {}

  /** The forward options under which the stage's AxGen records its calls. */
  options<T extends object>(options: T): T {
    return { ...options, [modelCallRecorderKey]: this.calls };
  }

  /**
   * Emits the calls so far. The last accepted call is the reply the stage
   * used: `execution` goes on it, or `refusal` marks it refused after all
   * (the agent would not run it).
   */
  async flush(
    outcome: Readonly<{
      execution?: AxTurnRecordExecution;
      refusal?: string;
    }> = {}
  ): Promise<void> {
    const calls = this.calls.take();
    let used = -1;
    for (let index = calls.length - 1; index >= 0; index--) {
      if (calls[index]!.accepted) {
        used = index;
        break;
      }
    }
    for (let index = 0; index < calls.length; index++) {
      const call = calls[index]!;
      let record: AxTurnRecord = { identity: { ...this.identity }, ...call };
      if (index === used && outcome.refusal !== undefined) {
        record = { ...record, accepted: false, correction: outcome.refusal };
      } else if (index === used && outcome.execution) {
        record = { ...record, execution: { ...outcome.execution } };
      }
      await this.onTurnRecord(record);
    }
  }
}

/**
 * What a reply to a code-writing stage (the executor, or the distiller) has
 * to carry for Ax to run it. Trainers read this instead of hard-coding the
 * field: it is `pythonCode` under a Python runtime, not `javascriptCode`.
 *
 * Under a JSON or function output contract the reply is an object keyed by
 * field `name`; under the text contract each field is written as
 * `<title>: <value>`. The program is never a bare reply.
 */
export type AxAgentReplyContract = {
  /** The runtime language the program is written in, e.g. `JavaScript`. */
  language: string;
  /** The output field that carries the program. */
  codeFieldName: string;
  /** That field's title, which labels it in a text reply. */
  codeFieldTitle: string;
  /** Every output field of the stage, in signature order. */
  outputFields: readonly {
    name: string;
    title: string;
    isOptional: boolean;
  }[];
};
