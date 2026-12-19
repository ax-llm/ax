import {
  beginPipelineSharedSession,
  buildExecutorHandoffInputs,
  endPipelineSharedSession,
  finalizeResponderNonContextValues,
} from '../../../src/ax/agent/agentInternal/pipelineForward.js';
import type { AxAIService, AxFunction } from '../../../src/ax/index.js';
import {
  AxAgentClarificationError,
  AxSignature,
  agent,
} from '../../../src/ax/index.js';

export const orchestrationArms = [
  'three-stage-control',
  'three-stage-code',
  'distiller-executor-code',
  'executor-responder-code',
  'single-loop-code',
] as const;
export type OrchestrationArm = (typeof orchestrationArms)[number];
export const sharedExecution = {
  contextFields: [] as string[],
  functionDiscovery: true,
  relevanceRanking: false,
  maxRuntimeChars: 3000,
  maxEvidenceChars: 50000,
  contextPolicy: { preset: 'full' as const },
  directResponse: 'off' as const,
};

/** Only stage framing and the final-answer responsibility change. */
export function singleLoopTemplate(template: string): string {
  const functions = template.indexOf('### Available Functions');
  const ending = template.indexOf('- `task` — a one-line instruction');
  const runtime = template.indexOf(
    '## {{ runtimeLanguageName }} Runtime Usage Instructions'
  );
  if (functions < 0 || ending < 0 || runtime < ending)
    throw new Error('Executor template structure changed; audit the ablation.');
  let value = `## Agent\n\nYou are the complete task-solving agent. Interpret the original request, perform the work, and write the user-facing answer yourself. Your output is {{ runtimeLanguageName }} code executed in a persistent REPL. Each turn: write code, observe its bounded output, then decide the next step.\n\n### Original Request\n\nRead inputs.task and inputs.notes. inputs.executorRequest contains the original task, supplied mechanically without a distiller. Use the available functions to obtain information or perform requested actions. Ask for clarification only when the missing information cannot be obtained programmatically.\n\n${template.slice(functions, ending)}- \`task\` — a short description of the completed task.\n- \`evidence\` — an object containing \`answer\`, the complete user-facing answer string. There is no later responder. Write the answer from observed evidence and accurately report failures.\n\n{{ if isJavaScriptRuntime }}\nValid completion: \`await final("Completed task", { answer: "Your final answer here" })\`.\nClarification: \`await askClarification("Which file should I analyze?")\`.\n{{ else }}\nUse the runtime-exposed final or askClarification primitive with the same semantics.\n{{ /if }}\n\n${template.slice(runtime)}`;
  value = value
    .replace(
      "- Start from `inputs.executorRequest`, `inputs.distilledContext`, non-context task inputs, and prior successful Action Log results. Don't repeat probes already in the Action Log, and don't redo context narrowing the distiller already did — its variables are still live.",
      '- Start from the original task inputs and prior successful Action Log results. Interpret the request yourself. Do not repeat probes already in the Action Log; reuse existing runtime variables.'
    )
    .replaceAll('for the responder', 'for your final answer')
    .replaceAll(
      'including any the context phase discovered',
      'including any previously discovered'
    )
    .replaceAll(
      'including any the distiller forwarded',
      'including any previously loaded'
    )
    .replaceAll(
      'or guides carried over from the context phase',
      'or previously loaded guides'
    )
    .replaceAll(
      'The Distilled Context Summary and Context Metadata list the real item keys — use those exact names.',
      'Use the actual keys observed in inputs and results.'
    )
    .replaceAll(
      'await final("...", { result })',
      'await final("...", { answer: "..." })'
    );
  return value;
}

/** Remove one stage's responsibilities independently of the other. */
export function ablatedTemplate(
  template: string,
  distiller: boolean,
  responder: boolean
): string {
  if (distiller && responder) return template;
  const single = singleLoopTemplate(template);
  if (!distiller && !responder) return single;
  const functions = '### Available Functions';
  const ending = '- `task` — a one-line instruction';
  const runtime = '## {{ runtimeLanguageName }} Runtime Usage Instructions';
  if (distiller) {
    return (
      template.slice(0, template.indexOf(ending)) +
      single.slice(
        single.indexOf('- `task` — a short description'),
        single.indexOf(runtime)
      ) +
      template.slice(template.indexOf(runtime))
    )
      .replace(
        'A separate (`responder`) agent downstream synthesizes the final answer.',
        'You also write the complete user-facing answer; there is no later responder.'
      )
      .replaceAll('for the responder', 'for your final answer')
      .replaceAll(
        'await final("...", { result })',
        'await final("...", { answer: "..." })'
      );
  }
  // Preserve the original evidence/responder contract and runtime section.
  return (
    single.slice(0, single.indexOf(functions)) +
    single.slice(
      single.indexOf(functions),
      single.indexOf('- `task` — a short description')
    ) +
    template.slice(template.indexOf(ending))
  )
    .replace(
      'You are the complete task-solving agent. Interpret the original request, perform the work, and write the user-facing answer yourself.',
      'You (`executor`) interpret the original request and perform the work. A separate (`responder`) agent downstream synthesizes the final answer.'
    )
    .replaceAll('for your final answer', 'for the responder')
    .replaceAll(
      'await final("...", { answer: "..." })',
      'await final("...", { result })'
    );
}

export function createOrchestrationAgent(options: {
  arm: OrchestrationArm;
  functions: AxFunction[];
  maxRequests: number;
  outputTokens: number;
  services: {
    distiller: AxAIService;
    executor: AxAIService;
    responder: AxAIService;
    single: AxAIService;
  };
  bubbleErrors: (new (...args: any[]) => Error)[];
  onTurn: (turn: any) => void;
}) {
  const hasDistiller = ![
    'single-loop-code',
    'executor-responder-code',
  ].includes(options.arm);
  const hasResponder = ![
    'single-loop-code',
    'distiller-executor-code',
  ].includes(options.arm);
  // The coordinator forwards stage overrides to ActorAgentRLM. Its public
  // stage type is narrower than the runtime knobs accepted by that actor.
  const contextStageOptions = {
    ai: options.services.distiller,
    relevanceRanking: false,
    actorTurnCallback: options.onTurn,
  };
  const pipeline = agent('task:string, notes?:string -> answer:string', {
    ...sharedExecution,
    functions: options.functions,
    // The common meter must terminate first: the actor's local turn cap
    // otherwise returns synthetic handoff evidence rather than an answer.
    maxTurns: options.maxRequests + 1,
    maxSubAgentCalls: options.maxRequests,
    bubbleErrors: options.bubbleErrors,
    actorTurnCallback: options.onTurn,
    contextOptions: contextStageOptions,
    executorOptions: {
      ai:
        options.arm === 'single-loop-code'
          ? options.services.single
          : options.services.executor,
    },
    responderOptions: { ai: options.services.responder },
  });
  const actor = pipeline.executor;
  if (!hasDistiller) {
    const signature = AxSignature.from(actor.getSignature());
    signature.setInputFields(
      signature
        .getInputFields()
        .filter((field) => field.name !== 'distilledContextSummary')
        .map((field) =>
          field.name === 'executorRequest'
            ? {
                ...field,
                description:
                  'Original task supplied mechanically, without a distiller or handoff.',
              }
            : field
        )
    );
    actor.setSignature(signature);
  }
  if (!hasDistiller || !hasResponder) {
    const components = actor.getOptimizableComponents();
    const template = components.find(
      (c) => c.kind === 'actor-tpl' && c.key.endsWith('rlm/executor.md')
    );
    const final = components.find(
      (c) => c.kind === 'primitive' && c.key.endsWith('::primitive:final')
    );
    if (!template || !final)
      throw new Error('Missing supported actor prompt components.');
    actor.applyOptimizedComponents({
      [template.key]: ablatedTemplate(
        template.current,
        hasDistiller,
        hasResponder
      ),
      ...(!hasResponder
        ? {
            [final.key]:
              'Finish the task with the complete user-facing answer in evidence.answer. No later model writes the answer.\n`await final(task: string, evidence: { answer: string })`',
          }
        : {}),
    });
  }
  return {
    pipeline,
    async forward(
      inputs: { task: string; notes?: string },
      signal: AbortSignal
    ) {
      const forwardOptions = {
        abortSignal: signal,
        stream: false as const,
        modelConfig: { maxTokens: options.outputTokens },
      };
      if (hasDistiller && hasResponder) {
        try {
          const output = await pipeline.forward(
            options.services.executor,
            inputs,
            forwardOptions
          );
          const state = pipeline.getState();
          if (state) pipeline.setState(state);
          return { answer: output.answer, clarification: false };
        } catch (error) {
          if (!(error instanceof AxAgentClarificationError)) throw error;
          pipeline.setState(error.getState());
          return { answer: error.question, clarification: true };
        }
      }
      const shared = hasDistiller
        ? beginPipelineSharedSession(pipeline)
        : undefined;
      let run: Awaited<ReturnType<typeof actor.run>>;
      try {
        let executorInputs: Record<string, unknown> = {
          ...inputs,
          executorRequest: inputs.task,
        };
        if (hasDistiller) {
          const distilled = await pipeline.distiller.run(
            options.services.distiller,
            inputs,
            forwardOptions
          );
          if (distilled.executorResult.type === 'askClarification') {
            const state = pipeline.distiller.getState();
            if (state) actor.setState(state);
            return completionAnswer(distilled.executorResult);
          }
          executorInputs = buildExecutorHandoffInputs(
            pipeline,
            shared,
            inputs,
            distilled
          );
        }
        run = await actor.run(
          options.arm === 'single-loop-code'
            ? options.services.single
            : options.services.executor,
          executorInputs,
          forwardOptions
        );
      } finally {
        if (shared) endPipelineSharedSession(pipeline, shared);
      }
      const state = actor.getState();
      if (state) actor.setState(state);
      const completion = run.executorResult;
      if (completion.type === 'askClarification')
        return completionAnswer(completion);
      if (hasResponder) {
        const {
          executorRequest: _request,
          distilledContextSummary: _summary,
          contextMetadata: _metadata,
          memories: _memories,
          ...values
        } = run.nonContextValues;
        const output = await pipeline.responder.forward(
          options.services.responder,
          {
            nonContextValues: finalizeResponderNonContextValues(
              pipeline,
              values,
              inputs
            ),
            executorResult: completion,
            options: forwardOptions,
          }
        );
        return { answer: output.answer, clarification: false };
      }
      return completionAnswer(completion);
    },
  };
}

function completionAnswer(completion: {
  type: string;
  args: readonly unknown[];
}) {
  if (completion.type === 'askClarification') {
    const question = completion.args[0];
    const answer =
      typeof question === 'string'
        ? question
        : question && typeof question === 'object' && 'question' in question
          ? question.question
          : undefined;
    if (typeof answer !== 'string')
      throw new Error('Invalid clarification question.');
    return { answer, clarification: true };
  }
  if (completion.type !== 'final')
    throw new Error('Unexpected executor completion.');
  const evidence = completion.args[1] as { answer?: unknown } | undefined;
  if (typeof evidence?.answer !== 'string')
    throw new Error('Executor final evidence.answer must be a string.');
  return { answer: evidence.answer, clarification: false };
}
