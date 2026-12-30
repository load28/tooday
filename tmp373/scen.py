A="  '0023_tasks_unfinished_index': migration0023TasksUnfinishedIndex,\n"
S=[]
def fn(k,qs): return f"async {k}(db) {{ "+' '.join((q if q.startswith('await') or q.startswith('for') else f"await sql`{q}`.execute(db);") for q in qs)+" }"
def mig(up,down,out=False): return "{ "+("outsideTransaction: true, " if out else "")+fn('up',up)+(", "+fn('down',down) if down is not None else "")+" }"
def s(kind,name,*migs): S.append((f'{kind}: {name}',[(A,A+''.join(f"  '00{24+i}_new': {m},\n" for i,m in enumerate(migs)))]))
O=True
dc=lambda i:f'drop index concurrently if exists {i}'
s('맞음','열 더하고, 나눠 백필(규약대로 트랜잭션 밖)',mig(['alter table tasks add column note text'],['alter table tasks drop column note']),
 mig(["for (;;) { const { rows } = await sql`update tasks set note = title where id in (select id from tasks where note is null limit 500) returning id`.execute(db); if (rows.length === 0) break; }"],['select 1'],O))
s('맞음','새 표, 외래 키, 인덱스, 권한',mig(['create table notes (id uuid primary key, user_id uuid not null references users (id) on delete cascade, body text unique)','create index notes_user on notes (user_id)','grant select on notes to tooday_app'],['drop table notes']))
s('맞음','유일 인덱스를 밖에서 만들고 제약으로 붙임',mig([dc('new_key'),'create unique index concurrently new_key on tasks (user_id, id)'],[dc('new_key')],O),
 mig(['alter table tasks add constraint new_key unique using index new_key'],['alter table tasks drop constraint new_key','create unique index new_key on tasks (user_id, id)']))
s('맞음','외래 키 NOT VALID 뒤 VALIDATE',mig(['alter table audit_events add column project_id uuid','lock table projects in share row exclusive mode','alter table audit_events add constraint new_fk foreign key (project_id) references projects (id) not valid'],['alter table audit_events drop column project_id']),
 mig(['alter table audit_events validate constraint new_fk'],['select 1']))
s('맞음','CHECK NOT VALID 뒤 VALIDATE, NOT NULL',mig(["alter table users add constraint new_ck check (signup_key is not null) not valid"],['alter table users drop constraint new_ck']),mig(['alter table users validate constraint new_ck'],['select 1']),mig(['alter table users alter column signup_key set not null'],['alter table users alter column signup_key drop not null']))
s('맞음','기본값이 있는 열',mig(['alter table tasks add column pinned boolean not null default false'],['alter table tasks drop column pinned']))
s('맞음','인덱스 바꾸기 한 마이그레이션',mig([dc('new_index'),'create index concurrently new_index on tasks (user_id, position, id)',dc('tasks_user_id_position')],[dc('tasks_user_id_position'),'create index concurrently tasks_user_id_position on tasks (user_id, position)',dc('new_index')],O))
s('맞음','인덱스 바꾸기 두 마이그레이션',mig([dc('new_index'),'create index concurrently new_index on tasks (user_id, position, id)'],[dc('new_index')],O),mig([dc('tasks_user_id_position')],[dc('tasks_user_id_position'),'create index concurrently tasks_user_id_position on tasks (user_id, position)'],O))
s('맞음','인덱스 이름 바꾸기',mig(['alter index tasks_user_id_position rename to renamed'],['alter index renamed rename to tasks_user_id_position']))
s('맞음','인덱스 없는 열 지우기',mig(['alter table tasks drop column version'],['alter table tasks add column version integer not null default 1']))
s('맞음','인덱스 걸린 열 이름 바꾸기',mig(['alter table tasks rename column sync_seq to seq'],['alter table tasks rename column seq to sync_seq']))
s('맞음','인덱스 걸린 열의 형을 다시 쓰지 않고 바꿈(text→varchar)',mig(['alter table refresh_tokens alter column token_hash type varchar'],['alter table refresh_tokens alter column token_hash type text']))
s('맞음','REINDEX CONCURRENTLY',mig(['reindex index concurrently tasks_user_id_position'],['select 1'],O))
s('맞음','열거형과 그 열',mig(["create type mood as enum ('a')",'alter table tasks add column mood mood'],['alter table tasks drop column mood','drop type mood']))
s('맞음','열거형에 값 더하기(밖)',mig(["create type mood as enum ('a')"],['drop type mood']),mig(["alter type mood add value if not exists 'b'"],['select 1'],O))
s('맞음','밖에서 VALIDATE',mig(["alter table users add constraint new_ck check (length(name) > 0) not valid"],['alter table users drop constraint new_ck']),mig(['alter table users validate constraint new_ck'],['select 1'],O))
s('틀림','인덱스 바꾸기: 새것은 맞게 만들고 옛것을 마지막에 잠그며 지움',mig([dc('new_index'),'create index concurrently new_index on tasks (user_id, position, id)','drop index if exists tasks_user_id_position'],[dc('tasks_user_id_position'),'create index concurrently tasks_user_id_position on tasks (user_id, position)',dc('new_index')],O))
s('틀림','인덱스 바꾸기: 옛것을 먼저 잠그며 지움',mig([dc('new_index'),'drop index if exists tasks_user_id_position','create index concurrently new_index on tasks (user_id, position, id)'],[dc('tasks_user_id_position'),'create index concurrently tasks_user_id_position on tasks (user_id, position)',dc('new_index')],O))
s('틀림','인덱스 둘: 둘째만 잠그며 만듦',mig([dc('one'),'create index concurrently one on tasks (title)',dc('two'),'create index two on tasks (version)'],[dc('one'),dc('two')],O))
s('틀림','인덱스 둘(표 둘): 둘째만 잠그며 만듦',mig([dc('one'),'create index concurrently one on tasks (title)',dc('two'),'create index two on projects (name)'],[dc('one'),dc('two')],O))
s('틀림','밖에서 유일 인덱스를 잠그며 만듦',mig([dc('new_key'),'create unique index new_key on tasks (user_id, id)'],[dc('new_key')],O))
s('틀림','열을 유일하게 더함',mig(['alter table tasks add column code text unique'],['alter table tasks drop column code']))
s('틀림','먼저 지우기 없이 만듦(다시 못 돌림)',mig(['create index concurrently new_index on tasks (title)'],[dc('new_index')],O))
s('틀림','if not exists로 만듦(INVALID가 남음)',mig(['create index concurrently if not exists new_index on tasks (title)'],[dc('new_index')],O))
s('틀림','새 표의 down이 빈 것',mig(['create table notes (id int)'],['select 1']))
s('틀림','down이 정렬 규칙을 잃음',mig(['alter table tasks drop column title'],["alter table tasks add column title text collate \"C\" not null",'alter table tasks add constraint tasks_title_not_empty check (length(title) > 0)']))
s('틀림','외래 키를 지우고 down이 안 되돌림',mig(['alter table tasks drop constraint tasks_user_id_project_id_fkey']+[],['select 1']))
s('틀림','down이 외래 키를 안 지움',mig(['alter table audit_events add constraint new_fk foreign key (user_id) references users (id) not valid'],['select 1']))
s('틀림','down이 CHECK를 다르게 되돌림',mig(['alter table tasks drop constraint tasks_duration_min_positive'],['alter table tasks add constraint tasks_duration_min_positive check (duration_min >= 0)']))
s('틀림','down이 표 옵션을 안 되돌림',mig(['alter table tasks set (fillfactor = 70)'],['select 1']))
s('틀림','down이 역할을 남김',mig(['create role tooday_new'],['select 1']))
s('틀림','down이 표의 소유자를 안 되돌림',mig(['alter table audit_events owner to tooday_app'],['select 1']))
s('틀림','down이 실패함',mig(['alter table tasks add column note text'],['alter table tasks drop column nope']))
s('틀림','안에서 표를 다시 씀(integer→bigint)',mig(['alter table tasks alter column version type bigint'],['alter table tasks alter column version type integer']))
s('틀림','안에서 REINDEX',mig(['reindex index tasks_user_id_position'],['select 1']))
