import importlib.util,subprocess,sys,re,time
spec=importlib.util.spec_from_file_location('m',f'tmp108/{sys.argv[1]}.mut.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
for name,f,a,b in m.MUTANTS:
    if name not in ('sync: 모든 실패를 만료로 봄','open: 실패해도 새로 읽지 않음','project: 실패를 알리지 않음'): continue
    src=open(f).read(); open(f,'w').write(src.replace(a,b))
    for i in range(2):
        t=time.time(); r=subprocess.run(['bash','-c','timeout -k 5 200 bash -c "%s"'%m.TEST],capture_output=True,text=True); o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
        bad=sorted({l.split(' > ',1)[1].strip()[:110] for l in o.splitlines() if ' FAIL ' in l and ' > ' in l})
        print('##',sys.argv[1],name,i,'코드',r.returncode,round(time.time()-t),'초',len(bad))
        if i==0: [print('##  ',x) for x in bad]
        if not bad: print('## 끝',o[-300:].replace('\n',' / '))
    open(f,'w').write(src)
