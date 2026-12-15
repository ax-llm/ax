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
      'Two single-entry and two seven-entry accounts. Each configuration had to read 16 ledger entries.',
    ],
    [
      'short',
      'One entry',
      'Two accounts with one entry each. Discovery can take more calls than reading the ledger.',
    ],
    [
      'long',
      'Seven entries',
      'Two accounts with seven entries each. Every lookup returns the reference needed for the next one.',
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
    const max = Math.max(...rows.map((r) => r.tools));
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
    ['executor', 'Read the ledger'],
    ['responder', 'Return the total'],
  ].map(([name, action]) => ({
    name: name[0].toUpperCase() + name.slice(1),
    action,
    model: models[`root/${name}`] === 'luna' ? 'Luna' : 'Astra',
  }));
  const { baseline, selected } = selection.validation;
  const money = (x) => `$${x.toFixed(4)}`;
  const promoted = selection.status === 'recommended';
  const outcome = promoted
    ? `The selected plan passed both cases. Estimated cost per task went from ${money(baseline.cost)} to ${money(selected.cost)}.`
    : 'The candidate did not clear validation, so the original ran on the test tasks.';
  const summary = promoted
    ? `Ax recommended ${new Set(stages.map((r) => r.model)).size === 1 ? `${stages[0].model} for all three stages` : 'a combination of Astra and Luna'} for this workload. The ledger check stayed mandatory.`
    : 'Ax kept the original three-stage assignment.';
  return { views, stages, outcome, summary, trials: selection.trials.length };
}
