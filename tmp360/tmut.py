import sys,subprocess,os,difflib
import mut
k,n=map(int,sys.argv[1:]); base=open('/tmp/t-old').read(); src=open(mut.A+'sql.ts').read()
for i,(name,a,b) in enumerate(mut.M):
    if i%n!=k: continue
    open(mut.A+'sql.ts','w').write(src.replace(a,b))
    if os.path.exists('/tmp/t-m'): os.remove('/tmp/t-m')
    r=subprocess.run('TRACE_OUT=/tmp/t-m timeout 30 bun test --timeout 15000 ./src/tmp360.trace.test.ts',shell=True,cwd='apps/bff',capture_output=True)
    got=open('/tmp/t-m').read() if os.path.exists('/tmp/t-m') else ''
    d=[l[:140] for l in difflib.unified_diff(base.splitlines(),got.splitlines(),lineterm='',n=0) if l[:1] in '+-' and l[:3] not in ('+++','---')]
    print('@@trace',i,'같음(못 가림)' if got==base else f'다름 {len(d)}',r.returncode,name,'|',' '.join(d[:2]),flush=True)
open(mut.A+'sql.ts','w').write(src)
