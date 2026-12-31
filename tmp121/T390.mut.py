W='apps/web/src/features/insights/'
T,C,D,V,O=[W+f for f in ('insight-text.ts','evidence-charts.tsx','diagnosis-list.tsx','insights-view.tsx','overdue-section.tsx')]
S,B='packages/shared/src/insights.ts','apps/bff/src/modules/task/insights.ts'
TEST='(cd apps/web && tsc --noEmit) && (cd apps/bff && tsc --noEmit) && (cd apps/web && vitest run src/features/insights src/entities/task/insights.fixture.test.ts) && (cd apps/bff && bun test src/modules/task/insights.test.ts src/task-insights.test.ts)'
MUTANTS=[
('요일을 다시 number로',S,"const weekday = v.picklist(WEEKDAYS);","const weekday = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6));"),
('일요일을 빠뜨림',S,"[0, 1, 2, 3, 4, 5, 6] as const","[0, 1, 2, 3, 4, 5] as const"),
('1부터 셈',S,"[0, 1, 2, 3, 4, 5, 6] as const","[1, 2, 3, 4, 5, 6, 7] as const"),
('일요일부터 셈(웹)',T,"['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']","['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']"),
('두 요일이 바뀜',T,"'mon', 'tue',","'tue', 'mon',"),
('긴 이름과 짧은 이름이 바뀜: 진단',T,"weekdayLabel(t, params.weekday, 'long')","weekdayLabel(t, params.weekday, 'short')"),
('긴 이름과 짧은 이름이 바뀜: 차트',C,"weekdayLabel(t, row.weekday, 'short')","weekdayLabel(t, row.weekday, 'long')"),
('BFF가 요일을 거꾸로 냄',B,"WEEKDAYS.map((weekday)","WEEKDAYS.toReversed().map((weekday)"),
('빈 날만 있으면 0으로 나눔',C,"Math.max(1, ...daily","Math.max(0, ...daily"),
('창에 없는 프로젝트에도 점',O,"{project ? <Dot size=\"sm\" tone={project.color ?? 'gray'} aria-label={project.name ?? undefined} /> : null}","<Dot size=\"sm\" tone={project?.color ?? 'gray'} aria-label={project?.name ?? undefined} />"),
('프로젝트 없음에는 점이 없음',O,"task.projectId === null ? { name: t.common.noProject, color: null } : projects.get(task.projectId)","projects.get(task.projectId)"),
('모션 줄이기를 거꾸로',V,"reduceMotion ? 'auto' : 'smooth'","reduceMotion ? 'smooth' : 'auto'"),
('모션 줄이기를 안 봄',V,"reduceMotion ? 'auto' : 'smooth'","'smooth'"),
('포커스를 안 옮김',V,"    section.focus({ preventScroll: true });\n",""),
('배열이 없을 수 있게 계약을 바꿈',S,"  insights: v.array(insightSchema),","  insights: v.optional(v.array(insightSchema)),"),
]
