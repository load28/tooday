from harness import *
F=B+'platform/db/user-write-turns.ts'; S=B+'platform/db/sync.ts'
T=bff(['src/platform/db/user-write-turns.test.ts','src/modules/task/adapters/adapters.test.ts'])
run([
 ('줄을 거치지 않음(옛 코드)',[(S,'return userWriteTurns(db)(userId, () =>\n','return ((_u: string, w: () => Promise<T>) => w())(userId, () =>\n')],T),
 ('한 사용자가 둘까지',[(F,'concurrency: 1','concurrency: 2')],T),
 ('모든 사용자가 한 줄',[(F,'turns.get(userId)',"turns.get('')"),(F,'turns.set(userId, turn)',"turns.set('', turn)")],T),
 ('저장소마다 다른 줄(부를 때마다 새 줄)',[(F,'  turnsByPool.set(db, turns);\n','')],T),
 ('거절을 도메인 오류로 안 바꿈',[(F,'      if (error instanceof SemaphoreRejectedError) throw new DomainError(DOMAIN_ERROR_CODES.SERVER_BUSY);\n','')],T),
 ('모든 실패를 SERVER_BUSY로',[(F,'if (error instanceof SemaphoreRejectedError) throw','if (error) throw')],T),
 ('도는 중에 줄을 버림',[(F,'if (turn.activeCount === 0) turns.delete','turns.delete')],T),
 ('기다림 상한이 없음',[(F,"queueLimit: Number.POSITIVE_INFINITY, maxWaitMs }","queueLimit: Number.POSITIVE_INFINITY, maxWaitMs: 60_000 }")],T),
 ('기다리는 수를 0으로',[(F,'queueLimit: Number.POSITIVE_INFINITY','queueLimit: 0')],T),
 ('DB 잠금을 뺌',[(S,"      await sql`select pg_advisory_xact_lock(hashtext(${userId}))`.execute(trx);\n",'')],bff(['src'])),
])
