import os
from harness import *
JOB=bff(['src/platform/db/job-lock.test.ts']); IDX=bff(['src/index.test.ts','-t','"주기 작업"']); PJ=bff(['src/platform/periodic-job.test.ts'])
ST=bff(['src/modules/auth/refresh-token-store.test.ts'])
L=B+'platform/db/job-lock.ts'; I=B+'index.ts'; P=B+'platform/periodic-job.ts'; S=B+'modules/auth/refresh-token-store.ts'
LOCKED="    if (!(await tryJobLock(conn, name))) return { ran: false } as const;\n"
MUTS=[
 ('일에 풀을 건넨다(withJobLock)',[(L,'await work(conn)','await work(db)')],JOB),
 ('도구를 풀 위에 만든다(러너), 진입점',[(L,'toolOn(conn.withPlugin','toolOn(db.withPlugin')],IDX),
 ('토큰 정리만 풀',[(I,'lockedJobRunner(db, expiredTokensOn)','lockedJobRunner(db, () => expiredTokensOn(db))')],IDX),
 ('삭제 표식만 풀',[(I,'(conn) => new SqlTombstonePruner(conn)','() => new SqlTombstonePruner(db)')],IDX),
 ('감사만 풀',[(I,'lockedJobRunner(db, (conn) => conn)','lockedJobRunner(db, () => db)')],IDX),
 ('잠금 없이 돈다',[(L,LOCKED,'')],JOB),
 ('잠금 없이 돈다, 진입점',[(L,LOCKED,'')],IDX),
 ('잠금을 일 뒤로 옮긴다',[(L,LOCKED,''),(L,'return { ran: true, value: await work(conn) } as const;','const value = await work(conn);\n      if (!(await tryJobLock(conn, name))) return { ran: false } as const;\n      return { ran: true, value } as const;')],JOB),
 ('잠금을 일 뒤로 옮긴다, 진입점',[(L,LOCKED,''),(L,'return { ran: true, value: await work(conn) } as const;','const value = await work(conn);\n      if (!(await tryJobLock(conn, name))) return { ran: false } as const;\n      return { ran: true, value } as const;')],IDX),
 ('일하기 전에 잠금을 푼다',[(L,'return { ran: true, value: await work(conn) } as const;','await releaseJobLock(conn, name);\n      return { ran: true, value: await work(conn) } as const;')],JOB),
 ('일하기 전에 잠금을 푼다, 진입점',[(L,'return { ran: true, value: await work(conn) } as const;','await releaseJobLock(conn, name);\n      return { ran: true, value: await work(conn) } as const;')],IDX),
 ('잠금을 풀지 않는다',[(L,'await releaseJobLock(conn, name);','')],JOB),
 ('성공했을 때만 푼다',[(L,'    try {\n      return { ran: true, value: await work(conn) } as const;\n    } finally {\n      await releaseJobLock(conn, name);\n    }','    const value = await work(conn);\n    await releaseJobLock(conn, name);\n    return { ran: true, value } as const;')],JOB),
 ('멈춰도 다음 문장을 거절하지 않는다',[(L,'      stopping.throwIfAborted();\n','')],JOB),
 ('러너가 멈춤을 버린다',[(L,'conn.withPlugin(refuseQueriesAfter(stopping))','conn')],JOB),
 ('잠금을 푸는 문장까지 거절한다',[(L,'withJobLock(db, name, (conn) => work(toolOn(conn.withPlugin(refuseQueriesAfter(stopping)))))','withJobLock(db.withPlugin(refuseQueriesAfter(stopping)), name, (conn) => work(toolOn(conn)))')],JOB),
 ('stop이 알리지 않는다',[(P,"    stopping.abort(new Error('job stopped before it finished'));\n",'')],PJ),
 ('러너에 다른 신호를 넘긴다',[(P,'work, stopping.signal)','work, new AbortController().signal)')],PJ),
 ('stop이 주기를 멈추지 않는다',[(P,'    clearInterval(timer);\n','')],PJ),
 ('Redis에도 정리를 건다',[(S,'expiredTokensOn: null','expiredTokensOn: () => ({ deleteExpired: async () => 0 })')],ST),
 ('SQL인데 정리를 안 건다',[(S,"backend: 'sql', expiredTokensOn: storeOn","backend: 'sql', expiredTokensOn: null")],ST),
 ('SQL인데 정리를 안 건다, 진입점',[(S,"backend: 'sql', expiredTokensOn: storeOn","backend: 'sql', expiredTokensOn: null")],IDX),
 ('감사 정리에 풀을 넘기면 타입이 막나',[(I,'startAuditRetention({ logger,','startAuditRetention({ db, logger,')],TYPE),
 ('삭제 표식 정리에 저장소를 넘기면 타입이 막나',[(I,'startTombstoneSweep({\n','startTombstoneSweep({\n  pruner: new SqlTombstonePruner(db),\n')],TYPE),
 ('토큰 정리에 저장소를 넘기면 타입이 막나',[(I,'startRefreshTokenSweep({ logger,','startRefreshTokenSweep({ store: refreshTokens, logger,')],TYPE),
]
idx=[x for x in MUTS if x[2]==IDX]
run({'job':[x for x in MUTS if x[2]!=IDX],'idx1':idx[::2],'idx2':idx[1::2]}[os.environ['PART']])
