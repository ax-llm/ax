// ax-example:start
// title: TypeScript Decision Routing
// group: flows
// description: Combines Jev’s reading of a ticket with a payment failure count in code and drafts a reply with OpenAI only for routine cases.
// provider: typesafe, openai
// env: TYPESAFE_API_KEY, TYPESAFE_APIKEY, OPENAI_API_KEY, OPENAI_APIKEY
// level: intermediate
// order: 45
// ax-example:end
import { ai, ax, flow } from '@ax-llm/ax';

const typesafeKey = process.env.TYPESAFE_API_KEY ?? process.env.TYPESAFE_APIKEY;
const openaiKey = process.env.OPENAI_API_KEY ?? process.env.OPENAI_APIKEY;
if (!typesafeKey || !openaiKey) {
  throw new Error(
    'Set TYPESAFE_API_KEY and OPENAI_API_KEY to run this example.'
  );
}

const decisionModel = ai({ name: 'typesafe', apiKey: typesafeKey });
const writer = ai({ name: 'openai', apiKey: openaiKey });
const triage = ax(
  'ticket:string -> blocked:boolean(evidence, threshold 0.9) "Does the customer report that checkout is blocked?", topic:class "checkout, delivery, returns"'
);

// Keep the metric out of both prompts. The application owns this policy.
const support = flow({
  signature:
    'ticket:string, failuresIn5m:number -> escalate:boolean, reply?:string',
  decisionModel,
})
  .node('triage', triage)
  .node(
    'draft',
    'ticket:string, topic:string, blocked:boolean -> reply:string "Acknowledge the issue in one sentence without promising a fix."'
  )
  .executeFields('triage', { ticket: 'ticket' })
  .map((state) => ({
    ...state,
    escalate: state.triageResult.blocked.value && state.failuresIn5m >= 5,
  }))
  .branch((state) => state.escalate)
  .when(false)
  .execute('draft', ({ ticket, triageResult }) => ({
    ticket,
    topic: triageResult.topic,
    blocked: triageResult.blocked.value,
  }))
  .merge()
  .returns(({ escalate, draftResult }) => ({
    escalate,
    reply: draftResult?.reply,
  }));

// The plan describes possible routes. The run shows which calls we paid for.
const plan = support.getExecutionPlan({ detail: true });
console.dir(plan.operations, { depth: null });
const result = await support.forward(
  writer,
  { ticket: 'I click Pay and nothing happens.', failuresIn5m: 5 },
  {
    onRun: ({ events, usage }) => {
      console.table(events.filter((event) => event.status !== 'started'));
      console.log(usage);
    },
  }
);
console.log(result);
