R='apps/bff/src/modules/auth/router.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/session-store-outage.test.ts src/modules/auth/renew-session.test.ts src/app.test.ts'
W='''await retryIdempotent(
            () => renewSession({ users, refreshTokens, presented, refreshKey, onReuseDetected }),
            retryWindow,
          )'''
MUTANTS=[
('다시 묻지 않음',R,W,'await renewSession({ users, refreshTokens, presented, refreshKey, onReuseDetected })'),
('키를 보낸 요청만 다시 물음',R,W,'await (input.refreshKey ? '+W.replace('await ','')+' : renewSession({ users, refreshTokens, presented, refreshKey, onReuseDetected }))'),
('시도마다 새 키',R,W,W.replace('refreshKey, onReuse','refreshKey: input.refreshKey ?? crypto.randomUUID(), onReuse')),
('늘 새 키',R,'input.refreshKey ?? crypto.randomUUID()','crypto.randomUUID()'),
('키가 없으면 고정된 키',R,'input.refreshKey ?? crypto.randomUUID()',"input.refreshKey ?? 'none'"),
('재사용을 알리지 않음',R,"ctx.securityEvent('auth_refresh_reuse_detected', { userId });\n      const session","undefined;\n      const session"),
('실패하면 거절로 봄',R,"            retryWindow,\n          )\n        : null;","            retryWindow,\n          ).catch(() => null)\n        : null;"),
]
