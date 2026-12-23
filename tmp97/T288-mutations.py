from harness import *
JOB=bff(['src/platform/db/job-lock.test.ts']); IDX=bff(['src/index.test.ts','-t','주기 작업'])
L=B+'platform/db/job-lock.ts'; I=B+'index.ts'
ALL=bff(['src/platform/db','src/platform/periodic-job.test.ts','src/modules/auth/refresh-token-sweeper.test.ts','src/modules/task/tombstone-sweeper.test.ts'])
run([
 ('일에 풀을 건넨다(withJobLock)',[(L,'await work(conn)','await work(db)')],JOB),
 ('도구를 풀 위에 만든다(러너)',[(L,'work(toolOn(conn))','work(toolOn(db))')],IDX),
 ('토큰 정리만 풀',[(I,'lockedJobRunner(db, expiredTokensOn)','lockedJobRunner(db, () => expiredTokensOn(db))')],IDX),
 ('삭제 표식만 풀',[(I,'(conn) => new SqlTombstonePruner(conn)','() => new SqlTombstonePruner(db)')],IDX),
 ('감사만 풀',[(I,'lockedJobRunner(db, (conn) => conn)','lockedJobRunner(db, () => db)')],IDX),
 ('잠금 없이 돈다',[(L,'if (!(await tryJobLock(conn, name))) return { ran: false } as const;','')],JOB),
 ('잠금을 풀지 않는다',[(L,'await releaseJobLock(conn, name);','')],JOB),
 ('Redis에도 정리를 건다',[(B+'modules/auth/refresh-token-store.ts','expiredTokensOn: null','expiredTokensOn: () => ({ deleteExpired: async () => 0 })')],bff(['src/modules/auth/refresh-token-store.test.ts'])),
 ('SQL인데 정리를 안 건다',[(B+'modules/auth/refresh-token-store.ts',"backend: 'sql', expiredTokensOn: storeOn","backend: 'sql', expiredTokensOn: null")],bff(['src/modules/auth/refresh-token-store.test.ts'])),
 ('정리에 풀 저장소를 넘기면 타입이 막나',[(I,'startAuditRetention({ logger,','startAuditRetention({ db, logger,')],TYPE),
])
