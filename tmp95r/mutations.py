from harness import *
J=B+'platform/periodic-job.ts'; R=B+'modules/auth/refresh-token-sweeper.ts'; M=B+'modules/task/tombstone-sweeper.ts'; A=B+'platform/db/audit-retention.ts'; I=B+'index.ts'
T=bff(['src/index.test.ts','-t','T282'])
ALL=bff(['src/index.test.ts','src/modules/auth/refresh-token-sweeper.test.ts','src/modules/task/tombstone-sweeper.test.ts','src/platform/db/audit-retention.test.ts','src/platform/periodic-job.test.ts'])
imp=(I,"import { startAuditRetention }","import { runWithoutLock } from '#bff/platform/testing';\nimport { startAuditRetention }")
tok='startRefreshTokenSweep({ store: refreshTokens, logger, runJob })'; tomb='startTombstoneSweep({ pruner: new SqlTombstonePruner(db), logger, runJob })'; aud='startAuditRetention({ db, logger, runJob })'
def early(p): return [(p,'    runJob,\n    work: async () => {','    runJob: async (name, work) => {\n      await runJob(name, async () => {});\n      await work();\n    },\n    work: async () => {')]
def swap(p,a,q,b): return [(p,f"name: '{a}'",f"name: '{b}'"),(q,f"name: '{b}'",f"name: '{a}'")]
r,m,a='refresh-token-sweep','tombstone-sweep','audit-retention'
import os
if os.environ.get('ONLY')=='swap':
    run([('토큰과 삭제 표식 이름 맞바꿈',swap(R,r,M,m),ALL),('토큰과 감사 기록 이름 맞바꿈',swap(R,r,A,a),ALL),('삭제 표식과 감사 기록 이름 맞바꿈',swap(M,m,A,a),ALL)])
    sys.exit()
run([
 *[(f'index: {n}에 테스트용 runWithoutLock',[imp,(I,s,s.replace('runJob }','runJob: runWithoutLock }'))],T) for n,s in (('토큰',tok),('삭제 표식',tomb),('감사 기록',aud))],
 *[(f'{n}: 잠금을 풀고 나서 일함',early(p),T) for n,p in (('토큰',R),('삭제 표식',M),('감사 기록',A))],
 ('켤 때 바로 돌지 않음',[(J,'  void runNow();\n','')],T),
 ('감사 기록만 켜지 않음',[(I,aud+'.stop','() => {}'),(I,"import { startAuditRetention } from '#bff/platform/db/audit-retention';\n",'')],T),
 ('삭제 표식만 켜지 않음',[(I,tomb+'.stop','() => {}')],T),
 ('트랜잭션 단위 잠금(바로 풀림)',[(B+'platform/db/job-lock.ts','pg_try_advisory_lock','pg_try_advisory_xact_lock')],T),
 ('한 정리만 빈 이름',[(M,"name: 'tombstone-sweep'","name: ''")],T),
 ('주기 타이머를 멈추지 않음',[(J,'stop: () => clearInterval(timer)','stop: () => {}')],ALL),
])
