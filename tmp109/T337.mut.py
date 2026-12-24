
M='apps/bff/src/platform/db/migrations.ts'
C='apps/bff/src/modules/task/adapters/memory/create-row.ts'
T='apps/bff/src/modules/task/adapters/memory/tasks.ts'
TEST='cd apps/bff && export PG_TEST_URL=${PG_TEST_URL%/*}/m$RANDOM$RANDOM && NO_COLOR=1 bun test src/platform/db/migrate.test.ts src/platform/db/migrations.test.ts src/modules/task/adapters'
D='on delete set null (project_id) not valid'
CHECK="    assertOwnProject(this.db, { userId, projectId: patch.projectId });\n"
MUTANTS=[
('user_id까지 비움',M,D,'on delete set null not valid'),
('업무까지 지움',M,D,'on delete cascade not valid'),
('프로젝트를 못 지움',M,D,'not valid'),
('NOT VALID 없음',M,D,'on delete set null (project_id)'),
('프로젝트만 봄',M,'foreign key (user_id, project_id) references projects (user_id, id)','foreign key (project_id) references projects (id)'),
('인덱스를 잠그며 만듦',M,'create unique index concurrently projects_user_id_id','create unique index projects_user_id_id'),
('남은 INVALID를 안 지움',M,'  async up(db: Kysely<unknown>): Promise<void> {\n    await sql`drop index concurrently if exists projects_user_id_id`.execute(db);\n','  async up(db: Kysely<unknown>): Promise<void> {\n'),
('유니크가 아님',M,'create unique index concurrently projects_user_id_id','create index concurrently projects_user_id_id'),
('메모리: 고치기만 봄',C,'  assertReferences?.();\n',''),
('메모리: 만들기만 봄',T,CHECK,''),
('메모리: 고치기를 번호 뒤에 봄',T,CHECK+'    Object.assign(row, toTaskFields(patch), { version: row.version + 1, syncSeq: this.db.issueSyncSeq(userId) });','    Object.assign(row, toTaskFields(patch), { version: row.version + 1, syncSeq: this.db.issueSyncSeq(userId) });\n'+CHECK),
('메모리: 재시도에도 봄',C,'  const existing =','  assertReferences?.();\n  const existing ='),
('메모리: 있기만 하면 됨',T,'?.userId !== userId) {\n    throw','=== undefined) {\n    throw'),
('메모리: 떼기도 거절',T,'projectId === null || projectId === undefined','projectId === undefined'),
('0018 잠금 없음',M,"    await sql`lock table projects in share row exclusive mode`.execute(db);\n    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey","    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey"),
('0018 약한 잠금',M,"    await sql`lock table projects in share row exclusive mode`.execute(db);\n    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey","    await sql`lock table projects in row exclusive mode`.execute(db);\n    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey"),
('0018 읽기도 막는 잠금',M,"    await sql`lock table projects in share row exclusive mode`.execute(db);\n    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey","    await sql`lock table projects in access exclusive mode`.execute(db);\n    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey"),
('0018 tasks를 잠금',M,"    await sql`lock table projects in share row exclusive mode`.execute(db);\n    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey","    await sql`lock table tasks in share row exclusive mode`.execute(db);\n    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey"),

]
