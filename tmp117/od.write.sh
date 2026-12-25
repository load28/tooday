# 부분 인덱스가 있을 때와 없을 때의 쓰기. 끝내지 않은 업무를 한 줄씩 고치기, 끝내기, 만들기
cd /tmp; psql -qd od -c "create table if not exists ids as select row_number() over (order by random()) n, id from tasks where status<>'done' and deleted_at is null and date<'2026-12-25'" -c "create unique index if not exists ids_n on ids(n)" -c "alter system set full_page_writes=off" -c "select pg_reload_conf()" >/dev/null
echo "\\set k random(1,150000)
update tasks set title=title||'', version=version+1, sync_seq=sync_seq+1, updated_at=now() where id=(select id from ids where n=:k);" > edit.sql
echo "\\set k random(1,2000)
insert into tasks(id,user_id,title,date,start_at,duration_min,status,position,sync_seq) values(gen_random_uuid(), md5('u'||:k)::uuid,'title of the task','2026-12-'||(10+:k%20),'09:00',30,'todo','a0',:k);" > create.sql
one() { a=$(psql -Atd od -c "select pg_current_wal_insert_lsn()"); r=$(pgbench -n -f $1.sql -c 1 -t ${2:-30000} od 2>/dev/null | grep "latency average" | sed 's/.*= //'); psql -Atd od -c "select '$3 $1 $r WAL/쓰기 '||round(pg_wal_lsn_diff(pg_current_wal_insert_lsn(),'$a')/${2:-30000})||'B'"; }
for i in 1 2; do
psql -qd od -c "drop index if exists tasks_overdue" -c "vacuum tasks"; one edit 30000 없음; one create 30000 없음
psql -qd od -c "create index tasks_overdue on tasks(user_id,date,start_at,id) where deleted_at is null and status<>'done'" -c "vacuum tasks"; one edit 30000 있음; one create 30000 있음
done
