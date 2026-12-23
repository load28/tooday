import subprocess
W='apps/web/src/entities/task/'; A=W+'aggregates.ts'; S=W+'server-cache.ts'
def sh(c): p=subprocess.run(c,shell=True,cwd='apps/web',capture_output=True,text=True); return p.returncode,p.stdout+p.stderr
T='NO_COLOR=1 bun run test src/entities/task/server-cache.test.ts'
c,o=sh(T); print('RE 새 코드', 'ok' if c==0 else o[-1500:], [l.strip() for l in o.splitlines() if 'Tests ' in l],flush=True); assert c==0
old=subprocess.run(['git','show','2fc513525d1991b327f9c0ee2f26977e6eecb971:'+S],capture_output=True,text=True).stdout
s=open(S).read(); a=open(A).read()
open(S,'w').write(old); c,o=sh(T); open(S,'w').write(s)
print('RE 옛 코드', c, [l.strip() for l in o.splitlines() if 'Tests ' in l],flush=True)
for name,x,y in [('첫 업무만','tasks.some(','tasks.slice(0, 1).some('),('끝 업무만','tasks.some(','tasks.slice(-1).some('),('첫 프로젝트만','projects.some(','projects.slice(0, 1).some('),('끝 프로젝트만','projects.some(','projects.slice(-1).some('),('모든 업무가 모를 때만','tasks.some(','tasks.length > 0 && tasks.every('),('모든 프로젝트가 모를 때만','projects.some(','projects.length > 0 && projects.every(')]:
    assert a.count(x)==1; open(A,'w').write(a.replace(x,y)); c,o=sh(T); open(A,'w').write(a)
    f=sorted({l.strip()[5:].split(' > ',1)[-1] for l in o.splitlines() if l.startswith(' FAIL ')})
    print('RE 변이',name,'잡음' if c else '통과',' ## '.join(f),flush=True)
open(S,'w').write(s.replace('    aggregates.invalidate();','    aggregates.summaries.invalidate();')); c,o=sh('bun run typecheck'); open(S,'w').write(s)
print('RE 한쪽 무효화 타입 검사', c, [l for l in o.splitlines() if 'error TS' in l][:3])
