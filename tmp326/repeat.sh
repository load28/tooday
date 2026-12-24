F=src/modules/task/adapters/sql/sync-reader.test.ts
cd apps/bff; export NO_COLOR=1
bun test --rerun-each 200 $F > /tmp/o 2>&1; echo "## exit $?"
grep -vE '^\(pass\)' /tmp/o | tail -40 | cut -c1-300
grep '^(pass)' /tmp/o | grep -oE '[0-9.]+ms' | tr -d ms | sort -n | awk '{a[NR]=$1} END {print "## ms p50", a[int(NR/2)], "max", a[NR], "n", NR}'
for i in 1 2 3 4 5; do bun test src > /tmp/a 2>&1; echo "## full $i exit $?"; grep -E '^\(fail\)|^ *[0-9]+ (pass|fail)$|^Ran' /tmp/a; done
