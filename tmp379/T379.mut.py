W='apps/web/src/app/task-events.ts'
TEST='cd apps/web; vitest run src/app/task-events.test.ts'
MUTANTS=[('바꾸지 않음',W,'closed = true;','closed = true;')]+[(f'배수 {n}',W,'SYNC_PING_INTERVAL_MS * 2.5',f'SYNC_PING_INTERVAL_MS * {n}') for n in ('10','3','2','1.5')]
