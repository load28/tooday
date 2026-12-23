P='apps/web/src/entities/task/project-load.ts';S='apps/web/src/entities/task/server-cache.ts'
TEST='cd apps/web && NO_COLOR=1 bunx --no-install vitest run src/entities/task src/app/task-screens-offline.test.tsx --testTimeout 3000'
MUTANTS=[
('늘 따로 물음',P,'if (!carried()) ask();','ask();'),
('저절로는 안 물음',P,'if (!carried()) ask();',''),
('실려 와도 준비로 보지 않음',S,'    projectsArrived();\n',''),
('프로젝트만 여는 곳이 따로 묻지 않음',S,'    projectLoad.ask();\n',''),
('액션이 따로 묻지 않음',S,'        await openProjectSource();\n','        await openCollection(projects);\n'),
('집계가 따로 묻지 않음',S,'untilCursor: openProjectSource,','untilCursor: () => openCollection(projects),'),
('업무 화면이 범위를 먼저 열지 않음',S,'''      const view = openCollection(taskView(scope));
      void openCollection(projects).catch(() => {});
      await view;''','''      void openCollection(projects).catch(() => {});
      await openCollection(taskView(scope));'''),
('업무 화면이 프로젝트를 나중에 엶',S,'      void openCollection(projects).catch(() => {});\n',''),
('실패를 알리지 않음',P,'      load.source.fail(error);\n',''),
('끝난 원본에도 답을 넣음',P,'if (waiting === load) await install(answer);','await install(answer);'),
('끝나도 기다림을 남김',S,'            projectLoad.stop();\n',''),
('새로 연 원본도 준비로 봄',P,'if (!load || waiting !== load) return;\n        waiting = undefined;\n        load.source','if (!waiting) return;\n        const now = waiting;\n        waiting = undefined;\n        now.source'),
('물을 때마다 보냄',P,'if (!waiting || waiting.asked) return;','if (!waiting) return;'),
]
