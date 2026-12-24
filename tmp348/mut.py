import subprocess
I='apps/bff/src/index.ts'; P='apps/bff/src/platform/db/postgres.ts'; C='scripts/ci/check-app-connection-limit.ts'
T='bun test ./scripts/ci/check-app-connection-limit.test.ts; a=$?; cd apps/bff; NO_COLOR=1 bun test src/index.test.ts src/platform/db/postgres.test.ts src/platform/shutdown.test.ts; b=$?; exit $((a+b))'
BUILD='''  return databaseFromPool(buildPoolConfig({ url, poolSize: READINESS_CONNECTIONS, timeouts }), {
    logger,
    responseTimeoutMs: answerWithinMs,
  });'''
M=[
('그대로',I,'execute(readinessDb)','execute(readinessDb)'),
('오류를 듣지 않는 풀로 점검',P,BUILD,'''  const pool = new pg.Pool(buildPoolConfig({ url, poolSize: READINESS_CONNECTIONS, timeouts }));
  return new Kysely<DatabaseSchema>({ dialect: new PostgresDialect({ pool: leasingPool(pool, { responseTimeoutMs: answerWithinMs, logger }) }) });'''),
('종료 때 점검 연결을 닫지 않음',I,', () => readinessDb.destroy()',''),
('연결만 둘',P,'poolSize: READINESS_CONNECTIONS','poolSize: 2'),
('상한 3초',I,'answerWithinMs: DEFAULT_READINESS_TIMEOUT_MS','answerWithinMs: 3_000'),
('상한 5초',I,'answerWithinMs: DEFAULT_READINESS_TIMEOUT_MS','answerWithinMs: 5_000'),
('한 번 성공하면 계속 준비됨',I,"    run: async () => {\n      await sql`select 1`.execute(readinessDb);","    run: async () => {\n      if ((globalThis as { up?: true }).up) return;\n      await sql`select 1`.execute(readinessDb);\n      (globalThis as { up?: true }).up = true;"),
('점검마다 새 연결을 열고 닫지 않음',I,"      await sql`select 1`.execute(readinessDb);","      await sql`select 1`.execute(createPostgresReadinessDatabase({ url: config.databaseUrl, answerWithinMs: DEFAULT_READINESS_TIMEOUT_MS, logger }));"),
('둘 다 답해야 준비됨',I,'await sql`select 1`.execute(readinessDb);','await Promise.all([sql`select 1`.execute(readinessDb), sql`select 1`.execute(db)]);'),
('둘 가운데 하나만 답해도 준비됨',I,'await sql`select 1`.execute(readinessDb);','await Promise.any([sql`select 1`.execute(readinessDb), sql`select 1`.execute(db)]);'),
('검사가 surge에는 세지 않음',C,'(maxReplicas + maxSurge) * (poolSize + READINESS_CONNECTIONS)','maxReplicas * (poolSize + READINESS_CONNECTIONS) + maxSurge * poolSize'),
('검사가 식에만 적고 값은 풀만',C,'(maxReplicas + maxSurge) * (poolSize + READINESS_CONNECTIONS)','(maxReplicas + maxSurge) * poolSize'),
]
for name,f,old,new in M:
    s=open(f).read()
    if s.count(old)!=1: print('## [mut] 못 찾음',name,s.count(old)); continue
    open(f,'w').write(s.replace(old,new))
    r=subprocess.run(['timeout','-k','5','200','bash','-c',T],capture_output=True,text=True)
    open(f,'w').write(s)
    bad=sorted({l.strip()[:140] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l})
    print(f"## [mut] {'잡음' if r.returncode else '통과'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
