// ax-example:start
// title: A Luna Agent With an Optional Jev Responder
// group: short-agents
// description: Read a case notice and decide whether to escalate. Pass --with-jev and set TYPESAFE_API_KEY to route the final Boolean to Jev.
// provider: openai, typesafe
// env: OPENAI_API_KEY
// level: intermediate
// order: 35
// ax-example:end
import { AxAIOpenAIModel, agent, ai, fn } from '@ax-llm/ax';

const { OPENAI_API_KEY, TYPESAFE_API_KEY } = process.env;
if (!OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY.');
const luna = ai({
  name: 'openai',
  apiKey: OPENAI_API_KEY,
  config: { model: AxAIOpenAIModel.GPT6Luna },
});

function optionalResponder() {
  if (!process.argv.includes('--with-jev')) return undefined;
  if (!TYPESAFE_API_KEY) throw new Error('Set TYPESAFE_API_KEY for --with-jev.');
  return { ai: ai({ name: 'typesafe', apiKey: TYPESAFE_API_KEY }) };
}

const currentNotice = fn('currentNotice')
  .namespace('cases')
  .description('Read the current case notice. It supersedes earlier notices.')
  .handler(() => 'A supervisor must sign off on this case before clearance.')
  .build();

const review = agent(
  'task:string -> escalate:boolean "Does the current notice require human review?"',
  {
    functions: [currentNotice],
    responderOptions: optionalResponder(),
    maxTurns: 6,
  }
);

const result = await review.forward(luna, {
  task: 'Read the current case notice and decide whether to escalate.',
});
console.log(result);
