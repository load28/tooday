M='apps/bff/src/platform/db/migrations.ts'; T='apps/bff/src/modules/task/adapters/sql/tasks.ts'
TEST='psql $PG_ADMIN_URL -qc "drop database if exists tooday_test with (force)"; cd apps/bff ; bunx --no-install tsc --noEmit && bun test ./src/platform/db/migrate.test.ts ./src/platform/db/migrations.test.ts ./src/modules/task'
import os
os.environ['PG_ADMIN_URL']='postgres://postgres:postgres@localhost:5432/postgres'
MUTANTS=[
('바꾸지 않음(통과해야 함)',M,'tooday_app','tooday_app'),
('인덱스에 deleted_at 없음',M,'on tasks (user_id, project_id, status, deleted_at)','on tasks (user_id, project_id, status)'),
('인덱스에 status 없음',M,'on tasks (user_id, project_id, status, deleted_at)','on tasks (user_id, project_id, deleted_at)'),
('CONCURRENTLY 없이 만듦',M,'create index concurrently tasks_user_id_project_id_status_deleted_at','create index tasks_user_id_project_id_status_deleted_at'),
('남은 INVALID 인덱스를 지우지 않음',M,'''    await sql`drop index concurrently if exists tasks_user_id_project_id_status_deleted_at`.execute(db);
    await sql`
''','''    await sql`
'''),
('옛 인덱스를 지우지 않음',M,'''  async up(db: Kysely<unknown>): Promise<void> {
    await sql`drop index concurrently if exists tasks_user_id_project_id_status`.execute(db);
  },''','''  async up(): Promise<void> {},'''),
('옛 인덱스를 잠그며 지움',M,'''  async up(db: Kysely<unknown>): Promise<void> {
    await sql`drop index concurrently if exists tasks_user_id_project_id_status`''','''  async up(db: Kysely<unknown>): Promise<void> {
    await sql`drop index if exists tasks_user_id_project_id_status`'''),
('집계가 다른 열을 읽음',T,"eb.case().when('status', '=', 'done').then(eb.val(1)).end()","eb.case().when('status', '=', 'done').then(eb.ref('version')).end()"),
('집계가 지운 업무도 셈',T,'''      .where('deleted_at', 'is', null)
      .where('project_id', 'is not', null)''','''      .where('project_id', 'is not', null)'''),
]
