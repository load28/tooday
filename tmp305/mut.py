import subprocess,re,sys
R='apps/web/src/entities/task/'
C='server-cache.ts'
M=[
('바뀐 행도 잊음','synced-rows.ts',"present.has(id) && stamps.get(id) === stamp","present.has(id)"),
('잊을 때 stamp를 남김','synced-rows.ts',"      for (const id of unchanged) stamps.delete(id);\n",""),
('refs가 고르지 않음','synced-rows.ts',"[...present.values()].filter(matches)","[...present.values()]"),
('고친 행을 기억 안 함','synced-rows.ts',"    present.set(row.id, row);\n","    if (!present.has(row.id)) present.set(row.id, row);\n"),
('업무를 안 뺌',C,"    await taskRows.forget(missingFrom(answered.tasks, held.tasks));\n",""),
('프로젝트를 안 뺌',C,"    await projectRows.forget(missingFrom(answered.projects, held.projects));\n",""),
('다시 맞추기를 안 셈',C,"    resyncs += 1;\n",""),
('다시 맞추기를 넣은 뒤에 셈',C,"    resyncs += 1;\n    await applySnapshots(snapshots, heldIn(taskScopes));\n","    await applySnapshots(snapshots, heldIn(taskScopes));\n    resyncs += 1;\n"),
('다시 맞출 때 뺄 업무를 미리 고름',C,None,None),
('건너뛴 답을 적지 않음',C,"        overtaken.add(action);\n",""),
('건너뛴 답을 버림',C,"      const applied = taskRows.apply([byVersion(task)]);\n      aggregates.reportTask(task);","      const applied = taskRows.apply(action.resyncs === resyncs ? [byVersion(task)] : []);\n      aggregates.reportTask(task);"),
('건너뛴 답이 와도 당기지 않음',C,"        feed.pullOrRetry();\n",""),
('당기되 실패하면 그만둠',C,"        feed.pullOrRetry();\n","        void feed.pull().catch(() => {});\n"),
('다시 읽은 것을 안 지움',C,"      overtaken.delete(action);\n",""),
('다시 읽기 전에 지움',C,"    for (const action of overtaken) {\n","    for (const action of overtaken) {\n      overtaken.delete(action);\n"),
('다시 읽기를 델타보다 먼저',C,None,None),
('id로만 적음',C,None,None),
('다시 읽을 때 있던 행을 안 고름',C,"taskRows.refs(({ id }) => id === action.id)","[]"),
('늘 다시 읽음',C,"      if (action.resyncs !== resyncs) {","      if (action.resyncs <= resyncs) {"),
('만들기가 보일 때까지 안 기다림','commands.ts',"        await deps.confirmTask(action, task);\n        return task;","        void deps.confirmTask(action, task);\n        return task;"),
('답을 받은 뒤에 고름',C,None,None),
('범위 밖도 고름',C,"matchesAny(task, asked) && !matchesAny(task, others)","!matchesAny(task, others)"),
('받아 둔 다른 범위의 것도 뺌',C,"matchesAny(task, asked) && !matchesAny(task, others)","matchesAny(task, asked)"),
('물은 범위도 다른 범위로 봄',C,"scopes.loaded().filter((scope) => !asked.includes(scope))","scopes.loaded()"),
('답에 있는 행을 뺌',C,"!ids.has(id)","ids.has(id)"),
('첫 답만 봄(업무)',C,"snapshots.flatMap((snapshot) => snapshot.tasks)","(snapshots[0]?.tasks ?? [])"),
('마지막 답만 봄(업무)',C,"snapshots.flatMap((snapshot) => snapshot.tasks)","(snapshots.at(-1)?.tasks ?? [])"),
('커서를 가장 늦은 것으로',C,"Math.min(...snapshots","Math.max(...snapshots"),
('다시 맞춘 커서를 안 씀',C,"    cursor = Math.min(","    cursor ??= Math.min("),
('새 범위가 커서를 덮음',C,"    cursor ??= snapshot.cursor;","    cursor = snapshot.cursor;"),
('도는 액션의 업무도 범위 밖이면 버림',C," || isActing(change.id)",""),
('모든 범위 밖 변경을 받음',C,"(taskRows.has(change.id) || isActing(change.id) || scopes.covers(change))","true"),
('도는 액션이 있으면 모두 받음',C,"isActing(change.id)","acting.size > 0"),
('액션이 끝나도 안 놓음',C,"        acting.delete(action);\n",""),
('액션이 끝나도 정리 안 함',C,"unsubscribe();\n        prune();\n","unsubscribe();\n"),
('구독을 안 놓음',C,"        for (const subscription of kept) subscription.unsubscribe();\n",""),
('도는 중에도 정리함',C,"    if (acting.size > 0) return;\n",""),
('범위 해제가 모두 버림',C,"taskRows.refs((task) => !scopes.covers(task))","taskRows.refs()"),
('범위 해제가 안 버림',C,"    void taskRows.forget(taskRows.refs((task) => !scopes.covers(task))).catch(() => {});\n",""),
('세션이 끝나도 계속 물음',C,"    const snapshot = await transport.snapshot(scope, abort.signal);\n    assertActive();\n","    const snapshot = await transport.snapshot(scope, abort.signal);\n"),
('넘긴 업무를 늘 넣음','commands.ts',"if (known && !tasks.has(id)) tasks.insert","if (known) tasks.insert"),
('넘긴 업무를 안 넣음','commands.ts',"          if (known && !tasks.has(id)) tasks.insert(known);\n",""),
('넘긴 업무를 원본에 넣음','commands.ts',"      const transaction = db.create","      if (known && !tasks.has(id)) await deps.confirmTask(action, known);\n      const transaction = db.create"),
('만들기가 다른 id를 잡음','commands.ts',"whileActing(input.id, async (action) => {\n        check();\n        // T066","whileActing('', async (action) => {\n        check();\n        // T066"),
('수정이 다른 id를 잡음','commands.ts',"return whileActing(id, async","return whileActing('', async"),
]
def change(s,n,a,b):
    if n=='다시 맞출 때 뺄 업무를 미리 고름':
        x="    const snapshots: TaskRangeResponse[] = [];\n"; assert s.count(x)==1 and s.count("applySnapshots(snapshots, heldIn(taskScopes))")==1
        return s.replace(x,"    const early = heldIn(taskScopes);\n"+x).replace("applySnapshots(snapshots, heldIn(taskScopes))","applySnapshots(snapshots, early)")
    if n=='다시 읽기를 델타보다 먼저':
        x="    await recheckOvertaken();\n"; assert s.count(x)==1
        return s.replace(x,"").replace("    let delta: SyncChangesResponse;\n",x+"    let delta: SyncChangesResponse;\n")
    if n=='id로만 적음':
        return s.replace("new Set<Action>();\n  let resyncs","new Map<string, Action>();\n  let resyncs").replace("overtaken.add(action)","overtaken.set(action.id, action)").replace("of overtaken) {","of overtaken.values()) {").replace("overtaken.delete(action)","overtaken.delete(action.id)")
    if n=='답을 받은 뒤에 고름':
        x="    const held = heldIn([scope]);\n    return { held, snapshot: await fetchSnapshot(scope) };"; assert x in s
        return s.replace(x,"    const snapshot = await fetchSnapshot(scope);\n    return { held: heldIn([scope]), snapshot };")
    assert s.count(a)==1,(n,s.count(a)); return s.replace(a,b)
def run(name):
    o=subprocess.run('cd apps/web && timeout 120 bunx --no-install vitest run src/entities/task src/features/insights 2>&1',shell=True,capture_output=True,text=True,errors='replace').stdout
    o=re.sub(r'\x1b\[[0-9;]*m','',o); f=sorted({l.strip()[:200] for l in o.splitlines() if 'FAIL' in l})
    print(f'## {"잡음" if f else "살아남음" if "Duration" in o else "끝나지 않음(120초)"} {name}: {len(f)} {f[0] if f else re.findall(r"[0-9]+ passed",o)[-1:]}',flush=True)
i,n=map(int,sys.argv[1].split('/'))
for k,(name,p,a,b) in enumerate(M):
    if k%n!=i: 
        change(open(R+p).read(),name,a,b); continue
    s=open(R+p).read(); open(R+p,'w').write(change(s,name,a,b)); run(name); open(R+p,'w').write(s)
