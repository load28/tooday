T='apps/bff/src/modules/task/adapters/tasks-in-scope.ts';R='apps/bff/src/modules/task/router.ts';C='packages/shared/src/sync.ts';M='apps/bff/src/modules/task/adapters/memory/sync-reader.ts';Q='apps/bff/src/modules/task/adapters/sql/sync-reader.ts'
TEST='cd apps/bff && tsc --noEmit && NO_COLOR=1 bun test src/modules/task src/task.test.ts src/task-sync.test.ts src/compressed-lists.test.ts src/user-read-turns.test.ts'
MUTANTS=[
('범위의 종류를 더하고 읽기를 안 적음',C,"  v.object({ kind: v.literal('projects') }),","  v.object({ kind: v.literal('projects') }),\n  v.object({ kind: v.literal('unfinished') }),"),
('기간을 안 읽음',T,"return reads.listRange({ userId, from: scope.from, to: scope.to });","return [];"),
('프로젝트를 안 읽음',T,"return reads.listByProject({ userId, projectId: scope.projectId });","return [];"),
('업무 하나를 안 읽음',T,"return task ? [task] : [];","return [];"),
('기간의 끝을 시작으로',T,"to: scope.to","to: scope.from"),
('기간의 시작을 끝으로',T,"from: scope.from","from: scope.to"),
('task.range가 프로젝트만 읽음',R,"scope: { kind: 'range', ...input }","scope: { kind: 'projects' }"),
('메모리의 커서를 나중에 읽음',M,"    const cursor = this.db.currentSyncSeq(userId);\n    const [tasks, projects] = await Promise.all([\n","    const [tasks, projects] = await Promise.all([\n"),
('SQL이 스냅샷 밖에서 읽음',Q,"new SqlTaskReader(trx), { userId, scope }","new SqlTaskReader(this.db), { userId, scope }"),
]
