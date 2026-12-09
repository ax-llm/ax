// ax-example:start
// title: TypeScript Stage Routing
// group: short-agents
// description: Reads the stage identity Ax attaches to every agent model call to send executor turns to a stronger model and the distiller and responder to a cheaper one, logging each call's stage and turn.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: intermediate
// order: 45
// ax-example:end
import {
  AxAIOpenAIModel,
  type AxAIService,
  AxJSRuntime,
  agent,
  ai,
} from '@ax-llm/ax';

const apiKey = process.env.OPENAI_API_KEY ?? process.env.OPENAI_APIKEY;
if (!apiKey) throw new Error('Set OPENAI_APIKEY to run this example.');

const strong = ai({
  name: 'openai',
  apiKey,
  config: { model: AxAIOpenAIModel.GPT55 },
});
const cheap = ai({
  name: 'openai',
  apiKey,
  config: { model: AxAIOpenAIModel.GPT54Mini },
});

// Every distiller, executor and responder call carries options.stageIdentity:
// { agentId, stage, componentId, turn, runId? }. Route on it instead of
// reading the prompt.
const routed = new Proxy(cheap, {
  get(target, prop, receiver) {
    if (prop !== 'chat') return Reflect.get(target, prop, receiver);
    const chat: AxAIService['chat'] = (req, options) => {
      const identity = options?.stageIdentity;
      console.log(
        `${identity?.agentId ?? '-'} ${identity?.stage ?? 'other'} turn ${identity?.turn ?? '-'}`
      );
      const service: AxAIService =
        identity?.stage === 'executor' ? strong : cheap;
      return service.chat(req, options);
    };
    return chat;
  },
}) as AxAIService;

const analyst = agent(
  'question:string, notes:string -> answer:string "One short sentence"',
  {
    contextFields: ['notes'],
    runtime: new AxJSRuntime(),
  }
);

const result = await analyst.forward(
  routed,
  {
    question: 'Which region grew fastest?',
    notes:
      'Q1 revenue: north 120, south 80, west 95. Q2 revenue: north 126, south 104, west 99.',
  },
  { usageContext: { runId: 'stage-routing-demo' } }
);
console.log(result.answer);
