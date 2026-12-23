import subprocess,re,sys
R='apps/web/src/entities/task/'
M=[
('바뀐 행도 잊음','synced-rows.ts',"present.has(id) && stamps.get(id) === stamp","present.has(id)"),
('잊을 때 stamp를 남김','synced-rows.ts',"      for (const id of unchanged) stamps.delete(id);\n",""),
('스냅샷이 업무를 안 뺌','server-cache.ts',"    await taskRows.forget(gone.tasks);\n",""),
('스냅샷이 프로젝트를 안 뺌','server-cache.ts',"    await projectRows.forget(gone.projects);\n",""),
('답을 받은 뒤에 고름','server-cache.ts',"""    const held = { tasks: taskRows.refs((task) => matchesScope(task, scope)), projects: projectRows.refs() };
    const snapshot = await transport.snapshot(scope, abort.signal);
""","""    const snapshot = await transport.snapshot(scope, abort.signal);
    const held = { tasks: taskRows.refs((task) => matchesScope(task, scope)), projects: projectRows.refs() };
"""),
('범위 밖도 고름','server-cache.ts',"taskRows.refs((task) => matchesScope(task, scope))","taskRows.refs()"),
('있는 행을 뺌','server-cache.ts',"!ids.has(id)","ids.has(id)"),
('범위 해제가 모두 버림','server-cache.ts',"taskRows.refs((task) => !scopes.covers(task))","taskRows.refs()"),
('범위 해제가 안 버림','server-cache.ts',"    void taskRows.forget(taskRows.refs((task) => !scopes.covers(task))).catch(() => {});\n",""),
('넘긴 업무를 늘 넣음','commands.ts',"if (known && !tasks.has(id)) tasks.insert","if (known) tasks.insert"),
('넘긴 업무를 안 넣음','commands.ts',"          if (known && !tasks.has(id)) tasks.insert(known);\n",""),
('넘긴 업무를 원본에 넣음','commands.ts',"      const transaction = db.create","      if (known && !tasks.has(id)) await deps.confirmTask(known);\n      const transaction = db.create"),
('refs가 고르지 않음','synced-rows.ts',"[...present.values()].filter(matches)","[...present.values()]"),
('고친 행을 기억 안 함','synced-rows.ts',"    present.set(row.id, row);\n","    if (!present.has(row.id)) present.set(row.id, row);\n"),
]
def run(name):
    o=subprocess.run('cd apps/web && timeout 120 bunx --no-install vitest run src/entities/task src/features/insights 2>&1',shell=True,capture_output=True,text=True,errors='replace').stdout
    f=sorted({re.sub(r'\x1b\[[0-9;]*m','',l).strip()[:170] for l in o.splitlines() if 'FAIL' in l})
    print(f'## {"잡음" if f else "살아남음"} {name}: {len(f)} {f[0] if f else re.findall(r"[0-9]+ passed",o)[-1:]}',flush=True)
if __name__=='__main__':
    run('기준')
    for n,p,a,b in M:
        s=open(R+p).read(); assert s.count(a)==1,(n,s.count(a))
        open(R+p,'w').write(s.replace(a,b)); run(n); open(R+p,'w').write(s)
