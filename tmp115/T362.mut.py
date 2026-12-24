A='apps/bff/src/modules/task/adapters/'; I='apps/bff/src/index.ts'
TEST='cd apps/bff; tsc --noEmit && bun test ./src/modules/task ./src/task.test.ts ./src/index.test.ts'
W='#bff/platform/config/limits'
def swap(f,a,b): return (f'{f}: 다른 상한의 이름을 읽음',A+f,f'quota: this.quotas.{a}',f'quota: this.quotas.{b}')
MUTANTS=[
('바꾸지 않음(통과해야 함)',I,'server_started','server_started'),
('업무 저장소에 프로젝트 상한을 숫자로 넘김',I,'new SqlTaskStore(db, config.quotas)','new SqlTaskStore(db, config.quotas.projectsPerUser)'),
('프로젝트 저장소에 업무 상한을 숫자로 넘김',I,'new SqlProjectStore(db, config.quotas)','new SqlProjectStore(db, config.quotas.tasksPerUser)'),
('상한을 빠뜨림',I,'new SqlProjectStore(db, config.quotas)','new SqlProjectStore(db)'),
swap('sql/tasks.ts','tasksPerUser','projectsPerUser'),swap('sql/projects.ts','projectsPerUser','tasksPerUser'),
swap('memory/tasks.ts','tasksPerUser','projectsPerUser'),swap('memory/projects.ts','projectsPerUser','tasksPerUser'),
]
for f,a,b in (('sql/tasks.ts','tasksPerUser','projectsPerUser'),('sql/projects.ts','projectsPerUser','tasksPerUser'),('memory/tasks.ts','tasksPerUser','projectsPerUser'),('memory/projects.ts','projectsPerUser','tasksPerUser')):
    MUTANTS.append((f'{f}: 타입까지 함께 바꿈',A+f,(a,b),None))
