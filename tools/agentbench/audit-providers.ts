// Provider selection precedes sharding. Credentials authorize requests for
// selected cases only. They never add cases to the run.
export function selectAuditProviders(
  args: readonly string[],
  allowStandaloneJev = false
) {
  const jevOnly = args.includes('--jev-only');
  const compare = args.includes('--with-jev');
  if (jevOnly && !allowStandaloneJev)
    throw new Error('Agent runs need Luna. Use --with-jev to include Jev.');
  if (
    (compare && jevOnly) ||
    ((compare || jevOnly) &&
      (args.includes('--luna-only') || args.includes('--split-prompts')))
  )
    throw new Error('Conflicting provider flags');
  return { jevOnly, withJev: compare || jevOnly };
}
