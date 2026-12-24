import subprocess
A='apps/web/src/entities/auth/server-cache.ts'; R='apps/web/src/router.tsx'; S='apps/web/src/features/auth/settings-screen.tsx'; B='apps/web/src/features/auth/settings-security.tsx'
SIG="signedOut: () => void router.navigate({ to: '/login' })"
BODY="    await operation(signal);\n    signal.throwIfAborted();\n    await clear();\n    transport.signedOut();"
M=[
('(그대로)',R,SIG,SIG),
('떠난 뒤에만 자리를 바꿈',R,SIG,"signedOut: () => void router.navigate({ to: '/login', replace: router.state.location.pathname !== '/settings' })"),
('새 신호로 보냄',A,"    const { signal } = abort;\n    await operation(signal);","    const { signal } = abort;\n    await operation(new AbortController().signal);"),
('로그아웃 답 전에 시트를 닫음',S,"logout.mutate(undefined, { onSuccess: () => setConfirmOpen(false) })","{ setConfirmOpen(false); logout.mutate(undefined); }"),
('화면이 남았을 때만 옮김(T322 규칙을 로그아웃에)',R,SIG,"signedOut: () => { if (router.state.location.pathname === '/settings' && !router.state.isLoading) void router.navigate({ to: '/login' }); }"),
]
for name,path,old,new in M:
    src=open(path).read(); n=src.count(old)
    if n!=1: print('## 붙지 않음',name,n,flush=True); continue
    open(path,'w').write(src.replace(old,new))
    r=subprocess.run('cd apps/web && NO_COLOR=1 timeout 240 node_modules/.bin/vitest run src/app src/entities/auth src/features/auth 2>&1',shell=True,capture_output=True,text=True)
    fails=sorted({l.strip()[:150] for l in r.stdout.splitlines() if l.strip().startswith('FAIL')})
    print('##','잡음' if r.returncode else '** 살아남음 **',name,len(fails),'|',(fails or [r.stdout[-200:] if r.returncode else ''])[0],flush=True)
    open(path,'w').write(src)
