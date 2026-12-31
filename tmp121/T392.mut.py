F='apps/web/src/features/tasks/'
S,D,N,C=F+'task-fields.tsx',F+'task-detail-screen.tsx',F+'new-task-screen.tsx','apps/web/src/entities/task/commands.ts'
TEST='cd apps/web && tsc --noEmit && vitest run src/features/tasks src/entities/task'
A="    ...(shown.startAt !== startAt && { startAt: shown.startAt }),\n"
B="    ...(shown.durationMin !== durationMin && { durationMin: shown.durationMin }),\n"
MUTANTS=[
('둘 다 보냄',S,A+B,"    startAt: shown.startAt,\n    durationMin: shown.durationMin,\n"),
('시각은 늘 보냄',S,A,"    startAt: shown.startAt,\n"),
('길이는 늘 보냄',S,B,"    durationMin: shown.durationMin,\n"),
('열 때의 값을 초안으로 쥠',S,"useState<Partial<Schedule>>({})","useState<Partial<Schedule>>({ startAt, durationMin })"),
('새 값이 초안을 이김',S,"{ startAt, durationMin, ...draft }","{ ...draft, startAt, durationMin }"),
('시각을 고치면 길이 초안을 잃음',S,"setDraft({ ...draft, startAt:","setDraft({ startAt:"),
('길이를 고치면 시각 초안을 잃음',S,"setDraft({ ...draft, durationMin:","setDraft({ durationMin:"),
('바뀐 것이 없어도 적용',S,"(Object.keys(changed).length > 0 ? onApply(changed) : onClose())","onApply(changed)"),
('바뀐 것이 없으면 아무 일도 안 함',S,": onClose())",": undefined)"),
('시각이 비어도 적용',S,"disabled={shown.startAt === ''}","disabled={false}"),
]
