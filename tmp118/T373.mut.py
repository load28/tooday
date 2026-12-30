F='apps/bff/src/platform/db/migrations.ts'
TEST='cd apps/bff; bun test src/platform/db/migrate.test.ts'
MUTANTS=[('바꾸지 않음',F,'outsideTransaction: true','outsideTransaction: true')]
for i in ['tasks_user_id_position','audit_events_occurred_at','projects_user_id_id','tasks_user_id_project_id_status_deleted_at','tasks_user_id_date_start_at_unfinished']:
    d=f'await sql`drop index concurrently if exists {i}`.execute(db);'
    MUTANTS.append((f'잠그며 지움 {i}',F,(d,d.replace('concurrently ',''),1),None))
    a=f'async down(db: Kysely<unknown>): Promise<void> {{\n    {d}'
    MUTANTS.append((f'down이 안 지움 {i}',F,a,'async down(_db: Kysely<unknown>): Promise<void> {'))
def m(n,a,b): MUTANTS.append((n,F,a,b))
m('0022 down이 안 만듦','    await sql`create index concurrently tasks_user_id_project_id_status on tasks (user_id, project_id, status)`.execute(db);\n','')
m('0022 down의 열이 다름','tasks_user_id_project_id_status on tasks (user_id, project_id, status)`','tasks_user_id_project_id_status on tasks (user_id, project_id)`')
m('0020 down의 on delete 빠짐','foreign key (project_id) references projects (id) on delete set null','foreign key (project_id) references projects (id)')
m('0018 down 안 지움','    await sql`alter table tasks drop constraint tasks_user_id_project_id_fkey`.execute(db);\n','')
m('0016 down 안 지움',"    await db.schema.alterTable('users').dropColumn('signup_key').execute();\n",'')
m('0014 down 권한 남김','    await sql`revoke all on audit_events from tooday_audit_retention`.execute(db);\n','')
m('0012 down 표 권한 남김','    await sql`revoke all on all tables in schema public from tooday_app`.execute(db);\n','')
m('0012 down 스키마 권한 남김','    await sql`revoke all on schema public from tooday_app`.execute(db);\n','')
m('0009 down의 형이 다름',"addColumn('completed_at', 'timestamptz').execute()","addColumn('completed_at', 'text').execute()")
m('0007 down 열 남김',"    await db.schema.alterTable('users').dropColumn('sessions_valid_after').execute();\n",'')
