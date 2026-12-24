B='apps/web/src/features/auth/settings-security.tsx'
A='apps/web/src/entities/auth/server-cache.ts'; R='apps/web/src/router.tsx'; S='apps/web/src/features/auth/settings-screen.tsx'
OLD="{ await %s; await clear(); }"
MUTANTS=[
('로그아웃만 옛 길',A,"logout: () => signOut((signal) => transport.logout(signal)),","logout: async () => { await transport.logout(abort.signal); await clear(); },"),
('모든 기기만 옛 길',A,"logoutAll: () => signOut((signal) => transport.logoutAll(userId ?? NO_USER_ID, signal)),","logoutAll: async () => { await transport.logoutAll(userId ?? NO_USER_ID, abort.signal); await clear(); },"),
('계정 삭제만 옛 길',A,"signOut((signal) => transport.deleteAccount(userId ?? NO_USER_ID, input, signal)),","transport.deleteAccount(userId ?? NO_USER_ID, input, abort.signal).then(clear),"),
('비우기 전에 옮김',A,"    await clear();\n    transport.signedOut();","    transport.signedOut();\n    await clear();"),
('비우기를 기다리지 않음',A,"    await clear();\n    transport.signedOut();","    void clear();\n    transport.signedOut();"),
('비우지 않고 옮김',A,"    await clear();\n    transport.signedOut();","    transport.signedOut();"),
('실패해도 옮김',A,"    await operation(signal);\n    signal.throwIfAborted();\n    await clear();\n    transport.signedOut();","    try { await operation(signal); signal.throwIfAborted(); await clear(); } finally { transport.signedOut(); }"),
('늦은 답을 거르지 않음',A,"    await operation(signal);\n    signal.throwIfAborted();\n    await clear();","    await operation(signal);\n    await clear();"),
('라우터가 옮기지 않음',R,"signedOut: () => void router.navigate({ to: '/login' })","signedOut: () => {}"),
('설정에 있을 때만 옮김',R,"signedOut: () => void router.navigate({ to: '/login' })","signedOut: () => { if (router.state.location.pathname === '/settings') void router.navigate({ to: '/login' }); }"),
('두 번 알림',A,"    transport.signedOut();","    transport.signedOut(); transport.signedOut();"),
('세션이 끊긴 길에서 옮기지 않음',R,"void endSession().then(() => router.navigate({ to: '/login', replace: true }));","void endSession();"),
('성공해도 시트를 닫지 않음',S,"{ onSuccess: () => setConfirmOpen(false) }","{ onSuccess: () => {} }"),
('기록을 바꿈',R,"signedOut: () => void router.navigate({ to: '/login' })","signedOut: () => void router.navigate({ to: '/login', replace: true })"),
('비우기가 끝나기 전에 끊긴 길이 옮김',R,"void endSession().then(() => router.navigate({ to: '/login', replace: true }));","void endSession(); void router.navigate({ to: '/login', replace: true });"),
('모든 기기 성공해도 시트를 안 닫음',B,"{ onSuccess: () => setOpen(false) }","{ onSuccess: () => {} }"),
('계정 삭제 성공해도 시트를 안 닫음',B,"{ onSuccess: resetAndClose }","{ onSuccess: () => {} }"),
('비밀번호 변경도 나감',A,"        await transport.changePassword(userId ?? NO_USER_ID, input, abort.signal);","        await signOut((signal) => transport.changePassword(userId ?? NO_USER_ID, input, signal));"),
('신호를 끝난 뒤에 읽음',A,"    signal.throwIfAborted();\n    await clear();","    abort.signal.throwIfAborted();\n    await clear();"),
]

import subprocess
for name,path,old,new in MUTANTS:
    src=open(path).read(); n=src.count(old)
    if n!=1: print('## 붙지 않음',name,n); continue
    open(path,'w').write(src.replace(old,new))
    r=subprocess.run('cd apps/web && NO_COLOR=1 timeout 200 bunx --no-install vitest run src/app/session-lost.test.ts src/entities/auth src/features/auth 2>&1',shell=True,capture_output=True,text=True)
    fails=[l.strip()[:130] for l in r.stdout.splitlines() if l.strip().startswith('FAIL')]
    print('##','잡음' if r.returncode else '** 살아남음 **',name,len(set(fails)),(sorted(set(fails)) or [''])[0],flush=True)
    open(path,'w').write(src)
