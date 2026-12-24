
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
]
A='  assertReferences?.();\n'
CREATED='''  const created = toRow({
    id: id ?? newId(),
    userId,
    position: orderKeyAfter(lastPosition(rows.values(), userId)),
    syncSeq: db.issueSyncSeq(userId),
    deletedAt: null,
  });
'''
Q='  if (liveRowsOf(rows, userId).length >= quota) throw new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED);\n'
F='    const row = findLiveRow(this.db.tables.tasks, { userId, id });\n    if (!row) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);\n'
MUTANTS+=[
('메모리: 만들기를 쿼터보다 먼저 봄',C,Q+A,A+Q),
('메모리: 만들기를 번호 뒤에 봄',C,A+CREATED,CREATED+A),
('메모리: 고치기를 업무보다 먼저 봄',T,F+CHECK,CHECK+F),
('0018이 옛것을 지움',M,"      on delete set null (project_id) not valid\n    `.execute(db);\n","      on delete set null (project_id) not valid\n    `.execute(db);\n    await sql`alter table tasks drop constraint tasks_project_id_fkey`.execute(db);\n"),
('0018을 등록하지 않음',M,"  '0018_tasks_own_project': migration0018TasksOwnProject,\n",''),
('0017이 트랜잭션 안에서 돔',M,"const migration0017ProjectsUserIdId: AppMigration = {\n  outsideTransaction: true,\n","const migration0017ProjectsUserIdId: AppMigration = {\n"),
('0017이 잠그며 지움',M,"async up(db: Kysely<unknown>): Promise<void> {\n    await sql`drop index concurrently if exists projects_user_id_id`","async up(db: Kysely<unknown>): Promise<void> {\n    await sql`drop index if exists projects_user_id_id`"),
]
