M='apps/bff/src/platform/db/migrations.ts';Q='apps/bff/src/modules/task/adapters/sql/tasks.ts'
TEST='cd apps/bff; bun test src/platform/db/migrate.test.ts src/platform/db/migrations.test.ts src/modules/task'
I='tasks_user_id_date_start_at_unfinished'
W="where deleted_at is null and status <> 'done'"
MUTANTS=[('바꾸지 않음',M,W,W),
('조건에서 deleted_at 빠짐',M,W,"where status <> 'done'"),
('조건에서 status 빠짐',M,W,'where deleted_at is null'),
('todo만 담음',M,W,"where deleted_at is null and status = 'todo'"),
('start_at 빠짐',M,'on tasks (user_id, date, start_at)\n','on tasks (user_id, date)\n'),
('잠그며 만듦',M,'create index concurrently '+I,'create index '+I),
('남은 것을 안 지움',M,'  outsideTransaction: true,\n\n  async up(db: Kysely<unknown>): Promise<void> {\n    await sql`drop index concurrently if exists '+I+'`.execute(db);\n','  outsideTransaction: true,\n\n  async up(db: Kysely<unknown>): Promise<void> {\n'),
('목록에 안 넣음',M,"  '0023_tasks_unfinished_index': migration0023TasksUnfinishedIndex,\n",''),
('지운 업무도 읽음',Q,"      .where('deleted_at', 'is', null)\n      .where('date', '<', before)","      .where('date', '<', before)"),
('끝낸 업무도 읽음',Q,"      .where('status', '!=', 'done')\n",''),
('인덱스가 못 쓰는 꼴로 견줌',Q,"      .where('status', '!=', 'done')\n","      .where((eb) => eb(eb.fn('lower', ['status']), '!=', 'done'))\n"),
('열 순서가 바뀜',M,'on tasks (user_id, date, start_at)\n','on tasks (date, user_id, start_at)\n'),
('트랜잭션 안에서 만듦',M,'const migration0023TasksUnfinishedIndex: AppMigration = {\n  outsideTransaction: true,\n','const migration0023TasksUnfinishedIndex: AppMigration = {\n'),
]
