H='apps/web/src/entities/task/held-scopes.ts';P='apps/web/src/entities/task/project-load.ts';S='apps/web/src/entities/task/server-cache.ts'
TEST='cd apps/web && NO_COLOR=1 bunx --no-install vitest run src/entities/task src/app/task-screens-offline.test.tsx --testTimeout 3000'
MUTANTS=[
('늘 바로 물음',P,'    if (reads) await reads;\n','    void reads;\n'),
('받는 중이면 스스로 안 물음',P,'    if (reads) await reads;\n','    if (reads) return;\n'),
('받는 중이 아니면 안 물음',P,'    if (reads) await reads;\n','    if (!reads) return;\n    await reads;\n'),
('실려 와도 준비로 보지 않음',S,'    projectsArrived();\n',''),
('프로젝트만 여는 곳이 바로 묻지 않음',S,'    projectLoad.askNow();\n',''),
('액션이 바로 묻지 않음',S,'        await openProjectSource();\n','        await openCollection(projects);\n'),
('집계가 바로 묻지 않음',S,'untilCursor: openProjectSource,','untilCursor: () => openCollection(projects),'),
('목록이 바로 묻지 않음',S,'    await openProjectSource();\n    await openCollection(projectView());','    await openCollection(projects);\n    await openCollection(projectView());'),
('업무 화면이 범위를 먼저 열지 않음',S,'''    const opened = openCollection(taskView(scope));
    void openCollection(projects).catch(() => {});
    return opened;''','''    void openCollection(projects).catch(() => {});
    return openCollection(taskView(scope));'''),
('업무 화면이 프로젝트를 나중에 엶',S,'''    void openCollection(projects).catch(() => {});
    return opened;''','    return opened;'),
('실패를 알리지 않음',P,'      load.source.fail(error);\n',''),
('실패한 뒤에도 기다림을 남김',P,'      if (waiting !== load) return;\n      waiting = undefined;\n','      if (waiting !== load) return;\n'),
('끝난 원본에도 답을 넣음',P,'if (waiting === load) await install(answer);','await install(answer);'),
('이미 준비된 뒤의 실패도 알림',P,'      if (waiting !== load) return;\n',''),
('정리돼도 기다림을 남김',S,'            projectLoad.stop();\n',''),
('새로 연 원본도 준비로 봄',P,'        if (!load || waiting !== load) return;\n        waiting = undefined;\n        load.source.markReady();','        void load;\n        if (!waiting) return;\n        const now = waiting;\n        waiting = undefined;\n        now.source.markReady();'),
('물을 때마다 보냄',P,'if (waiting !== load || load.asked) return;','if (waiting !== load) return;'),
('다 받은 뒤에도 물음',P,'if (waiting !== load || load.asked) return;','if (load.asked) return;'),
('하나만 끝나도 물음',H,'Promise.allSettled(pending)','Promise.race(pending).catch(() => {})'),
('실패하면 못 물음',H,'Promise.allSettled(pending)','Promise.all(pending)'),
]
