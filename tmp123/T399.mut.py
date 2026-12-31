C='apps/bff/src/platform/connection-limiter.ts';S='apps/bff/src/sync-events.ts';T='apps/bff/src/platform/sse-seat.ts';L='apps/bff/src/platform/config/limits.ts';I='apps/bff/src/index.ts'
TEST='''cd apps/bff; tsc --noEmit -p . >/tmp/ts 2>&1 || { echo "(fail) TYPE tsc"; exit 1; }; bun test src/auth-abuse.test.ts src/multi-instance.test.ts src/sse-shutdown.test.ts src/index.test.ts src/platform/connection-limiter.test.ts src/platform/sse-seat.test.ts src/platform/config.test.ts src/platform/env.test.ts 2>&1'''
MUTANTS=[
('Pod 상한을 안 봄',C,'this.isFull || ',''),
('하나 더 받음',C,'this.openCount >= this.limits.sseMaxConnections','this.openCount > this.limits.sseMaxConnections'),
('자리를 놓아도 안 뺌',C,'      this.openCount -= 1;\n',''),
('안 셈',C,'    this.openCount += 1;\n',''),
('두 번 놓으면 두 번 뺌',C,'      if (released) return;\n',''),
('사용자 상한을 안 봄',C,'this.isFull || this.count(key) >= this.limits.sseMaxConnectionsPerUser','this.isFull'),
('가득 차면 사용자 상한의 답(429)',T,"connections.isFull ? { podIsFull: true } : { fullScope: 'instance' }","{ fullScope: 'instance' }"),
('사용자 상한도 가득 참의 답',T,"connections.isFull ? { podIsFull: true } : { fullScope: 'instance' }","{ podIsFull: true }"),
('변경 신호를 안 보냄',S,'event: SYNC_CHANGE_EVENT, data: \'\', retry }',"event: 'full', data: '', retry }"),
('모두 같은 때에 다시 옴',S,'Math.floor(Math.random() * SSE_POLL_SPREAD_MS)','Math.floor(0 * SSE_POLL_SPREAD_MS)'),
('5초마다 다시 옴',S,'const SSE_POLL_MIN_MS = 30_000','const SSE_POLL_MIN_MS = 5_000'),
('60초까지 벌림(62.5초에 걸림)',S,'const SSE_POLL_SPREAD_MS = 25_000','const SSE_POLL_SPREAD_MS = 60_000'),
('로그를 안 남김',S,"      warnThrottled('sse_capacity_reached', { maxConnections: config.sseMaxConnections });\n",'      void warnThrottled;\n'),
('설정을 안 읽음',L,"readInteger(env, 'BFF_SSE_MAX_CONNECTIONS', {","readInteger({}, 'BFF_SSE_MAX_CONNECTIONS', {"),
('기본값을 오만으로',L,'DEFAULT_SSE_MAX_CONNECTIONS = 10_000','DEFAULT_SSE_MAX_CONNECTIONS = 50_000'),
('index가 상한을 안 넘김',I,'new ConnectionLimiter(config)','new ConnectionLimiter({ ...config, sseMaxConnections: 1_000_000 })'),
]

ONLY=['기본값을 오만으로','모두 같은 때에 다시 옴','로그를 안 남김']
MUTANTS=[m for m in MUTANTS if m[0] in ONLY]
