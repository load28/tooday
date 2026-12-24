Y='apps/bff/src/modules/task/adapters/sql/sync-reader.ts'
MUTANTS=[
('한 스냅샷이 아님(READ COMMITTED)',Y,".setIsolationLevel('repeatable read')",".setIsolationLevel('read committed')"),
('트랜잭션 없이 따로 읽음',Y,"return this.db.transaction().setIsolationLevel('repeatable read').execute(read);","return read(this.db as unknown as Transaction<DatabaseSchema>);"),
('커서를 데이터 뒤에 읽음: 범위',Y,"      const projects = await new SqlProjectReader(trx).listByUser(input.userId);","      const projects = await new SqlProjectReader(this.db).listByUser(input.userId);"),
]
TEST='cd apps/bff && bun test src/modules/task src/app.test.ts src/multi-instance.test.ts src/platform/db 2>&1'
