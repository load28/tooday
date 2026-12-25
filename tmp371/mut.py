import shlex,subprocess,sys,importlib.util
spec=importlib.util.spec_from_file_location('m',f'tmp371/{sys.argv[1]}.mut.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
part=sys.argv[2] if len(sys.argv)>2 else '0/1'
k,n=map(int,part.split('/'))
for i,(name,file,old,new) in enumerate(m.MUTANTS):
    if i%n!=k: continue
    src=open(file).read()
    if isinstance(old,tuple): old,new=src,src.replace(*old)
    if src.count(old)<1: print(f'## [mut] 못 찾음: {name}'); continue
    subprocess.run('PGPASSWORD=postgres psql -qAt -h localhost -U postgres -c "drop database if exists tooday_test with (force)"',shell=True,check=True)
    open(file,'w').write(src.replace(old,new))
    try: r=subprocess.run('timeout -k 5 400 bash -c '+shlex.quote(m.TEST),shell=True,capture_output=True,text=True,errors='replace')
    finally: open(file,'w').write(src)
    if r.returncode in (124,137): print(f'## [mut] 잡음(테스트가 끝나지 않음): {name}',flush=True); continue
    out=r.stdout+r.stderr
    bad=[l.strip()[:90] for l in out.splitlines() if ' FAIL ' in l or '(fail)' in l]
    print(f"## [mut] {'잡음' if r.returncode else '살아남음'}: {name} | {len(set(bad))} | {(' // '.join(sorted(set(bad))[:6]))}",flush=True)
    open(file,'w').write(src)
