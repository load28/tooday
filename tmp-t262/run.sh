set -u
image=postgres:16@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a
args=(); opts=()
case "$VARIANT" in *nofsync*) args=(-c fsync=off);; *tmpfs*) opts+=(--tmpfs /var/lib/postgresql/data);; esac
src=$(findmnt -no SOURCE -T /var/lib/docker); parent=$(lsblk -no pkname "$src" | head -1); disk=${parent:+/dev/$parent}; disk=${disk:-$(readlink -f "$src")}
echo "disk $src $disk"
if [ "$DISK" != normal ]; then case "$DISK" in *iops) opts+=(--device-write-iops "$disk:${DISK%iops}");; *) opts+=(--device-write-bps "$disk:$DISK");; esac; fi
docker run -d --name pg -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=tooday_test "${opts[@]}" "$image" "${args[@]}"
docker run -d --name rd -p 6379:6379 redis:7@sha256:6b645a37f49b0546582468706b32e71a8b7fbb5ba4583d0f9e27a8004716b738
docker exec pg sh -c 'cat /sys/fs/cgroup/io.max' 
for i in $(seq 60); do docker exec pg pg_isready -h 127.0.0.1 -U postgres -d tooday_test && break; sleep 1; done
cd apps/bff
show() { grep -E "마이그레이션마다|outsideTransaction|CIC|잠금을 retries|0010_|0013_|역할이 이미|역할을 만드는|timed out|^Ran|\(fail\)" "$1" | grep -E "ms\]|timed|^Ran" | sort -u | sed -E 's/^(.{0,60}).*\[/\1 … [/'; }
cps() { docker logs --since "$1" pg 2>&1 | grep -E "checkpoint complete" | grep -v "wrote [0-9]\{1,2\} buffers" | sed -E 's/.*UTC \[[0-9]+\] LOG: +//; s/distance.*//'; }
if [ "$VARIANT" = failure ]; then
  f=src/platform/db/migrate.test.ts; cp $f /tmp/orig.ts
  left() { docker exec pg psql -U postgres -Atc "select 'left db', count(*) from pg_database where datname like 'tooday_migrate_%' union all select 'left role', count(*) from pg_roles where rolname like 'tooday_master_%'"; }
  for at in unshift push; do
    cp /tmp/orig.ts $f
    sed -i "s/^afterEach(async () => {/&\n  if (scratchDatabases.length === 2) scratchDatabases.$at('tooday_missing');/" $f
    echo "== failure $at"; bun test $f > /tmp/x.log 2>&1; echo "exit $?"; grep -nE "tooday_missing|지우지 못했다|\(fail\)|^ *[0-9]+ (pass|fail)" /tmp/x.log; left
  done
  exit 0
fi
if [ "$FULL" = yes ]; then t=$(date -u +%Y-%m-%dT%H:%M:%S.%NZ); bun test src > /tmp/full.log 2>&1; echo "== full exit $?"; show /tmp/full.log; cps "$t"; fi
for i in 1 2 3 4 5 6 7 8 9 10; do t=$(date -u +%Y-%m-%dT%H:%M:%S.%NZ); bun test src/platform/db/migrate.test.ts > /tmp/one.log 2>&1; echo "== alone $i exit $?"; show /tmp/one.log | grep -E "CREATEROLE|fail|timed|^Ran"; cps "$t"; done
