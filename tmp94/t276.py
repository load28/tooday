import os,sys; sys.path.insert(0,os.path.dirname(__file__)); from mutlib import run
R='apps/bff/src/modules/task/create-replay.ts'; S='apps/bff/src/modules/task/adapters/sql.ts'; M='apps/bff/src/modules/task/adapters/memory.ts'
P="notFound: DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND"; T="notFound: DOMAIN_ERROR_CODES.TASK_NOT_FOUND"
D="{ userId: existing.user_id, deleted: existing.deleted_at !== null },\n            { userId, "
items=[('규칙: 지워진 것을 안 봄',R,' || created.deleted',''),('규칙: 남의 것을 안 봄',R,'created.userId !== userId || ',''),
('sql 업무: 지워진 것을 안 봄',S,D+T,D.replace('existing.deleted_at !== null','false')+T),
('sql 프로젝트: 지워진 것을 안 봄',S,D+P,D.replace('existing.deleted_at !== null','false')+P),
('메모리 업무: 검사 없음',M,"      assertReplayable(existing, { userId, "+T+" });\n",""),
('메모리 프로젝트: 검사 없음',M,"      assertReplayable(existing, { userId, "+P+" });\n",""),
('메모리 업무: 지워진 것을 안 봄',M,"assertReplayable(existing, { userId, "+T,"assertReplayable({ ...existing, deleted: false }, { userId, "+T),
('sql 업무: 코드가 뒤바뀜',S,D+T,D+P),('메모리 프로젝트: 코드가 뒤바뀜',M,"existing, { userId, "+P,"existing, { userId, "+T),
('sql 업무: 한도를 먼저 셈',S,"      if (id !== undefined) {\n        const existing = await trx\n          .selectFrom('tasks')","      await assertBelowQuota(trx, 'tasks', userId, this.quota);\n      if (id !== undefined) {\n        const existing = await trx\n          .selectFrom('tasks')"),
]
run(os.getcwd(),items,'cd apps/bff && NO_COLOR=1 bun test src/modules/task/adapters/adapters.test.ts src/app.test.ts',workers=1)
