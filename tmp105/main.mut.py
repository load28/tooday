M='apps/bff/src/modules/task/'; T=M+'adapters/sql/tasks.ts'; P=M+'adapters/sql/projects.ts'; Y=M+'adapters/sql/sync-reader.ts'; X=M+'adapters/memory.ts'; R=M+'router.ts'; C=M+'adapters/sql/create-row.ts'
ALL=[
('SQL 업무 델타가 커서를 포함',T,".where('sync_seq', '>', cursor)",".where('sync_seq', '>=', cursor)"),
('SQL 업무 델타가 upTo를 안 봄',T,"      .where('sync_seq', '<=', upTo)\n",""),
('SQL 업무 델타가 지운 것을 뺌',T,"      .where('sync_seq', '<=', upTo)\n","      .where('sync_seq', '<=', upTo)\n      .where('deleted_at', 'is', null)\n"),
('SQL 업무 델타가 사용자를 안 봄',T,"      .select(TASK_CHANGE_COLUMNS)\n      .where('user_id', '=', userId)\n","      .select(TASK_CHANGE_COLUMNS)\n"),
('SQL 업무 델타가 순서 없음',T,"      .orderBy('sync_seq')\n","      .orderBy('sync_seq', 'desc')\n"),
('SQL 프로젝트 델타가 커서를 포함',P,".where('sync_seq', '>', cursor)",".where('sync_seq', '>=', cursor)"),
('SQL 프로젝트 델타가 upTo를 안 봄',P,"      .where('sync_seq', '<=', upTo)\n",""),
('SQL 프로젝트 델타가 사용자를 안 봄',P,"      .select([...PROJECT_COLUMNS, 'sync_seq', 'deleted_at'])\n      .where('user_id', '=', userId)\n","      .select([...PROJECT_COLUMNS, 'sync_seq', 'deleted_at'])\n"),
('SQL 델타가 커서를 먼저 읽지 않고 0',Y,"upTo: pageEnd ?? (await currentSyncSeq(trx, userId))","upTo: pageEnd ?? cursor"),
('메모리 업무 델타가 커서를 포함',X,"record.syncSeq > cursor","record.syncSeq >= cursor"),
('메모리 커서가 하나 적음',X,"return this.counter.current(userId);","return Math.max(0, this.counter.current(userId) - 1);"),
('메모리 업무 델타가 사용자를 안 봄',X,"      .filter((record) => record.userId === userId && record.syncSeq > cursor && record.syncSeq <= upTo)\n      .sort(bySyncSeq)\n      .map((record) => ({ ...toTask(","      .filter((record) => record.syncSeq > cursor && record.syncSeq <= upTo)\n      .sort(bySyncSeq)\n      .map((record) => ({ ...toTask("),
('SQL 지우기가 다시 지움',T,"      if (owned.deleted_at !== null) return;\n",""),
('메모리 지우기가 다시 지움',X,"    if (record.deleted) return;\n",""),
('인사이트가 이번 기간만 읽음',R,"from: previous.from, to: current.to","from: current.from, to: current.to"),
('listRange가 끝 날을 뺌',T,".where('date', '<=', to)",".where('date', '<', to)"),
('포트에 changesSince를 다시 넣음(타입)',M+'ports.ts',"  remove(input: TaskRefInput): Promise<void>;","  remove(input: TaskRefInput): Promise<void>;\n  syncCursor(userId: string): Promise<number>;"),
]
MUTANTS=[x for x in ALL if '사용자를 안 봄' in x[0]]
TEST='if git diff --name-only | grep -q ports.ts; then cd apps/bff && bunx --no-install tsc --noEmit -p . > /tmp/ts 2>&1 || { echo "(fail) 타입 $(head -1 /tmp/ts)"; exit 1; }; else cd apps/bff && bun test src/modules/task src/app.test.ts 2>&1; fi'
