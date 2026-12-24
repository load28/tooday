F='apps/web/src/features/tasks/task-fields.tsx'
TEST='cd apps/web; tsc --noEmit && vitest run src/features/tasks src/app/new-task-leave.test.tsx src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx'
MUTANTS=[
('바꾸지 않음(통과해야 함)',F,'draftStart','draftStart'),
('늘 적용할 수 있음',F,"          disabled={draftStart === ''}\n",''),
('늘 적용할 수 없음',F,"disabled={draftStart === ''}",'disabled'),
('초안이 아니라 받은 값을 봄',F,"disabled={draftStart === ''}","disabled={startAt === ''}"),
('받은 값과 다르면 막음',F,"disabled={draftStart === ''}","disabled={draftStart !== startAt}"),
('비우면 초안을 되돌리지 않고 받은 값으로 적용',F,'onApply(draftStart, draftDuration)',"onApply(startAt, draftDuration)"),
]
