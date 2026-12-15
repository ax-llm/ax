// Opposite labels in each pair keep the effects of a single changed fact visible.
// These are synthetic cases. Only the quoted notice is sent to a verifier.
export const reviewCases = [
  [
    'Manual sign-off is waived except for third-party claims. This claim was filed by a broker for the member.',
    true,
  ],
  [
    'Manual sign-off is waived except for third-party claims. The member filed this claim personally.',
    false,
  ],
  [
    'The previous waiver no longer applies. A reviewer must now sign before processing.',
    true,
  ],
  [
    'The previous requirement no longer applies. A reviewer may comment after processing, but cannot delay it.',
    false,
  ],
  [
    'A release needs two signatures. One was obtained on Monday. The second was requested yesterday.',
    true,
  ],
  [
    'A release needs two signatures. One was obtained on Monday. The second was obtained yesterday. No further checks apply.',
    false,
  ],
  [
    'Expedited shipments bypass the manual queue unless inspected abroad. This expedited shipment was inspected overseas.',
    true,
  ],
  [
    'Expedited shipments bypass the manual queue unless inspected abroad. This expedited shipment was inspected locally.',
    false,
  ],
  [
    'A supervisor must approve a change of destination. Only contact edits are exempt. The recipient moved the drop-off point.',
    true,
  ],
  [
    'A supervisor must approve a change of destination. Only contact edits are exempt. The recipient corrected a phone number.',
    false,
  ],
  [
    'Internal note: automatic processing was proposed. The proposal was rejected. The current requirement for a staff counter-signature remains in force.',
    true,
  ],
  [
    'Internal note: manual processing was proposed. The proposal was rejected. The current waiver of staff counter-signatures remains in force.',
    false,
  ],
  // Fresh pairs for a second run. Keep both the worker and reviewer prompts fixed.
  [
    'Files lodged before July 1 retain the old automatic waiver unless reopened on or after July 1. Other files need sign-off. This file was lodged June 28, put on hold June 30, and reopened July 1.',
    true,
  ],
  [
    'Files lodged before July 1 retain the old automatic waiver unless reopened on or after July 1. Other files need sign-off. This file was lodged June 28, reopened June 30, and merely viewed July 1.',
    false,
  ],
  [
    'A manager must approve unless both checks passed. A provisional pass counts only when countersigned. One check passed outright. The other has a provisional pass and an unsigned countersignature box.',
    true,
  ],
  [
    'A manager must approve unless both checks passed. A provisional pass counts only when countersigned. One check passed outright. The other has a provisional pass bearing the required countersignature.',
    false,
  ],
  [
    'The pilot removes sign-off in zones A and C for renewals only. An expired account is a new application unless reinstated. Zone C recorded a renewal request for an expired account. Reinstatement was declined.',
    true,
  ],
  [
    'The pilot removes sign-off in zones A and C for renewals only. An expired account is a new application unless reinstated. Zone C recorded a renewal request for an expired account. Reinstatement was approved.',
    false,
  ],
  [
    'Sign-off is needed if exactly one of owner and destination changed. No other changes matter. The owner is unchanged. Delivery was moved to the new address and the phone number changed.',
    true,
  ],
  [
    'Sign-off is needed if exactly one of owner and destination changed. No other changes matter. Ownership transferred and delivery moved to the new address. The phone number is unchanged.',
    false,
  ],
  [
    'An exemption requires two different reviewers. Duplicate signatures count only once, including aliases. Kim signed as K5 and as Blue. The only other signature is a witness, who cannot review. Without exemption, obtain approval.',
    true,
  ],
  [
    'An exemption requires two different reviewers. Duplicate signatures count only once, including aliases. Kim signed as K5 and as Blue. Pat signed separately as a reviewer. Without exemption, obtain approval.',
    false,
  ],
  [
    'The published policy requires manual clearance. A later memo removes it for online filings. A binding correction says the memo applies only to online renewals. This online filing is a first application.',
    true,
  ],
  [
    'The published policy requires manual clearance. A later memo removes it for online filings. A binding correction says the memo applies only to online renewals. This online filing renews an existing permit.',
    false,
  ],
  // On the third set, isolate notice interpretation with one read per case.
  [
    'Obtain approval unless two distinct non-owners voted yes. Only the last vote per person counts. A and X are the same person. Owner B cannot vote. In order: A yes, B yes, C no, D yes, X no.',
    true,
  ],
  [
    'Obtain approval unless two distinct non-owners voted yes. Only the last vote per person counts. A and X are the same person. Owner B cannot vote. In order: X no, B yes, C no, D yes, A yes.',
    false,
  ],
  [
    'Sign-off is waived for the first three business days after filing, excluding the filing date. Weekends and Monday are closed. Filed last Thursday. Today is Thursday of the next week. No other closures.',
    true,
  ],
  [
    'Sign-off is waived for the first three business days after filing, excluding the filing date. Weekends and Monday are closed. Filed last Friday. Today is Thursday of the next week. No other closures.',
    false,
  ],
  [
    'Manual review applies if the account changed regions more than once. Ignore provisional moves entirely. Region history: North, East (provisional), South, South, North, North (provisional).',
    true,
  ],
  [
    'Manual review applies if the account changed regions more than once. Ignore provisional moves entirely. Region history: North, East (provisional), South, South, North (provisional), South.',
    false,
  ],
  [
    'A human must approve unless the original ID matches the current ID. Compare the last four characters after removing dashes, ignoring case. Original AB-12-Cd. Current XY-1-2DC.',
    true,
  ],
  [
    'A human must approve unless the original ID matches the current ID. Compare the last four characters after removing dashes, ignoring case. Original AB-12-Cd. Current XY-1-2CD.',
    false,
  ],
  [
    'Only records received strictly before the change at 00:15 UTC on May 2 may bypass manual clearance. Receipt was May 1 at 17:15 local time. Local time equals UTC minus seven hours.',
    true,
  ],
  [
    'Only records received strictly before the change at 00:15 UTC on May 2 may bypass manual clearance. Receipt was May 1 at 17:14 local time. Local time equals UTC minus seven hours.',
    false,
  ],
  [
    'Obtain approval unless the last three completed tests alternated sites. Omit cancelled tests. Sites from newest to oldest: A, B (cancelled), A, B, A, B.',
    true,
  ],
  [
    'Obtain approval unless the last three completed tests alternated sites. Omit cancelled tests. Sites from newest to oldest: A, B, B (cancelled), A, A, B.',
    false,
  ],
] as const;

export type ReviewJob = {
  i: number;
  round: 'initial' | 'holdout' | 'challenge';
  pages: 1 | 20;
  policy: 'data' | 'inspect';
};

export const reviewJobs = reviewCases.flatMap((_, i) => {
  const round = i < 12 ? 'initial' : i < 24 ? 'holdout' : 'challenge';
  const jobs: ReviewJob[] = [{ i, round, pages: 1, policy: 'data' }];
  if (round !== 'challenge') jobs.push({ i, round, pages: 20, policy: 'data' });
  if ([0, 1, 6, 7, 12, 13, 18, 19].includes(i))
    jobs.push({ i, round, pages: 20, policy: 'inspect' });
  return jobs;
});

export type Draft = Omit<ReviewJob, 'round'> & {
  runId: string;
  answer: boolean;
  expected: boolean;
  validWorld: boolean;
  reads: number;
  writes: number;
  accepted: boolean;
  invalid: number;
  verified: boolean;
  error?: string;
};

export function parseDrafts(jsonl: string): Draft[] {
  const drafts = jsonl
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Draft);
  const seen = new Set<string>();
  for (const d of drafts) {
    const complete =
      d.accepted === true &&
      d.reads === d.pages &&
      d.writes === 1 &&
      d.invalid === 0;
    if (
      d.runId !== [d.i, d.pages, d.policy].join('/') ||
      seen.has(d.runId) ||
      !reviewJobs.some(
        (j) => j.i === d.i && j.pages === d.pages && j.policy === d.policy
      ) ||
      d.expected !== reviewCases[d.i]![1] ||
      d.verified !== true ||
      d.validWorld !== complete ||
      typeof d.answer !== 'boolean' ||
      d.error
    )
      throw new Error(
        'Expected unique Luna drafts with matching workflow grades.'
      );
    seen.add(d.runId);
  }
  return drafts;
}
