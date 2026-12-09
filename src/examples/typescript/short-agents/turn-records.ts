// ax-example:start
// title: TypeScript Turn Records For Training
// group: short-agents
// description: Records every model call an agent run makes with onTurnRecord (the exact prompt, the reply, whether Ax accepted it, the correction it sent back, and what the executed code returned) and writes the accepted executor turns as chat-format training examples.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: intermediate
// order: 46
// ax-example:end
import { appendFileSync } from 'node:fs';
import {
  AxAIOpenAIModel,
  AxJSRuntime,
  type AxTurnRecord,
  agent,
  ai,
} from '@ax-llm/ax';

const apiKey = process.env.OPENAI_API_KEY ?? process.env.OPENAI_APIKEY;
if (!apiKey) throw new Error('Set OPENAI_APIKEY to run this example.');

const llm = ai({
  name: 'openai',
  apiKey,
  config: { model: AxAIOpenAIModel.GPT54Mini },
});

const analyst = agent(
  'question:string, notes:string -> answer:string "One short sentence"',
  {
    contextFields: ['notes'],
    runtime: new AxJSRuntime(),
  }
);

// One record per model call, in call order. Ax awaits the callback, and an
// error thrown here ends the run.
const records: AxTurnRecord[] = [];
const result = await analyst.forward(
  llm,
  {
    question: 'Which region grew fastest?',
    notes:
      'Q1 revenue: north 120, south 80, west 95. Q2 revenue: north 126, south 104, west 99.',
  },
  {
    usageContext: { runId: 'turn-records-demo' },
    onTurnRecord: (record) => {
      records.push(record);
    },
  }
);
console.log(result.answer);

for (const record of records) {
  const { stage, turn } = record.identity;
  const verdict = record.accepted
    ? 'accepted'
    : `refused: ${record.correction ?? ''}`;
  const ran = record.execution
    ? ` -> ${record.execution.isError ? 'error' : 'ran'}`
    : '';
  console.log(`${stage} turn ${turn}: ${verdict}${ran}`);
}

// Accepted executor turns whose code ran without an error, as chat-format
// supervised fine-tuning rows: the prompt Ax sent, then the reply it took.
const contract = analyst.getReplyContract('executor');
console.log(`executor replies carry the ${contract.codeFieldName} field`);
const file = 'turn-records.jsonl';
for (const record of records) {
  if (record.identity.stage !== 'executor') continue;
  if (!record.accepted || record.execution?.isError) continue;
  const messages = [
    ...record.messages,
    { role: 'assistant', content: record.reply },
  ];
  appendFileSync(file, `${JSON.stringify({ messages })}\n`);
}
console.log(`wrote the accepted executor turns to ${file}`);
