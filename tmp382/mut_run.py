import subprocess,sys,importlib.util
spec=importlib.util.spec_from_file_location('m','tmp382/T382.mut.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
k,n=map(int,sys.argv[2].split('/')) if len(sys.argv)>2 else (0,1)
dry=sys.argv[1]=='dry'
for i,(name,edits) in enumerate(m.MUTANTS):
    if i%n!=k: continue
    keep={f:open(f).read() for f,_,_ in edits}; ok=True
    for f,a,b in edits:
        s=open(f).read(); ok&=s.count(a)==1; open(f,'w').write(s.replace(a,b))
    if not ok: print('## 못 찾음',name)
    try:
        if ok and not dry:
            r=subprocess.run(['timeout','-k','5','200','bash','-c',m.TEST],capture_output=True,text=True,errors='replace'); out=r.stdout+r.stderr
            bad=sorted({l.strip()[:150] for l in out.splitlines() if '(fail)' in l})
            print(f"## {'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:4])}",flush=True)
    finally:
        for f,s in keep.items(): open(f,'w').write(s)
