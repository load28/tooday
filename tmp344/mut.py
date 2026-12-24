import json,os,subprocess,sys
sys.path.insert(0,'tmp344')
from mutants import MUTANTS
k,n=map(int,sys.argv[1].split('/'))
def run():
    out='/tmp/r.json'
    if os.path.exists(out): os.remove(out)
    try: r=subprocess.run(['bun','run','vitest','run','--reporter=json','--outputFile='+out],cwd='apps/web',capture_output=True,text=True,errors='replace',timeout=240)
    except subprocess.TimeoutExpired: return 'timeout',[],0
    if not os.path.exists(out): return 'none',[(r.stdout+r.stderr)[-300:]],0
    d=json.load(open(out)); f=[]
    for t in d['testResults']:
        bad=[a['fullName'] for a in t['assertionResults'] if a['status']=='failed']
        if t['status']=='failed' and not bad: bad=['(파일) '+(t.get('message') or '')[:80]]
        f+=bad
    return ('bad' if r.returncode else 'ok'),sorted(f),d['numPassedTests']
print('@@',json.dumps({'name':'(없음)','r':run()},ensure_ascii=False),flush=True)
for i,(name,file,old,new) in enumerate(MUTANTS):
    if i%n!=k: continue
    src=open(file).read(); assert src.count(old)==1,(name,file,src.count(old))
    open(file,'w').write(src.replace(old,new))
    try: r=run()
    finally: open(file,'w').write(src)
    print('@@',json.dumps({'i':i,'name':name,'r':r},ensure_ascii=False),flush=True)
