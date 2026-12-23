from harness import *
J=B+'platform/periodic-job.ts'; R=B+'modules/auth/refresh-token-sweeper.ts'; M=B+'modules/task/tombstone-sweeper.ts'; A=B+'platform/db/audit-retention.ts'; I=B+'index.ts'
now='(_name, job) => job()'
def optional(p): return [(p,'runJob: JobRunner;','runJob?: JobRunner;'),(p,'  runJob,\n' if p!=J else 'failureEvent, runJob }',f'  runJob = {now},\n' if p!=J else f'failureEvent, runJob = {now} }}')]
tok='startRefreshTokenSweep({ store: refreshTokens, logger, runJob })'; tomb='startTombstoneSweep({ pruner: new SqlTombstonePruner(db), logger, runJob })'; aud='startAuditRetention({ db, logger, runJob })'
T=bff(['src/index.test.ts'])
free='runJob: (_name, work) => work() }'
run([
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
])
