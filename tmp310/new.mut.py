H='apps/web/src/entities/task/held-scopes.ts';P='apps/web/src/entities/task/project-load.ts';S='apps/web/src/entities/task/server-cache.ts'
TEST='cd apps/web && NO_COLOR=1 bunx --no-install vitest run src/entities/task src/app/task-screens-offline.test.tsx --testTimeout 3000'
MUTANTS=[
('늘 바로 물음',P,'    if (load.carriers.size === 0) await ask(load);','    await ask(load);'),
('스스로 안 물음',P,'    if (load.carriers.size === 0) await ask(load);\n',''),
('차례가 끝나기 전에 물음',P,'      void askUnlessCarriedBy(waiting, endOfTurn);','      void endOfTurn;\n      void ask(waiting);'),
('혼자 열리면 안 물음',P,'      void askUnlessCarriedBy(waiting, endOfTurn);\n','      void endOfTurn;\n'),
('실어 올 범위를 안 알림',S,'    projectLoad.carriedBy(opened);\n',''),
('실려 와도 준비로 보지 않음',S,'    projectsArrived();\n',''),
('먼저 물은 답으로도 준비로 봄',S,'    projectsArrived();\n','    void projectsArrived;\n    projectLoad.arriving()();\n'),
('프로젝트만 여는 곳이 바로 묻지 않음',S,'    projectLoad.askNow();\n',''),
('액션이 바로 묻지 않음',S,'        await openProjectSource();\n','        await openCollection(projects);\n'),
('집계가 바로 묻지 않음',S,'untilCursor: openProjectSource,','untilCursor: () => openCollection(projects),'),
('목록이 바로 묻지 않음',S,'    await openProjectSource();\n    await openCollection(projectView());','    await openCollection(projects);\n    await openCollection(projectView());'),
('업무 화면이 프로젝트 원본을 먼저 열지 않음',S,'''    void openCollection(projects).catch(() => {});
    const opened = openCollection(taskView(scope));
''','''    const opened = openCollection(taskView(scope));
    void openCollection(projects).catch(() => {});
'''),
('업무 화면이 프로젝트를 나중에 엶',S,'    void openCollection(projects).catch(() => {});\n    const','    const'),
('거절을 막지 않음',S,'    void openCollection(projects).catch(() => {});\n    const','    void openCollection(projects);\n    const'),
('실패를 알리지 않음',P,'if (waiting === load) load.source.fail(error);','void error;'),
('이미 준비된 뒤의 실패도 알림',P,'if (waiting === load) load.source.fail(error);','load.source.fail(error);'),
('끝난 원본에도 답을 넣음',P,'if (waiting === load) await install(answer);','await install(answer);'),
('정리돼도 기다림을 남김',S,'            projectLoad.stop();\n',''),
('물을 때마다 보냄',P,'if (waiting !== load || load.asked) return;','if (waiting !== load) return;'),
('다 받은 뒤에도 물음',P,'if (waiting !== load || load.asked) return;','if (load.asked) return;'),
('하나가 실패하면 못 물음',P,'Promise.allSettled([carrier])','carrier'),
('끝난 세션에서도 물음',S,'    assertActive();\n    const snapshot = await transport.snapshot','    const snapshot = await transport.snapshot'),
]
