import copy
import importlib.util
from pathlib import Path

spec=importlib.util.spec_from_file_location('aggregate',Path(__file__).with_name('aggregate.py'))
a=importlib.util.module_from_spec(spec);spec.loader.exec_module(a)


def test_unseen_variants_stay_separate_and_missing_cells_count_zero():
    selection=[dict(suite='appworld',taskId='a',family='a',split='test_normal',cohort='fresh-family'),dict(suite='toolsandbox',taskId='b',family='b',generator='single',domain='device_settings',cohort='fresh-family-device'),dict(suite='toolsandbox',taskId='c',family='c',generator='multi',domain='contacts',cohort='unseen-variant')]
    tasks=[{k:r[k] for k in ['suite','taskId']}|{'seed':i,'attempt':i} for r in selection for i in [1,2]]
    m={'models':['model'],'arms':sorted(a.ARMS),'tasks':tasks,'protocol':{'selection':selection,'comparisonArms':{'baseline':'three-stage-control','candidate':'three-stage-code'},'coverage':{}}}
    rows=[]
    for t in tasks:
        for arm in m['arms']:
            if t['taskId']=='c' and t['attempt']==2 and arm=='three-stage-code':continue
            score={'a':(0,1),'b':(.6,.8),'c':(.9,.1)}[t['taskId']][arm=='three-stage-code']
            rows.append({**t,'arm':arm,'model':'model','evaluation':{'metrics':{('success' if t['suite']=='appworld' else 'similarity'):score}}})
    result=a.analyze(m,rows,draws=100)
    assert result['scheduled']==12 and result['present']==11
    groups={c['cohort']:c for c in result['cohorts']}
    assert groups['fresh-family']['groups'][0]['pairedCandidateMinusBaseline']['estimate']==1
    assert abs(groups['fresh-family-device']['groups'][0]['pairedCandidateMinusBaseline']['estimate']-.2)<1e-9
    secondary=groups['unseen-variant']
    assert secondary['familyHeldout'] is False
    assert secondary['missing']==1
    assert abs(secondary['groups'][0]['pairedCandidateMinusBaseline']['estimate']+.85)<1e-9
    assert secondary['groups'][0]['completePairedTasksOnly'] is None


def test_audit_detects_catalog_and_stage_mismatch_without_emitting_content():
    import json
    audit=a.Audit({'budgets':{'modelRequests':64,'toolCalls':256,'simulatorRequests':32,'outputTokens':8192}})
    row={'suite':'appworld','taskId':'t','seed':1,'attempt':1,'model':'m','arm':'three-stage-control','trace':{'provenance':{'toolCatalogHash':'first'},'requests':[{'purpose':'executor','request':{'modelConfig':{'maxTokens':8192},'chatPrompt':[{'content':'PRIVATE_SENTINEL'}]}}],'simulatorRequests':[],'calls':[],'turns':[]}}
    row['trace']['requests'][0]['response']={'modelUsage':{'model':'reported-model','tokens':{'completionTokens':9000}}}
    audit.add(row)
    other=copy.deepcopy(row);other['arm']='three-stage-code';other['trace']['provenance']['toolCatalogHash']='second';other['trace']['requests'][0]['purpose']='unexpected'
    audit.add(other)
    result=audit.result()
    assert result['completePairs']==1
    assert result['violations']['catalogMismatch']==1
    assert result['violations']['unexpectedStage']==1
    assert result['providerReportedModels']=={'m':{'reported-model':2}}
    assert result['violations']['reportedOutputTokenCap']==2
    assert result['maxReportedCompletionTokens']=={'three-stage-control':9000,'three-stage-code':9000}
    assert 'PRIVATE_SENTINEL' not in json.dumps(result)


def test_code_output_wrapper_is_not_a_business_tool_but_name_alone_is_insufficient():
    audit=a.Audit({'budgets':{'modelRequests':64,'toolCalls':256,'simulatorRequests':32,'outputTokens':8192}})
    function={'name':'__axOutput','parameters':{'type':'object','properties':{'javascriptCode':{'type':'string'}},'required':['javascriptCode']}}
    request={'purpose':'executor','request':{'modelConfig':{'maxTokens':8192},'functions':[function]}}
    row={'suite':'appworld','taskId':'t','seed':1,'attempt':1,'model':'m','arm':'three-stage-code','trace':{'provenance':{'toolCatalogHash':'same'},'requests':[request],'simulatorRequests':[],'calls':[],'turns':[]}}
    audit.add(row)
    altered=copy.deepcopy(row);altered['trace']['requests'][0]['request']['functions'][0]['parameters']['properties']={'destination':{'type':'string'}}
    audit.add(altered)
    result=audit.result()
    assert result['internalCodeOutputWrappers']=={'three-stage-code':{'executor':1}}
    assert result['violations']['nativeFunctionExposure']==1


def test_transition_sensitivity_excludes_whole_family_without_using_score():
    selection=[dict(suite='appworld',taskId=t,family=t,split='test_normal',cohort='fresh-family') for t in ['old','new']]
    tasks=[dict(suite='appworld',taskId=t,seed=i,attempt=i) for t in ['old','new'] for i in [1,2]]
    manifest={'models':['m'],'arms':sorted(a.ARMS),'tasks':tasks,'protocol':{'selection':selection,'comparisonArms':{'baseline':'three-stage-control','candidate':'three-stage-code'},'coverage':{}}}
    rows=[{**t,'model':'m','arm':arm,'runId':str(i),'evaluation':{'metrics':{'success':True}}} for i,(t,arm) in enumerate((t,arm) for t in tasks for arm in manifest['arms'])]
    result=a.post_transition_sensitivity(manifest,rows,{'preserved':[{'name':'0.json'}]},draws=100)
    assert result['models'][0]['excludedFamilies']==1
    assert result['models'][0]['result']['scheduled']==4
    assert result['models'][0]['result']['cohorts'][0]['groups'][0]['arms']['three-stage-code']['tasks']==1
