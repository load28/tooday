import shlex,subprocess,sys,importlib.util
def load(p):
    s=importlib.util.spec_from_file_location('m',p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
m=load(sys.argv[1]);k,n=map(int,sys.argv[2].split('/'));test=sys.argv[3]
only=sys.argv[4] if len(sys.argv)>4 else ''
for i,(name,file,old,new) in enumerate(m.MUTANTS):
    if i%n!=k or only not in file: continue
    src=open(file).read()
    if src.count(old)<1: print(f'## 못 찾음: {name}',flush=True); continue
    open(file,'w').write(src.replace(old,new,1) if src.count(old)==1 else src.replace(old,new))
    try: r=subprocess.run('timeout -k 5 300 bash -c '+shlex.quote(test),shell=True,capture_output=True,text=True,errors='replace')
    finally: open(file,'w').write(src)
    out=r.stdout+r.stderr
    bad=sorted({l.strip()[:170] for l in out.splitlines() if '(fail)' in l})
    v='끝나지 않음' if r.returncode in (124,137) else '잡음' if r.returncode else '살아남음'
    print(f"## {v}: {name} | {len(bad)} | {' // '.join(bad[:2]) or out[-200:] if r.returncode else ''}",flush=True)
