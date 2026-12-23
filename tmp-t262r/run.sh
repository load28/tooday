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
if [ "$MODE" = inject ]; then
  for v in none assert hang-cic hang-snapshot hang-role hang-create; do
    if [ "$CODE" = base ]; then cp tmp-t262r/base.txt $file; else cp /tmp/fixed.ts $file; fi
    python3 tmp-t262r/inject.py $file $v
    echo "##### $CODE $v"
    (cd apps/bff && timeout 60 bun test src/platform/db/migrate.test.ts > /tmp/one.log 2>&1; echo "exit $?")
    grep -vE "^\s+at |^$" /tmp/one.log | tail -70 | cut -c1-200
    left; clean
  done
else
  [ "$CODE" = base ] && cp tmp-t262r/base.txt $file
  (cd apps/bff && bun test src > /tmp/full.log 2>&1; echo "== full exit $?")
  grep -E "^\(fail\)|timed out|^Ran" /tmp/full.log | sort -u
  echo "== slowest"
  grep -E "^\(pass\)|^\(fail\)" /tmp/full.log | sed -E 's/^(.*) \[([0-9.]+)ms\]$/\2\t\1/' | sort -rn | head -28 | cut -c1-220
  echo "== migrate.test.ts"
  grep -E "마이그레이션마다|outsideTransaction 마|CIC 마|잠금을 retries|0010_tasks_user_id_position >|0013_audit_events_occurred_at >|역할을 만드는 마" /tmp/full.log | sort -u | cut -c1-200
  docker logs pg 2>&1 | grep "checkpoint complete" | sed -E 's/.*LOG: +//; s/distance.*//' | sort -t' ' -k4 -rn | head -5
  docker logs pg 2>&1 | grep "checkpoint complete" | sed -E 's/.*LOG: +//; s/distance.*//' | sed -n 1,4p
  left
fi
