import subprocess,re,sys
R='apps/web/src/entities/task/'
C='server-cache.ts'
M=[
('바뀐 행도 잊음','synced-rows.ts',"present.has(id) && stamps.get(id) === stamp","present.has(id)"),
('잊을 때 stamp를 남김','synced-rows.ts',"      for (const id of unchanged) stamps.delete(id);\n",""),
('refs가 고르지 않음','synced-rows.ts',"[...present.values()].filter(matches)","[...present.values()]"),
('고친 행을 기억 안 함','synced-rows.ts',"    present.set(row.id, row);\n","    if (!present.has(row.id)) present.set(row.id, row);\n"),
('업무를 안 뺌',C,"    await taskRows.forget(gone.tasks);\n",""),
('프로젝트를 안 뺌',C,"    await projectRows.forget(gone.projects);\n",""),
('답을 받은 뒤에 고름',C,None,None),
('범위 밖도 고름',C,"matchesAny(task, asked) && !matchesAny(task, others)","!matchesAny(task, others)"),
('받아 둔 다른 범위의 것도 뺌',C,"matchesAny(task, asked) && !matchesAny(task, others)","matchesAny(task, asked)"),
('물은 범위도 다른 범위로 봄',C,"scopes.loaded().filter((scope) => !asked.includes(scope))","scopes.loaded()"),
('답에 있는 행을 뺌',C,"!ids.has(id)","ids.has(id)"),
('첫 답만 봄(업무)',C,"snapshots.flatMap((snapshot) => snapshot.tasks)","(snapshots[0]?.tasks ?? [])"),
('마지막 답만 봄(업무)',C,"snapshots.flatMap((snapshot) => snapshot.tasks)","(snapshots.at(-1)?.tasks ?? [])"),
('커서를 가장 늦은 것으로',C,"Math.min(...snapshots.map((snapshot) => snapshot.cursor))","Math.max(...snapshots.map((snapshot) => snapshot.cursor))"),
('다시 맞춘 커서를 안 씀',C,"    cursor = earliestCursor(answer);\n","    cursor ??= earliestCursor(answer);\n"),
('새 범위가 커서를 덮음',C,"    cursor ??= earliestCursor(answer);\n","    cursor = earliestCursor(answer);\n"),
('도는 액션의 업무도 범위 밖이면 버림',C," || isActing(change.id)",""),
('모든 범위 밖 변경을 받음',C,"(taskRows.has(change.id) || isActing(change.id) || scopes.covers(change))","true"),
('도는 액션이 있으면 모두 받음',C,"isActing(change.id)","acting.size > 0"),
('액션이 끝나도 안 놓음',C,"      return () => {\n        acting.delete(action);\n","      return () => {\n"),
('준비가 실패하면 안 놓음',C,"        b.unsubscribe();\n        acting.delete(action);\n        throw error;","        b.unsubscribe();\n        throw error;"),
('도는 중에도 정리함',C,"    if (acting.size > 0) return;\n",""),
('범위 해제가 모두 버림',C,"taskRows.refs((task) => !scopes.covers(task))","taskRows.refs()"),
('범위 해제가 안 버림',C,"    void taskRows.forget(taskRows.refs((task) => !scopes.covers(task))).catch(() => {});\n",""),
('세션이 끝나도 계속 물음',C,"      snapshots.push(await transport.snapshot(scope, abort.signal));\n      assertActive();\n","      snapshots.push(await transport.snapshot(scope, abort.signal));\n"),
('넘긴 업무를 늘 넣음','commands.ts',"if (known && !tasks.has(id)) tasks.insert","if (known) tasks.insert"),
('넘긴 업무를 안 넣음','commands.ts',"          if (known && !tasks.has(id)) tasks.insert(known);\n",""),
('넘긴 업무를 원본에 넣음','commands.ts',"      const transaction = db.create","      if (known && !tasks.has(id)) await deps.confirmTask(known);\n      const transaction = db.create"),
('만들기가 다른 id를 잡음','commands.ts',"whileRetained(input.id, async () => {\n        check();\n        // T066","whileRetained('', async () => {\n        check();\n        // T066"),
('수정이 다른 id를 잡음','commands.ts',"return whileRetained(id, async","return whileRetained('', async"),
]
def change(s,n,a,b):
    if n=='답을 받은 뒤에 고름':
        i=s.index("    const held = {\n"); j=s.index("    const snapshots: TaskRangeResponse[] = [];\n",i); h=s[i:j]
        s=s[:i]+s[j:]; k=s.index("    const answered = {"); return s[:k]+h+s[k:]
    assert s.count(a)==1,(n,s.count(a)); return s.replace(a,b)
def run(name):
    o=subprocess.run('cd apps/web && timeout 120 bunx --no-install vitest run src/entities/task src/features/insights 2>&1',shell=True,capture_output=True,text=True,errors='replace').stdout
    o=re.sub(r'\x1b\[[0-9;]*m','',o); f=sorted({l.strip()[:200] for l in o.splitlines() if 'FAIL' in l})
    print(f'## {"잡음" if f else "살아남음"} {name}: {len(f)} {f[0] if f else re.findall(r"[0-9]+ passed",o)[-1:]}',flush=True)
i,n=map(int,sys.argv[1].split('/'))
for k,(name,p,a,b) in enumerate(M):
    if k%n!=i: 
        change(open(R+p).read(),name,a,b); continue
    s=open(R+p).read(); open(R+p,'w').write(change(s,name,a,b)); run(name); open(R+p,'w').write(s)
