export NO_COLOR=1; T=src/modules/task/adapters/sql/sync-reader.test.ts
conns(){ sleep 1; psql "$PG_TEST_URL" -Atc "select count(*) from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid()"; }
cd apps/bff
run(){ local s=$(date +%s%N); timeout 60 bun test $T > /tmp/o 2>&1; echo "## $1 | exit $? | $(( ($(date +%s%N)-s)/1000000 ))ms | $(grep -cE '^\(pass\)' /tmp/o) pass $(grep -cE '^\(fail\)' /tmp/o) fail | 남은 연결 $(conns)"; }
run '그대로'
cp $T /tmp/orig
python3 - "$T" <<'P'
import sys;p=sys.argv[1];s=open(p).read();o="      await write();\n";assert s.count(o)==1;open(p,'w').write(s.replace(o,""))
P
run '쓰기를 하지 않음(모두 실패해야 함)'; cp /tmp/orig $T
python3 - "$T" <<'P'
import sys;p=sys.argv[1];s=open(p).read();o="      await write();\n";open(p,'w').write(s.replace(o,"      await write();\n      throw new Error('write failed');\n"))
P
run '쓰기가 실패함(모두 실패해야 함)'; cp /tmp/orig $T
n=$(( $(nproc)*4 )); for i in $(seq $n); do timeout 200 yes > /dev/null & done
s=$(date +%s); timeout 150 bun test --rerun-each 60 $T > /tmp/o 2>&1; echo "## CPU 부하 yes $n개(코어 $(nproc)) | exit $? | $(( $(date +%s)-s ))s"
grep -E '^\(fail\)|^ *[0-9]+ (pass|fail)$' /tmp/o | sort | uniq -c
grep '^(pass)' /tmp/o | grep -oE '[0-9.]+ms' | tr -d ms | sort -n | awk '{a[NR]=$1} END {print "## ms p50", a[int(NR/2)], "max", a[NR], "n", NR}'
pkill yes; echo "## 남은 연결 $(conns)"
