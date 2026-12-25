import subprocess,sys,re
sys.path.insert(0,'tmp366')
from mutants import MUTANTS
from extra import EXTRA
which,k,n,cmd=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),sys.argv[4:]
new6=[m for m in MUTANTS if m[0] in ('mem 쿼터: 끝낸 업무는 안 셈','mem 정리: 상한을 프로젝트에 안 걺','sql 정리: 업무의 상한을 안 걺','sql 정리: 기준 시각에 지운 업무도 지움','sql 정리: 기준 시각에 지운 프로젝트도 지움','mem 정리: 기준 시각에 지운 것도 지움')]
assert len(new6)==6
L={'all':MUTANTS+EXTRA,'six':new6,'extra':EXTRA}[which]
for i,(name,f,old,new) in enumerate(L):
    if i%n!=k: continue
    src=open(f).read(); c=src.count(old)
    if c!=1: print(f'## 자리가 {c}곳: {name}',flush=True)
    if c<1: continue
    open(f,'w').write(src.replace(old,new))
    try: r=subprocess.run(['bun','test',*cmd],cwd='apps/bff',capture_output=True,text=True,errors='replace',timeout=600)
    finally: open(f,'w').write(src)
    out=r.stdout+r.stderr
    bad=sorted({re.sub(r' \[[\d.]+ms\]','',l) for l in out.splitlines() if l.startswith('(fail)')})
    p=re.findall(r'^ *(\d+) (pass|fail|skip)',out,re.M)
    print(f"## {'잡음' if r.returncode else '살아남음'}: {name} | {p}",flush=True)
    for b in bad: print('     ',b,flush=True)
    if r.returncode and not bad: print(out[-1500:],flush=True)
