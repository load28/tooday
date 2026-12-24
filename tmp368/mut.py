import shlex,subprocess,sys,importlib.util
spec=importlib.util.spec_from_file_location('m',f'tmp368/{sys.argv[1]}.mut.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
part=sys.argv[2] if len(sys.argv)>2 else '0/1'
k,n=map(int,part.split('/'))
for i,(name,file,old,new) in enumerate(m.MUTANTS):
    if i%n!=k: continue
    src=open(file).read()
    ps=old if isinstance(old,list) else [(old,new)]
    if any(src.count(a)<1 for a,_ in ps): print(f'## [mut] 못 찾음: {name}'); continue
    out_src=src
    for a,b in ps: out_src=out_src.replace(a,b)
    open(file,'w').write(out_src)
    try: r=subprocess.run('timeout -k 5 60 bash -c '+shlex.quote(m.TEST),shell=True,capture_output=True,text=True,errors='replace')
    finally: open(file,'w').write(src)
    if r.returncode in (124,137): print(f'## [mut] 잡음(테스트가 끝나지 않음): {name}',flush=True); continue
    out=r.stdout+r.stderr
    bad=[l.strip()[:150] for l in out.splitlines() if ' FAIL ' in l or '(fail)' in l]
    print(f"## [mut] {'잡음' if r.returncode else '살아남음'}: {name} | {len(set(bad))} | {(' // '.join(sorted(set(bad))[:2]))}",flush=True)
    open(file,'w').write(src)
