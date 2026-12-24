import json,os,re,subprocess,sys
from concurrent.futures import ThreadPoolExecutor
E='src/entities/task/'
NEW=['server-cache','task-sync','task-sync-cursor','commands','aggregates','project-load','open-collection']
def vt(out,*a):
    r=subprocess.run(['timeout','-k','5','200','bunx','--no-install','vitest','run','--reporter=json',f'--outputFile={out}',*a],cwd='apps/web',capture_output=True,text=True)
    if not os.path.exists(out): return r.returncode,[],r.stderr[-300:]
    j=json.load(open(out)); os.remove(out); return r.returncode,[a for f in j['testResults'] for a in f['assertionResults']],''
if sys.argv[1]=='seeds':
    a,b=map(int,sys.argv[2].split('-')); orders={}
    for s in range(a,b):
        open('/tmp/order.txt','w').close()
        rc,t,e=vt('/tmp/s.json','--reporter='+os.path.abspath('tmp336/order-reporter.mjs'),'--sequence.shuffle.tests',f'--sequence.seed={s}',*[E+f+'.test.ts' for f in NEW])
        o=[l.split('|',1) for l in open('/tmp/order.txt').read().splitlines()]
        for f in NEW: orders.setdefault(f,set()).add(tuple(n for g,n in o if g.endswith('/'+f+'.test.ts')))
        print('## 씨앗',s,'코드',rc,'통과',sum(x['status']=='passed' for x in t),[x['title'] for x in t if x['status']=='failed'],e,flush=True)
    print('## 파일마다 서로 다른 순서',{f:(len(v),len(next(iter(v)))) for f,v in orders.items()})
if sys.argv[1]=='alone':
    for f in NEW:
        rc,t,e=vt('/tmp/f.json',E+f+'.test.ts'); print('## 파일만',f,'코드',rc,'통과',sum(x['status']=='passed' for x in t),'/',len(t),e,flush=True)
    jobs=[(f,'.+'.join(re.escape(p).replace('\\ ',' ') for p in [*x['ancestorTitles'],x['title']])) for f in NEW for x in vt('/tmp/f.json',E+f+'.test.ts')[1]]
    def one(p):
        i,(f,n)=p; rc,t,e=vt(f'/tmp/o{i}.json',E+f+'.test.ts','-t',n+'$'); return f,n,rc,sum(x['status']=='passed' for x in t),e
    with ThreadPoolExecutor(3) as ex: res=list(ex.map(one,enumerate(jobs)))
    print('## 하나만 돌림',len(res),'통과',sum(rc==0 and p==1 for _,_,rc,p,_ in res)); [print('## 다름',r) for r in res if not(r[2]==0 and r[3]==1)]
