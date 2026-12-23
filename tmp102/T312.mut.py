C='apps/bff/src/modules/task/adapters/sql/create-row.ts';P='apps/bff/src/modules/task/adapters/sql/projects.ts';T='apps/bff/src/modules/task/adapters/sql/tasks.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/modules/task src/platform/db/user-write-turns.test.ts'
Q='    await assertBelowQuota(trx, table, userId, quota);\n'
F='    const existing = id === undefined ? undefined : await find(trx, id);\n'
MUTANTS=[
('쿼터를 재시도보다 먼저',C,F,Q+F),
('쿼터 없음',C,Q,''),
('재시도 확인 없음',C,'      assertReplayable({ userId: existing.user_id, deleted: existing.deleted_at !== null }, { userId, notFound });\n',''),
('재시도를 안 봄',C,F,'    const existing = undefined as Awaited<ReturnType<typeof find>>;\n'),
('겹친 id를 성공으로',C,'    if (!inserted) throw new DomainError(notFound);\n    return inserted;','    return inserted as Row;'),
('자리가 늘 처음',C,'orderKeyAfter(await lastPosition(trx, table, userId))','orderKeyAfter(null)'),
('준 id를 버림',C,'id: id ?? newId()','id: newId()'),
('프로젝트가 업무의 쿼터를 셈',P,"table: 'projects'","table: 'tasks'"),
('업무가 프로젝트의 쿼터를 셈',T,"table: 'tasks'","table: 'projects'"),
('프로젝트의 오류 코드',P,'notFound: DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND','notFound: DOMAIN_ERROR_CODES.TASK_NOT_FOUND'),
('업무의 오류 코드',T,'notFound: DOMAIN_ERROR_CODES.TASK_NOT_FOUND,\n      userId','notFound: DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND,\n      userId'),
('겹침을 무시하지 않음(업무)',T,"          .onConflict((conflict) => conflict.column('id').doNothing())\n",''),
('겹침을 무시하지 않음(프로젝트)',P,"          .onConflict((conflict) => conflict.column('id').doNothing())\n",''),
]
