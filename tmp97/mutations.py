from harness import *
T=bff(['src/user-read-turns.test.ts','src/platform/user-turns.test.ts','src/platform/db/user-write-turns.test.ts','src/platform/config.test.ts'])
I=B+'trpc/init.ts'; A=B+'app.ts'; U=B+'platform/user-turns.ts'; R=B+'modules/task/router.ts'; L=B+'platform/config/limits.ts'
G="return type === 'query' ? readTurns.run(userId, proceed) : proceed();"
IMP=(R,'import { protectedProcedure, router }','import { protectedProcedure, sessionProcedure, router }')
half=lambda name:('비켜 감: '+name,[IMP,(R,name+': protectedProcedure',name+': sessionProcedure')],T)
run([
 ('차례 없음',[(I,G,"return proceed();")],T),
 ('쓰기도 조회 차례를 기다림',[(I,G,"return readTurns.run(userId, proceed);")],T),
 ('쓰기만 기다림',[(I,G,"return type !== 'query' ? readTurns.run(userId, proceed) : proceed();")],T),
 ('모든 사용자가 한 줄',[(I,'readTurns.run(userId, proceed)',"readTurns.run('all', proceed)")],T),
 ('프로시저마다 다른 줄',[(I,'({ ctx, type, next })','({ ctx, type, path, next })'),(I,'readTurns.run(userId, proceed)','readTurns.run(userId + path, proceed)')],T),
 *[half(n) for n in ['snapshot','range','byId','changes','projects','insights','project']],
 ('세션 확인도 기다림',[(I,"""    throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);
  }
  return next();""","""    throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);
  }
  return ctx.userId ? ctx.readTurns.run(ctx.userId, () => next()) : next();""")],T),
 ('읽고 나서 줄을 섬',[(I,G,"return type === 'query' ? proceed().then((done) => readTurns.run(userId, async () => done)) : proceed();")],T),
 ('설정을 안 봄',[(A,'concurrency: deps.config.readsPerUser','concurrency: 2')],T),
 ('기다림 상한이 연결 상한',[(A,'maxWaitMs: deps.config.pgTimeouts.statementTimeoutMs','maxWaitMs: deps.config.pgTimeouts.connectTimeoutMs')],T),
 ('기본값 3',[(L,'DEFAULT_READS_PER_USER = 2','DEFAULT_READS_PER_USER = 3')],T),
 ('env 이름을 안 읽음',[(L,"readInteger(env, 'BFF_READS_PER_USER', { fallback: DEFAULT_READS_PER_USER, min: 1 })",'DEFAULT_READS_PER_USER')],T),
 ('0을 받아들임',[(L,"fallback: DEFAULT_READS_PER_USER, min: 1","fallback: DEFAULT_READS_PER_USER, min: 0")],T),
 ('쓰기 줄도 둘씩',[(B+'platform/db/postgres.ts','concurrency: 1, maxWaitMs','concurrency: 2, maxWaitMs')],T),
 ('동시 수 무시',[(U,'new BoundedSemaphore({ concurrency, queueLimit','new BoundedSemaphore({ concurrency: 1, queueLimit')],T),
 ('거절을 그대로 던짐',[(U,'if (error instanceof SemaphoreRejectedError)','if (false)')],T),
 ('줄을 안 버림',[(U,'if (turns.get(userId) === turn && turn.activeCount === 0) turns.delete(userId);','')],T),
 ('도는 것이 있어도 줄을 버림',[(U,' && turn.activeCount === 0','')],T),
 ('자기 줄인지 안 봄',[(U,'turns.get(userId) === turn && ','')],T),
])
