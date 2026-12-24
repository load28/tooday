TEST='cd apps/bff; bun test'
M='apps/bff/src/modules/task/adapters/sql/tombstones.ts'; I='apps/bff/src/index.ts'
MUTANTS=[('지운 업무도 셈',M,'x.project_id = p.id and x.deleted_at is null','x.project_id = p.id'),
('두 상한을 바꿔 넘김',I,'''  tasks: new SqlTaskStore(db, config.quotas.tasksPerUser),
  taskSync: new SqlTaskSyncReader(db),
  projects: new SqlProjectStore(db, config.quotas.projectsPerUser),''','''  tasks: new SqlTaskStore(db, config.quotas.projectsPerUser),
  taskSync: new SqlTaskSyncReader(db),
  projects: new SqlProjectStore(db, config.quotas.tasksPerUser),''')]
