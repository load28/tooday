import subprocess,sys
R='apps/web/src/entities/task/row-actions.ts';T='apps/web/src/features/today/today-screen.tsx';I='apps/web/src/features/insights/insights-screen.tsx'
M=[('그대로',R,'dismissFailure();','dismissFailure();'),
('마지막인지 대신 도는지만 봄',R,'runs.get().get(taskId) === thisRun','runs.get().has(taskId)'),
('실패만 마지막을 안 봄',R,'if (isLatest()) hasFailed','if (runs.get().has(taskId)) hasFailed'),
('지울 때만 마지막을 안 봄',R,'if (isLatest()) runs.set','if (runs.get().has(taskId)) runs.set'),
('다른 업무가 돌면 안 알림',R,'if (isLatest()) hasFailed','if (isLatest() && runs.get().size === 1) hasFailed'),
('같은 업무를 다시 누르면 도는 것을 버림',R,'      runs.set((current) => new Map(current).set(taskId, thisRun));','      if (!runs.get().has(taskId)) runs.set((current) => new Map(current).set(taskId, thisRun));'),
('실패가 남아 있을 때만 안 내림: 도는 것이 있으면',R,'      dismissFailure();\n','      if (runs.get().size === 0) dismissFailure();\n'),
('훅이 실패를 구독하지 않음',R,'hasFailed: useSelector(hasFailed)','hasFailed: hasFailed.get()'),
('훅이 도는 업무를 구독하지 않음',R,'const running = useSelector(runs);','const running = runs.get();'),
('인사이트: 타이머를 안 지움',I,'    return () => clearTimeout(timer);\n',''),
('인사이트: 오늘로가 안 잠김(절반)',I,'pendingTaskIds={pendingTaskIds}','pendingTaskIds={new Set(outdatedTaskIds)}'),
('인사이트: 두 액션이 다른 열쇠',I,"void run(taskId, () => setTaskStatus","void run(`${taskId}:s`, () => setTaskStatus"),
('오늘: 완료할 때만 run',T,'    void run(task.id, () => setTaskStatus.mutateAsync({ taskId: task.id, status }));',"    if (status === 'todo') setTaskStatus.mutate({ taskId: task.id, status });\n    else void run(task.id, () => setTaskStatus.mutateAsync({ taskId: task.id, status }));"),
]
i,k=map(int,sys.argv[1:3])
for name,f,a,b in M[i::k]:
    src=open(f).read()
    if a not in src: print('## 못 찾음',name,flush=True); continue
    open(f,'w').write(src.replace(a,b))
    try: r=subprocess.run('cd apps/web && NO_COLOR=1 timeout -k 5 200 node_modules/.bin/vitest run src/entities/task/row-actions.test.ts src/features/today src/features/insights',shell=True,capture_output=True,text=True,errors='replace')
    finally: open(f,'w').write(src)
    bad=sorted({l.strip()[:140] for l in (r.stdout+r.stderr).splitlines() if ' FAIL ' in l})
    print(f"## {'잡음' if r.returncode else '통과'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
