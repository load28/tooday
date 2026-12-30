F='apps/bff/src/platform/db/migrations.ts'
TEST='cd apps/bff; bun test src/platform/db/migrate.test.ts'
MUTANTS=[('바꾸지 않음',F,'outsideTransaction: true','outsideTransaction: true')]
def m(n,a,b): MUTANTS.append((n,F,a,b))
for i in ['tasks_user_id_position','audit_events_occurred_at','projects_user_id_id','tasks_user_id_project_id_status_deleted_at','tasks_user_id_date_start_at_unfinished']:
    d=f'await sql`drop index concurrently if exists {i}`.execute(db);'
    MUTANTS.append((f'잠그며 지움 {i}',F,(d,d.replace('concurrently ',''),1),None))
    m(f'잠그며 만듦 {i}',f'index concurrently {i}',f'index {i}')
    m(f'down이 안 지움 {i}',f'async down(db: Kysely<unknown>): Promise<void> {{\n    {d}','async down(_db: Kysely<unknown>): Promise<void> {')
d='await sql`drop index concurrently if exists tasks_user_id_project_id_status`.execute(db);'
MUTANTS.append(('잠그며 지움 0022',F,(d,d.replace('concurrently ',''),1),None))
m('0022 down이 안 만듦','    await sql`create index concurrently tasks_user_id_project_id_status on tasks (user_id, project_id, status)`.execute(db);\n','')
m('0020 down의 on delete 빠짐','foreign key (project_id) references projects (id) on delete set null','foreign key (project_id) references projects (id)')
m('0018 down 안 지움','    await sql`alter table tasks drop constraint tasks_user_id_project_id_fkey`.execute(db);\n','')
m('0014 down 권한 남김','    await sql`revoke all on audit_events from tooday_audit_retention`.execute(db);\n','')
m('0014 down 함수 남김','    await sql`drop function prune_audit_events(integer)`.execute(db);\n','')
m('0012 down 스키마 권한 남김','    await sql`revoke all on schema public from tooday_app`.execute(db);\n','')
m('0009 down의 형이 다름',"addColumn('completed_at', 'timestamptz').execute()","addColumn('completed_at', 'text').execute()")
m('새 마이그레이션에 down이 없음',"  '0023_tasks_unfinished_index': migration0023TasksUnfinishedIndex,\n","  '0023_tasks_unfinished_index': migration0023TasksUnfinishedIndex,\n  '0024_new': { async up(db) { await sql`alter table tasks add column note text`.execute(db); } },\n")
m('새 마이그레이션이 잠그며 만듦',"  '0023_tasks_unfinished_index': migration0023TasksUnfinishedIndex,\n","  '0023_tasks_unfinished_index': migration0023TasksUnfinishedIndex,\n  '0024_new': { outsideTransaction: true, async up(db) { await sql`create index new_index on tasks (title)`.execute(db); }, async down(db) { await sql`drop index new_index`.execute(db); } },\n")
