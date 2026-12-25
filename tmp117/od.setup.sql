\set ON_ERROR_STOP 1
create table users(id uuid primary key);
create table tasks(id uuid primary key, user_id uuid not null references users on delete cascade, project_id uuid, title text not null, date text not null, start_at text not null, duration_min int not null, status text not null, position text collate "C" not null, version int not null default 1, sync_seq bigint not null default 0, deleted_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now());
insert into users select md5('u'||g)::uuid from generate_series(1,2000) g;
-- 20명은 10,000개, 나머지는 약 900개. 날짜는 3년 전부터 30일 뒤까지, 지난 업무의 90%는 끝남
insert into tasks select md5('t'||n)::uuid, md5('u'||u)::uuid, md5('p'||u||'-'||(1+n%10))::uuid, 'title of the task', to_char(d,'YYYY-MM-DD'), lpad((8+(n*7%12))::text,2,'0')||':00',30,
 case when d<current_date then case when random()<.9 then 'done' else (array['todo','doing'])[1+n%2] end else 'todo' end,'a0',1,n%100000, case when random()<.05 then now()-interval '10 days' end
from (select n, case when n%10=0 then 1+(n/10)%20 else 1+n%2000 end u, current_date - 1095 + ((n::bigint*1125/2000000)::int + (n%5)) d from generate_series(1,2000000) n) s;
create index on tasks(user_id,date,start_at);
create index on tasks(user_id,sync_seq);
create index on tasks(user_id,project_id,status,deleted_at);
create index tasks_deleted_at on tasks(deleted_at) where deleted_at is not null;
vacuum analyze;
