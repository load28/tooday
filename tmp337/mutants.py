import subprocess
A='apps/web/src/entities/auth/server-cache.ts'; R='apps/web/src/router.tsx'; S='apps/web/src/features/auth/settings-screen.tsx'; B='apps/web/src/features/auth/settings-security.tsx'
SIG="signedOut: () => void router.navigate({ to: '/login' })"
BODY="    await operation(signal);\n    signal.throwIfAborted();\n    await clear();\n    transport.signedOut();"
M=[
('떠난 뒤에만 자리를 바꿈(replace)',R,SIG,"signedOut: () => void router.navigate({ to: '/login', replace: router.state.location.pathname !== '/settings' })"),
('떠났을 때만 옮김(설정은 남음)',R,SIG,"signedOut: () => { if (router.state.location.pathname !== '/settings') void router.navigate({ to: '/login' }); }"),
('열리는 중이면 옮기지 않음',R,SIG,"signedOut: () => { if (router.state.status === 'idle') void router.navigate({ to: '/login' }); }"),
('오늘에 있을 때만 빠뜨림',R,SIG,"signedOut: () => { if (router.state.location.pathname !== '/today') void router.navigate({ to: '/login' }); }"),
('첫 화면으로 보냄',R,SIG,"signedOut: () => void router.navigate({ to: '/' })"),
('문서를 새로 엶',R,SIG,"signedOut: reopenPage"),
('화면의 확인에 맡김(invalidate)',R,SIG,"signedOut: () => void router.invalidate()"),
('새 신호로 보냄(끊기지 않음)',A,"await operation(signal);","await operation(new AbortController().signal);"),
('늦은 답을 조용히 성공으로 봄',A,"    signal.throwIfAborted();\n    await clear();\n    transport","    if (signal.aborted) return;\n    await clear();\n    transport"),
('늦은 답은 비우지 않지만 옮김',A,BODY,"    await operation(signal);\n    if (!signal.aborted) await clear();\n    transport.signedOut();"),
('늦은 답은 옮기지 않지만 비움',A,BODY,"    await operation(signal);\n    const late = signal.aborted;\n    await clear();\n    if (!late) transport.signedOut();"),
('실패해도 비움',A,BODY,"    try { await operation(signal); } catch (error) { await clear(); throw error; }\n    signal.throwIfAborted();\n    await clear();\n    transport.signedOut();"),
('실패를 삼킴',A,"await operation(signal);","await operation(signal).catch(() => {});"),
('화면만 비우고 업무 캐시는 옮긴 뒤',A,BODY,"    await operation(signal);\n    signal.throwIfAborted();\n    const cleared = clear();\n    await Promise.resolve();\n    transport.signedOut();\n    await cleared;"),
('비우기가 실패하면 그래도 옮김',A,"    await clear();\n    transport.signedOut();","    await clear().finally(() => transport.signedOut());"),
('계정 삭제만 실패해도 옮김',A,"signOut((signal) => transport.deleteAccount(userId ?? NO_USER_ID, input, signal)),","signOut((signal) => transport.deleteAccount(userId ?? NO_USER_ID, input, signal).catch(() => {})),"),
('모든 기기만 로그아웃으로 보냄',A,"signOut((signal) => transport.logoutAll(userId ?? NO_USER_ID, signal)),","signOut((signal) => transport.logout(signal)),"),
('로그인이 끊긴 신호를 안 봄',A,"  async function clear() {\n    generation++;\n    abort.abort();\n    abort = new AbortController();","  async function clear() {\n    generation++;"),
('답 전에 시트를 닫음',S,"logout.mutate(undefined, { onSuccess: () => setConfirmOpen(false) })","{ setConfirmOpen(false); logout.mutate(undefined); }"),
]
for name,path,old,new in M:
    src=open(path).read(); n=src.count(old)
    if n!=1: print('## 붙지 않음',name,n,flush=True); continue
    open(path,'w').write(src.replace(old,new))
    r=subprocess.run('cd apps/web && NO_COLOR=1 timeout 240 node_modules/.bin/vitest run src/app src/entities/auth src/features/auth 2>&1',shell=True,capture_output=True,text=True)
    fails=sorted({l.strip()[:150] for l in r.stdout.splitlines() if l.strip().startswith('FAIL')})
    print('##','잡음' if r.returncode else '** 살아남음 **',name,len(fails),'|',(fails or [r.stdout[-200:] if r.returncode else ''])[0],flush=True)
    open(path,'w').write(src)
