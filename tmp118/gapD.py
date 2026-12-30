import re
F='apps/bff/src/platform/db/migrations.ts'; s=open(F).read()
def r(a,b):
    global s
    assert s.count(a)>=1,a
    s=s.replace(a,b,1)
for i in ['tasks_user_id_position','audit_events_occurred_at','projects_user_id_id','tasks_user_id_project_id_status_deleted_at','tasks_user_id_date_start_at_unfinished']:
    d=f'await sql`drop index concurrently if exists {i}`.execute(db);'
    r(d,d.replace('concurrently ',''))
    r(f'async down(db: Kysely<unknown>): Promise<void> {{\n    {d}','async down(_db: Kysely<unknown>): Promise<void> {')
r('foreign key (project_id) references projects (id) on delete set null','foreign key (project_id) references projects (id)')
r('    await sql`alter table tasks drop constraint tasks_user_id_project_id_fkey`.execute(db);\n','')
r('    await sql`revoke all on audit_events from tooday_audit_retention`.execute(db);\n','')
r('    await sql`drop function prune_audit_events(integer)`.execute(db);\n','')
r('    await sql`revoke all on schema public from tooday_app`.execute(db);\n','')
r("addColumn('completed_at', 'timestamptz').execute()","addColumn('completed_at', 'text').execute()")
r('    await sql`create index concurrently tasks_user_id_project_id_status on tasks (user_id, project_id, status)`.execute(db);\n','')
open(F,'w').write(s)
