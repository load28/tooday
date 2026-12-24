import subprocess,sys,importlib.util
spec=importlib.util.spec_from_file_location('m','tmp369/M.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
k,n=map(int,sys.argv[1].split('/'))
def run():
    return subprocess.run('cd apps/web && NO_COLOR=1 timeout -k 5 150 bun run test',shell=True,capture_output=True,text=True,errors='replace')
b=run(); print('## 바탕',b.returncode,[l.strip() for l in b.stdout.splitlines() if ' Tests ' in l or 'Duration' in l],flush=True)
if b.returncode: print((b.stdout+b.stderr)[-6000:]); sys.exit(1)
for i,(name,file,old,new,*more) in enumerate(m.MUTANTS):
    if i%n!=k: continue
    src=open(file).read(); out=src
    for o,w in [(old,new),*more]:
        if out.count(o)!=1: print(f'## 못 찾음: {name} {out.count(o)}')
        out=out.replace(o,w)
    open(file,'w').write(out)
    try: r=run()
    finally: open(file,'w').write(src)
    bad=sorted({l.strip().split(' FAIL ',1)[-1][:170] for l in r.stdout.splitlines()+r.stderr.splitlines() if ' FAIL ' in l})
    new4=[x for x in bad if 'bff-fetch.test' in x or 'ssr-headers.test' in x or 'T353' in x]
    print(f"## {'잡음' if r.returncode else '살아남음'}{'(끝나지 않음)' if r.returncode in (124,137) else ''}: {name} | {len(bad)} | 새 테스트 {len(new4)} | {' // '.join(bad[:3])}",flush=True)
