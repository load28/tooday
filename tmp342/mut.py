import subprocess,sys
M='apps/bff/src/platform/db/migrate.ts'
SW="  await sql`set local lock_timeout = ${sql.lit(YIELD_AFTER_MS)}`.execute(db);\n"
MUT=[
('다시 하지 않음',M,"!isLockNotTaken(error)","true"),
('어느 오류든 다시 함',M," || !isLockNotTaken(error)",""),
('교착은 다시 하지 않음',M,"['55P03', '40P01']","['55P03']"),
('시간 초과는 다시 하지 않음',M,"['55P03', '40P01']","['40P01']"),
('0.4초를 걸지 않음',M,"      await giveUpLocksBeforeRequests(db);\n",""),
('0.4초를 먼저 걺',M,"      await moveAutovacuumAside(db);\n      await giveUpLocksBeforeRequests(db);","      await giveUpLocksBeforeRequests(db);\n      await moveAutovacuumAside(db);"),
('0.4초가 아니라 2초',M,"YIELD_AFTER_MS = 400","YIELD_AFTER_MS = 2_000"),
('세션에 걺',M,"set local lock","set lock"),
('자동 정리를 비키게 하지 않음',M,"      await moveAutovacuumAside(db);\n",""),
('앱의 쓰기를 막는 잠금',M,"in share update exclusive","in share row exclusive"),
('자동 정리를 비키게 못 하는 약한 잠금',M,"in share update exclusive","in row exclusive"),
('첫 표만 잠금',M,"of ownTables)","of ownTables.slice(0, 1))"),
('마지막 표를 빼고 잠금',M,"of ownTables)","of ownTables.slice(0, -1))"),
('남의 표도 잠금',M," and pg_has_role(tableowner, 'usage')",""),
('트랜잭션 밖에도 걺',M,"  if (migration.outsideTransaction) return migration;\n",""),
('쉬지 않음',M,"      await yieldRetry.sleep(waitMs);\n",""),
('로그를 남기지 않음',M,"      logger.warn('migration_yielded', { migration: name, code: error.code, message: error.message, retryInMs: waitMs });\n",""),
('늘 처음 간격',M,"yieldRetry.waitsMs[yields]","yields < yieldRetry.waitsMs.length ? yieldRetry.waitsMs[0] : undefined"),
('본문을 먼저 돌림',M,"      await moveAutovacuumAside(db);\n      await giveUpLocksBeforeRequests(db);\n      await migration.up(db);","      await migration.up(db);\n      await moveAutovacuumAside(db);\n      await giveUpLocksBeforeRequests(db);"),
('트랜잭션을 잘못 고름',M,"migrations[name]?.outsideTransaction === true","false"),
('물러나면 마이그레이션 잠금을 놓음',M,"      await yieldRetry.sleep(waitMs);\n","      await releaseJobLock(db, MIGRATION_LOCK_NAME);\n      await yieldRetry.sleep(waitMs);\n"),
('앞서 적용한 것을 답에서 빠뜨림',M,"applied.push(...(await applyNext(migrator, name)))","applied.splice(0, 9, ...(await applyNext(migrator, name)))"),
('Job이 로그를 안 넘김','apps/bff/src/migrate.ts',"migrateToLatest(db, { logger })","migrateToLatest(db, { logger: { info() {}, warn() {}, error() {} } })"),
]
k,n=map(int,sys.argv[1].split('/'))
for i,(name,f,a,b) in enumerate(MUT):
    if i%n!=k: continue
    src=open(f).read(); assert src.count(a)>=1,name
    open(f,'w').write(src.replace(a,b))
    try:
        try: r=subprocess.run('cd apps/bff && NO_COLOR=1 bun test src/platform/db/migrate.test.ts src/migrate.test.ts 2>&1',shell=True,capture_output=True,text=True,errors='replace',timeout=240); code=r.returncode; o=r.stdout
        except subprocess.TimeoutExpired: code='시간 초과'; o=''
    finally: open(f,'w').write(src)
    bad=sorted({l.strip()[7:110] for l in o.splitlines() if '(fail)' in l})
    print('## [mut]','잡음' if code else '살아남음',name,'|',len(bad),'|',' // '.join(bad[:3]),flush=True)
