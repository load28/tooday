Y='apps/bff/src/modules/task/adapters/sql/sync-reader.ts'
L="      const projects = await new SqlProjectReader(trx).listByUser(input.userId);"
MUTANTS=[
('READ COMMITTED',Y,"'repeatable read'","'read committed'"),
('격리 수준을 정하지 않음',Y,".setIsolationLevel('repeatable read')",""),
('트랜잭션 없음',Y,"return this.db.transaction().setIsolationLevel('repeatable read').execute(read);","return read(this.db as unknown as Transaction<DatabaseSchema>);"),
('range 업무만 다른 연결',Y,"new SqlTaskReader(trx).listRange(input)","new SqlTaskReader(this.db).listRange(input)"),
('range 프로젝트만 다른 연결',Y,L,L.replace('trx','this.db')),
('range 커서만 다른 연결',Y,"currentSyncSeq(trx, input.userId)","currentSyncSeq(this.db, input.userId)"),
('snapshot 업무만 다른 연결',Y,"const store = new SqlTaskReader(trx);","const store = new SqlTaskReader(this.db);"),
('snapshot 프로젝트만 다른 연결',Y,"new SqlProjectReader(trx).listByUser(userId)","new SqlProjectReader(this.db).listByUser(userId)"),
('snapshot 커서만 다른 연결',Y,"const cursor = await currentSyncSeq(trx, userId);","const cursor = await currentSyncSeq(this.db, userId);"),
('changes 정리 seq만 다른 연결',Y,"prunedSyncSeq(trx, userId)","prunedSyncSeq(this.db, userId)"),
('changes 페이지 끝만 다른 연결',Y,"nextChangeSeqs(trx, {","nextChangeSeqs(this.db as unknown as Transaction<DatabaseSchema>, {"),
('changes 커서만 다른 연결',Y,"(await currentSyncSeq(trx, userId))","(await currentSyncSeq(this.db, userId))"),
('changes 업무만 다른 연결',Y,"new SqlTaskReader(trx).changesSince","new SqlTaskReader(this.db).changesSince"),
('changes 프로젝트만 다른 연결',Y,"new SqlProjectReader(trx).changesSince","new SqlProjectReader(this.db).changesSince"),
('snapshot만 트랜잭션 밖',Y,"  snapshot({ userId, scope }: { userId: string; scope: TaskScope }) {\n    return this.inOneSnapshot(async (trx) => {","  snapshot({ userId, scope }: { userId: string; scope: TaskScope }) {\n    return (async (read: (trx: Transaction<DatabaseSchema>) => Promise<{ tasks: Task[]; projects: never[]; cursor: number }>) => read(this.db as never))(async (trx) => {"),
('차례를 바꿈(통과해야 함)',Y,"      const tasks = await new SqlTaskReader(trx).listRange(input);\n"+L+"\n",L+"\n      const tasks = await new SqlTaskReader(trx).listRange(input);\n"),
]
TEST='cd apps/bff && bun test src/modules/task/adapters/sql/sync-reader.test.ts 2>&1'
