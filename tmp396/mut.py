import subprocess,sys
A='apps/bff/src/modules/task/adapters/'
T=A+'tasks-in-scope.ts';R='apps/bff/src/modules/task/router.ts';M=A+'memory/sync-reader.ts';Q=A+'sql/sync-reader.ts'
TEST='cd apps/bff && NO_COLOR=1 timeout -k 5 300 bun test src/modules/task src/task.test.ts src/task-sync.test.ts src/compressed-lists.test.ts src/user-read-turns.test.ts'
RG="return reads.listRange({ userId, from: scope.from, to: scope.to });"
S="scope: { kind: 'range', ...input }"
MU=[
('기간을 안 읽음',T,RG,"return [];"),
('기간의 끝을 시작으로',T,"to: scope.to","to: scope.from"),
('기간의 시작을 끝으로',T,"from: scope.from","from: scope.to"),
('프로젝트를 안 읽음',T,"return reads.listByProject({ userId, projectId: scope.projectId });","return [];"),
('프로젝트를 기간으로 읽음',T,"return reads.listByProject({ userId, projectId: scope.projectId });","return reads.listRange({ userId, from: '2000-01-01', to: '2100-01-01' });"),
('업무 하나를 안 읽음',T,"return task ? [task] : [];","return [];"),
('없는 업무를 null로 담음',T,"return task ? [task] : [];","return [task as Task];"),
('projects가 업무까지 읽음',T,"    case 'projects':\n      return [];","    case 'projects':\n      return reads.listRange({ userId, from: '2000-01-01', to: '2100-01-01' });"),
('task.range가 프로젝트만',R,S,"scope: { kind: 'projects' }"),
('task.range가 첫날만',R,S,"scope: { kind: 'range', from: input.from, to: input.from }"),
('메모리만 업무를 안 읽음',M,"tasksInScope(this.tasks, { userId, scope })","Promise.resolve([] as never[])"),
('메모리의 커서를 나중에 읽음',M,"    const cursor = this.db.currentSyncSeq(userId);\n    const [tasks, projects] = await Promise.all([\n      tasksInScope(this.tasks, { userId, scope }),\n      this.projects.listByUser(userId),\n    ]);\n","    const [tasks, projects] = await Promise.all([\n      tasksInScope(this.tasks, { userId, scope }),\n      this.projects.listByUser(userId),\n    ]);\n    const cursor = this.db.currentSyncSeq(userId);\n"),
('메모리의 프로젝트를 나중에 읽음',M,"    const [tasks, projects] = await Promise.all([\n      tasksInScope(this.tasks, { userId, scope }),\n      this.projects.listByUser(userId),\n    ]);\n","    const tasks = await tasksInScope(this.tasks, { userId, scope });\n    const projects = await this.projects.listByUser(userId);\n"),
('SQL만 업무를 안 읽음',Q,"await tasksInScope(new SqlTaskReader(trx), { userId, scope })","[] as never[]"),
('SQL이 업무를 스냅샷 밖에서 읽음',Q,"new SqlTaskReader(trx), { userId, scope }","new SqlTaskReader(this.db), { userId, scope }"),
]
def run():
    r=subprocess.run(TEST,shell=True,capture_output=True,text=True,errors='replace');o=r.stdout+r.stderr
    return r.returncode,sorted({l.strip()[:120] for l in o.splitlines() if l.startswith('(fail)')})
print('M| 변이 없음',run(),flush=True)
for n,f,a,b in MU:
    s=open(f).read()
    if s.count(a)!=1: print('M| 못 찾음',n,s.count(a)); continue
    open(f,'w').write(s.replace(a,b)); c,bad=run(); open(f,'w').write(s)
    print(f"M| {'잡음' if c else '살아남음'}: {n} | {len(bad)} | {' // '.join(bad[:4])}",flush=True)
