import subprocess
W='apps/web/src/'; R=W+'router.tsx'; A=W+'entities/auth/server-cache.ts'; K=W+'routes/-known-user.ts'; G=W+'routes/_app/route.tsx'; I=W+'routes/index.tsx'
M=[
('판단 못 함(오류)도 모름으로 봄',K,"  return (await router.options.context.auth.resolveUser()) !== null;","  return (await router.options.context.auth.resolveUser().catch(() => null)) !== null;",'both'),
('_app이 화면 없이 데이터만',G,"ssr: isUserKnownToServer","ssr: async () => (await isUserKnownToServer()) ? 'data-only' : false",'both'),
('auth가 아는 사용자로 조건을 봄(동작 같아야 함)',R,"if (!taskCacheSession.userId) return;","if (!auth.dehydrate().rows.length) return;",'unit'),
('hydrate가 없음을 받아들이지 않는 쪽만 고침',A,"if (initial.rows.length) queryClient","if (initial.rows[0]?.user) queryClient",'unit'),
]
for name,p,a,b,kind in M:
    old=open(p).read(); assert old.count(a)==1,(name,old.count(a)); open(p,'w').write(old.replace(a,b))
    r=subprocess.run('cd apps/web && bunx vitest run 2>&1',shell=True,capture_output=True,text=True,errors='replace')
    print('UNIT','CAUGHT' if r.returncode else 'SURVIVED',name,'|',' ## '.join(l.strip()[:140] for l in r.stdout.splitlines() if 'FAIL ' in l)[:900],flush=True)
    if kind=='both':
        subprocess.run('docker exec $(docker ps -q --filter publish=6379) redis-cli flushall >/dev/null',shell=True)
        r=subprocess.run('bun test ./scripts/signed-in-screens.test.ts 2>&1',shell=True,capture_output=True,text=True,errors='replace')
        print('CHROME','CAUGHT' if r.returncode else 'SURVIVED',name,'|',' ## '.join(l.strip()[:140] for l in r.stdout.splitlines() if l.startswith('(fail)'))[:900],flush=True)
    open(p,'w').write(old)
