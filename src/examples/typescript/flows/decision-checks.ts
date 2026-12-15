// ax-example:start
// title: Rerank documents and verify extracted fields
// group: flows
// description: Use one optional Jev service to shortlist retrieval results and check two invoice fields against the selected evidence.
// provider: typesafe
// env: TYPESAFE_API_KEY, TYPESAFE_APIKEY
// level: intermediate
// order: 47
// ax-example:end
import { ai, axDecisionChecks, axRerank } from '@ax-llm/ax';

const apiKey = process.env.TYPESAFE_API_KEY ?? process.env.TYPESAFE_APIKEY;
const decisionModel = apiKey ? ai({ name: 'typesafe', apiKey }) : undefined;
const documents = [
  { id: 'shipping', text: 'Parcel 804 reached Vancouver on Friday.' },
  {
    id: 'receipt',
    text: 'Invoice 804 was paid in full on March 8. Total CAD 42.',
  },
  { id: 'policy', text: 'Returns are accepted within 14 days of delivery.' },
];
const query = 'What was the total paid on invoice 804 and in which currency?';
if (decisionModel) {
  const ranked = await axRerank(decisionModel, query, documents, {
    topK: 2,
    minProbability: 0.6,
  });
  console.table(
    ranked.map(({ item, probability }) => ({ id: item.id, probability }))
  );
  const evidence = ranked[0]?.item.text;
  if (!evidence)
    throw new Error('No supporting document. Request manual review.');
  // This deliberately incorrect extraction should fail the currency check.
  const checks = await axDecisionChecks(
    decisionModel,
    JSON.stringify({ source: evidence, draft: { total: 42, currency: 'USD' } }),
    {
      amount: 'Does the numeric amount in the draft match the source?',
      currency: 'Does the currency in the draft match the source?',
    },
    { minProbability: 0.9 }
  );
  console.log(checks);
  const accepted = Object.values(checks).every(
    (check) => check.status === 'answered' && check.value
  );
  console.log(accepted ? 'Verified' : 'Review required');
} else {
  console.log(
    'Review required. Set TYPESAFE_API_KEY to enable decision checks.'
  );
}
