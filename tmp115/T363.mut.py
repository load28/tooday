F='apps/web/src/features/tasks/task-fields.tsx'
TEST='cd apps/web; tsc --noEmit && vitest run src/features/tasks src/app/new-task-leave.test.tsx src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx'
MUTANTS=[
('늘 적용할 수 있음',F," disabled={draftStart === ''}",''),
]
