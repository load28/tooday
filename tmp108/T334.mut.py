M='apps/bff/src/modules/auth/middleware.ts'; S='apps/bff/src/sync-events.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/session-store-outage.test.ts src/account-mismatch.test.ts src/app.test.ts'
MUTANTS=[
('503으로 답함(main)',M,"if (session.status === 'unverifiable') return whenUnverifiable(c);","if (session.status === 'unverifiable') return errorResponse({ c, status: 503, code: DOMAIN_ERROR_CODES.SERVER_BUSY, message: '' });"),
('거절도 다시 붙으라고 함',M,"if (session.status === 'unverifiable')","if (session.status !== 'live')"),
('확인하지 못해도 401',M,"    if (session.status === 'unverifiable') return whenUnverifiable(c);\n    if (session.status === 'rejected') {","    if (session.status !== 'live') {"),
('흩지 않음',S," + Math.floor(Math.random() * SSE_UNVERIFIED_RETRY_SPREAD_MS)",""),
('아래쪽이 없음',S,"SSE_UNVERIFIED_RETRY_MIN_MS + Math","Math"),
('상한과 같은 30초',S,"return reconnectAfter(c, SSE_UNVERIFIED_RETRY_MIN_MS + Math.floor(Math.random() * SSE_UNVERIFIED_RETRY_SPREAD_MS));","return reconnectAfter(c, SSE_LIMIT_RETRY_MS);"),
('상한도 흩음',S,"return reconnectAfter(c, SSE_LIMIT_RETRY_MS);","return reconnectOnceVerifiable(c);"),
('기다리라는 말 없이 닫음',S,"    await stream.write(`retry: ${waitMs}\\n\\n`);\n",""),
]
