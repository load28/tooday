from harness import *
J=B+'platform/periodic-job.ts'; R=B+'modules/auth/refresh-token-sweeper.ts'; M=B+'modules/task/tombstone-sweeper.ts'; A=B+'platform/db/audit-retention.ts'; I=B+'index.ts'
now='(_name, job) => job()'
def optional(p): return [(p,'runJob: JobRunner;','runJob?: JobRunner;'),(p,'  runJob,\n' if p!=J else 'failureEvent, runJob }',f'  runJob = {now},\n' if p!=J else f'failureEvent, runJob = {now} }}')]
tok='startRefreshTokenSweep({ store: refreshTokens, logger, runJob })'; tomb='startTombstoneSweep({ pruner: new SqlTombstonePruner(db), logger, runJob })'; aud='startAuditRetention({ db, logger, runJob })'
T=bff(['src/index.test.ts'])
free='runJob: (_name, work) => work() }'
NAMES=bff(['src/modules/auth/refresh-token-sweeper.test.ts','src/modules/task/tombstone-sweeper.test.ts','src/platform/db/audit-retention.test.ts'])
NAME={R:"name: 'refresh-token-sweep'",M:"name: 'tombstone-sweep'",A:"name: 'audit-retention'"}
def swap(a,b): return [(a,NAME[a],NAME[b]),(b,NAME[b],NAME[a])]
run([
 ('토큰과 삭제 표식의 이름을 맞바꿈',swap(R,M),NAMES),
 ('토큰과 감사 기록의 이름을 맞바꿈',swap(R,A),NAMES),
 ('삭제 표식과 감사 기록의 이름을 맞바꿈',swap(M,A),NAMES),
 ('공용 함수만 다시 선택 인자',optional(J),TYPE),
 ('토큰만 다시 선택 인자',optional(R),TYPE),
 ('삭제 표식만 다시 선택 인자',optional(M),TYPE),
 ('감사 기록만 다시 선택 인자',optional(A),TYPE),
 ('index: 토큰에서 빠뜨림',[(I,tok,tok.replace(', runJob',''))],TYPE),
 ('index: 삭제 표식에서 빠뜨림',[(I,tomb,tomb.replace(', runJob',''))],TYPE),
 ('index: 감사 기록에서 빠뜨림',[(I,aud,aud.replace(', runJob',''))],TYPE),
 ('index: 토큰에 잠금 없는 실행기',[(I,tok,tok.replace('runJob }',free))],T),
 ('index: 삭제 표식에 잠금 없는 실행기',[(I,tomb,tomb.replace('runJob }',free))],T),
 ('index: 감사 기록에 잠금 없는 실행기',[(I,aud,aud.replace('runJob }',free))],T),
 ('셋 다 잠금 없는 실행기',[(I,'const runJob = lockedJobRunner(db);','lockedJobRunner(db);\nconst runJob = (_name: string, work: () => Promise<void>) => work();')],T),
 ('두 작업이 같은 이름을 씀',[(M,"name: 'tombstone-sweep'","name: 'refresh-token-sweep'")],T),
 ('작업마다 이름이 달라짐',[(J,'await runJob(name, work);',"await runJob(`${name}-x`, work);")],T),
 ('잠금을 얻어도 돌지 않음',[(B+'platform/db/job-lock.ts','await withJobLock(db, name, work);','await withJobLock(db, name, async () => {});')],T),
 ('토큰 이름만 바뀜',[(R,"name: 'refresh-token-sweep'","name: 'refresh-token-sweeps'")],T),
 ('삭제 표식 이름만 바뀜',[(M,"name: 'tombstone-sweep'","name: 'tombstone-sweeps'")],T),
 ('감사 기록 이름만 바뀜',[(A,"name: 'audit-retention'","name: 'audit-retentions'")],T),
 ('공용 함수가 실행기를 거치지 않음',[(J,'await runJob(name, work);','await work();')],T),
 ('토큰이 받은 실행기를 버림',[(R,'    runJob,\n    work','    runJob: (_name, work) => work(),\n    work')],T),
 ('삭제 표식이 받은 실행기를 버림',[(M,'    runJob,\n    work','    runJob: (_name, work) => work(),\n    work')],T),
 ('감사 기록이 받은 실행기를 버림',[(A,'    runJob,\n    work','    runJob: (_name, work) => work(),\n    work')],T),
 ('일하기 전에 잠금을 품',[(B+'platform/db/job-lock.ts','      return { ran: true, value: await work() } as const;','      await releaseJobLock(conn, name);\n      return { ran: true, value: await work() } as const;')],T),
 ('토큰 정리를 켜지 않음',[(I,'needsExpirySweep ?','!needsExpirySweep ?')],T),
 ('토큰 주기',[(R,'60 * 60 * 1000','61 * 60 * 1000')],bff(['src/modules/auth/refresh-token-sweeper.test.ts'])),
 ('삭제 표식 주기',[(M,'6 * 60 * 60 * 1000','7 * 60 * 60 * 1000')],bff(['src/modules/task/tombstone-sweeper.test.ts'])),
 ('감사 기록 주기',[(A,'24 * 60 * 60 * 1000','25 * 60 * 60 * 1000')],bff(['src/platform/db/audit-retention.test.ts'])),
 ('토큰 실패 줄',[(R,"'refresh_token_sweep_failed'","'x_failed'")],bff(['src/modules/auth/refresh-token-sweeper.test.ts'])),
 ('삭제 표식 실패 줄',[(M,"'tombstone_prune_failed'","'x_failed'")],bff(['src/modules/task/tombstone-sweeper.test.ts'])),
 ('감사 기록 실패 줄',[(A,"'audit_events_prune_failed'","'x_failed'")],bff(['src/platform/db/audit-retention.test.ts'])),
 ('실패를 남기지 않음',[(J,'logger.error(failureEvent, { message: errorMessage(error) });','void error;')],bff(['src/platform/periodic-job.test.ts'])),
 ('실패를 던짐',[(J,'logger.error(failureEvent, { message: errorMessage(error) });','logger.error(failureEvent, { message: errorMessage(error) });\n      throw error;')],bff(['src/platform/periodic-job.test.ts'])),
 ('겹쳐 돎',[(J,'running ??= attempt()','running = attempt()')],bff(['src/platform/periodic-job.test.ts'])),
])
