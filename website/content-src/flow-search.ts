const bindings = { revision: 'ledger-v1', models: { luna } }
const result = await optimize(ledgerAgent, {
  ...bindings,
  ai: astra,
  createProgram: createIsolatedLedgerAgent,
  replaySafe: true,
  examples, validationExamples,
  metric: gradeSettlement,
  objective: 'cost',
  price: costInUSD,
  constraints: {
    requiredPaths: ['root/executor'],
    minQuality: 1,
  },
  budget: { maxEvaluations: 20 },
})

// Inspect the result. Applying a plan leaves the original intact.
console.table(result.validation)
const candidate = result.plan
  ? axApplyExecutionPlan(ledgerAgent, result.plan, bindings)
  : ledgerAgent
