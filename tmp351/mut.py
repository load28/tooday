import subprocess,re
T='apps/bff/src/modules/task/adapters/memory/tasks.ts'
M='apps/bff/src/platform/db/migrations.ts'
MU=[('잠금을 뺌',M,'lock table projects in share row exclusive mode','select 1'),
('약하게',M,'projects in share row exclusive mode','projects in row share mode'),
('강하게(EXCLUSIVE)',M,'projects in share row exclusive mode','projects in exclusive mode'),
('강하게(ACCESS EXCLUSIVE)',M,'projects in share row exclusive mode','projects in access exclusive mode'),
('tasks를 잠금',M,'lock table projects in','lock table tasks in'),
('둘 다 tasks 먼저',M,'lock table projects in','lock table tasks, projects in'),
('원본',M,'lock table projects in','lock table projects in'),
('projects, tasks 함께',M,'lock table projects in','lock table projects, tasks in')]
for n,f,a,b in MU:
    s=open(f).read(); assert s.count(a)==1,(n,s.count(a))
    open(f,'w').write(s.replace(a,b))
    r=subprocess.run('cd apps/bff && export PG_TEST_URL=${PG_TEST_URL%/*}/m$RANDOM$RANDOM && NO_COLOR=1 timeout 200 bun test src/platform/db/migrate.test.ts src/platform/db/migrations.test.ts',shell=True,executable='/bin/bash',capture_output=True,text=True)
    open(f,'w').write(s); o=r.stdout+r.stderr
    print('## [mut]','잡음' if r.returncode else '살아남음',n,'|',' // '.join(l[:120] for l in o.splitlines() if l.startswith('(fail)'))[:300],flush=True)
