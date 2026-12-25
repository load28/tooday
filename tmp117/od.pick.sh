cd /tmp; Q="execute od(md5('u5')::uuid,'2026-12-25','done',20)"
P="set plan_cache_mode=force_custom_plan; $(grep '^prepare' $T/measure/od.sql)"
show() { psql -Atqd od -c "$P" -c "explain (analyze,buffers) $Q" -c "explain (analyze,buffers) $Q" -c "explain (analyze,buffers) $Q" | grep -E "Scan|Buffers|Execution" | tail -4 | sed "s/^ *//;s/^/  $1 /"; }
one() { a=$(psql -Atd od -c "select pg_current_wal_insert_lsn()"); r=$(pgbench -n -f $1.sql -c 1 -t 20000 od 2>/dev/null | grep "latency average" | sed 's/.*= //'); psql -Atd od -c "select '  $1 $r '||round(pg_wal_lsn_diff(pg_current_wal_insert_lsn(),'$a')/20000)||'B'"; }
for cols in "user_id,date,start_at,id" "user_id,date,start_at" "user_id,date" ""; do echo "## [$cols]"
psql -qd od -c "drop index if exists tasks_overdue"; [ -n "$cols" ] && psql -qd od -c "create index tasks_overdue on tasks($cols) where deleted_at is null and status<>'done'"
psql -qd od -c "vacuum analyze tasks"; [ -n "$cols" ] && psql -Atd od -c "select '  '||pg_size_pretty(pg_relation_size('tasks_overdue'))"; show vacuum뒤; one edit; one create; done
