import subprocess
from mutants import NEW, OLD
F='apps/bff/src/modules/task/insights.ts'
def test():
    r=subprocess.run('cd apps/bff && NO_COLOR=1 timeout 60 bun test src/modules/task/insights.test.ts src/task-insights.test.ts',shell=True,capture_output=True,text=True)
    fails=sorted({l.strip()[:110] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l})
    return r.returncode,fails
def run(label,src,ms):
    open(F,'w').write(src); print('##',label,'그대로',test(),flush=True)
    for n,a,b in ms:
        assert src.count(a)==1,(n,src.count(a))
        open(F,'w').write(src.replace(a,b)); c,f=test()
        print('##',label,'잡음' if c else '살아남음',n,'|',len(f),'|',f[0] if f else '',flush=True)
    open(F,'w').write(src)
run('new',open(F).read(),NEW)
run('old',subprocess.check_output(['git','show','a4048ac:'+F],text=True),OLD)
