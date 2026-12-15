import type { AxAgent } from './coordinator.js';

// Passed only to agent-derived functions. It is neither an input field nor
// serialized continuation state.
export const evaluationKey = Symbol('AxAgentEvaluation');

export function evaluationFor(options?: object): EvaluationState | undefined {
  return (options as { [evaluationKey]?: EvaluationState } | undefined)?.[
    evaluationKey
  ];
}

function capture(pipeline: AxAgent<any, any>) {
  // Keep the original mutable objects detached. Each example gets fresh
  // prompt sets (with presets) from setState, without probing a new runtime.
  const stages = [pipeline.distiller, pipeline.executor].map((actor: any) => ({
    actor,
    state: actor.state,
    stateError: actor.stateError,
    discovery: actor.currentDiscoveryPromptState,
    skills: actor.currentSkillsPromptState,
    mcp: actor._activeMCPExecutionContext,
    event: actor._activeEventContext,
    description: actor.actorProgram.getSignature().getDescription(),
    instruction: actor.actorProgram.getInstruction(),
  }));
  return () => {
    for (const snapshot of stages) {
      const { actor } = snapshot;
      actor.state = snapshot.state;
      actor.stateError = snapshot.stateError;
      actor.currentDiscoveryPromptState = snapshot.discovery;
      actor.currentSkillsPromptState = snapshot.skills;
      actor._activeMCPExecutionContext = snapshot.mcp;
      actor._activeEventContext = snapshot.event;
      actor.actorProgram.setDescription(snapshot.description);
      if (snapshot.instruction === undefined)
        actor.actorProgram.clearInstruction();
      else actor.actorProgram.setInstruction(snapshot.instruction);
    }
  };
}

/** One example can call the same child more than once. Keep its temporary
 * conversation between those calls, restoring the real one after each call.
 * Never reset an unused child, which may be working for another caller. */
export class EvaluationState {
  private readonly conversations = new WeakMap<
    AxAgent<any, any>,
    ReturnType<typeof capture>
  >();

  enter(pipeline: AxAgent<any, any>): () => void {
    const restore = capture(pipeline);
    try {
      const resume = this.conversations.get(pipeline);
      if (resume) resume();
      else {
        pipeline.distiller.setState(undefined);
        pipeline.executor.setState(undefined);
      }
    } catch (error) {
      restore();
      throw error;
    }
    return () => {
      try {
        this.conversations.set(pipeline, capture(pipeline));
      } finally {
        restore();
      }
    };
  }
}
