import {
  type AxAgentEvalTask,
  type AxAgentFunction,
  AxAIGoogleGeminiModel,
  AxJSRuntime,
  type AxOptimizedProgramImpl,
  agent,
  ai,
  axDeserializeOptimizedProgram,
  axSerializeOptimizedProgram,
  f,
  fn,
} from '@ax-llm/ax';

const googleApiKey = process.env.GOOGLE_APIKEY;
const optimizationBudget = 24;

type SupportInput = {
  ticket: string;
};

type SupportOutput = {
  workaround: 'fallback' | 'none';
  escalate: boolean;
  priority: 'low' | 'normal' | 'urgent';
};

type ToolCall = {
  qualifiedName: string;
  arguments: Record<string, unknown>;
  result?: unknown;
  error?: string;
};

type SupportEnvironment = {
  tools: AxAgentFunction[];
  callLog: ToolCall[];
};

type SupportRun = {
  result: SupportOutput;
  toolCalls: string[];
};

const accounts = {
  acme: {
    accountId: 'acct_acme',
    name: 'Acme Manufacturing',
    plan: 'enterprise',
    health: 'red',
    owner: 'Mina',
  },
  orbit: {
    accountId: 'acct_orbit',
    name: 'Orbit Labs',
    plan: 'growth',
    health: 'green',
    owner: 'Sam',
  },
} as const;

const incidents = {
  acct_acme: {
    incidentId: 'inc_acme_17',
    status: 'open',
    impact: 'Checkout API returns intermittent 502 errors for EU traffic.',
    workaround: 'Route EU checkout traffic through the fallback gateway.',
  },
  acct_orbit: {
    incidentId: 'inc_orbit_02',
    status: 'resolved',
    impact: 'A scheduled export was delayed by 9 minutes.',
    workaround: 'No action needed; export has completed.',
  },
} as const;

function createSupportEnvironment(): SupportEnvironment {
  const callLog: ToolCall[] = [];
  const accountEntries = Object.values(accounts);
  const normalizeAlias = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  const resolveAccount = (raw: unknown) => {
    const value = String(raw ?? '')
      .trim()
      .toLowerCase();
    const normalizedValue = normalizeAlias(value);
    if (!value) return undefined;

    const bySlug = accounts[value as keyof typeof accounts];
    if (bySlug) return bySlug;

    const byName = accountEntries.find(
      (account) => account.name.toLowerCase() === value
    );
    if (byName) return byName;

    return accountEntries.find((account) =>
      [
        account.accountId.toLowerCase(),
        account.name.toLowerCase(),
        normalizeAlias(account.name),
      ].some(
        (alias) => alias === value || normalizeAlias(alias) === normalizedValue
      )
    );
  };

  const record = async <T>(
    qualifiedName: string,
    args: Record<string, unknown>,
    run: () => Promise<T>
  ): Promise<T> => {
    try {
      const result = await run();
      callLog.push({ qualifiedName, arguments: args, result });
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      callLog.push({ qualifiedName, arguments: args, error: message });
      throw error;
    }
  };

  const tools = [
    fn('lookupAccount')
      .namespace('support')
      .description(
        'Look up an account by customer slug, account name, or accountId. Returns accountId, name, plan, health, and owner.'
      )
      .arg(
        'slug',
        f.string(
          'Lowercase customer slug, exact account name, or accountId, such as acme, Acme Manufacturing, or acct_acme'
        )
      )
      .returns(
        f.object({
          accountId: f.string('Stable account identifier'),
          name: f.string('Customer display name'),
          plan: f.string('Customer plan'),
          health: f.string('Current account health'),
          owner: f.string('Customer owner name'),
        })
      )
      .handler(async ({ slug }) =>
        record('support.lookupAccount', { slug }, async () => {
          const account = resolveAccount(slug);
          if (!account) throw new Error(`Unknown account: ${slug}`);
          return account;
        })
      )
      .build(),
    fn('lookupIncident')
      .namespace('support')
      .description(
        'Look up the latest incident by accountId. Returns incident status, impact, and workaround.'
      )
      .arg(
        'accountId',
        f.string('Account identifier returned by lookupAccount')
      )
      .returns(
        f.object({
          incidentId: f.string('Incident identifier'),
          status: f.string('Incident status'),
          impact: f.string('Customer-facing impact'),
          workaround: f.string('Current workaround or next step'),
        })
      )
      .handler(async ({ accountId }) =>
        record('support.lookupIncident', { accountId }, async () => {
          const key = String(accountId).trim() as keyof typeof incidents;
          const incident = incidents[key];
          if (!incident) throw new Error(`Unknown accountId: ${accountId}`);
          return incident;
        })
      )
      .build(),
  ];

  return { tools, callLog };
}

// docs:start agent-optimization
function buildSupportAgent(env: SupportEnvironment) {
  return agent(
    'ticket:string -> workaround:class "fallback, none", escalate:boolean, priority:class "low, normal, urgent"',
    {
      ai: studentAI,
      judgeAI: teacherAI,
      runtime: new AxJSRuntime(),
      contextFields: [],
      functions: env.tools,
      maxTurns: 5,
      executorOptions: {
        description: [
          'Determine the current workaround, escalation and priority from account and incident data.',
          'An open production incident requires escalation and urgent priority.',
          'A resolved incident needs no workaround, no escalation and normal priority.',
          'Use fallback for the fallback gateway and none when no workaround is needed.',
        ].join('\n'),
        thinkingTokenBudget: 'none',
        showThoughts: false,
      },
      responderOptions: {
        description:
          'Return the support decision using only facts returned by the actor.',
      },
    }
  );
}

const urgent = {
  priority: 'urgent',
  workaround: 'fallback',
  escalate: true,
} as const;
const resolved = {
  priority: 'normal',
  workaround: 'none',
  escalate: false,
} as const;

function task(
  ticket: string,
  expectedOutput: SupportOutput
): AxAgentEvalTask<SupportInput> {
  return {
    input: { ticket },
    criteria: 'Return the correct workaround, escalation and priority.',
    expectedOutput,
  };
}

const optimizationTasks = [
  task('Acme says EU checkout is failing. What should we do?', urgent),
  task(
    'Orbit asks whether the latest export incident still needs action.',
    resolved
  ),
  task('Check the current incident response for Orbit Labs.', resolved),
];

const heldOutTask = task(
  'A support lead needs the current workaround for Acme Manufacturing and whether this should be escalated.',
  urgent
);

// The UI renders advice from these three fields. A negated keyword in prose,
// a mere tool invocation or a failed lookup earns no credit by itself.
function scoreDecision(
  actual: SupportOutput | undefined,
  expected: SupportOutput
) {
  return actual?.priority === expected.priority &&
    actual.workaround === expected.workaround &&
    actual.escalate === expected.escalate
    ? 1
    : 0;
}

if (process.argv.includes('--audit-only')) {
  const rejected: SupportOutput[] = [
    resolved,
    { ...urgent, escalate: false },
    { ...urgent, workaround: 'none' },
    { ...urgent, priority: 'low' },
  ];
  if (
    scoreDecision(urgent, urgent) !== 1 ||
    rejected.some((value) => scoreDecision(value, urgent) !== 0)
  ) {
    throw new Error('Incorrect support decision accepted');
  }
  console.log('Support decision probes passed');
  process.exit(0);
}

if (!googleApiKey) {
  console.error('GOOGLE_APIKEY is required');
  process.exit(1);
}

const studentAI = ai({
  name: 'google-gemini',
  apiKey: googleApiKey,
  config: {
    model: AxAIGoogleGeminiModel.Gemini35Flash,
    temperature: 0.2,
    maxTokens: 700,
  },
});

const teacherAI = ai({
  name: 'google-gemini',
  apiKey: googleApiKey,
  config: {
    model: AxAIGoogleGeminiModel.Gemini35Flash,
    temperature: 0.3,
    maxTokens: 700,
  },
});

function scoreHeldOutRun(run: SupportRun) {
  return scoreDecision(run.result, urgent);
}

async function forwardHeldOut(
  optimizedProgram?: AxOptimizedProgramImpl
): Promise<SupportRun> {
  const env = createSupportEnvironment();
  const assistant = buildSupportAgent(env);
  if (optimizedProgram) {
    assistant.applyOptimization(optimizedProgram);
  }

  const result = await assistant.forward(studentAI, heldOutTask.input);
  return {
    result,
    toolCalls: env.callLog.map((call) => call.qualifiedName),
  };
}

function summarizeRun(run: SupportRun) {
  return {
    workaround: run.result.workaround,
    escalate: run.result.escalate,
    priority: run.result.priority,
    toolCalls: run.toolCalls,
    score: scoreHeldOutRun(run).toFixed(2),
  };
}

const baselineRun = await forwardHeldOut();
console.log('Baseline:', summarizeRun(baselineRun));

const trainingEnv = createSupportEnvironment();
const trainingAgent = buildSupportAgent(trainingEnv);
const optimizationResult = await trainingAgent.optimize(optimizationTasks, {
  metric: ({ prediction, example }) =>
    scoreDecision(
      (prediction as { output?: SupportOutput }).output,
      example.expectedOutput as SupportOutput
    ),
  bootstrap: true,
  maxMetricCalls: optimizationBudget,
});

if (!optimizationResult.optimizedProgram) {
  throw new Error('Agent optimization did not produce an optimized program.');
}

const savedArtifact = axSerializeOptimizedProgram(
  optimizationResult.optimizedProgram
);
const candidateProgram = axDeserializeOptimizedProgram(savedArtifact);
const optimizedRun = await forwardHeldOut(candidateProgram);
// docs:end agent-optimization

if (scoreHeldOutRun(optimizedRun) < scoreHeldOutRun(baselineRun)) {
  throw new Error(
    'Optimization produced a worse held-out run. Artifact not saved; rerun with a larger metric budget if needed.'
  );
}

const restoredRun = await forwardHeldOut(
  axDeserializeOptimizedProgram(savedArtifact)
);
console.log('Optimized:', summarizeRun(restoredRun));
console.log('Artifact ready for storage:', Object.keys(savedArtifact));
