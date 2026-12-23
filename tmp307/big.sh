. tmp307/lib.sh; prepare
from=$1; bad=0
for impl in old new; do
  pids=()
  for i in $(seq $from $((from + 3))); do (cd apps/web && IMPL=$impl N=$N SHARD=$i/8 BASE=5000000 NO_COLOR=1 bun run test src/entities/task/rv.test.ts --disable-console-intercept --dangerouslyIgnoreUnhandledErrors > /tmp/$impl-$i.log 2>&1) & pids+=($!); done
  for p in "${pids[@]}"; do wait $p || bad=1; done
  grep -ahE '^RESULT|Tests ' /tmp/$impl-*.log | cut -c1-1500
done
for i in $(seq $from $((from + 3))); do cmp /tmp/rv-old-$i.txt /tmp/rv-new-$i.txt && echo "SAME $i $(grep -c . /tmp/rv-new-$i.txt)" || { bad=1; diff /tmp/rv-old-$i.txt /tmp/rv-new-$i.txt | head -4; }; done
exit $bad
