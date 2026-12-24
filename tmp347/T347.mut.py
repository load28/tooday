P='apps/bff/src/platform/'
TEST='cd apps/bff && NO_COLOR=1 bun test src/platform/connection-limiter.test.ts src/platform/shutdown.test.ts src/platform/runtime-config.test.ts src/platform/env.test.ts src/sse-shutdown.test.ts --timeout 8000'
L,S,R=P+'connection-limiter.ts',P+'shutdown.ts',P+'runtime-config.ts'
STEPS='Math.max(1, Math.floor(spreadMs / CLOSE_STEP_MS))'
BREAK='      if (this.leases.size === 0) break;\n'
WAIT='      await sleep(CLOSE_STEP_MS);\n'
OPEN='      const open = [...this.leases.values()].flatMap((leases) => [...leases]);\n'
LOOP='    for (let stepsLeft = '+STEPS+'; stepsLeft > 0; stepsLeft -= 1) {\n'
CLOSING='    const sseClosing = deps.sseConnections.closeAll({ spreadMs: deps.sseCloseSpreadMs, sleep: deps.sleep });\n'
STOP='    const stopped = deps.server.stop(false);\n'
FORCE='    if (timedOut) await deps.server.stop(true);\n'
AWAIT='    const sseClosed = await sseClosing;\n'
MUTANTS=[
('한꺼번에 닫음',L,STEPS,'1'),
('첫 걸음에 절반 넘게 닫음',L,'open.length / stepsLeft)','open.length / Math.min(stepsLeft, 2))'),
('내림으로 셈',L,'Math.ceil(open.length','Math.floor(open.length'),
('반올림으로 셈',L,'Math.ceil(open.length','Math.round(open.length'),
('걸음이 두 배',L,STEPS,'Math.max(1, Math.floor((2 * spreadMs) / CLOSE_STEP_MS))'),
('걸음 수를 올림',L,'Math.floor(spreadMs','Math.ceil(spreadMs'),
('0이면 닫지 않음',L,STEPS,'Math.floor(spreadMs / CLOSE_STEP_MS)'),
('걸음마다 기다리지 않음',L,WAIT,'      void sleep(CLOSE_STEP_MS);\n'),
('다른 시간을 기다림',L,'await sleep(CLOSE_STEP_MS)','await sleep(spreadMs)'),
('닫기 전에 기다림',L,OPEN,WAIT+OPEN),
('다 닫고도 기다림',L,BREAK,''),
('마지막 걸음에서만 멈춤',L,'if (this.leases.size === 0) break;','if (stepsLeft === 1) break;'),
('마지막 걸음을 빼먹음',L,'stepsLeft > 0;','stepsLeft > 1;'),
('새로 열린 것을 안 닫음',L,LOOP+OPEN,'    const first = [...this.leases.values()].flatMap((leases) => [...leases]);\n'+LOOP+'      const open = first.filter((state) => [...this.leases.values()].some((leases) => leases.has(state)));\n'),
('스스로 끝난 것도 셈',L,LOOP+OPEN,'    const first = [...this.leases.values()].flatMap((leases) => [...leases]);\n'+LOOP+'      const open = first.splice(0);\n      first.push(...open.slice(Math.ceil(open.length / stepsLeft)));\n'),
('사용자마다 하나만 봄',L,'flatMap((leases) => [...leases])','flatMap((leases) => [...leases].slice(0, 1))'),
('abort를 안 부름',L,'    state.abort?.();\n',''),
('release를 안 부름',L,'    state.release();\n',''),
('닫은 수를 안 더함',L,'closed += closeEach','closed = closeEach'),
('종료: 나누는 시간을 안 넘김',S,'spreadMs: deps.sseCloseSpreadMs','spreadMs: 0'),
('종료: drain을 넘김',S,'spreadMs: deps.sseCloseSpreadMs','spreadMs: deps.drainDelayMs'),
('종료: 상한을 넘김',S,'spreadMs: deps.sseCloseSpreadMs','spreadMs: deps.timeoutMs'),
('종료: 경주에서 SSE를 뺌',S,'Promise.all([stopped, sseClosing])','Promise.all([stopped])'),
('종료: SSE를 안 기다림',S,'Promise.all([stopped, sseClosing])','Promise.all([stopped])',AWAIT,'    const sseClosed = 0;\n'),
('종료: 끊은 뒤 SSE를 안 기다림',S,AWAIT,'    const sseClosed = timedOut ? 0 : await sseClosing;\n'),
('종료: 요청을 안 기다림',S,'Promise.all([stopped, sseClosing])','Promise.all([sseClosing])'),
('종료: SSE를 다 닫은 뒤에 상한을 셈',S,CLOSING,CLOSING+'    await sseClosing;\n'),
('종료: 다 닫은 뒤에 새 연결을 막음',S,STOP+CLOSING,CLOSING+'    const stopped = sseClosing.then(() => deps.server.stop(false));\n'),
('종료: 브로커를 먼저 닫음',S,STOP,'    await Promise.allSettled(deps.closeConnections.map((close) => close()));\n'+STOP),
('종료: 새 연결을 막을 때 끊음',S,'deps.server.stop(false)','deps.server.stop(true)'),
('종료: 상한에 끊지 않음',S,FORCE,''),
('종료: SSE를 기다린 뒤 끊음',S,FORCE+AWAIT,AWAIT+FORCE),
('종료: 두 번째 신호도 받음',S,'    if (shuttingDown) return;\n',''),
('설정: 기본 0',R,'Math.min(15_000, shutdownTimeoutMs)','0'),
('설정: 개발도 15초',R,'isProduction ? Math.min(15_000, shutdownTimeoutMs) : 0','Math.min(15_000, shutdownTimeoutMs)'),
('설정: 기본값이 상한보다 길 수 있음',R,'Math.min(15_000, shutdownTimeoutMs)','15_000'),
('설정: 상한 없음',R,"max: { value: shutdownTimeoutMs, reason: 'BFF_SHUTDOWN_TIMEOUT_MS' }",'max: SAFE_INTEGER'),
('설정: 상한이 늘 20초',R,'max: { value: shutdownTimeoutMs,','max: { value: 20_000,'),
('설정: 상한 하나 적음',R,'max: { value: shutdownTimeoutMs,','max: { value: shutdownTimeoutMs - 1,'),
('설정: 이름',R,"'BFF_SHUTDOWN_SSE_SPREAD_MS'","'BFF_SHUTDOWN_SSE_MS'"),
]
