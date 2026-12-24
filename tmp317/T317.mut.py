B='apps/bff/src/modules/task/adapters/'; W='apps/web/src/router.tsx'; R='apps/bff/src/modules/task/router.ts'
TEST='(cd apps/bff && NO_COLOR=1 bun test src/modules/task src/app.test.ts -t "remove|지워도|멱등|tombstone|삭제|신호|커서") && (cd apps/web && bunx --no-install vitest run src/router.test.ts --reporter=dot)'
NF="throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);"
CALL="      await tasks.remove({ userId: ctx.userId, id: input.id });\n      sync.notify(ctx.userId);"
READ='''      const owned = await trx
        .selectFrom('tasks')
        .select('deleted_at')
        .where('user_id', '=', userId)
        .where('id', '=', id)
        .executeTakeFirst();
'''
LOCK="    return withUserSyncLock(this.db, userId, async (trx, issueSeq) => {\n"
OUT=('SQL: 행을 잠금 밖에서 읽음',B+'sql/tasks.ts',LOCK+READ,READ.replace('trx','this.db')+LOCK)
MUTANTS=[OUT,OUT,OUT,OUT,
('SQL: 다시 지울 때 지운 시각만 씀',B+'sql/tasks.ts',"if (owned.deleted_at !== null) return;","if (owned.deleted_at !== null) { await trx.updateTable('tasks').set({ deleted_at: new Date() }).where('id', '=', id).execute(); return; }"),
('메모리: 다시 지울 때 지운 시각만 씀',B+'memory.ts',"if (record.deleted) return;","if (record.deleted) { record.deletedAt = Date.now(); return; }"),
('SQL: 이미 지운 것도 404',B+'sql/tasks.ts',"if (owned.deleted_at !== null) return;","if (owned.deleted_at !== null) "+NF),
('SQL: 다시 지움',B+'sql/tasks.ts',"      if (owned.deleted_at !== null) return;\n",""),
('SQL: 없어도 성공',B+'sql/tasks.ts',"if (!owned) "+NF,"if (!owned) return;"),
('SQL: 남의 것도 찾음',B+'sql/tasks.ts',"        .select('deleted_at')\n        .where('user_id', '=', userId)\n","        .select('deleted_at')\n"),
('SQL: 순번을 먼저 씀',B+'sql/tasks.ts',"      const owned = await trx","      await issueSeq();\n      const owned = await trx"),
('SQL: 잠금 없이 겹쳐 지움',B+'sql/tasks.ts',"    return withUserSyncLock(this.db, userId, async (trx, issueSeq) => {\n      const owned","    return this.db.transaction().execute(async (trx) => {\n      const issueSeq = async () => (await currentSyncSeq(trx, userId)) + 1;\n      const owned"),
('메모리: 이미 지운 것도 404',B+'memory.ts',"if (record.deleted) return;","if (record.deleted) "+NF),
('메모리: 다시 지움',B+'memory.ts',"    if (record.deleted) return;\n",""),
('메모리: 남의 것도 성공',B+'memory.ts',"if (record?.userId !== userId) throw","if (!record) throw"),
('메모리: 없어도 성공',B+'memory.ts',"    if (record?.userId !== userId) throw","    if (!record) return;\n    if (record.userId !== userId) throw"),
('BFF: 신호를 안 보냄',R,CALL,"      await tasks.remove({ userId: ctx.userId, id: input.id });"),
('BFF: 실패해도 신호를 보냄',R,CALL,"      await tasks.remove({ userId: ctx.userId, id: input.id }).finally(() => sync.notify(ctx.userId));"),
('웹: 한 번만 보냄',W,"retryIdempotent(() => task.delete.mutate({ id }, { signal }), { signal })","task.delete.mutate({ id }, { signal })"),
('웹: 두 번만 보냄',W,"task.delete.mutate({ id }, { signal }), { signal })","task.delete.mutate({ id }, { signal }), { signal, attempts: 2 })"),
('웹: 계정이 바뀌어도 다시 보냄',W,"retryIdempotent(() => task.delete.mutate({ id }, { signal }), { signal })","retryIdempotent(() => task.delete.mutate({ id }))"),
('웹: 수정도 다시 보냄',W,"task.update.mutate(input, { signal }),","retryIdempotent(() => task.update.mutate(input, { signal }), { signal }),"),
]
