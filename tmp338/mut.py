import subprocess,sys
M='apps/bff/src/platform/db/migrations.ts'
V="    await sql`lock table tasks, projects in share update exclusive mode`.execute(db);\n"
Y="    await sql`set local lock_timeout = '400ms'`.execute(db);\n"
X='alter table tasks drop constraint tasks_project_id_fkey'
VAL='alter table tasks validate constraint tasks_user_id_project_id_fkey'
SRE="    await sql`lock table projects in share row exclusive mode`.execute(db);\n"
A="    await sql`lock table projects in access exclusive mode`.execute(db);\n"
MUT=[
('정리 비키기 없음',V,''),
('tasks만 비키기',V,V.replace('tasks, projects','tasks')),
('projects만 비키기',V,V.replace('tasks, projects','projects')),
('비키기가 앱의 쓰기를 막음',V,V.replace('share update exclusive','share row exclusive')),
('비키기 SHARE',V,V.replace('share update exclusive','share')),
('비키기 전에 시간을 줄임',V+Y,Y+V),
('시간 줄이기 없음',Y,''),
('시간 3초',Y,Y.replace('400ms','3s')),
('시간 1500ms',Y,Y.replace('400ms','1500ms')),
('시간을 세션에',Y,Y.replace('set local','set')),
('projects 먼저 SRE(전 시안)',V+Y,Y+SRE),
('비키기 뒤 projects SRE',V+Y,V+Y+SRE),
('비키기 뒤 projects AEL 먼저',V+Y,V+Y+A),
('확정하지 않음',VAL,'select 1'),
('옛것을 안 지움',X,'select 1'),
('새것을 지움',X,X.replace('tasks_project_id','tasks_user_id_project_id')),
('지운 뒤 확정',"""  '0019_validate_tasks_own_project': migration0019ValidateTasksOwnProject,
  '0020_drop_tasks_project_id_fkey': migration0020DropTasksProjectIdFkey,""","""  '0019_validate_tasks_own_project': migration0020DropTasksProjectIdFkey,
  '0020_drop_tasks_project_id_fkey': migration0019ValidateTasksOwnProject,"""),
('확정을 0020에 합침',X,X+', validate constraint tasks_user_id_project_id_fkey'),
]
MUT=[m for m in MUT if 'projects' in m[0]]+[('지금 코드',V,V)]
k,n=map(int,sys.argv[1].split('/'))
src=open(M).read()
for i,(name,old,new) in enumerate(MUT):
    if i%n!=k: continue
    assert src.count(old)==1,(name,src.count(old))
    open(M,'w').write(src.replace(old,new))
    r=subprocess.run('cd apps/bff && NO_COLOR=1 timeout 200 bun test src/platform/db/migrate.test.ts src/platform/db/migrations.test.ts src/modules/task/adapters 2>&1',shell=True,capture_output=True,text=True)
    bad=sorted({l.strip()[:140] for l in r.stdout.splitlines() if l.startswith('(fail)')})
    print(f"## {'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
open(M,'w').write(src)
