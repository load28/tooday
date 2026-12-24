I='apps/bff/src/index.ts';O='apps/bff/src/revoke-user-sessions.ts'
TEST='cd apps/bff && export NO_COLOR=1; E=$(bunx --no-install tsc --noEmit 2>&1 | grep "error TS" | head -2); [ -n "$E" ] && { echo "(fail) tsc $E"; exit 1; }; bun test src/index.test.ts src/platform/shutdown.test.ts src/sse-shutdown.test.ts src/revoke-user-sessions.test.ts src/modules/auth/refresh-token-store.test.ts src/modules/auth/access-token.test.ts src/modules/auth/session-cutoff-cache.test.ts src/platform/jwt-rotation-config.test.ts 2>&1'
MUTANTS=[
('drain과 timeout을 바꿔 넘김',I,"drainDelayMs: runtime.shutdownDrainDelayMs","drainDelayMs: runtime.shutdownTimeoutMs"),
('spread에 drain',I,"sseCloseSpreadMs: runtime.shutdownSseSpreadMs","sseCloseSpreadMs: runtime.shutdownDrainDelayMs"),
('timeout에 spread',I,"timeoutMs: runtime.shutdownTimeoutMs","timeoutMs: runtime.shutdownSseSpreadMs"),
('캐시 만료에 액세스 만료(서버)',I,"ttlMs: config.sessionCutoffCacheTtlMs","ttlMs: config.accessTtlMs"),
('캐시 만료에 액세스 만료(도구)',O,"ttlMs: config.sessionCutoffCacheTtlMs","ttlMs: config.accessTtlMs"),
('액세스 만료에 캐시 만료',I,"ttlMs: config.accessTtlMs","ttlMs: config.sessionCutoffCacheTtlMs"),
('이전 비밀을 안 넘김',I,"  previousSecret: config.jwtSecretPrevious,\n",""),
('idle과 absolute 바꿈',I,"idleTtlMs: config.refreshIdleTtlMs","idleTtlMs: config.refreshAbsoluteTtlMs"),
('프로젝트 상한에 업무 상한',I,"config.quotas.projectsPerUser","config.quotas.tasksPerUser"),
('SSE 자리를 안 넘김',I,"  sseSlots,\n","  sseSlots: null,\n"),
('유휴 제한을 안 넘김',I,"  idleTimeout: runtime.idleTimeoutSeconds,\n",""),
('예상 Pod 수를 안 넘김',I,"  expectedReplicas: runtime.expectedReplicas,\n",""),
('SIGINT 안 받음',I,"process.on('SIGINT', () => void shutdown('SIGINT'));",""),
('해시 상한 바꿈',I,"concurrency: config.passwordHash.concurrency","concurrency: config.passwordHash.queueLimit"),
('이벤트 결합: 폐기 알림에 다른 broker 없음',I,"  revocations: sync,\n",""),
]