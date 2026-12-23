import subprocess
R='apps/web/src/router.tsx'; T='apps/web/src/app/trpc.ts'; A='apps/web/src/entities/auth/server-cache.ts'
G='if (checkingUser && !auth.hasUser()) return;'
for name,p,a,b in [
('예외 없음',R,G,''),('확인은 언제나 넘김',R,G,'if (checkingUser) return;'),('모르면 언제나 넘김',R,G,'if (!auth.hasUser()) return;'),
('업무 캐시로 봄',R,'!auth.hasUser()','!taskCacheSession.userId'),('거꾸로 앎',A,'userId !== undefined','userId === undefined'),
('언제나 안다',A,'hasUser: () => userId !== undefined','hasUser: () => true'),('언제나 확인',T,'checkingUser: isAuthRequest(input, [USER_CHECK])','checkingUser: true'),
('로그아웃 뒤에도 안다고 봄',A,"    await queryClient.cancelQueries({ queryKey });\n    userId = undefined;","    await queryClient.cancelQueries({ queryKey });"),
('SSR이 넘긴 사용자를 모름',A,'userId = initial.rows[0]?.user?.id;',''),
]:
    old=open(p).read(); assert old.count(a)==1,(name,old.count(a)); open(p,'w').write(old.replace(a,b))
    r=subprocess.run('cd apps/web && bunx vitest run src/app/session-lost.test.ts src/entities/auth 2>&1',shell=True,capture_output=True,text=True,errors='replace'); open(p,'w').write(old)
    print('CAUGHT' if r.returncode else 'SURVIVED',name,'|',' ## '.join(l.strip()[:110] for l in r.stdout.splitlines() if 'FAIL ' in l)[:400],flush=True)
