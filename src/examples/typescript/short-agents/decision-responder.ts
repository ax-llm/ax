// ax-example:start
// title: A Luna Agent With a Jev Responder
// group: short-agents
// description: Luna retrieves a current notice and Jev decides whether it requires human review.
// provider: openai, typesafe
// env: OPENAI_API_KEY, TYPESAFE_API_KEY
// level: intermediate
// order: 35
// ax-example:end
import {
  AxAgentTurnLimitError,
  AxAIOpenAIModel,
  agent,
  ai,
  fn,
} from '@ax-llm/ax';

const { OPENAI_API_KEY, TYPESAFE_API_KEY } = process.env;
if (!OPENAI_API_KEY || !TYPESAFE_API_KEY) {
  throw new Error('Set OPENAI_API_KEY and TYPESAFE_API_KEY.');
}

const luna = ai({ name: 'openai', apiKey: OPENAI_API_KEY });
const jev = ai({ name: 'typesafe', apiKey: TYPESAFE_API_KEY });
const currentNotice = fn('currentNotice')
  .namespace('cases')
  .description('Read the current case notice. It supersedes earlier notices.')
  .handler(() => 'A supervisor must sign off on this case before clearance.')
  .build();

const review = agent(
  'task:string -> escalate:boolean "Does the current notice require human review?"',
  {
    functions: [currentNotice],
    responderOptions: { ai: jev },
    maxTurns: 6,
  }
);

try {
  const result = await review.forward(
    luna,
    { task: 'Read the current case notice and decide whether to escalate.' },
    { model: AxAIOpenAIModel.GPT6Luna, modelConfig: { maxTokens: 4096 } }
  );
  console.log(result);
} catch (error) {
  if (!(error instanceof AxAgentTurnLimitError)) throw error;
  // An incomplete run carries no decision. Never treat it as clearance.
  console.error(error.message);
  process.exitCode = 1;
}
