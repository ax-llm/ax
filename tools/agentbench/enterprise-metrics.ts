// USD per million tokens, standard service and 30-minute cache writes.
// https://developers.openai.com/api/docs/pricing
// https://developers.openai.com/api/docs/guides/decisions#pricing-and-availability
// https://typesafe.ai/pricing
type Call = {
  ai: string;
  model: string;
  input: number;
  output: number;
  read: number;
  write: number;
};
type Context = Record<
  'tools' | 'namespaces' | 'skills' | 'memories',
  readonly string[]
>;
export function enterpriseMetrics(
  calls: readonly Call[],
  required: Context,
  skills: readonly string[],
  memories: readonly string[],
  preload?: Context
) {
  let input = 0;
  let output = 0;
  let cached = 0;
  let written = 0;
  let decisions = 0;
  let usd = 0;
  for (const c of calls) {
    input += c.input + c.read + c.write;
    output += c.output;
    written += c.write;
    cached += c.read;
    if (c.ai !== 'OpenAI') decisions++;
    if (c.ai === 'Typesafe' && c.model.startsWith('jev-'))
      usd += c.input * 0.042;
    else if (
      (c.ai === 'OpenAI' || c.ai === 'OpenAI Decisions') &&
      c.model === 'gpt-6-luna'
    ) {
      usd += c.input * 0.1 + c.read * 0.01 + c.write * 0.125;
      if (c.ai === 'OpenAI') usd += c.output * 0.5;
    } else throw new Error(`Missing benchmark prices for ${c.ai}/${c.model}`);
  }
  const excess = (loaded: readonly string[], needed: readonly string[]) =>
    loaded.filter((id) => !needed.includes(id)).length;
  const exact = (actual: readonly string[], needed: readonly string[]) =>
    actual.length === needed.length && needed.every((x) => actual.includes(x));
  return {
    generations: calls.length - decisions,
    decisions,
    input,
    cached,
    written,
    output,
    estimatedUsd: Number((usd / 1e6).toFixed(9)),
    extraSkills: excess(skills, required.skills),
    extraMemories: excess(memories, required.memories),
    extraContracts: excess(preload?.tools ?? [], required.tools),
    exactPreload: preload
      ? (['namespaces', 'tools', 'skills', 'memories'] as const).every((key) =>
          exact(preload[key], required[key])
        )
      : undefined,
  };
}
