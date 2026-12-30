F='apps/bff/src/platform/db/migrations.ts'
M=[('바꾸지 않음',[])]
IDX=['tasks_user_id_position','audit_events_occurred_at','projects_user_id_id','tasks_user_id_project_id_status_deleted_at','tasks_user_id_date_start_at_unfinished']
FN={'tasks_user_id_position':'0010TasksUserIdPosition','audit_events_occurred_at':'0013AuditEventsOccurredAt','projects_user_id_id':'0017ProjectsUserIdId','tasks_user_id_project_id_status_deleted_at':'0021TasksProjectCountIndex','tasks_user_id_date_start_at_unfinished':'0023TasksUnfinishedIndex','tasks_user_id_project_id_status':'0022DropTasksProjectStatusIndex'}
OUT=lambda i:(f'const migration{FN[i]}: AppMigration = {{\n  outsideTransaction: true,\n',f'const migration{FN[i]}: AppMigration = {{\n')
DROP=lambda i:f'await sql`drop index concurrently if exists {i}`.execute(db);'
def nc(s): return s.replace('concurrently ','')
for i in IDX:
    d=DROP(i)
    M.append((f'잠그며 지움 {i}',[(d,nc(d))]))
    M.append((f'잠그며 만듦 {i}',[(f'index concurrently {i}',f'index {i}')]))
    M.append((f'down이 안 지움 {i}',[(f'async down(db: Kysely<unknown>): Promise<void> {{\n    {d}','async down(_db: Kysely<unknown>): Promise<void> {')]))
    M.append((f'트랜잭션 안에서 잠그며 만듦 {i}',[OUT(i),(d,nc(d)),(f'index concurrently {i}',f'index {i}')]))
d=DROP('tasks_user_id_project_id_status')
M+=[('잠그며 지움 0022',[(d,nc(d))]),
('트랜잭션 안에서 잠그며 지움 0022',[OUT('tasks_user_id_project_id_status'),(d,nc(d))]),
('0022 down이 안 만듦',[('    await sql`create index concurrently tasks_user_id_project_id_status on tasks (user_id, project_id, status)`.execute(db);\n','')]),
('0020 down의 on delete 빠짐',[('foreign key (project_id) references projects (id) on delete set null','foreign key (project_id) references projects (id)')]),
('0018 down 안 지움',[('    await sql`alter table tasks drop constraint tasks_user_id_project_id_fkey`.execute(db);\n','')]),
('0014 down 권한 남김',[('    await sql`revoke all on audit_events from tooday_audit_retention`.execute(db);\n','')]),
('0014 down 함수 남김',[('    await sql`drop function prune_audit_events(integer)`.execute(db);\n','')]),
('0012 down 스키마 권한 남김',[('    await sql`revoke all on schema public from tooday_app`.execute(db);\n','')]),
('0012 down 표 권한 남김',[('    await sql`revoke all on all tables in schema public from tooday_app`.execute(db);\n','')]),
('0009 down의 형이 다름',[("addColumn('completed_at', 'timestamptz').execute()","addColumn('completed_at', 'text').execute()")]),
('0002 down의 기본값 빠짐',[("(col) => col.notNull().defaultTo(0))\n        .execute();\n    }\n    await db.schema.createIndex('projects_user_id_position')","(col) => col.notNull())\n        .execute();\n    }\n    await db.schema.createIndex('projects_user_id_position')")]),
('0008 down이 인덱스 하나만 지움',[("    for (const table of ['tasks', 'projects']) {\n      await db.schema.dropIndex","    for (const table of ['tasks']) {\n      await db.schema.dropIndex")]),
('0019 down이 없음',[('\n  async down(): Promise<void> {},\n','')]),
]
A="  '0023_tasks_unfinished_index': migration0023TasksUnfinishedIndex,\n"
def new(n,body): M.append((f'새 0024: {n}',[(A,A+"  '0024_new': { "+body+" },\n")]))
up=lambda q:f'async up(db) {{ await sql`{q}`.execute(db); }}, '
down=lambda q:f'async down(db) {{ await sql`{q}`.execute(db); }}'
new('down이 없음',up('alter table tasks add column note text'))
new('열거형을 만들고 down이 없음',up("create type mood as enum ('a')"))
new('잠그며 만듦',"outsideTransaction: true, "+up('create index new_index on tasks (title)')+down('drop index new_index'))
new('트랜잭션 안에서 잠그며 만듦',up('create index new_index on tasks (title)')+down('drop index new_index'))
new('트랜잭션 안에서 유일 제약을 더함',up('alter table tasks add constraint new_key unique (id, title)')+down('alter table tasks drop constraint new_key'))
new('함수 권한을 안 되돌림',up('grant execute on function prune_audit_events(integer) to public')+down('select 1'))
new('함수 소유자를 안 되돌림',up('alter function prune_audit_events(integer) owner to current_user')+down('select 1'))
new('트랜잭션 안에서 잠그며 지움',up('drop index tasks_user_id_position')+down('create index tasks_user_id_position on tasks (user_id, position)'))
OK=[]
def ok(n,body): OK.append(n); new(n,body)
ok('(맞음) 새 표와 그 인덱스',"async up(db) { await sql`create table notes (id int primary key, body text)`.execute(db); await sql`create index notes_body on notes (body)`.execute(db); }, "+down('drop table notes'))
ok('(맞음) 있던 표에 열을 더함',up('alter table tasks add column note text')+down('alter table tasks drop column note'))
ok('(맞음) 트랜잭션 밖에서 막지 않고 만듦',"outsideTransaction: true, "+"async up(db) { await sql`drop index concurrently if exists new_index`.execute(db); await sql`create index concurrently new_index on tasks (title)`.execute(db); }, "+down('drop index concurrently new_index'))
ok('있던 표를 지우고 안 되돌림',up('drop table refresh_tokens')+down('select 1'))
new('인덱스가 걸린 열을 지움',up('alter table tasks drop column sync_seq')+down('alter table tasks add column sync_seq integer not null default 0')[:-2]+' await sql`create index tasks_user_id_sync_seq on tasks (user_id, sync_seq)`.execute(db); }')

import scen
M+=[('S '+n,x) for n,x in scen.S]
