import copy
import unittest
from aggregate import analyze, STAGES


def fixture():
    selection = [{'suite':'appworld','taskId':'PRIVATE_TASK','family':'PRIVATE_FAMILY','split':'test_normal'}]
    budgets = {'modelRequests':64,'toolCalls':256,'simulatorRequests':32,'outputTokens':8192}
    manifest = {'tasks':[{'suite':'appworld','taskId':'PRIVATE_TASK','seed':301,'attempt':1}], 'models':['mock'], 'arms':list(STAGES), 'budgets':budgets,'protocol':{'selection':selection}}
    values = {'three-stage-control':0,'three-stage-code':1,'distiller-executor-code':1,'executor-responder-code':0,'single-loop-code':0}
    rows = []
    for arm in STAGES:
        rows.append({'suite':'appworld','taskId':'PRIVATE_TASK','seed':301,'attempt':1,'model':'mock','arm':arm,'evaluation':{'metrics':{'success':values[arm]}},'metrics':{'elapsedMs':20,'actorFinishedMs':10,'actor':{'tokens':{'total':10}}},'trace':{'provenance':{'toolCatalogHash':'matched'},'requests':[{'purpose':next(iter(STAGES[arm])),'request':{'modelConfig':{'maxTokens':8192}}}], 'calls':[],'simulatorRequests':[]}})
    return manifest, rows


class FactorialTest(unittest.TestCase):
    def test_paired_effects_do_not_expose_tasks(self):
        manifest, rows = fixture()
        result = analyze(manifest,rows,draws=100)
        effects = result['groups'][0]['effects']
        self.assertEqual(effects['fix']['quality']['estimate'],1)
        self.assertEqual(effects['distiller']['quality']['estimate'],1)
        self.assertEqual(effects['responder']['quality']['estimate'],0)
        self.assertEqual(effects['interaction']['quality']['estimate'],0)
        self.assertEqual(effects['removeDistiller']['quality']['estimate'],-1)
        self.assertEqual(result['audit']['completeFiveArmSets'],1)
        self.assertFalse(any(result['audit']['violations'].values()))
        self.assertNotIn('PRIVATE',str(result))

    def test_repeats_are_one_cluster_and_missing_is_zero(self):
        manifest, rows = fixture()
        manifest['tasks'].append({**manifest['tasks'][0],'seed':302,'attempt':2})
        rows += [{**copy.deepcopy(r),'seed':302,'attempt':2} for r in rows]
        rows = [r for r in rows if not (r['arm']=='three-stage-code' and r['attempt']==2)]
        result = analyze(manifest,rows,draws=100)
        effect = result['groups'][0]['effects']['fix']
        self.assertEqual(result['missing'],1)
        self.assertEqual(effect['quality']['estimate'],.5)
        self.assertEqual(effect['quality']['clusters'],1)
        self.assertIsNone(effect['completeQuality'])

    def test_stage_catalog_and_duplicate_guards(self):
        manifest, rows = fixture()
        rows[-1]['trace']['requests'][0]['purpose']='responder'
        rows[-1]['trace']['provenance']['toolCatalogHash']='different'
        audit = analyze(manifest,rows,draws=100)['audit']
        self.assertEqual(audit['violations']['unexpectedStage'],1)
        self.assertEqual(audit['violations']['catalogMismatch'],1)
        with self.assertRaises(AssertionError): analyze(manifest,rows+[rows[0]],draws=100)


if __name__ == '__main__': unittest.main()
