import subprocess
A='apps/bff/src/modules/task/adapters/';T=A+'tasks-in-scope.ts';R='apps/bff/src/modules/task/router.ts';M=A+'memory/sync-reader.ts';Q=A+'sql/sync-reader.ts'
def sh(c):
    r=subprocess.run(c,shell=True,capture_output=True,text=True,errors='replace');return r.returncode,r.stdout+r.stderr
TSC='cd apps/bff && ../../node_modules/.bin/tsc --noEmit'
NEAR='cd apps/bff && NO_COLOR=1 timeout -k 5 300 bun test src/modules/task src/task.test.ts src/task-sync.test.ts src/compressed-lists.test.ts src/user-read-turns.test.ts src/request-input.test.ts'
ALL='cd apps/bff && NO_COLOR=1 timeout -k 5 600 bun test'
TASK="    case 'task': {\n      const task = await reads.findById({ userId, id: scope.id });\n      return task ? [task] : [];\n    }\n"
PROJ="    case 'project':\n      return reads.listByProject({ userId, projectId: scope.projectId });\n"
RNG="    case 'range':\n      return reads.listRange({ userId, from: scope.from, to: scope.to });\n"
PS="    case 'projects':\n      return [];\n"
DEF="    default:\n      return [];\n"
SNAP="tasksInScope(this.tasks, { userId, scope })"
MU=[
('case task를 지움',T,TASK,''),('case project를 지움',T,PROJ,''),('case range를 지움',T,RNG,''),('case projects를 지움',T,PS,''),
('case task를 default 빈 목록으로',T,TASK+PS,DEF),('case project를 default 빈 목록으로',T,PROJ+TASK+PS,TASK+DEF),('case range를 default 빈 목록으로',T,RNG,'',(PS,DEF)),
('default만 둠(같은 답)',T,PS,DEF),
('없는 업무를 그대로 담음',T,"return task ? [task] : [];","return [task];"),
('업무 하나를 사용자 없이',T,"findById({ userId, id: scope.id })","findById({ id: scope.id })"),
('range의 to를 빠뜨림',T,"from: scope.from, to: scope.to","from: scope.from"),
('읽기 전에 한 턴 쉼',T,"  switch (scope.kind) {","  await null;\n  switch (scope.kind) {"),
('업무 하나만 한 턴 쉼',T,"      const task = await","      await null;\n      const task = await"),
('task.range의 kind를 빠뜨림',R,"{ kind: 'range', ...input }","{ ...input }"),
('task.range의 끝날만',R,"{ kind: 'range', ...input }","{ kind: 'range', from: input.to, to: input.to }"),
('task.snapshot이 늘 projects',R,"scope: input }","scope: { kind: 'projects' } }"),
('메모리: 프로젝트를 먼저 기다림',M,"    const cursor = this.db","    const early = await this.projects.listByUser(userId);\n    const cursor = this.db",("this.projects.listByUser(userId)]);\n    return { tasks","early]);\n    return { tasks")),
('SQL: 프로젝트를 스냅샷 밖에서',Q,"new SqlProjectReader(trx).listByUser(userId)","new SqlProjectReader(this.db).listByUser(userId)"),
('SQL: read committed',Q,"'repeatable read'","'read committed'"),
('SQL: 커서를 먼저 읽음(같은 스냅샷)',Q,"      const cursor = await currentSyncSeq(trx, userId);\n      return { tasks, projects, cursor };","      return { tasks, projects, cursor };",("      const tasks = await tasksInScope","      const cursor = await currentSyncSeq(trx, userId);\n      const tasks = await tasksInScope")),
]
def fails(o): return sorted({l.strip()[:110] for l in o.splitlines() if l.startswith('(fail)')})
c,o=sh(TSC);print('M| 변이 없음 tsc',c,flush=True);c,o=sh(NEAR);print('M| 변이 없음 test',c,fails(o),flush=True)
n=dict(type=0,test=0,live=0)
for name,f,*r in MU:
    prs=[(r[0],r[1])]+list(r[2:]);s=t=open(f).read()
    for a,b in prs:
        if t.count(a)!=1: print('M| 못 찾음',name,t.count(a),flush=True)
        t=t.replace(a,b)
    open(f,'w').write(t)
    tc,to=sh(TSC);code,out=sh(NEAR);b=fails(out);full=''
    if code==0 and tc==0: code,out=sh(ALL);b=fails(out);full=' (전체 테스트)'
    open(f,'w').write(s)
    k='type' if tc else 'test' if code else 'live';n[k]+=1
    e=[l[:150] for l in to.splitlines() if 'error TS' in l][:2]
    print(f"M| {k}: {name} | tsc {tc} {e} | 테스트 {'잡음' if code else '통과'} {len(b)}{full} {b[:3]}",flush=True)
print('M|',n)
