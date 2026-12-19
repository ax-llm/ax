import copy
import unittest
from audit import audit


class AuditTest(unittest.TestCase):
    def test_detects_control_drift_without_outputting_private_details(self):
        baseline = {'suite':'offline','taskId':'PRIVATE_TASK','seed':1,'attempt':1,'model':'mock','arm':'three-stage-code','trace':{'provenance':{'toolCatalogHash':'same'},'requests':[{'purpose':'executor','request':{'modelConfig':{'maxTokens':10}}}],'calls':[],'turns':[{'output':'PRIVATE_RESULT'}],'simulatorRequests':[]}}
        candidate = copy.deepcopy(baseline)
        candidate['arm'] = 'single-loop-code'
        candidate['trace']['requests'][0]['purpose'] = 'single-loop'
        budgets = {'modelRequests':1,'toolCalls':1,'simulatorRequests':1,'outputTokens':10}
        result = audit([baseline,candidate], budgets)
        self.assertFalse(any(result['violations'].values()))
        self.assertEqual(result['completePairs'],1)
        self.assertNotIn('PRIVATE', str(result))
        candidate['trace']['provenance']['toolCatalogHash'] = 'different'
        candidate['trace']['requests'][0]['purpose'] = 'responder'
        candidate['trace']['requests'][0]['request']['functions'] = [{'name':'PRIVATE_TOOL'}]
        result = audit([baseline,candidate], budgets)
        self.assertEqual(result['violations']['catalogMismatch'],1)
        self.assertEqual(result['violations']['unexpectedStage'],1)
        self.assertEqual(result['violations']['nativeFunctionExposure'],1)
        self.assertNotIn('PRIVATE', str(result))

if __name__ == '__main__':
    unittest.main()
