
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
]
