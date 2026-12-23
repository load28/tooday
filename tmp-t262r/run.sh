set -u
image=postgres:16@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a
src=$(findmnt -no SOURCE -T /var/lib/docker); parent=$(lsblk -no pkname "$src" | head -1); disk=${parent:+/dev/$parent}; disk=${disk:-$(readlink -f "$src")}
opts=()
case "$DISK" in *mb) opts+=(--device-write-bps "$disk:$DISK");; iops*) opts+=(--device-write-iops "$disk:${DISK#iops}");; esac
docker run -d --name pg -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=tooday_test "${opts[@]}" "$image"
docker run -d --name rd -p 6379:6379 redis:7@sha256:6b645a37f49b0546582468706b32e71a8b7fbb5ba4583d0f9e27a8004716b738
docker exec pg sh -c 'cat /sys/fs/cgroup/io.max'
for i in $(seq 90); do docker exec pg pg_isready -h 127.0.0.1 -U postgres -d tooday_test && break; sleep 1; done
file=apps/bff/src/platform/db/migrate.test.ts
cp $file /tmp/fixed.ts
left() { docker exec pg psql -U postgres -qAt -c "select 'LEFT dbs=' || (select count(*) from pg_database where datname like 'tooday_migrate_%') || ' roles=' || (select count(*) from pg_roles where rolname like 'tooday_master_%')"; }
clean() { docker exec pg psql -U postgres -qAt -c "select format('drop database %I with (force)', datname) from pg_database where datname like 'tooday_migrate_%'" -c "select format('drop role %I', rolname) from pg_roles where rolname like 'tooday_master_%'" | while read -r q; do docker exec pg psql -U postgres -q -c "$q" < /dev/null; done; }
[ "$CODE" != each ] && cp tmp-t262r/$CODE.txt $file
if [ "$MODE" = full ]; then target=src; else target=src/platform/db/migrate.test.ts; fi
cd apps/bff
date -u
for i in $(seq ${TIMES:-1}); do
  timeout -k 5 420 bun test $target > /tmp/full.log 2>&1; echo "== exit $?"
  grep -E "^\(fail\)|timed out|^Ran|Unhandled" /tmp/full.log | sort -u | cut -c1-200
  echo "== last lines"; grep -E "^\(|^::|^src|##" /tmp/full.log | tail -6 | cut -c1-200
  echo "== migrate"; grep -E "마이그레이션마다|outsideTransaction 마|CIC 마|잠금을 retries|0010_tasks_user_id_position >|0013_audit_events_occurred_at >|역할을 만드는 마" /tmp/full.log | sort -u | cut -c1-170
  left
  docker exec pg psql -U postgres -c "select pid, datname, state, wait_event_type, wait_event, now()-query_start as age, left(query,90) q from pg_stat_activity where backend_type in ('client backend','checkpointer','autovacuum worker')"
done
docker logs pg 2>&1 | grep "checkpoint complete" | sed -E 's/.*UTC \[[0-9]+\] LOG: +//; s/distance.*//' | grep -vE "wrote [0-9]{1,2} buffers" | head -8
