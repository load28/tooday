import subprocess,re
T='apps/bff/src/modules/task/adapters/memory/tasks.ts'
M='apps/bff/src/platform/db/migrations.ts'
MU=[
('메모리: 지운 표시가 있는 자기 프로젝트도 거절',T,"db.tables.projects.get(projectId)?.userId !== userId","!findLiveRow(db.tables.projects, { userId, id: projectId })"),
('메모리: 고치기에서 업무의 옛 프로젝트를 봄',T,"{ userId, projectId: patch.projectId }","{ userId, projectId: row.projectId }"),
('메모리: 만들기에서 id가 있을 때만 봄',T,"assertReferences: () => assertOwnProject","assertReferences: () => id && assertOwnProject"),
('메모리: 거절이 404',T,"throw new Error('task violates foreign key constraint \"tasks_user_id_project_id_fkey\"')","throw new DomainError(DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND)"),
('0018 down이 옛것을 지움',M,"alter table tasks drop constraint tasks_user_id_project_id_fkey","alter table tasks drop constraint tasks_project_id_fkey"),
('0018 ON UPDATE CASCADE',M,"on delete set null (project_id) not valid","on delete set null (project_id) on update cascade not valid"),
('0018 deferrable',M,"on delete set null (project_id) not valid","on delete set null (project_id) deferrable initially deferred not valid"),
]
for n,f,a,b in MU[-3:]+MU[:1]:
    s=open(f).read(); assert s.count(a)==1,(n,s.count(a))
    open(f,'w').write(s.replace(a,b))
    r=subprocess.run('cd apps/bff && export PG_TEST_URL=${PG_TEST_URL%/*}/m$RANDOM$RANDOM && NO_COLOR=1 timeout 200 bun test src/platform/db/migrate.test.ts src/platform/db/migrations.test.ts src/modules/task',shell=True,executable='/bin/bash',capture_output=True,text=True)
    open(f,'w').write(s); o=r.stdout+r.stderr
    print('## [mut]','잡음' if r.returncode else '살아남음',n,'|',' // '.join(l[:120] for l in o.splitlines() if l.startswith('(fail)'))[:300],flush=True)
