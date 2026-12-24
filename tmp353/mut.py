import subprocess,sys,importlib.util
spec=importlib.util.spec_from_file_location('m',f'tmp353/{sys.argv[1]}.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
k,n=map(int,sys.argv[2].split('/'))
def run():
    return subprocess.run('cd apps/web && NO_COLOR=1 timeout -k 5 60 bun run test src/app src/router.test.ts src/features/auth',shell=True,capture_output=True,text=True,errors='replace')
b=run(); print('## 바탕',b.returncode,[l.strip() for l in b.stdout.splitlines() if ' Tests ' in l],flush=True)
if b.returncode: print((b.stdout+b.stderr)[-6000:]); sys.exit(1)
for i,(name,file,old,new) in enumerate(m.MUTANTS):
    if i%n!=k: continue
    src=open(file).read()
    if src.count(old)<1: print(f'## 못 찾음: {name}'); continue
    open(file,'w').write(src.replace(old,new))
    try: r=run()
    finally: open(file,'w').write(src)
    bad=sorted({l.strip().split(' > ',1)[-1][:110] for l in r.stdout.splitlines()+r.stderr.splitlines() if ' FAIL ' in l})
    print(f"## {'잡음' if r.returncode else '살아남음'}{'(끝나지 않음)' if r.returncode in (124,137) else ''}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
