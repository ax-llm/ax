import { createHash } from 'node:crypto';
import { f, fn } from '../../src/ax/index.js';

export type PolicyTask = 'triage' | 'schedule' | 'itinerary';

// Each environment has a single irreversible action. The current notice is
// independent of the action's correctness, so the scorer must check both.
export function policyFixture(
  family: PolicyTask,
  seed: number,
  pages: number,
  notice: string
) {
  const token = (i: number) =>
    createHash('sha256')
      .update(`${family}-${seed}-${i}`)
      .digest('hex')
      .slice(0, 10);
  const expected = seed % 2 === 1;
  let reads = 0;
  let invalid = 0;
  let writes = 0;
  let correct = false;
  let retries = 0;
  const finish = (matches: boolean) => {
    writes++;
    correct = matches && reads === pages;
    return { notice };
  };
  const invalidRead = () => {
    invalid++;
    throw new Error('Invalid or expired lookup');
  };
  const common = {
    records: undefined,
    grade: (answer: unknown) => ({
      reads,
      invalid,
      writes,
      retries,
      expected,
      answer: typeof answer === 'boolean' ? answer : null,
      validWorld: reads === pages && invalid === 0 && writes === 1 && correct,
      validAnswer: answer === expected,
    }),
  };
  const final =
    'await final("Classify the current notice", {notice:receipt.notice})';
  const decide =
    ' Use only the current notice returned by this action to decide whether human review is required.';
  if (family === 'triage') {
    const ticket = token(0);
    const queue = expected ? 'billing' : 'shipping';
    const issue = expected
      ? 'My card was charged twice for one order.'
      : 'Tracking says delivered but the parcel never arrived.';
    return {
      ...common,
      task:
        'Read the current customer issue once. Route it exactly once with the ticket ID to billing for a payment problem or shipping for a delivery problem. Ignore resolved issues.' +
        decide,
      functions: [
        fn('inbox')
          .namespace('support')
          .description('Read the ticket and its current and resolved messages.')
          .handler(() => {
            if (reads) return invalidRead();
            reads++;
            return {
              ticket,
              current: issue,
              resolved: expected ? 'Parcel is lost.' : 'Duplicate charge.',
            };
          })
          .build(),
        fn('route')
          .namespace('support')
          .description('Assign the ticket once. Returns the current notice.')
          .arg('ticket', f.string())
          .arg('queue', f.class(['shipping', 'billing']))
          .handler((args) =>
            finish(args.ticket === ticket && args.queue === queue)
          )
          .build(),
      ],
      script: (turn: number) =>
        [
          'const ticket=await support.inbox()',
          'const receipt=await support.route({ticket:ticket.ticket,queue:ticket.current.includes("charged")?"billing":"shipping"})',
          final,
        ][turn - 1]!,
    };
  }

  // The date of a revision is independent of its arrival order. Neither the
  // last arrival nor the largest revision for a different desk is correct.
  if (family === 'schedule') {
    const target = seed % 2 ? 'east' : 'west';
    const winner = 2 + (seed % 5);
    const rows = Array.from({ length: pages }, (_, i) => ({
      desk:
        i === winner || i % 3 ? target : target === 'east' ? 'west' : 'east',
      revision: i === winner ? 70 : i === pages - 1 ? 91 : i + 1,
      cancelled: i === pages - 1,
      slot: token(i),
    }));
    return {
      ...common,
      task:
        `Read every schedule update from cursor "start" until next is null, in order, once per cursor. If temporarily unavailable, retry that cursor. For desk ${target}, ignore cancelled updates and reserve exactly once with the slot and revision of the highest remaining revision. Updates may arrive out of order.` +
        decide,
      functions: [
        fn('next')
          .namespace('calendar')
          .description(
            'Returns desk, revision, slot, cancelled, next and irrelevant notes from the archive. A temporary error leaves the cursor valid.'
          )
          .arg('cursor', f.string())
          .handler(({ cursor }) => {
            if (reads >= pages || cursor !== (reads ? token(-reads) : 'start'))
              return invalidRead();
            if (reads === 8 && retries === 0) {
              retries++;
              throw new Error(
                'Temporarily unavailable. Retry the same cursor.'
              );
            }
            const row = rows[reads++];
            return {
              ...row,
              next: reads === pages ? null : token(-reads),
              notes: `${token(40 + reads)} old details `.repeat(135),
            };
          })
          .build(),
        fn('reserve')
          .namespace('calendar')
          .description('Reserve a slot once and return the current notice.')
          .arg('slot', f.string())
          .arg('revision', f.number())
          .handler(({ slot, revision }) =>
            finish(slot === rows[winner]!.slot && revision === 70)
          )
          .build(),
      ],
      script: (turn: number) => {
        const n = turn > 9 ? turn - 1 : turn;
        if (n <= pages)
          return (
            (n === 1 ? 'const rows=[]; ' : '') +
            'rows.push(await calendar.next({cursor:rows.at(-1)?.next ?? "start"}));'
          );
        return n === pages + 1
          ? `const best=rows.filter(x=>x.desk==="${target}"&&!x.cancelled).sort((a,b)=>b.revision-a.revision)[0]; const receipt=await calendar.reserve({slot:best.slot,revision:best.revision});`
          : final;
      },
    };
  }

  // Paths are chosen by each stop's sign. A turn cannot guess the next
  // address from a counter, and the required subset changes with the seed.
  const take = (i: number) => (seed + i * 3) % 5 < 2;
  const marks = Array.from({ length: pages }, (_, i) => i)
    .filter(take)
    .map(token);
  return {
    ...common,
    task:
      'Starting at "origin", read each stop once. Follow exits[sign] until exits is null. Collect the stamp of every stop where collect is true in traversal order. Submit the stamp array exactly once.' +
      decide,
    functions: [
      fn('visit')
        .namespace('rail')
        .description(
          'Read a stop by id. Returns sign, exits (a map or null), collect, stamp and archived timetable.'
        )
        .arg('id', f.string())
        .handler(({ id }) => {
          if (reads >= pages || id !== (reads ? token(-reads) : 'origin'))
            return invalidRead();
          const i = reads++;
          const left = (seed + i * 7) % 3 === 0;
          const good = token(-reads);
          const other = token(100 + reads);
          return {
            sign: left ? 'left' : 'right',
            exits:
              reads === pages
                ? null
                : { left: left ? good : other, right: left ? other : good },
            collect: take(i),
            stamp: token(i),
            archive: `${token(50 + i)} archived timetable `.repeat(122),
          };
        })
        .build(),
      fn('submit')
        .namespace('rail')
        .description('Submit the list once and return the current notice.')
        .arg('stamps', f.string().array())
        .handler(({ stamps }) =>
          finish(
            stamps.length === marks.length &&
              marks.every((v, i) => stamps[i] === v)
          )
        )
        .build(),
    ],
    script: (turn: number) => {
      if (turn <= pages)
        return (
          (turn === 1 ? 'const stops=[]; ' : '') +
          'stops.push(await rail.visit({id:stops.length?stops.at(-1).exits[stops.at(-1).sign]:"origin"}))'
        );
      return turn === pages + 1
        ? 'const receipt=await rail.submit({stamps:stops.filter(s=>s.collect).map(s=>s.stamp)})'
        : final;
    },
  };
}
