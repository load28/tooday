export NO_COLOR=1; T=src/modules/task/adapters/sql/sync-reader.test.ts
conns(){ sleep 1; psql "$PG_TEST_URL" -Atc "select count(*) from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid()"; }
cd apps/bff
run(){ local s=$(date +%s%N); timeout 60 bun test $T > /tmp/o 2>&1; echo "## $1 | exit $? | $(( ($(date +%s%N)-s)/1000000 ))ms | $(grep -cE '^\(pass\)' /tmp/o) pass $(grep -cE '^\(fail\)' /tmp/o) fail | 남은 연결 $(conns)"; }
run '그대로'
cp $T /tmp/orig; S=src/modules/task/adapters/sql/sync-reader.ts; cp $S /tmp/sorig
sub(){ python3 - "$@" <<'P'
import sys;p,o,n=sys.argv[1:];s=open(p).read();assert s.count(o)==1,(o,s.count(o));open(p,'w').write(s.replace(o,n))
P
}
back(){ cp /tmp/orig $T; cp /tmp/sorig $S; }
W="if (result.command === 'SELECT') await write();"
sub $T "$W" ""; run '쓰기를 하지 않음(모두 실패해야 함)'; back
sub $T "$W" "await write();"; run 'SELECT를 가리지 않음(실패해야 함)'; back
sub $T "$W" "if (result.command === 'SELECT') throw new Error('write failed');"; run '쓰기가 실패함(모두 실패해야 함)'; back
sub $T "$W" "if (result.command === 'SELECT') await new Promise(() => {});"; run '쓰기가 끝나지 않음(끝나야 함)'; tail -5 /tmp/o; back
sub $S "const cursor = await currentSyncSeq(trx, input.userId);" "const cursor = await trx.selectFrom('nope' as any).selectAll().execute() as any;"; run 'range의 쿼리가 오류를 냄(1 실패)'; back
n=$(( $(nproc)*4 )); for i in $(seq $n); do timeout 200 yes > /dev/null & done
s=$(date +%s); timeout 150 bun test --rerun-each 60 $T > /tmp/o 2>&1; echo "## CPU 부하 yes $n개(코어 $(nproc)) | exit $? | $(( $(date +%s)-s ))s"
grep -E '^\(fail\)|^ *[0-9]+ (pass|fail)$' /tmp/o | sort | uniq -c
grep '^(pass)' /tmp/o | grep -oE '[0-9.]+ms' | tr -d ms | sort -n | awk '{a[NR]=$1} END {print "## ms p50", a[int(NR/2)], "max", a[NR], "n", NR}'
pkill yes; echo "## 남은 연결 $(conns)"
