
M='apps/bff/src/platform/db/migrations.ts'
C='apps/bff/src/modules/task/adapters/memory/create-row.ts'
T='apps/bff/src/modules/task/adapters/memory/tasks.ts'
TEST='cd apps/bff && export PG_TEST_URL=${PG_TEST_URL%/*}/m$RANDOM$RANDOM && NO_COLOR=1 bun test src/platform/db/migrate.test.ts src/platform/db/migrations.test.ts src/modules/task/adapters'
D='on delete set null (project_id) not valid'
V='alter table tasks validate constraint tasks_user_id_project_id_fkey'
X='alter table tasks drop constraint tasks_project_id_fkey'
CHECK="    assertOwnProject(this.db, { userId, projectId: patch.projectId });\n"
MUTANTS=[
('user_id까지 비움',M,D,'on delete set null not valid'),
('업무까지 지움',M,D,'on delete cascade not valid'),
('프로젝트를 못 지움',M,D,'not valid'),
('프로젝트만 봄',M,'foreign key (user_id, project_id) references projects (user_id, id)','foreign key (project_id) references projects (id)'),
('확정하지 않음',M,V,'select 1'),
('옛것을 지우지 않음',M,X,'select 1'),
('새것을 지움',M,X,'alter table tasks drop constraint tasks_user_id_project_id_fkey'),
('지운 뒤 확정',M,"""  '0019_validate_tasks_own_project': migration0019ValidateTasksOwnProject,
  '0020_drop_tasks_project_id_fkey': migration0020DropTasksProjectIdFkey,""","""  '0019_validate_tasks_own_project': migration0020DropTasksProjectIdFkey,
  '0020_drop_tasks_project_id_fkey': migration0019ValidateTasksOwnProject,"""),
('0018 잠금 없음',M,"    await sql`lock table projects in share row exclusive mode`.execute(db);\n    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey","    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey"),
('0018 약한 잠금',M,"    await sql`lock table projects in share row exclusive mode`.execute(db);\n    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey","    await sql`lock table projects in row exclusive mode`.execute(db);\n    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey"),
('0018 읽기도 막는 잠금',M,"    await sql`lock table projects in share row exclusive mode`.execute(db);\n    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey","    await sql`lock table projects in access exclusive mode`.execute(db);\n    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey"),
('0018 tasks를 잠금',M,"    await sql`lock table projects in share row exclusive mode`.execute(db);\n    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey","    await sql`lock table tasks in share row exclusive mode`.execute(db);\n    await sql`\n      alter table tasks add constraint tasks_user_id_project_id_fkey"),
('0020 잠금 없음',M,"    await sql`lock table projects in share row exclusive mode`.execute(db);\n    await sql`alter table tasks drop constraint tasks_project_id_fkey`.execute(db);\n","    await sql`alter table tasks drop constraint tasks_project_id_fkey`.execute(db);\n"),
('0020 약한 잠금',M,"    await sql`lock table projects in share row exclusive mode`.execute(db);\n    await sql`alter table tasks drop constraint tasks_project_id_fkey`.execute(db);\n","    await sql`lock table projects in row exclusive mode`.execute(db);\n    await sql`alter table tasks drop constraint tasks_project_id_fkey`.execute(db);\n"),
('0020 읽기도 막는 잠금',M,"    await sql`lock table projects in share row exclusive mode`.execute(db);\n    await sql`alter table tasks drop constraint tasks_project_id_fkey`.execute(db);\n","    await sql`lock table projects in access exclusive mode`.execute(db);\n    await sql`alter table tasks drop constraint tasks_project_id_fkey`.execute(db);\n"),
('0020 tasks를 잠금',M,"    await sql`lock table projects in share row exclusive mode`.execute(db);\n    await sql`alter table tasks drop constraint tasks_project_id_fkey`.execute(db);\n","    await sql`lock table tasks in share row exclusive mode`.execute(db);\n    await sql`alter table tasks drop constraint tasks_project_id_fkey`.execute(db);\n"),

('물러나지 않음',M,"    await sql`set local lock_timeout = '400ms'`.execute(db);\n",''),
('물러나기 3초',M,'400ms','3s'),
('물러나기를 세션에',M,'set local lock_timeout','set lock_timeout'),
('잠근 뒤에 물러나기를 정함',M,"    await sql`set local lock_timeout = '400ms'`.execute(db);\n    await sql`lock table projects in share row exclusive mode`.execute(db);\n","    await sql`lock table projects in share row exclusive mode`.execute(db);\n    await sql`set local lock_timeout = '400ms'`.execute(db);\n"),
]
