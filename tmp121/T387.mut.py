D='apps/web/src/entities/task/'
H,S,Y=D+'held-scopes.ts',D+'source-rows.ts',D+'task-sync.ts'
TEST='cd apps/web && vitest run src/entities/task'
L="      if (!entry.loaded && isAnswered(scope)) {\n        entry.loaded = true;\n        onAnswered();\n      }\n"
M="return taskRows.refs((task) => task.id === scope.id && matchesAny(task, loadedScopes())).length > 0;"
MUTANTS=[
('고침을 뺌',H,L,''),
('바로 열되 받아 둔 범위로 안 침',H,L+"      return {\n        ready: entry.loaded ? true","      return {\n        ready: entry.loaded || isAnswered(scope) ? true"),
('답이 없으면 표시를 지움',H,L,"      entry.loaded = isAnswered(scope);\n"),
('처음 잡을 때만 봄',H,L,"      if (entry.refs === 1 && !entry.loaded && isAnswered(scope)) { entry.loaded = true; onAnswered(); }\n"),
('표시하고도 물음',H,"ready: entry.loaded ? true : readyFor(entry, asker)","ready: readyFor(entry, asker)"),
('원본에 있기만 하면 됨',S,M,"return taskRows.refs((task) => task.id === scope.id).length > 0;"),
('id를 안 봄',S,M,"return taskRows.refs((task) => matchesAny(task, loadedScopes())).length > 0;"),
('늘 그렇다고 함',S,M,"return true;"),
('범위 종류를 안 가림: 든 업무가 하나라도 있으면',S,"      if (scope.kind !== 'task') return false;\n      "+M,"      return taskRows.refs((task) => matchesAny(task, [scope]) && matchesAny(task, loadedScopes())).length > 0;"),
('프로젝트도 가진 것으로 침',S,"      if (scope.kind !== 'task') return false;\n      "+M,"      if (scope.kind === 'project') return true;\n      if (scope.kind !== 'task') return false;\n      "+M),
('델타를 안 당김',Y,"onAnswered: catchUp","onAnswered: () => {}"),
('이미 받은 범위를 다시 열 때도 당김',H,"if (!entry.loaded && isAnswered(scope)) {","if (entry.loaded || isAnswered(scope)) {"),
('당기되 실패를 안 알림',Y,"  function catchUp() {\n    if (realtime) feed.pullOrRetry();","  function catchUp() {\n    if (realtime) void feed.pull().catch(() => {});"),
('당긴 뒤에 염: 표시를 안 함',H,"        entry.loaded = true;\n        onAnswered();","        onAnswered();"),
('늘 아니라고 넘김',Y,"isAnswered: (scope) => rows.hasLoaded(scope)","isAnswered: () => false"),
]
