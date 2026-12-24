M='apps/bff/src/modules/auth/middleware.ts'; S='apps/bff/src/sync-events.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/session-store-outage.test.ts src/account-mismatch.test.ts src/app.test.ts src/auth-abuse.test.ts'
MUTANTS=[
('상한도 흩음',S,"return reconnectAfter(c, SSE_LIMIT_RETRY_MS);","return reconnectOnceVerifiable(c);"),
]
