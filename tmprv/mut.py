import json,os,subprocess,sys
sys.path.insert(0,'tmprv')
from mutants import MUTANTS,NEW
k,n=map(int,sys.argv[1].split('/'))
def run():
    out='/tmp/r.json'
    if os.path.exists(out): os.remove(out)
    try: r=subprocess.run(['bun','run','vitest','run','--reporter=json','--outputFile='+out],cwd='apps/web',capture_output=True,text=True,errors='replace',timeout=240)
    except subprocess.TimeoutExpired: return 'timeout',[],0,[]
    if not os.path.exists(out): return 'none',[(r.stdout+r.stderr)[-300:]],0,[]
    d=json.load(open(out)); f=[];alln=[]
    for t in d['testResults']:
        alln+=[(a['fullName'],a['status']) for a in t['assertionResults']]
        bad=[a['fullName'] for a in t['assertionResults'] if a['status']=='failed']
        if t['status']=='failed' and not bad: bad=['(파일) '+(t.get('message') or '')[:80]]
        f+=bad
    return ('bad' if r.returncode else 'ok'),sorted(f),d['numPassedTests'],sorted(alln)
b=run(); print('@@',json.dumps({'name':'(없음)','new':NEW,'r':b[:3]},ensure_ascii=False),flush=True)
if k==0:
    for x in b[3]: print('@T',json.dumps(x,ensure_ascii=False))
for i,(name,file,old,new) in enumerate(MUTANTS):
    if i%n!=k: continue
    src=open(file).read(); assert src.count(old)==1,(name,file,src.count(old))
    open(file,'w').write(src.replace(old,new))
    try: r=run()[:3]
    finally: open(file,'w').write(src)
    print('@@',json.dumps({'i':i,'name':name,'r':r},ensure_ascii=False),flush=True)
