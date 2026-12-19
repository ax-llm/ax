"""Aggregate-only analysis: never emit individual held-out content or outcomes."""
import argparse
import hashlib
import importlib.util
import json
from collections import Counter, defaultdict
from pathlib import Path

spec=importlib.util.spec_from_file_location('shared',Path(__file__).parents[1]/'study/aggregate.py')
shared=importlib.util.module_from_spec(spec);spec.loader.exec_module(shared)
ARMS={'three-stage-control','three-stage-code'}


def analyze(manifest, rows, draws=10000):
    assert set(manifest['arms'])==ARMS
    metadata={(r['suite'],r['taskId']):r for r in manifest['protocol']['selection']}
    assert len(metadata)==len({(r['suite'],r['family']) for r in metadata.values()})
    cohorts=[]
    for suite,cohort in sorted({(r['suite'],r['cohort']) for r in metadata.values()}):
        selected=[r for r in metadata.values() if (r['suite'],r['cohort'])==(suite,cohort)]
        ids={r['taskId'] for r in selected}
        tasks=[r for r in manifest['tasks'] if r['suite']==suite and r['taskId'] in ids]
        subset=[r for r in rows if r['suite']==suite and r['taskId'] in ids]
        sub={**manifest,'tasks':tasks,'protocol':{**manifest['protocol'],'selection':selected}}
        result=shared.aggregate(sub,subset,draws=draws)
        for group in result['groups']:
            allowed={r['taskId'] for r in selected if group['partition']=='all' or r.get('split' if suite=='appworld' else 'generator')==group['partition']}
            pairs=defaultdict(dict)
            for r in subset:
                if r['model']==group['model'] and r['taskId'] in allowed:
                    pairs[(r['taskId'],r['seed'],r['attempt'])][r['arm']]=r
            effects={}
            fields={'actorFinishedMs':('metrics','actorFinishedMs'),'actorRequests':('metrics','actor','modelRequests'),'actorTokens':('metrics','actor','tokens','total'),'simulatorTokens':('metrics','simulator','tokens','total')}
            for name,path in fields.items():
                by_family=defaultdict(list);count=0
                for (task,_,_),pair in pairs.items():
                    if set(pair)!=ARMS:continue
                    values={a:shared.get(r,*path) for a,r in pair.items()}
                    if any(v is None for v in values.values()):continue
                    party='actor' if name=='actorTokens' else 'simulator' if name=='simulatorTokens' else None
                    if party and any(shared.get(r,'metrics',party,'usageUnknownRequests')!=0 for r in pair.values()):continue
                    by_family[metadata[(suite,task)]['family']].append(values['three-stage-code']-values['three-stage-control']);count+=1
                effects[name]={'pairedCells':count,'interval':shared.interval([shared.mean(v) for v in by_family.values()],draws=draws)}
            group['pairedResources']=effects
        cohorts.append({'suite':suite,'cohort':cohort,'familyHeldout':cohort!='unseen-variant',**result})
    return {'version':1,'comparisonArms':manifest['protocol']['comparisonArms'],'coverage':manifest['protocol']['coverage'],'scheduled':len(manifest['tasks'])*len(manifest['models'])*2,'present':len(rows),'cohorts':cohorts}


class Audit:
    def __init__(self, manifest):
        self.budgets=manifest['budgets'];self.pairs=defaultdict(dict);self.violations=Counter();self.purposes=defaultdict(Counter);self.versions=defaultdict(Counter);self.reported_models=defaultdict(Counter);self.output_wrappers=defaultdict(Counter);self.provenance=defaultdict(Counter);self.max_output=defaultdict(int);self.max_completion=defaultdict(int)
    def add(self,row):
        trace=row['trace'];arm=row['arm'];b=self.budgets
        self.pairs[(row['suite'],row['taskId'],row['seed'],row['attempt'],row['model'])][arm]=trace.get('provenance',{}).get('toolCatalogHash')
        self.violations['actorRequestCap']+=len(trace['requests'])>b['modelRequests']
        self.violations['businessCallCap']+=len(trace['calls'])>b['toolCalls']
        self.violations['simulatorRequestCap']+=len(trace['simulatorRequests'])>b['simulatorRequests']
        for r in trace['requests']:
            self.purposes[arm][r['purpose']]+=1
            self.violations['unexpectedStage']+=r['purpose'] not in {'distiller','executor','responder'}
            for function in r['request'].get('functions',[]):
                schema=function.get('parameters') or {}
                properties=schema.get('properties') or {}
                code_wrapper=(r['purpose'] in {'distiller','executor'} and function.get('name')=='__axOutput'
                              and schema.get('type')=='object' and set(properties)=={'javascriptCode'}
                              and properties['javascriptCode'].get('type')=='string'
                              and schema.get('required')==['javascriptCode'])
                if code_wrapper:self.output_wrappers[arm][r['purpose']]+=1
                else:self.violations['nativeFunctionExposure']+=1
            self.violations['outputTokenCap']+=r['request'].get('modelConfig',{}).get('maxTokens')!=b['outputTokens']
            version=(r.get('response') or {}).get('providerMetadata',{}).get('google',{}).get('modelVersion')
            if version:self.versions[row['model']][version]+=1
            reported=(r.get('response') or {}).get('modelUsage',{}).get('model')
            if reported:self.reported_models[row['model']][reported]+=1
            usage=(r.get('response') or {}).get('modelUsage') or r.get('usage') or {}
            completion=(usage.get('tokens') or {}).get('completionTokens')
            if isinstance(completion,(int,float)):
                self.max_completion[arm]=max(self.max_completion[arm],completion)
                self.violations['reportedOutputTokenCap']+=completion>b['outputTokens']
        for t in trace['turns']:self.max_output[arm]=max(self.max_output[arm],len(t.get('output','')))
        p={k:v for k,v in trace.get('provenance',{}).items() if k in ['suite','sourceCommit','packageVersion','dataVersion','bridgeVersion','pythonVersion','worldTimeUtc','worldTimezone']}
        self.provenance[row['suite']][json.dumps(p,sort_keys=True)]+=1
    def result(self):
        complete=[p for p in self.pairs.values() if set(p)==ARMS]
        self.violations['missingCatalogFingerprint']=sum(not all(p.values()) for p in complete)
        self.violations['catalogMismatch']=sum(len(set(p.values()))!=1 for p in complete)
        return {'completePairs':len(complete),'violations':dict(self.violations),'requestsByStage':{k:dict(v) for k,v in self.purposes.items()},'internalCodeOutputWrappers':{k:dict(v) for k,v in self.output_wrappers.items()},'providerVersions':{k:dict(v) for k,v in self.versions.items()},'providerReportedModels':{k:dict(v) for k,v in self.reported_models.items()},'maxReportedCompletionTokens':dict(self.max_completion),'maxRenderedTurnOutputChars':dict(self.max_output),'provenance':{k:[{'value':json.loads(p),'episodes':n} for p,n in values.items()] for k,values in self.provenance.items()}}


def post_transition_sensitivity(manifest, rows, plan, draws=10000):
    preserved={r['name'].removesuffix('.json') for r in plan['preserved']}
    old=[r for r in rows if r['runId'] in preserved]
    assert len(old)==len(preserved), 'Preserved results must remain present'
    results=[]
    for model in manifest['models']:
        excluded={(r['suite'],r['taskId']) for r in old if r['model']==model}
        tasks=[t for t in manifest['tasks'] if (t['suite'],t['taskId']) not in excluded]
        selection=[t for t in manifest['protocol']['selection'] if (t['suite'],t['taskId']) not in excluded]
        subset=[r for r in rows if r['model']==model and (r['suite'],r['taskId']) not in excluded]
        sub={**manifest,'models':[model],'tasks':tasks,'protocol':{**manifest['protocol'],'selection':selection}}
        results.append({'model':model,'excludedFamilies':len(excluded),'result':analyze(sub,subset,draws=draws)})
    return {'selection':'Exclude a whole family if any of its scheduled cells for that model completed before the transition; no outcome-based filtering.','models':results}


def main():
    parser=argparse.ArgumentParser();parser.add_argument('directory',type=Path);parser.add_argument('--out',type=Path,required=True);args=parser.parse_args()
    manifest_path=args.directory/'manifest.json'
    analysis_path=args.directory/'analysis-manifest.json'
    manifest=json.loads((analysis_path if analysis_path.exists() else manifest_path).read_text());audit=Audit(manifest);rows=[]
    for p in sorted(args.directory.glob('episode-*.json')):
        if p.name.endswith('.spec.json'):continue
        r=json.loads(p.read_text())
        if r.get('type')!='episode':continue
        audit.add(r)
        # Keep only what aggregate metrics need; never emit raw conversations.
        r['trace']={k:[{'elapsedMs':q.get('elapsedMs',0)} for q in r['trace'][k]] for k in ['requests','simulatorRequests']}
        r.pop('answer',None)
        r['failure']=bool(r.get('failure'))
        r['evaluation']={'metrics':(r.get('evaluation') or {}).get('metrics',{})}
        rows.append(r)
    result=analyze(manifest,rows)
    plan_path=args.directory/'resume-plan.json'
    if plan_path.exists():result['postTransitionSensitivity']=post_transition_sensitivity(manifest,rows,json.loads(plan_path.read_text()))
    result['audit']=audit.result();result['runSummary']=json.loads((args.directory/'summary.json').read_text());result['manifestSha256']=hashlib.sha256((args.directory/'manifest.json').read_bytes()).hexdigest()
    if analysis_path.exists():result['analysisManifestSha256']=hashlib.sha256(analysis_path.read_bytes()).hexdigest()
    with args.out.open('x') as f:json.dump(result,f,indent=2);f.write('\n')
    for cohort in result['cohorts']:
        for group in cohort['groups']:
            if group['partition']=='all':print(json.dumps({'suite':cohort['suite'],'cohort':cohort['cohort'],'model':group['model'],'scores':{a:g['primaryScore'] for a,g in group['arms'].items()},'difference':group['pairedCandidateMinusBaseline']}))
    print(json.dumps({'scheduled':result['scheduled'],'present':result['present'],'sourceUnchanged':result['runSummary']['sourceUnchanged'],'audit':result['audit']}))

if __name__=='__main__':main()
