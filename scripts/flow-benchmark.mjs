// Build each displayed value from the same recorded requests. Fail the site
// build if a variant, workload or observation goes missing.
export function summarizeFlowBenchmark({ selection, runs }) {
  const formats = [
    ['luna', 'Luna'],
    ['jev', 'Luna + Jev'],
    ['openai-decisions', 'Luna + OpenAI Decisions'],
    ['astra', 'Astra'],
    ['optimized', 'AxFlow plan'],
  ];
  const workloads = [
    [
      'all',
      'All tasks',
      'Two customers had one entry each. The other two had seven each.',
    ],
    ['short', 'One entry', 'Two customers had just one entry to check.'],
    [
      'long',
      'Seven entries',
      'Two customers had seven entries each. Each entry pointed to the next one.',
    ],
  ];
  if (!selection?.validation || runs.length !== 20)
    throw new Error('Incomplete AxFlow experiment');
  const views = workloads.map(([kind, label, description]) => {
    const samples = runs.filter((r) => kind === 'all' || r.kind === kind);
    const cases = kind === 'all' ? 4 : 2;
    const rows = formats.map(([mode, label]) => {
      const group = samples.filter((r) => r.mode === mode);
      if (
        group.length !== cases ||
        new Set(group.map((r) => r.seed)).size !== cases ||
        group.some(
          (r) =>
            !r.verified || !Number.isFinite(r.tokens) || !Number.isFinite(r.ms)
        )
      )
        throw new Error(`Unverified benchmark rows for ${mode}`);
      const total = (key) => group.reduce((n, r) => n + r[key], 0);
      return {
        mode,
        label,
        passed: group.filter((r) => r.pass).length,
        tools: total('tools'),
        tokens: Math.round(total('tokens') / cases),
        seconds: total('ms') / cases / 1000,
        price: group.every((r) => r.usd !== null)
          ? `$${(total('usd') / cases).toFixed(4)}`
          : 'Unavailable',
      };
    });
    const max = Math.max(
      ...rows
        .filter((r) => ['luna', 'jev', 'openai-decisions'].includes(r.mode))
        .map((r) => r.tools)
    );
    return {
      label,
      description,
      cases,
      rows: rows.map((r) => ({
        ...r,
        width: Math.round((100 * r.tools) / max),
      })),
    };
  });
  const models = selection.plan?.physical.default.models ?? {};
  const stages = [
    ['distiller', 'Identify the task'],
    ['executor', 'Check the entries'],
    ['responder', 'Return the total'],
  ].map(([name, action]) => ({
    action,
    model: models[`root/${name}`] === 'luna' ? 'Luna' : 'Astra',
  }));
  return { views, stages, trials: selection.trials.length };
}
