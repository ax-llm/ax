import { AxAIOpenAIModel, ai } from '../../src/ax/index.js';

export function contextProviders(flags: ReadonlySet<string>) {
  const { OPENAI_API_KEY, TYPESAFE_API_KEY } = process.env;
  if (!flags.has('--live') || !OPENAI_API_KEY)
    throw new Error(
      'Pass --live and set OPENAI_API_KEY for the paid benchmark.'
    );
  if (flags.has('--with-jev') && !TYPESAFE_API_KEY)
    throw new Error('Set TYPESAFE_API_KEY for --with-jev.');
  const luna = ai({
    name: 'openai',
    apiKey: OPENAI_API_KEY,
    config: { model: AxAIOpenAIModel.GPT6Luna, maxTokens: 4096 },
  });
  const modes = [
    { mode: 'luna', decisionOptions: undefined },
    ...(flags.has('--with-jev') && TYPESAFE_API_KEY
      ? [
          {
            mode: 'jev',
            decisionOptions: {
              ai: ai({ name: 'typesafe', apiKey: TYPESAFE_API_KEY }),
            },
          },
        ]
      : []),
    ...(flags.has('--with-openai-decisions')
      ? [
          {
            mode: 'openai-decisions',
            decisionOptions: {
              ai: ai({
                name: 'openai-decisions',
                apiKey: OPENAI_API_KEY,
                config: { model: AxAIOpenAIModel.GPT6Luna },
              }),
            },
          },
        ]
      : []),
  ];
  return { luna, modes };
}
