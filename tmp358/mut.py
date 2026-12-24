import subprocess,sys
sys.path.insert(0,'tmp358')
from muts import MUTANTS
k,n=map(int,sys.argv[1].split('/'))
MUTANTS=[m for m in MUTANTS if len(sys.argv)<3 or sys.argv[2] in m[0]]
FILES= ['src/shared/today','src/app','src/features','src/entities/task/server-cache-render']
for i,(name,edits) in enumerate(MUTANTS):
    if i%n!=k: continue
    olds={f:open(f).read() for f,_,_ in edits}
    ok=True
    for f,a,b in edits:
        s=open(f).read()
        if s.count(a)!=1: print('## 못 찾음',name,a[:60],s.count(a)); ok=False; break
        open(f,'w').write(s.replace(a,b))
    if ok:
        t=subprocess.run('bunx --no-install tsc --noEmit',shell=True,cwd='apps/web',capture_output=True,text=True)
        r=subprocess.run(['timeout','-k','5','150','bunx','--no-install','vitest','run',*FILES],cwd='apps/web',capture_output=True,text=True,errors='replace')
        bad=sorted({l.strip()[:170] for l in (r.stdout+r.stderr).splitlines() if ' FAIL ' in l})
        print(f"## {'잡음' if r.returncode or t.returncode else '살아남음'} | {name} | 타입 {t.returncode} 테스트 {r.returncode} 실패 {len(bad)} | {' // '.join(b.split(' > ',1)[-1] for b in bad[:3])}",flush=True)
    for f,s in olds.items(): open(f,'w').write(s)
