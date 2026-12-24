M='apps/bff/src/platform/db/migrate.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/platform/db/migrate.test.ts src/migrate.test.ts src/platform/db/postgres.test.ts 2>&1'
MUTANTS=[
('다시 하지 않음',M,"!isLockNotTaken(error)","true"),
('어느 오류든 다시 함',M," || !isLockNotTaken(error)",""),
('교착은 다시 하지 않음',M,"['55P03', '40P01']","['55P03']"),
('시간 초과는 다시 하지 않음',M,"['55P03', '40P01']","['40P01']"),
('0.4초를 걸지 않음',M,"  await sql`set local lock_timeout = ${sql.lit(YIELD_AFTER_MS)}`.execute(db);\n",""),
('0.4초를 먼저 걺',M,"  const { rows } = await sql<{ name: string }>`\n    select tablename","  await sql`set local lock_timeout = ${sql.lit(YIELD_AFTER_MS)}`.execute(db);\n  const { rows } = await sql<{ name: string }>`\n    select tablename"),
('0.4초가 아니라 2초',M,"YIELD_AFTER_MS = 400","YIELD_AFTER_MS = 2_000"),
('세션에 걺',M,"set local lock","set lock"),
('자동 정리를 비키게 하지 않음',M,"  await sql`lock table ${tables} in share update exclusive mode`.execute(db);\n","  void tables;\n"),
('앱의 쓰기를 막는 잠금',M,"in share update exclusive","in share row exclusive"),
('첫 표만 잠금',M,"rows.map(({ name })","rows.slice(0, 1).map(({ name })"),
('트랜잭션 밖에도 걺',M,"  if (migration.outsideTransaction) return migration;\n",""),
('쉬지 않음',M,"      await yieldRetry.sleep(waitMs);\n",""),
('로그를 남기지 않음',M,"      logger.warn('migration_yielded', { migration: name, code: error.code, message: error.message, retryInMs: waitMs });\n",""),
('늘 처음 간격',M,"yieldRetry.waitsMs[yields]","yields < yieldRetry.waitsMs.length ? yieldRetry.waitsMs[0] : undefined"),
('본문을 먼저 돌림',M,"      await yieldToRequests(db);\n      await migration.up(db);","      await migration.up(db);\n      await yieldToRequests(db);"),
('트랜잭션을 잘못 고름',M,"migrations[name]?.outsideTransaction === true","false"),
('Job이 로그를 안 넘김','apps/bff/src/migrate.ts',"{ logger }","{ logger: { info() {}, warn() {}, error() {} } }"),
]
