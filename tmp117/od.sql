set plan_cache_mode=force_custom_plan;
prepare od(uuid,text,text,int) as select id,project_id,title,date,start_at,duration_min,status,version,count(*) over() as count from tasks where user_id=$1 and deleted_at is null and date<$2 and status!=$3 order by date,start_at,id limit $4;
\set d '''2026-12-25'''
select count(*) total, count(*) filter (where date<'2026-12-25') past, count(*) filter (where date<'2026-12-25' and status<>'done' and deleted_at is null) overdue from tasks where user_id=md5('u5')::uuid;
\o /dev/null
execute od(md5('u5')::uuid,:d,'done',20);execute od(md5('u5')::uuid,:d,'done',20);execute od(md5('u500')::uuid,:d,'done',20);
\o
explain (analyze,buffers) execute od(md5('u5')::uuid,:d,'done',20);
explain (analyze,buffers) execute od(md5('u500')::uuid,:d,'done',20);
select indexrelid::regclass, pg_size_pretty(pg_relation_size(indexrelid)) from pg_stat_user_indexes where relname='tasks';
