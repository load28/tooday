import subprocess,sys,os
sys.path.insert(0,'tmp371');import M as m
k,n=map(int,sys.argv[1].split('/'))
T='cd apps/bff; timeout -k 5 300 bun test src/platform/db/migrate.test.ts src/platform/db/migrations.test.ts src/modules/task'
for i,(name,f,old,new) in enumerate(m.MUTANTS):
    if i%n!=k: continue
    src=open(f).read()
    if src.count(old)!=1 : print('## [mut] MATCHES',src.count(old),name,flush=True); continue
    subprocess.run('PGPASSWORD=postgres psql -qAt -h localhost -U postgres -c "drop database if exists tooday_test with (force)"',shell=True,check=True)
    open(f,'w').write(src.replace(old,new))
    try: r=subprocess.run(['bash','-c',T],capture_output=True,text=True,errors='replace')
    finally: open(f,'w').write(src)
    out=r.stdout+r.stderr
    bad=sorted({l.strip()[:110] for l in out.splitlines() if '(fail)' in l})
    tail=[l.strip() for l in out.splitlines() if l.strip().endswith((' pass',' fail',' skip'))]
    print('## [mut]','CAUGHT' if r.returncode else 'SURVIVED',name,'|',' '.join(tail[-3:]),'|',' // '.join(bad[:5]),flush=True)
