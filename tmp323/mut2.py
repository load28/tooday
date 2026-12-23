import subprocess,re
R='apps/web/src/entities/task/'
C='server-cache.ts'
M=[
('만들기의 건너뛴 답은 안 맞춤',C,"if (action.resyncs !== resyncs) {","if (action.resyncs !== resyncs && task.version > 1) {"),
('다시 읽을 때 프로젝트를 안 고름',C,"{ tasks: taskRows.refs(({ id }) => id === action.id), projects: projectRows.refs() }","{ tasks: taskRows.refs(({ id }) => id === action.id), projects: [] }"),
('액션을 프로젝트를 연 뒤에 등록',C,"      acting.add(action);\n      try {\n        await openCollection(projects);\n","      try {\n        await openCollection(projects);\n        acting.add(action);\n"),
('커서를 다시 읽은 뒤에 옮김',C,"    cursor = delta.cursor;\n    await recheckOvertaken();\n","    await recheckOvertaken();\n    cursor = delta.cursor;\n"),
('첫 답의 커서만 씀',C,"Math.min(...snapshots.map((snapshot) => snapshot.cursor))","snapshots[0]?.cursor ?? 0"),
('빼기를 안 기다림',C,"    await taskRows.forget(missingFrom(answered.tasks, held.tasks));","    void taskRows.forget(missingFrom(answered.tasks, held.tasks));"),
('다시 읽기는 첫 업무만',C,"      overtaken.delete(action);\n","      overtaken.delete(action);\n      break;\n"),
('다시 읽는 업무를 모두 비움',C,"      overtaken.delete(action);\n","      overtaken.clear();\n"),
('다시 맞추면 앞의 다시 읽기를 잊음',C,"    resyncs += 1;\n","    resyncs += 1;\n    overtaken.clear();\n"),
('도는 액션은 마지막 것만 봄',C,"[...acting].some((action) => action.id === id)","[...acting].at(-1)?.id === id"),
('프로젝트를 새 답의 것으로 안 넣음',C,"{ row: project, stamp: snapshot.cursor }","{ row: project, stamp: 0 }"),
('넣은 뒤에 뺌',C,None,None),
]
def change(s,n,a,b):
    if n=='넣은 뒤에 뺌':
        x="    await taskRows.forget(missingFrom(answered.tasks, held.tasks));\n    await projectRows.forget(missingFrom(answered.projects, held.projects));\n"
        y="      await projectRows.apply(snapshot.projects.map((project) => ({ row: project, stamp: snapshot.cursor })));\n    }\n"
        assert s.count(x)==1 and s.count(y)==1
        return s.replace(x,"").replace(y,y+x)
    assert s.count(a)==1,(n,s.count(a)); return s.replace(a,b)
for name,p,a,b in M:
    s=open(R+p).read(); open(R+p,'w').write(change(s,name,a,b))
    o=subprocess.run('cd apps/web && timeout 120 bunx --no-install vitest run src/entities/task src/features/insights 2>&1',shell=True,capture_output=True,text=True,errors='replace').stdout
    o=re.sub(r'\x1b\[[0-9;]*m','',o); f=sorted({l.strip()[:200] for l in o.splitlines() if 'FAIL' in l})
    print(f'## {"잡음" if f else "살아남음" if "Duration" in o else "끝나지 않음"} {name}: {len(f)} {f[:1]}',flush=True)
    open(R+p,'w').write(s)
