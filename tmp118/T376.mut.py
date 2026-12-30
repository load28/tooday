F='apps/bff/src/modules/task/insights.ts';R='apps/bff/src/modules/task/router.ts';D='apps/bff/src/modules/task/diagnosis.ts'
TEST='cd apps/bff; bun test src/modules/task/insights.test.ts src/task-insights.test.ts'
P='input.tasks.filter(isWithin(previous))'
MUTANTS=[('바꾸지 않음',F,P,P),
('요일에 앞 기간',F,'countByWeekday(tasks);','countByWeekday(input.tasks);'),
('시간대에 앞 기간',F,'countByTimeBucket(tasks);','countByTimeBucket(input.tasks);'),
('프로젝트에 앞 기간',F,'countByProject(tasks, projects);','countByProject(input.tasks, projects);'),
('0%면 차이 없음',F,'current.completionRate === null ||','!current.completionRate ||'),
('모르는 프로젝트를 없음에',F,'groupBy(tasks, ({ projectId }) => projectId)','groupBy(tasks, ({ projectId }) => (projectId !== null && projectById.has(projectId) ? projectId : null))'),
('앞 기간의 마지막 날 뺌',F,P,'input.tasks.filter(({ date }) => date >= previous.from && date < previous.to)'),
('앞 기간의 첫날 뺌',F,P,'input.tasks.filter(({ date }) => date > previous.from && date <= previous.to)'),
('이름 순 뺌',F,"      (a.name ?? '').localeCompare(b.name ?? '') ||\n",''),
('id 순 뺌',F," ||\n      (a.projectId ?? '').localeCompare(b.projectId ?? ''),",','),
('이름 거꾸로',F,"(a.name ?? '').localeCompare(b.name ?? '')","(b.name ?? '').localeCompare(a.name ?? '')"),
('밀린 개수를 실은 수로',F,'overdue: { count: overdueCount,','overdue: { count: input.overdue.length,'),
('진단의 개수를 실은 수로',F,'diagnose({ overdueCount, patterns })','diagnose({ overdueCount: input.overdue.length, patterns })'),
('라우터가 실은 수를 넘김',R,'overdueCount: overdue.count','overdueCount: overdue.tasks.length'),
]
