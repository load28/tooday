from harness import *
T=bff(['src/user-read-turns.test.ts','src/platform/user-turns.test.ts','src/platform/db/user-write-turns.test.ts','src/platform/config.test.ts'])
I=B+'trpc/init.ts'; A=B+'app.ts'; U=B+'platform/user-turns.ts'
G="return type === 'query' ? readTurns.run(userId, proceed) : proceed();"
run([
 ('차례 없음',[(I,G,"return proceed();")],T),
 ('쓰기도 조회 차례를 기다림',[(I,G,"return readTurns.run(userId, proceed);")],T),
 ('쓰기만 기다림',[(I,G,"return type !== 'query' ? readTurns.run(userId, proceed) : proceed();")],T),
 ('모든 사용자가 한 줄',[(I,'readTurns.run(userId, proceed)',"readTurns.run('all', proceed)")],T),
 ('프로시저마다 다른 줄',[(I,'({ ctx, type, next })','({ ctx, type, path, next })'),(I,'readTurns.run(userId, proceed)','readTurns.run(userId + path, proceed)')],T),
 ('설정을 안 봄',[(A,'concurrency: deps.config.readsPerUser','concurrency: 2')],T),
 ('기다림 상한이 연결 상한',[(A,'maxWaitMs: deps.config.pgTimeouts.statementTimeoutMs','maxWaitMs: deps.config.pgTimeouts.connectTimeoutMs')],T),
 ('기본값 3',[(B+'platform/config/limits.ts','DEFAULT_READS_PER_USER = 2','DEFAULT_READS_PER_USER = 3')],T),
 ('쓰기 줄도 둘씩',[(B+'platform/db/postgres.ts','concurrency: 1, maxWaitMs','concurrency: 2, maxWaitMs')],T),
 ('동시 수 무시',[(U,'new BoundedSemaphore({ concurrency, queueLimit','new BoundedSemaphore({ concurrency: 1, queueLimit')],T),
 ('env 이름을 안 읽음',[(B+'platform/config/limits.ts',"readInteger(env, 'BFF_READS_PER_USER', { fallback: DEFAULT_READS_PER_USER, min: 1 })",'DEFAULT_READS_PER_USER')],T),
])
