B='apps/bff/src/modules/task/adapters/'; W='apps/web/src/router.tsx'
TEST='(cd apps/bff && NO_COLOR=1 bun test src/modules/task src/app.test.ts -t "remove|지워도|멱등|tombstone|삭제") && (cd apps/web && bunx --no-install vitest run src/router.test.ts --reporter=dot)'
MUTANTS=[
('SQL: 이미 지운 것도 404',B+'sql/tasks.ts',"if (owned.deleted_at !== null) return;","if (owned.deleted_at !== null) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);"),
('SQL: 다시 지움',B+'sql/tasks.ts',"      if (owned.deleted_at !== null) return;\n",""),
('SQL: 없어도 성공',B+'sql/tasks.ts',"if (!owned) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);","if (!owned) return;"),
('SQL: 남의 것도 찾음',B+'sql/tasks.ts',"        .select('deleted_at')\n        .where('user_id', '=', userId)\n","        .select('deleted_at')\n"),
('SQL: 순번을 먼저 씀',B+'sql/tasks.ts',"      const owned = await trx","      await issueSeq();\n      const owned = await trx"),
('메모리: 이미 지운 것도 404',B+'memory.ts',"if (record.deleted) return;","if (record.deleted) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);"),
('메모리: 다시 지움',B+'memory.ts',"    if (record.deleted) return;\n",""),
('메모리: 남의 것도 성공',B+'memory.ts',"if (record?.userId !== userId) throw","if (!record) throw"),
('웹: 한 번만 보냄',W,"retryIdempotent(() => task.delete.mutate({ id }, { signal }), { signal })","task.delete.mutate({ id }, { signal })"),
('BFF: 순번을 못 기다리고 겹쳐 지움',B+'sql/tasks.ts',"    return withUserSyncLock(this.db, userId, async (trx, issueSeq) => {\n      const owned","    return this.db.transaction().execute(async (trx) => {\n      const issueSeq = async () => (await currentSyncSeq(trx, userId)) + 1;\n      const owned"),
('BFF: 신호를 안 보냄','apps/bff/src/modules/task/router.ts',"      await tasks.remove({ userId: ctx.userId, id: input.id });\n      sync.notify(ctx.userId);","      await tasks.remove({ userId: ctx.userId, id: input.id });"),
]
