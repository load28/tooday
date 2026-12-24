P='apps/bff/src/platform/'
TEST='cd apps/bff && NO_COLOR=1 bun test src/platform/connection-limiter.test.ts src/platform/shutdown.test.ts src/platform/runtime-config.test.ts src/sse-shutdown.test.ts'
L,S,R=P+'connection-limiter.ts',P+'shutdown.ts',P+'runtime-config.ts'
MUTANTS=[
('한꺼번에 닫음',L,'Math.max(1, Math.floor(spreadMs / CLOSE_STEP_MS))','1'),
('첫 걸음에 절반',L,'(open.length * step) / steps','open.length * Math.max(step / steps, 0.5)'),
('내림으로 셈',L,'Math.ceil((open','Math.floor((open'),
('걸음이 두 배',L,'Math.floor(spreadMs / CLOSE_STEP_MS)','Math.floor((2 * spreadMs) / CLOSE_STEP_MS)'),
('기다리지 않음',L,'if (next < open.length) await sleep(CLOSE_STEP_MS);','if (next < open.length) void sleep(CLOSE_STEP_MS);'),
('다 닫고도 기다림',L,'if (next < open.length) await sleep','await sleep'),
('새로 열린 것을 안 닫음',L,'return closed + closeEach(this.openLeases());','return closed;'),
('끝난 것도 셈',L,'.filter((state) => !state.released)',''),
('마지막 하나를 빠뜨림',L,'for (let step = 1; next < open.length; step += 1)','for (let step = 1; next < open.length - 1; step += 1)'),
('abort를 안 부름',L,'    state.abort?.();\n',''),
('release를 안 부름',L,'    state.release();\n',''),
('종료: 나누는 시간을 안 넘김',S,'spreadMs: deps.sseCloseSpreadMs','spreadMs: 0'),
('종료: drain을 넘김',S,'spreadMs: deps.sseCloseSpreadMs','spreadMs: deps.drainDelayMs'),
('종료: SSE를 안 기다림',S,'Promise.all([stopped, sseClosing])','Promise.all([stopped])'),
('종료: 요청을 안 기다림',S,'Promise.all([stopped, sseClosing])','Promise.all([sseClosing])'),
('종료: 다 닫은 뒤에 새 연결을 막음',S,'''    const stopped = deps.server.stop(false);
    const sseClosing = deps.sseConnections.closeAll({ spreadMs: deps.sseCloseSpreadMs, sleep: deps.sleep });''','''    const sseClosing = deps.sseConnections.closeAll({ spreadMs: deps.sseCloseSpreadMs, sleep: deps.sleep });
    const stopped = sseClosing.then(() => deps.server.stop(false));'''),
('종료: 브로커를 먼저 닫음',S,'    const stopped = deps.server.stop(false);\n','    await Promise.allSettled(deps.closeConnections.map((close) => close()));\n    const stopped = deps.server.stop(false);\n'),
('종료: 새 연결을 막을 때 끊음',S,'deps.server.stop(false)','deps.server.stop(true)'),
('설정: 기본 0',R,'Math.min(15_000, shutdownTimeoutMs)','0'),
('설정: 개발도 15초',R,'isProduction ? Math.min(15_000, shutdownTimeoutMs) : 0','Math.min(15_000, shutdownTimeoutMs)'),
('설정: 기본값이 대기보다 길 수 있음',R,'Math.min(15_000, shutdownTimeoutMs)','15_000'),
('설정: 상한 없음',R,"max: { value: shutdownTimeoutMs, reason: 'BFF_SHUTDOWN_TIMEOUT_MS' }",'max: SAFE_INTEGER'),
('설정: 상한 하나 적음',R,"max: { value: shutdownTimeoutMs,","max: { value: shutdownTimeoutMs - 1,"),
('설정: 이름',R,"'BFF_SHUTDOWN_SSE_SPREAD_MS'","'BFF_SHUTDOWN_SSE_MS'"),
]
