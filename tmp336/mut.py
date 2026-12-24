import json,os,subprocess,sys,importlib.util
side,part=sys.argv[1],sys.argv[2]
k,n=map(int,part.split('of'))
sys.path.insert(0,'tmp336')
from seams import SEAMS
from mutants108 import MUTANTS
E='src/entities/task/'
NEW=['server-cache','task-sync','task-sync-cursor','commands','aggregates','project-load','open-collection']
files=[E+f+'.test.ts' for f in (NEW if side=='new' else ['server-cache'])]
def run():
    if os.path.exists('/tmp/r.json'): os.remove('/tmp/r.json')
    r=subprocess.run(['timeout','-k','5','150','bunx','--no-install','vitest','run','--reporter=json','--outputFile=/tmp/r.json',*files],cwd='apps/web',capture_output=True,text=True)
    if not os.path.exists('/tmp/r.json'): return {'rc':r.returncode,'end':(r.stdout+r.stderr)[-200:]}
    j=json.load(open('/tmp/r.json')); t=[(os.path.basename(f['name']),a) for f in j['testResults'] for a in f['assertionResults']]
    return {'rc':r.returncode,'total':len(t),'bad':sorted(a['title'] for _,a in t if a['status']=='failed'),'by':sorted({f for f,a in t if a['status']=='failed'}),'suite':[f['message'][:150] for f in j['testResults'] if f['status']=='failed' and not f['assertionResults']]}
if k==0: print('##J',json.dumps({'name':'(변이 없음)',**run()},ensure_ascii=False),flush=True)
only=set(sys.argv[3:])
for i,(name,file,old,new) in enumerate([m for m in MUTANTS+SEAMS if not only or m[0] in only]):
    if i%n!=k: continue
    src=open(file).read()
    if src.count(old)<1: print('##J',json.dumps({'name':name,'missing':True},ensure_ascii=False)); continue
    open(file,'w').write(src.replace(old,new,1) if name.startswith('이음') else src.replace(old,new))
    try: print('##J',json.dumps({'name':name,**run()},ensure_ascii=False),flush=True)
    finally: open(file,'w').write(src)
