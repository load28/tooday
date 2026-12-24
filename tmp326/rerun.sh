cd apps/bff; export NO_COLOR=1; F=src/modules/task/adapters/sql/sync-reader.test.ts
bun test --rerun-each 100 $F > /tmp/o 2>&1; echo "## exit $?"; grep -vE '^\(pass\)' /tmp/o | tail -30 | cut -c1-300
grep '^(pass)' /tmp/o | grep -oE '[0-9.]+ms' | tr -d ms | sort -n | awk '{a[NR]=$1} END {print "## ms p50", a[int(NR/2)], "max", a[NR], "n", NR}'
