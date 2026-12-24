import subprocess,os,collections,xml.etree.ElementTree as E,re
D='src/modules/task/adapters/'
NEW=[D+f+'.test.ts' for f in 'create projects tasks sync-reader sql/create-row sql/tasks sql/same-seq-page'.split()]
OLD=[D+'zz-old.test.ts']
def run(files,out,*extra,env=None):
    if os.path.exists(out): os.remove(out)
    p=subprocess.run(['bun','test',*['./'+f for f in files],*extra,'--reporter=junit','--reporter-outfile='+out],cwd='apps/bff',capture_output=True,text=True,env={**os.environ,**(env or {})})
    al,bad,sk,order=collections.Counter(),collections.Counter(),0,[]
    for t in E.parse(out).getroot().iter('testcase'):
        n=t.get('name');al[n]+=1;order.append((t.get('classname'),n))
        if t.find('failure') is not None or t.find('error') is not None: bad[n]+=1
        if t.find('skipped') is not None: sk+=1
    m=re.search(r'(\d+) expect\(\) calls',p.stderr)
    return dict(al=al,bad=bad,skip=sk,order=tuple(order),expect=int(m[1]) if m else None,rc=p.returncode,err=p.stderr)
def line(r): return f"tests={sum(r['al'].values())} failed={sum(r['bad'].values())} skip={r['skip']} expect={r['expect']} rc={r['rc']}"
