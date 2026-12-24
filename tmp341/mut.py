import shlex,subprocess,sys
sys.path.insert(0,'tmp341')
import mutants as m
k,n=map(int,sys.argv[1].split('/'))
for i,(name,file,old,new) in enumerate(m.MUTANTS):
    if i%n!=k: continue
    src=open(file).read()
    if src.count(old)!=1: print(f'## 못 찾음({src.count(old)}): {name}',flush=True); continue
    open(file,'w').write(src.replace(old,new))
    try: r=subprocess.run('timeout -k 5 170 bash -c '+shlex.quote(m.TEST),shell=True,capture_output=True,text=True,errors='replace')
    finally: open(file,'w').write(src)
    if r.returncode in (124,137): print(f'## 잡음(끝나지 않음): {name}',flush=True); continue
    bad=sorted({l.strip()[:160] for l in r.stdout.splitlines() if '(fail)' in l})
    print(f"## {'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
