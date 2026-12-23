for i in 0 1 2 3; do
  (cd apps/web && SEED=$((i % 2)) RSEED=$((i * 7919 + 11)) ORDERS=$1 LEN=20 bun test src/entities/task/compare.test.ts > "/tmp/random-$i" 2>&1; echo "exit $?" >> "/tmp/random-$i") &
done
wait
for i in 0 1 2 3; do echo "== $i"; grep -E '^무작위|^exit|^\(' "/tmp/random-$i"; grep -E '^끝까지 다름' -A2 "/tmp/random-$i" | head -9 | cut -c1-900; grep -vE '^끝까지 다름' "/tmp/random-$i" | grep -E '^(hold|drop|ok|fail|time|delta|act|expired|dispose)' -A2 | head -6 | cut -c1-1500; done
! grep -qE "^exit [^0]" /tmp/random-*
