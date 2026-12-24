import json,os,subprocess,sys,importlib.util
side,part=sys.argv[1],sys.argv[2]
k,n=map(int,part.split('of'))
sys.path.insert(0,'tmp336')
from seams import SEAMS
from mutants108 import MUTANTS
E='src/entities/task/'
NEW=['server-cache','task-sync','task-sync-cursor','commands','aggregates','project-load','open-collection']
files=[E+f+'.test.ts' for f in (NEW if side=='new' else ['server-cache'])]
def group(cmd,**k):
    k.pop('capture_output'); k.pop('text')
    with open('/tmp/o.txt','w') as o:
        p=subprocess.Popen(cmd,stdout=o,stderr=o,start_new_session=True,**k); rc=p.wait()
    subprocess.run(['pkill','-9','-f','vitest'])
    return subprocess.CompletedProcess(cmd,rc,open('/tmp/o.txt').read(),'')
def run():
    if os.path.exists('/tmp/r.json'): os.remove('/tmp/r.json')
    r=group(['timeout','-k','5','60','bunx','--no-install','vitest','run','--reporter=json','--outputFile=/tmp/r.json',*files],cwd='apps/web',capture_output=True,text=True)
    if not os.path.exists('/tmp/r.json'): return {'rc':r.returncode,'end':(r.stdout+r.stderr)[-200:]}
    j=json.load(open('/tmp/r.json')); t=[(os.path.basename(f['name']),a) for f in j['testResults'] for a in f['assertionResults']]
    return {'rc':r.returncode,'total':len(t),'bad':sorted(a['title'] for _,a in t if a['status']=='failed'),'by':sorted({f for f,a in t if a['status']=='failed'}),'suite':[f['message'][:150] for f in j['testResults'] if f['status']=='failed' and not f['assertionResults']]}
if k==0: print('##J',json.dumps({'name':'(변이 없음)',**run()},ensure_ascii=False),flush=True)
only={'project: 실패를 알리지 않음','sync: 프로젝트 정리 때 기다림을 두기'} if 'pair' in sys.argv else {'sync: 모든 실패를 만료로 봄'} if 'spin' in sys.argv else set()
for i,(name,file,old,new) in enumerate([m for m in MUTANTS+SEAMS if not only or m[0] in only]):
    if i%n!=k: continue
    src=open(file).read()
    if src.count(old)<1: print('##J',json.dumps({'name':name,'missing':True},ensure_ascii=False)); continue
    open(file,'w').write(src.replace(old,new,1) if name.startswith('이음') else src.replace(old,new))
    try:
        for _ in range(6 if 'pair' in sys.argv else 1): print('##J',json.dumps({'name':name,**run()},ensure_ascii=False),flush=True)
    finally: open(file,'w').write(src)
