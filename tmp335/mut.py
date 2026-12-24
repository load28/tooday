import subprocess
I='apps/bff/src/index.ts'; P='apps/bff/src/platform/db/postgres.ts'; C='scripts/ci/check-app-connection-limit.ts'; A='apps/bff/src/platform/db/app-login-accounts.ts'
T='bun test scripts/ci/check-app-connection-limit.test.ts; a=$?; cd apps/bff; NO_COLOR=1 bun test src/index.test.ts src/platform/db/postgres.test.ts; b=$?; exit $((a+b))'
M=[
('바꾸지 않음',I,'execute(readinessDb)','execute(readinessDb)'),
('요청 풀로 점검(main)',I,'execute(readinessDb)','execute(db)'),
('점검하지 않음',I,'      await sql`select 1`.execute(readinessDb);\n',''),
('필수가 아님',I,'    required: true,','    required: false,'),
('점검의 상한을 30초로',I,'answerWithinMs: DEFAULT_READINESS_TIMEOUT_MS','answerWithinMs: 30_000'),
('응답 상한만 30초로',P,'    responseTimeoutMs: answerWithinMs,','    responseTimeoutMs: 30_000,'),
('응답 상한만 없이',P,'    responseTimeoutMs: answerWithinMs,','    responseTimeoutMs: null,'),
('연결 상한만 30초로',P,'connectTimeoutMs: answerWithinMs','connectTimeoutMs: 30_000'),
('문장 상한만 10초로',P,'statementTimeoutMs: answerWithinMs','statementTimeoutMs: 10_000'),
('검사가 점검의 연결을 세지 않음',C,'(poolSize + READINESS_CONNECTIONS)','poolSize'),
('검사가 Pod마다가 아니라 한 번만 셈',C,'(maxReplicas + maxSurge) * (poolSize + READINESS_CONNECTIONS)','(maxReplicas + maxSurge) * poolSize + READINESS_CONNECTIONS'),
('끝날 때 점검 연결을 닫지 않음',I,', () => readinessDb.destroy()',''),
('끝날 때 요청 풀을 닫지 않음',I,' () => db.destroy(),',''),
('연결만 둘',P,'poolSize: READINESS_CONNECTIONS','poolSize: 2'),
('연결과 세는 수를 함께 둘로',A,'READINESS_CONNECTIONS = 1','READINESS_CONNECTIONS = 2'),
]
for name,f,old,new in M:
    s=open(f).read()
    if s.count(old)!=1: print('## [mut] 못 찾음',name,s.count(old)); continue
    open(f,'w').write(s.replace(old,new))
    r=subprocess.run(['timeout','-k','5','200','bash','-c',T],capture_output=True,text=True)
    open(f,'w').write(s)
    bad=sorted({l.strip()[:130] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l})
    print(f"## [mut] {'잡음' if r.returncode else '통과'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
