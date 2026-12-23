H='apps/web/src/entities/task/held-scopes.ts';P='apps/web/src/entities/task/project-load.ts';S='apps/web/src/entities/task/server-cache.ts'
TEST='cd apps/web && NO_COLOR=1 bunx --no-install vitest run src/entities/task src/app/task-screens-offline.test.tsx --testTimeout 3000'
W='    await Promise.allSettled(reading().filter((read) => !earlier.includes(read)));\n'
MUTANTS=[
('늘 바로 물음',P,W,''),
('받는 중이면 스스로 안 물음',P,W,'    if (reading().some((read) => !earlier.includes(read))) return;\n'),
('받는 중이 아니면 안 물음',P,W,'    const reads = reading().filter((read) => !earlier.includes(read));\n    if (reads.length === 0) return;\n    await Promise.allSettled(reads);\n'),
('먼저 물은 것까지 기다림',P,'.filter((read) => !earlier.includes(read))',''),
('함께 여는 범위를 안 봄',P,'    await endOfTurn();\n',''),
('실려 와도 준비로 보지 않음',S,'    projectsArrived();\n',''),
('먼저 물은 답으로도 준비로 봄',S,'    projectsArrived();\n','    void projectsArrived;\n    projectLoad.arriving()();\n'),
('프로젝트만 여는 곳이 바로 묻지 않음',S,'    projectLoad.askNow();\n',''),
('액션이 바로 묻지 않음',S,'        await openProjectSource();\n','        await openCollection(projects);\n'),
('집계가 바로 묻지 않음',S,'untilCursor: openProjectSource,','untilCursor: () => openCollection(projects),'),
('목록이 바로 묻지 않음',S,'    await openProjectSource();\n    await openCollection(projectView());','    await openCollection(projects);\n    await openCollection(projectView());'),
('업무 화면이 프로젝트 원본을 먼저 열지 않음',S,'''    void openCollection(projects).catch(() => {});
    return openCollection(taskView(scope));''','''    const opened = openCollection(taskView(scope));
    void openCollection(projects).catch(() => {});
    return opened;'''),
('업무 화면이 프로젝트를 나중에 엶',S,'    void openCollection(projects).catch(() => {});\n    return',"    return"),
('거절을 막지 않음',S,'    void openCollection(projects).catch(() => {});\n    return',"    void openCollection(projects);\n    return"),
('실패를 알리지 않음',P,'if (waiting === load) load.source.fail(error);','void error;'),
('이미 준비된 뒤의 실패도 알림',P,'if (waiting === load) load.source.fail(error);','load.source.fail(error);'),
('끝난 원본에도 답을 넣음',P,'if (waiting === load) await install(answer);','await install(answer);'),
('정리돼도 기다림을 남김',S,'            projectLoad.stop();\n',''),
('물을 때마다 보냄',P,'if (waiting !== load || load.asked) return;','if (waiting !== load) return;'),
('다 받은 뒤에도 물음',P,'if (waiting !== load || load.asked) return;','if (load.asked) return;'),
('하나만 끝나도 물음',P,'await Promise.allSettled(reading()','await Promise.race([...reading()'),
('실패하면 못 물음',P,'Promise.allSettled(','Promise.all('),
('끝난 세션에서도 물음',S,'    assertActive();\n    const snapshot = await transport.snapshot','    const snapshot = await transport.snapshot'),
]
MUTANTS=[(n,f,o,w if n!='하나만 끝나도 물음' else "await Promise.any(reading()") for n,f,o,w in MUTANTS]
