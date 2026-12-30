R='apps/web/src/entities/task/row-actions.ts';T='apps/web/src/features/today/today-screen.tsx';I='apps/web/src/features/insights/insights-screen.tsx'
TEST='cd apps/web; vitest run src/entities/task/row-actions.test.ts src/features/today src/features/insights'
MUTANTS=[('바꾸지 않음',R,'dismissFailure();','dismissFailure();'),
('앞 실행의 실패도 알림',R,'if (isLatest()) hasFailed','hasFailed'),
('앞 실행이 끝나도 지움',R,'if (isLatest()) runs.set','runs.set'),
('시작할 때 안 내림',R,'      dismissFailure();\n',''),
('실패를 안 알림',R,'hasFailed.set(() => true)','hasFailed.set(() => false)'),
('어느 업무든 마지막 실행만',R,'runs.get().get(taskId) === run','[...runs.get().values()].at(-1) === run'),
('업무를 안 가림',R,'const isLatest = () => runs.get().get(taskId) === run;','taskId = "x"; const isLatest = () => runs.get().get(taskId) === run;'),
('도는 업무를 하나만 기억',R,'new Map(current).set(taskId, run)','new Map([[taskId, run]])'),
('action을 try 밖에서 부름',R,'      try {\n        await action();','      const running = action();\n      try {\n        await running;'),
('성공하면 실패를 지움',R,'        await action();\n','        await action();\n        dismissFailure();\n'),
('오늘: 마지막 mutation만(main)',T,'{hasFailed ?','{setTaskStatus.isError ?'),
('오늘: 업무 대신 날마다',T,'run(task.id,','run(task.date,'),
('인사이트: 저절로 안 내림',I,'setTimeout(dismissFailure, ACTION_ERROR_NOTICE_MS)','setTimeout(() => {}, ACTION_ERROR_NOTICE_MS)'),
('인사이트: 도는 행을 안 잠금',I,'[...runningTaskIds, ...outdatedTaskIds]','[...outdatedTaskIds]'),
('인사이트: 알림이 실패를 안 봄',I,'{hasFailed ? (','{setTaskStatus.isError ? ('),
]
