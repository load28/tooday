import subprocess,sys,re,os
sys.path.insert(0,'tmp373'); from mutants import M,F
k,n=map(int,sys.argv[1].split('/')); rep=int(sys.argv[2]) if len(sys.argv)>2 else 1; pick=sys.argv[3] if len(sys.argv)>3 else ''
PG='postgres://postgres:postgres@localhost:5432/postgres'
def psql(q): return subprocess.run(['psql',PG,'-qAtc',q],capture_output=True,text=True).stdout.split()
def fresh():
    for d in psql("select datname from pg_database where datname like 'tooday%'"): psql(f'drop database "{d}" with (force)')
    for r in psql("select rolname from pg_roles where rolname like 'tooday%'"): psql(f'drop role "{r}"')
    psql('create database tooday_test')
src=open(F).read()
for i,(name,subs) in enumerate([m for m in M if re.search(pick,m[0])]):
    if i%n!=k: continue
    t=src
    for a,b in subs:
        assert t.count(a)>=1,(name,a); t=t.replace(a,b,1)
    res=[]
    for _ in range(rep):
        fresh(); open(F,'w').write(t)
        r=subprocess.run('cd apps/bff; NO_COLOR=1 timeout -k 5 300 bun test src/platform/db/migrate.test.ts '+os.environ.get('FILTER',''),shell=True,capture_output=True,text=True,errors='replace')
        open(F,'w').write(src)
        out=r.stdout+r.stderr
        err=[l.strip()[:120] for l in out.splitlines() if l.startswith('error:')]
        if rep==1 and err: print('     ',err[:2],flush=True)
        res.append((r.returncode,sorted({re.sub(r' \[[\d.]+ms\]','',l.strip())[:170] for l in out.splitlines() if '(fail)' in l})))
    caught=sum(c!=0 for c,_ in res)
    print(f"## {'잡음' if caught==rep else '통과' if caught==0 else '흔들림'} {caught}/{rep}: {name} | {len(res[0][1])}",flush=True)
    for l in res[0][1][:4]: print('     ',l,flush=True)
