A='apps/bff/src/modules/auth/router.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/change-password.test.ts'
OLD="""        ctx.sseConnections.closeAllForUser(ctx.userId);
        ctx.securityEvent('auth_password_changed', { userId: ctx.userId });
        const session = await issueVerifiedSession({ users, refreshTokens, verified: replaced.verified });
"""
NEW="""        ctx.securityEvent('auth_password_changed', { userId: ctx.userId });
        const session = await issueVerifiedSession({ users, refreshTokens, verified: replaced.verified });
        ctx.sseConnections.closeAllForUser(ctx.userId);
"""
MUTANTS=[('새 세션 뒤에 SSE를 닫음',A,OLD,NEW),('제품 그대로',A,OLD,OLD)]
