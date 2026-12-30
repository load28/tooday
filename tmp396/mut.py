import subprocess,sys,re
sys.path.insert(0,'tmp396')
which,part,filt,verbose=sys.argv[1],sys.argv[2],sys.argv[3],sys.argv[4]=='v'
from mutants import M,F
from scen import S
L=M if which=='mut' else S
k,n=map(int,part.split('/'))
PG='postgres://postgres:postgres@localhost:5432/postgres'
def psql(q): return subprocess.run(['psql',PG,'-qAtc',q],capture_output=True,text=True).stdout.split()
def fresh():
    for d in psql("select datname from pg_database where datname like 'tooday%'"): psql(f'drop database "{d}" with (force)')
    for r in psql("select rolname from pg_roles where rolname like 'tooday%'"): psql(f'drop role "{r}"')
    psql('create database tooday_test')
src=open(F).read()
for i,(name,subs) in enumerate([m for m in L if which=='mut' or re.search(filt,m[0])]):
    if i%n!=k: continue
    t=src
    for a,b in subs:
        assert t.count(a)>=1,(name,a); t=t.replace(a,b,1)
    fresh(); open(F,'w').write(t)
    sel="-t 'T373'" if which=='scen' else ''
    r=subprocess.run(f'cd apps/bff; NO_COLOR=1 timeout -k 5 200 bun test src/platform/db/migrate.test.ts {sel}',shell=True,capture_output=True,text=True,errors='replace')
    open(F,'w').write(src)
    out=r.stdout+r.stderr
    bad=sorted({re.sub(r' \[[\d.]+ms\]','',l.strip())[:170] for l in out.splitlines() if '(fail)' in l})
    print(f"## {'실패' if r.returncode else '통과'} | {name} | {len(bad)}",flush=True)
    for l in bad[:4]: print('     ',l,flush=True)
    if verbose and r.returncode:
        body=[l[:220] for l in out.splitlines() if not re.match(r'^\s*(\d+ \||\((pass|skip|filtered)|at )',l) and l.strip()]
        for l in body[:45]: print('      |',l,flush=True)
