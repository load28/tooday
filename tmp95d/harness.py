import subprocess,sys
def sh(cmd,cwd='.'):
    p=subprocess.run(['bash','-c',cmd],cwd=cwd,capture_output=True,text=True); return p.returncode,p.stdout+p.stderr
B='apps/bff/src/'
def bff(tests): return ('bun test '+' '.join(tests),'apps/bff')
TYPE=('bunx tsc --noEmit','apps/bff')
def run(muts):
    muts=muts[int(sys.argv[1])::int(sys.argv[2])]
    caught=0
    for name,edits,(cmd,cwd) in muts:
        olds={}
        for path,a,b in edits:
            s=olds.get(path) or open(path).read()
            if path not in olds: olds[path]=s
            cur=open(path).read(); assert cur.count(a)>=1,(name,path,a)
            open(path,'w').write(cur.replace(a,b,1))
        code,out=sh(cmd,cwd)
        for p,s in olds.items(): open(p,'w').write(s)
        fails=[l for l in out.splitlines() if l.startswith('(fail)') or ': error TS' in l]
        caught+=code!=0
        print(('CAUGHT ' if code else 'SURVIVED ')+name, '|', len(fails), '|', ' ## '.join(f[:170] for f in fails[:4]),flush=True)
    print(f'RESULT {caught}/{len(muts)}')
