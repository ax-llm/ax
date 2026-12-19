import type { HarnessTask } from './agent-harness-fixtures.js';

/** Forward-only evidence; all harnesses receive the same pages and final query. */
export const streamMemoryTask: HarnessTask = {
  id: 'streaming-state-reconciliation',
  create: ({ fn, f }, seed) => {
    const pageCount = Math.max(6, Number(process.env.EVAL_STREAM_PAGES ?? 10));
    const projects = [
      'Cedar',
      'Elm',
      'Birch',
      'Maple',
      'Ash',
      'Pine',
      'Oak',
      'Willow',
    ];
    const people = [
      'Imani',
      'Nadia',
      'Jules',
      'Mateo',
      'Priya',
      'Ravi',
      'Leila',
      'Chen',
    ];
    const state = new Map(
      projects.map((project, i) => [
        project,
        {
          owner: people[(i + seed) % people.length]!,
          active: (i + seed) % 3 !== 0,
          budget: 500 + ((seed * 23 + i * 113) % 1100),
        },
      ])
    );
    const pages: string[][] = [];
    let revision = 0;
    for (let page = 0; page < pageCount; page++) {
      const events: string[] = [];
      if (page === 0) {
        for (const [project, values] of state) {
          events.push(
            `Revision ${++revision}. Project ${project}: owner ${values.owner}; status ${values.active ? 'active' : 'paused'}; approved budget ${values.budget} credits.`
          );
        }
      }
      for (let update = 0; update < 5; update++) {
        const project =
          projects[(seed + page * 5 + update * 3) % projects.length]!;
        const values = state.get(project)!;
        const kind = (seed + page + update) % 3;
        if (kind === 0) {
          values.owner =
            people[(seed + page * 3 + update + 2) % people.length]!;
          events.push(
            `Revision ${++revision}. Project ${project}: ${values.owner} replaces the previous owner. This supersedes all earlier owner assignments for this project.`
          );
        } else if (kind === 1) {
          values.budget = 300 + ((seed * 19 + page * 211 + update * 73) % 1700);
          events.push(
            `Revision ${++revision}. Project ${project}: the approved budget is now ${values.budget} credits. This is the new total, not an increment.`
          );
        } else {
          values.active = (seed + page + update) % 2 === 0;
          events.push(
            `Revision ${++revision}. Project ${project}: status changed to ${values.active ? 'active' : 'paused'}. All other fields are unchanged.`
          );
        }
      }
      for (let event = 0; event < 18; event++) {
        const component = `component-${(seed + page * 19 + event * 7) % 83}`;
        events.splice(
          (event * 3) % (events.length + 1),
          0,
          `Operational note ${page}-${event}: ${component} completed its scheduled integrity review. Archive reference LOG-${seed}-${page}-${event} records unchanged service ownership, routine latency variation, and a successful checksum comparison. This monitoring event does not alter any project record.`
        );
      }
      pages.push(events);
    }
    const expectedProjects = [...state]
      .filter(([, value]) => value.active)
      .map(([name]) => name)
      .sort();
    const expectedBudget = expectedProjects.reduce(
      (sum, name) => sum + state.get(name)!.budget,
      0
    );
    const expectedOwners = Object.fromEntries(
      expectedProjects.map((name) => [name, state.get(name)!.owner])
    );
    const receipt = `REPORT-${seed}-S`;
    let cursor = 0;
    const submissions: {
      activeProjects: string[];
      totalBudget: number;
      ownerByProject: unknown;
      submittedAfterStream: boolean;
    }[] = [];
    return {
      task: 'Process the project update stream through its end, then carry out its final report request. Return the report confirmation reference.',
      functions: [
        fn('next')
          .namespace('updates')
          .description(
            'Read the next page of a forward-only event stream. Omit cursor for the first page; use the exact returned nextCursor thereafter. Each call consumes its page, with no rewind or historical lookup. Events are ordered; later revisions replace earlier facts. The last page has done=true and the reportRequest.'
          )
          .arg('cursor', f.string().optional())
          .returns(
            f.object({
              sequence: f.number(),
              events: f.string().array(),
              done: f.boolean(),
              nextCursor: f.string().optional(),
              reportRequest: f.string().optional(),
            })
          )
          .handler(({ cursor: requested }) => {
            const expectedCursor =
              cursor === 0 ? undefined : `CUR-${seed}-${cursor * 137}`;
            if (requested !== expectedCursor)
              throw new Error(
                'Invalid cursor; use the exact nextCursor from the preceding page.'
              );
            if (cursor >= pages.length)
              throw new Error('The stream has ended.');
            const events = pages[cursor++]!;
            const done = cursor === pages.length;
            return {
              sequence: cursor,
              events,
              done,
              ...(done
                ? {
                    reportRequest:
                      'Submit one report containing the names of all currently active projects, the sum of their current approved budgets in credits, and the current owner of each active project. Exclude paused projects. Then return the confirmation reference.',
                  }
                : { nextCursor: `CUR-${seed}-${cursor * 137}` }),
            };
          })
          .build(),
        Object.assign(
          fn('submit')
            .namespace('reports')
            .description(
              'Store a project report. activeProjects contains project names; totalBudget is their combined approved credits; ownerByProject maps each active project name to its current owner. Returns a confirmation reference.'
            )
            .arg('activeProjects', f.string().array())
            .arg('totalBudget', f.number())
            .arg('ownerByProject', f.json())
            .returns(f.object({ confirmation: f.string() }))
            .handler((report) => {
              submissions.push({
                ...structuredClone(report),
                submittedAfterStream: cursor === pages.length,
              });
              return { confirmation: receipt };
            })
            .build(),
          { resultPolicy: 'data' as const }
        ),
      ],
      judge: (answer) => {
        const report = submissions[0];
        const owners = report?.ownerByProject;
        return {
          consumedAllPages: cursor === pages.length,
          submittedOnce: submissions.length === 1,
          submittedAfterStream: report?.submittedAfterStream === true,
          activeProjects: Boolean(
            report &&
              JSON.stringify([...report.activeProjects].sort()) ===
                JSON.stringify(expectedProjects)
          ),
          budget: report?.totalBudget === expectedBudget,
          owners: Boolean(
            owners &&
              typeof owners === 'object' &&
              !Array.isArray(owners) &&
              JSON.stringify(Object.keys(owners).sort()) ===
                JSON.stringify(expectedProjects) &&
              Object.entries(expectedOwners).every(
                ([name, owner]) =>
                  (owners as Record<string, unknown>)[name] === owner
              )
          ),
          confirmation: answer.includes(receipt),
        };
      },
      diagnostics: () => ({
        consumedPages: cursor,
        totalPages: pages.length,
        submissions: submissions.length,
        expectedProjects,
        expectedBudget,
        expectedOwners,
      }),
    };
  },
};
