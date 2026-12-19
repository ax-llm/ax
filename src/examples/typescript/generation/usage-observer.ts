// ax-example:start
// title: Centralized Usage Observer
// group: generation
// description: Applies one execution policy and attributes completed model calls to a tenant, user, and request.
// provider: openai
// env: OPENAI_API_KEY, OPENAI_APIKEY
// level: intermediate
// order: 45
// ax-example:end
import {
  AxAIOpenAIModel,
  AxExecutionDeniedError,
  type AxUsageEvent,
  ai,
  axGlobals,
} from '@ax-llm/ax';

const apiKey = process.env.OPENAI_API_KEY ?? process.env.OPENAI_APIKEY;
if (!apiKey) {
  throw new Error('Set OPENAI_API_KEY or OPENAI_APIKEY to run this example.');
}

const events: Readonly<AxUsageEvent>[] = [];
axGlobals.beforeExecution = ({ context }) =>
  context.userId !== 'suspended-user';
axGlobals.onUsage = (event) => {
  // In production, enqueue this synchronously and persist it out of band.
  events.push(event);
};

const llm = ai({
  name: 'openai',
  apiKey,
  config: { model: AxAIOpenAIModel.GPT54Mini, temperature: 0 },
  options: {
    usageContext: {
      tenantId: 'tenant-42',
      feature: 'support-chat',
      attributes: { environment: 'example' },
    },
  },
});

try {
  const request = {
    chatPrompt: [
      { role: 'user' as const, content: 'Reply with one short greeting.' },
    ],
  };
  try {
    await llm.chat(request, { usageContext: { userId: 'suspended-user' } });
    throw new Error('Expected the execution guard to block this call.');
  } catch (error) {
    if (!(error instanceof AxExecutionDeniedError)) throw error;
  }
  await llm.chat(request, {
    stream: false,
    usageContext: {
      userId: 'user-7',
      requestId: crypto.randomUUID(),
    },
  });
  console.log(JSON.stringify(events, null, 2));
} finally {
  axGlobals.beforeExecution = undefined;
  axGlobals.onUsage = undefined;
}
