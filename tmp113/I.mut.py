I='apps/bff/src/index.ts';O='apps/bff/src/revoke-user-sessions.ts';A='apps/bff/src/modules/auth/';S='apps/bff/src/platform/shutdown.ts'
TEST='cd apps/bff && export NO_COLOR=1; E=$(bunx --no-install tsc --noEmit 2>&1 | grep "error TS" | head -2); [ -n "$E" ] && { echo "(fail) tsc $E"; exit 1; }; bun test src/index.test.ts src/platform/shutdown.test.ts src/sse-shutdown.test.ts src/revoke-user-sessions.test.ts src/modules/auth/refresh-token-store.test.ts src/modules/auth/access-token.test.ts src/modules/auth/session-cutoff-cache.test.ts src/platform/jwt-rotation-config.test.ts 2>&1'
MUTANTS=[
('종료에 config를 넘김',I,"createShutdown(runtime,","createShutdown(config,"),
('캐시에 runtime을 넘김',I,"createSessionCutoffCache(config,","createSessionCutoffCache(runtime,"),
('액세스에 runtime을 넘김',I,"createAccessTokenService(config)","createAccessTokenService(runtime)"),
('안: idle과 absolute 바꿈',A+'refresh-token-store.ts',"idleTtlMs: config.refreshIdleTtlMs","idleTtlMs: config.refreshAbsoluteTtlMs"),
('안: absolute에 idle',A+'refresh-token-store.ts',"absoluteTtlMs: config.refreshAbsoluteTtlMs","absoluteTtlMs: config.refreshIdleTtlMs"),
('안: 유예에 idle',A+'refresh-token-store.ts',"reuseGraceMs: config.refreshReuseGraceMs","reuseGraceMs: config.refreshIdleTtlMs"),
('안: 비밀과 이전 비밀 바꿈',A+'access-token.ts',"jwtSecret: secret,\n    jwtSecretPrevious: previousSecret","jwtSecret: previousSecret,\n    jwtSecretPrevious: secret"),
('안: drain에 timeout',S,"deps.sleep(config.shutdownDrainDelayMs)","deps.sleep(config.shutdownTimeoutMs)"),
('안: spread에 drain',S,"spreadMs: config.shutdownSseSpreadMs","spreadMs: config.shutdownDrainDelayMs"),
('안: timeout에 spread',S,"deps.sleep(config.shutdownTimeoutMs)","deps.sleep(config.shutdownSseSpreadMs)"),
('프로젝트 상한에 업무 상한',I,"config.quotas.projectsPerUser","config.quotas.tasksPerUser"),
('SSE 자리를 안 넘김',I,"  sseSlots,\n","  sseSlots: null,\n"),
('유휴 제한을 안 넘김',I,"  idleTimeout: runtime.idleTimeoutSeconds,\n",""),
('예상 Pod 수를 안 넘김',I,"  expectedReplicas: runtime.expectedReplicas,\n",""),
('SIGINT 안 받음',I,"process.on('SIGINT', () => void shutdown('SIGINT'));",""),
]
