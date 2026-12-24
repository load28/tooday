import shlex,subprocess,sys,importlib.util
spec=importlib.util.spec_from_file_location('m','tmp347/T347.mut.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
k,n=map(int,sys.argv[1].split('/'))
for i,(name,file,*edits) in enumerate(m.MUTANTS):
    if i%n!=k: continue
    src=open(file).read(); new=src
    for a,b in zip(edits[::2],edits[1::2]):
        assert new.count(a)==1,name
        new=new.replace(a,b)
    if len(sys.argv)>2: continue
    open(file,'w').write(new)
    try: r=subprocess.run('timeout -k 5 100 bash -c '+shlex.quote(m.TEST),shell=True,capture_output=True,text=True,errors='replace')
    finally: open(file,'w').write(src)
    if r.returncode in (124,137): print(f'## [mut] 잡음(끝나지 않음): {name}',flush=True); continue
    bad=sorted({l.strip()[:170] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l})
    print(f"## [mut] {'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
