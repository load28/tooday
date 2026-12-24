R='apps/bff/src/modules/auth/router.ts';C='apps/bff/src/trpc/cache.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/change-password.test.ts src/auth-session.test.ts src/account-protection.test.ts src/session-end-order.test.ts src/session-end-outage.test.ts src/app.security.test.ts src/app.test.ts src/trpc 2>&1'
REV="        await revokeSessions(ctx);\n        ctx.securityEvent('auth_password_changed'"
MUTANTS=[(f'비번 변경: 폐기를 뺌 {i}',R,REV,REV.split('\n')[1]) for i in range(6)]+[
('비번 변경: SSE만 닫음 1',R,REV,"        ctx.sseConnections.closeAllForUser(ctx.userId);\n        ctx.securityEvent('auth_password_changed'"),
('비번 변경: SSE만 닫음 2',R,REV,"        ctx.sseConnections.closeAllForUser(ctx.userId);\n        ctx.securityEvent('auth_password_changed'"),
('오류도 캐시',C,"    errors.length === 0 &&\n",""),
]