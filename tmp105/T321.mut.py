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
('라우터가 옮기지 않음',R,"signedOut: goToLogin","signedOut: () => {}"),
('설정에 있을 때만 옮김',R,"signedOut: goToLogin","signedOut: () => { if (router.state.location.pathname === '/settings') goToLogin(); }"),
('두 번 알림',A,"    transport.signedOut();","    transport.signedOut(); transport.signedOut();"),
('세션이 끊긴 길에서 옮기지 않음',R,"void endSession().then(goToLogin);","void endSession();"),
('성공해도 시트를 닫지 않음',S,"{ onSuccess: () => setConfirmOpen(false) }","{ onSuccess: () => {} }"),
]
TEST='cd apps/web && bunx --no-install vitest run src/app/session-lost.test.ts src/entities/auth src/features/auth'
