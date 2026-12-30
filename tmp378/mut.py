import subprocess
R='apps/web/src/entities/task/row-actions.ts';T='apps/web/src/features/today/today-screen.tsx';I='apps/web/src/features/insights/insights-screen.tsx'
M=[('바꾸지 않음',R,'dismissFailure();','dismissFailure();'),
('앞 실행의 실패도 알림',R,'if (isLatest()) hasFailed','hasFailed'),
('앞 실행이 끝나도 도는 중을 지움',R,'if (isLatest()) runs.set','runs.set'),
('시작할 때 안 내림',R,'      dismissFailure();\n',''),
('실패를 안 알림',R,'hasFailed.set(() => true)','hasFailed.set(() => false)'),
('어느 업무든 마지막 실행만',R,'runs.get().get(taskId) === thisRun','[...runs.get().values()].at(-1) === thisRun'),
('업무를 안 가림',R,'const isLatest =','taskId = "x"; const isLatest ='),
('도는 업무를 하나만 기억',R,'new Map(current).set(taskId, thisRun)','new Map([[taskId, thisRun]])'),
('끝나면 모두 지움',R,'runs.set((current) => withoutRun(current, taskId))','runs.set(() => new Map())'),
('끝나도 안 지움',R,'        if (isLatest()) runs.set((current) => withoutRun(current, taskId));\n',''),
('실패할 때만 지움(절반)',R,'await action();\n','await action();\n        return;\n'),
('action을 try 밖에서 부름',R,'      try {\n        await action();','      const running = action();\n      try {\n        await running;'),
('성공하면 실패를 지움',R,'        await action();\n','        await action();\n        dismissFailure();\n'),
('훅: 그릴 때마다 새로 만듦',R,'useState(createTaskRowActions)','[createTaskRowActions()]'),
('오늘: 마지막 mutation만(main)',T,'{hasFailed ?','{setTaskStatus.isError ?'),
('오늘: 업무 대신 날마다',T,'run(task.id,','run(task.date,'),
('오늘: 누를 때마다 다른 열쇠',T,'run(task.id,','run(crypto.randomUUID(),'),
('오늘: run을 안 거침(절반)',T,'void run(task.id, () => setTaskStatus.mutateAsync({ taskId: task.id, status }));','setTaskStatus.mutate({ taskId: task.id, status });'),
('오늘: 도는 줄을 못 누름',T,'    void run(task.id','    if (runningTaskIds.includes(task.id)) return;\n    void run(task.id'),
('인사이트: 저절로 안 내림',I,'setTimeout(dismissFailure, ACTION_ERROR_NOTICE_MS)','setTimeout(() => {}, ACTION_ERROR_NOTICE_MS)'),
('인사이트: 도는 줄을 안 잠금',I,'[...runningTaskIds, ...outdatedTaskIds]','[...outdatedTaskIds]'),
('인사이트: 마지막 mutation만',I,'{hasFailed ? (','{moveTaskToDate.isError || setTaskStatus.isError ? ('),
('인사이트: 완료만 run을 안 거침(절반)',I,"void run(taskId, () => setTaskStatus.mutateAsync({ taskId, status: 'done', task: overdueTask(taskId) }))","setTaskStatus.mutate({ taskId, status: 'done', task: overdueTask(taskId) })"),
('인사이트: 오늘로만 run을 안 거침(절반)',I,"void run(taskId, () => moveTaskToDate.mutateAsync({ taskId, date: readToday(), task: overdueTask(taskId) }))","moveTaskToDate.mutate({ taskId, date: readToday(), task: overdueTask(taskId) })"),
]
for name,f,a,b in M:
    src=open(f).read(); out=src.replace(a,b)
    if a not in src: print('## 못 찾음',name,flush=True); continue
    if 'runningTaskIds.includes' in b: out=out.replace('{ run, hasFailed }','{ run, hasFailed, runningTaskIds }')
    if '훅:' in name: out=out.replace("import { useState } from 'react';\n",'')
    open(f,'w').write(out)
    try: r=subprocess.run('cd apps/web && NO_COLOR=1 timeout -k 5 200 node_modules/.bin/vitest run src/entities/task/row-actions.test.ts src/features/today src/features/insights',shell=True,capture_output=True,text=True,errors='replace')
    finally: open(f,'w').write(src)
    bad=sorted({l.strip()[:140] for l in (r.stdout+r.stderr).splitlines() if ' FAIL ' in l})
    print(f"## {'잡음' if r.returncode else '통과'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
