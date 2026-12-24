B='apps/web/src/features/auth/settings-security.tsx'
A='apps/web/src/entities/auth/server-cache.ts'; R='apps/web/src/router.tsx'; S='apps/web/src/features/auth/settings-screen.tsx'
OLD="{ await %s; await clear(); }"
MUTANTS=[
('떠났을 때만 기록을 바꿈',R,"signedOut: () => void router.navigate({ to: '/login' })","signedOut: () => void router.navigate({ to: '/login', replace: router.state.location.pathname !== '/settings' })"),
('늘 기록을 바꿈',R,"signedOut: () => void router.navigate({ to: '/login' })","signedOut: () => void router.navigate({ to: '/login', replace: true })"),
('끊기지 않는 신호를 넘김',A,"await operation(signal);","await operation(new AbortController().signal);"),
('로그아웃만 끊기지 않는 신호',A,"transport.logout(signal)","transport.logout(new AbortController().signal)"),
('모든 기기만 끊기지 않는 신호',A,"transport.logoutAll(userId ?? NO_USER_ID, signal)","transport.logoutAll(userId ?? NO_USER_ID, new AbortController().signal)"),
('계정 삭제만 끊기지 않는 신호',A,"transport.deleteAccount(userId ?? NO_USER_ID, input, signal)","transport.deleteAccount(userId ?? NO_USER_ID, input, new AbortController().signal)"),
('로그아웃 시트를 먼저 닫음',S,"const confirmLogout = () => logout.mutate(undefined, { onSuccess: () => setConfirmOpen(false) });","const confirmLogout = () => { logout.mutate(undefined); setConfirmOpen(false); };"),
('모든 기기 시트를 먼저 닫음',B,"const confirm = () => logoutAll.mutate(undefined, { onSuccess: () => setOpen(false) });","const confirm = () => { logoutAll.mutate(undefined); setOpen(false); };"),
('계정 삭제 시트를 먼저 닫음',B,"onSubmit: ({ value }) => deleteAccount.mutateAsync(value, { onSuccess: resetAndClose }).catch(() => undefined),","onSubmit: ({ value }) => { const sent = deleteAccount.mutateAsync(value).catch(() => undefined); setStep('closed'); return sent; },"),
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
