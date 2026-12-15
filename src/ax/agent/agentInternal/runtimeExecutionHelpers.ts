import { AxAIServiceAbortedError } from '../../util/apicall.js';
import { AxAgentProtocolCompletionSignal } from '../completion.js';
import type { AxCodeExecutionResult, AxCodeSession } from '../rlm.js';
import {
  formatInterpreterError,
  formatInterpreterOutput,
  hasCompletionSignalCall,
  isExecutionTimedOutError,
  isLikelyRuntimeErrorOutput,
  isSessionClosedError,
  looksLikePromisePlaceholder,
  parseRuntimeStateSnapshot,
  RUNTIME_RESTART_NOTICE,
  truncateText,
} from '../runtime.js';
import { buildGuidanceActionLogOutput } from './guidanceHelpers.js';
import type { TurnObservations } from './turnObservations.js';
import {
  AxAgentClarificationError,
  type AxAgentRuntimeCompletionState,
  type AxAgentTestResult,
} from './types.js';

export interface ExecutionHelperDeps {
  shouldBubbleUserError: (error: unknown) => boolean;
  sessionRef: { current: AxCodeSession };
  effectiveAbortSignal?: AbortSignal;
  protectedRuntimeNames: string[];
  inspectReservedNames?: readonly string[];
  completionState: AxAgentRuntimeCompletionState;
  getMaxRuntimeChars: () => number;
  waitForCompletionSignal: () => Promise<void>;
  detectCompletionSignalCalls: boolean;
  createSession: () => AxCodeSession;
  observations: TurnObservations;
}

/** A pause can coexist with an error if user code caught the pause and threw. */
export type ActorCodeExecutionResult = {
  output: string;
  paused: boolean;
  result?: unknown;
} & (
  | { kind: 'success' | 'codeError'; inventory: 'refresh' }
  | { kind: 'rejected'; inventory: 'refresh' | 'preserve' | 'clear' }
  | { kind: 'interrupted'; inventory: 'clear' }
);

export interface ExecutionHelpers {
  dispose: () => void;
  executeActorCode: (code: string) => Promise<ActorCodeExecutionResult>;
  executeTestCode: (code: string) => Promise<AxAgentTestResult>;
}

export function buildExecutionHelpers(
  deps: ExecutionHelperDeps
): ExecutionHelpers {
  const {
    shouldBubbleUserError,
    sessionRef,
    effectiveAbortSignal,
    protectedRuntimeNames,
    inspectReservedNames,
    completionState,
    getMaxRuntimeChars,
    waitForCompletionSignal,
    detectCompletionSignalCalls,
    createSession,
    observations,
  } = deps;

  const onAbort = () => observations.invalidate();
  if (effectiveAbortSignal?.aborted) onAbort();
  else effectiveAbortSignal?.addEventListener('abort', onAbort, { once: true });

  // A retry loop may catch every observation pause. End this execution
  // without cancelling the agent or waiting for the full worker deadline.
  let stoppedLoop = false;
  observations.onRepeatedBlock = () => {
    stoppedLoop = true;
    sessionRef.current.close();
  };

  // Sessions without executeWithStatus() report every error by rejecting.
  const executeCode = async (code: string): Promise<AxCodeExecutionResult> => {
    stoppedLoop = false;
    const session = sessionRef.current;
    const options = {
      signal: effectiveAbortSignal,
      reservedNames: protectedRuntimeNames,
    };
    const execution = session.executeWithStatus
      ? await session.executeWithStatus(code, options)
      : { value: await session.execute(code, options), isError: false };
    await observations.waitForPending(effectiveAbortSignal);
    if (
      !completionState.payload &&
      detectCompletionSignalCalls &&
      hasCompletionSignalCall(code) &&
      looksLikePromisePlaceholder(execution.value)
    ) {
      await waitForCompletionSignal();
    }
    return execution;
  };

  const withObservations = async (
    kind: 'success' | 'codeError' | 'rejected',
    output: string,
    restarted: boolean,
    result?: unknown
  ): Promise<ActorCodeExecutionResult> => {
    let initializedBindings: string[] | undefined;
    if (observations.wasBlocked() && sessionRef.current.inspectGlobals) {
      try {
        const snapshot = parseRuntimeStateSnapshot(
          await sessionRef.current.inspectGlobals({
            signal: effectiveAbortSignal,
            reservedNames: inspectReservedNames ?? protectedRuntimeNames,
          })
        );
        initializedBindings = snapshot
          ?.filter((entry) => entry.type !== 'undefined')
          .map((entry) => entry.name);
      } catch (error) {
        effectiveAbortSignal?.throwIfAborted();
        if (shouldBubbleUserError(error)) throw error;
      }
    }
    const state = initializedBindings
      ? `Initialized bindings after pause: ${
          initializedBindings
            .slice(0, 24)
            .map((name) => name.slice(0, 80))
            .join(', ') || '(none)'
        }${initializedBindings.length > 24 ? ', …' : ''}.`
      : '';
    const limit = getMaxRuntimeChars();
    const message = restarted
      ? truncateText(
          [RUNTIME_RESTART_NOTICE, output].filter(Boolean).join('\n'),
          limit
        )
      : output;
    const feedback = {
      result,
      paused: observations.wasBlocked(),
      output: observations.render(
        limit,
        [message, state].filter(Boolean).join('\n'),
        kind !== 'success'
      ),
    };
    // A rejected snippet may never have run. A host observation proves that
    // some code did run, so inspect surviving bindings even after a failure.
    if (kind === 'rejected') {
      return {
        ...feedback,
        kind,
        inventory: observations.hasObservations()
          ? 'refresh'
          : restarted
            ? 'clear'
            : 'preserve',
      };
    }
    return { ...feedback, kind, inventory: 'refresh' };
  };

  // A closed worker says nothing about whether the host committed a write.
  // Preserve bounded receipts, invalidate pending work, and let the next turn
  // reconcile state. Replaying the same block could repeat a side effect.
  const interruptedExecution = (
    err: unknown
  ): ActorCodeExecutionResult | undefined => {
    const last = observations.getLastDispatch();
    if (
      !stoppedLoop &&
      (!last || !(isSessionClosedError(err) || isExecutionTimedOutError(err)))
    )
      return;
    const limit = getMaxRuntimeChars();
    const warning = [
      stoppedLoop
        ? 'Stopped repeated blocked calls. Do not catch and retry an inspection pause.'
        : '',
      last
        ? `Tool dispatch reached ${last.slice(0, 80)} before interruption. Verify external state before repeating any write.`
        : '',
      'The block was not replayed.',
      RUNTIME_RESTART_NOTICE,
      stoppedLoop ? '' : formatInterpreterError(err, limit),
    ]
      .filter(Boolean)
      .join('\n');
    const feedback = observations.render(
      Math.max(0, limit - warning.length - 1),
      '',
      false,
      true
    );
    observations.invalidate();
    if (stoppedLoop || isSessionClosedError(err))
      sessionRef.current = createSession();
    return {
      kind: 'interrupted',
      inventory: 'clear',
      paused: false,
      output: truncateText(
        [warning, feedback].filter(Boolean).join('\n'),
        limit
      ),
    };
  };

  const completionOutput = (
    restarted: boolean
  ): Promise<ActorCodeExecutionResult> | ActorCodeExecutionResult => {
    if (completionState.payload?.type === 'guide_agent') {
      return withObservations(
        'success',
        buildGuidanceActionLogOutput(completionState.payload),
        restarted
      );
    }
    return {
      kind: 'success',
      inventory: 'refresh',
      paused: false,
      output: formatInterpreterOutput(undefined, getMaxRuntimeChars()),
    };
  };

  const executeActorCode = async (
    code: string
  ): Promise<ActorCodeExecutionResult> => {
    let restarted = false;
    while (true) {
      let execution: AxCodeExecutionResult;
      try {
        execution = await executeCode(code);
      } catch (err) {
        if (observations.isPause(err)) {
          await observations.waitForPending(effectiveAbortSignal);
          return withObservations('success', '', restarted);
        }
        if (
          err instanceof AxAgentProtocolCompletionSignal ||
          completionState.payload
        )
          return completionOutput(restarted);
        if (
          err instanceof AxAgentClarificationError ||
          err instanceof AxAIServiceAbortedError ||
          shouldBubbleUserError(err)
        ) {
          observations.invalidate();
          throw err;
        }
        if (effectiveAbortSignal?.aborted) {
          observations.invalidate();
          throw new AxAIServiceAbortedError(
            'rlm-session',
            effectiveAbortSignal.reason ?? 'Aborted'
          );
        }
        if (
          err instanceof Error &&
          (err.name === 'AbortError' || err.message.startsWith('Aborted'))
        ) {
          observations.invalidate();
          throw err;
        }
        const interrupted = interruptedExecution(err);
        if (interrupted) return interrupted;
        if (isExecutionTimedOutError(err)) {
          observations.invalidate();
          const limit = getMaxRuntimeChars();
          return {
            kind: 'interrupted',
            inventory: 'clear',
            paused: false,
            output: truncateText(
              `${RUNTIME_RESTART_NOTICE}\n${formatInterpreterError(err, limit)}`,
              limit
            ),
          };
        }
        // Only a closed session *before* dispatch can safely repeat the block.
        if (!restarted && isSessionClosedError(err)) {
          observations.invalidate();
          sessionRef.current = createSession();
          completionState.payload = undefined;
          restarted = true;
          continue;
        }
        await observations.waitForPending(effectiveAbortSignal);
        return withObservations(
          'rejected',
          formatInterpreterError(err, getMaxRuntimeChars()),
          restarted
        );
      }
      if (completionState.payload) return completionOutput(restarted);
      const { value, isError } = execution;
      const pause = isError && observations.isPause(value);
      return withObservations(
        isError && !pause ? 'codeError' : 'success',
        pause ? '' : formatInterpreterOutput(value, getMaxRuntimeChars()),
        restarted,
        value
      );
    }
  };

  const executeTestCode = async (code: string): Promise<AxAgentTestResult> => {
    const normalizeTestCompletionResult = (): AxAgentTestResult => {
      if (!completionState.payload) {
        throw new Error('Expected completion payload');
      }

      if (completionState.payload.type === 'guide_agent') {
        return observations.render(
          getMaxRuntimeChars(),
          buildGuidanceActionLogOutput(completionState.payload)
        );
      }

      return completionState.payload;
    };

    let execution: AxCodeExecutionResult;
    try {
      execution = await executeCode(code);
    } catch (err) {
      if (observations.isPause(err)) {
        await observations.waitForPending(effectiveAbortSignal);
        return observations.render(getMaxRuntimeChars());
      }
      if (
        err instanceof AxAgentProtocolCompletionSignal ||
        completionState.payload
      ) {
        if (completionState.payload) {
          return normalizeTestCompletionResult();
        }
      }
      if (
        err instanceof AxAgentClarificationError ||
        err instanceof AxAIServiceAbortedError ||
        effectiveAbortSignal?.aborted ||
        isExecutionTimedOutError(err)
      ) {
        observations.invalidate();
        throw err;
      }
      const interrupted = interruptedExecution(err);
      if (interrupted) throw new Error(interrupted.output);
      await observations.waitForPending(effectiveAbortSignal);
      if (observations.hasObservations()) {
        throw new Error(
          observations.render(
            getMaxRuntimeChars(),
            formatInterpreterError(err, getMaxRuntimeChars()),
            true
          ),
          { cause: err }
        );
      }
      throw err;
    }
    const { value: result, isError } = execution;
    if (completionState.payload) {
      return normalizeTestCompletionResult();
    }
    const output = formatInterpreterOutput(result, getMaxRuntimeChars());
    if (isError && observations.isPause(result)) {
      return observations.render(getMaxRuntimeChars());
    }
    if (isError || isLikelyRuntimeErrorOutput(output)) {
      throw new Error(observations.render(getMaxRuntimeChars(), output, true));
    }
    return observations.render(getMaxRuntimeChars(), output);
  };

  return {
    executeActorCode,
    executeTestCode,
    dispose: () => {
      observations.onRepeatedBlock = undefined;
      effectiveAbortSignal?.removeEventListener('abort', onAbort);
      observations.invalidate();
    },
  };
}
