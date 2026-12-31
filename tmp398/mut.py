import subprocess,sys
sys.path.insert(0,'tmp398')
import importlib.util
sp=importlib.util.spec_from_file_location('m','tmp398/T398.mut.py');m=importlib.util.module_from_spec(sp);sp.loader.exec_module(m)
k,n=map(int,sys.argv[1].split('/'));src=open(m.S).read()
sh=lambda c:subprocess.run(c,shell=True,capture_output=True,text=True,errors='replace',cwd='apps/web')
for i,(name,edits) in enumerate(m.MUTANTS):
    if i%n!=k: continue
    out=src
    for a,b in edits:
        assert out.count(a)==1,(name,a,out.count(a)); out=out.replace(a,b)
    open(m.S,'w').write(out)
    ts=sh('tsc --noEmit -p .')
    if ts.returncode: print(f'M| 타입에서 멈춤: {name} | {ts.stdout[:200]}',flush=True); continue
    r=sh('timeout 120 vitest run src/features/tasks/task-detail-screen.test.tsx src/app/task-detail-delete.test.tsx 2>&1')
    bad=sorted({l.split(' > ')[-1].strip()[:70] for l in r.stdout.splitlines() if ' FAIL ' in l})
    print(f"M| {'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:4])}",flush=True)
open(m.S,'w').write(src)
