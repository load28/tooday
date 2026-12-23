set -uo pipefail
C1="$(git log --format=%H --grep='pin the aggregate refetch' | tail -1)"
T=src/entities/task
prepare() { git show "$C1:apps/web/$T/server-cache.ts" > "apps/web/$T/server-cache-old.ts"; cp tmp290/compare.test.ts "apps/web/$T/compare.test.ts"; }
shards() {
  local mode=$1 from=$2 to=$3 of=$4 bad=0 pids=()
  for ((i = from; i < to; i++)); do
    (cd apps/web && SAME=${SAME:-} FLIP=${FLIP:-} KIND290=$mode SHARD=$i/$of NO_COLOR=1 timeout 900 bun run test $T/compare.test.ts --disable-console-intercept --dangerouslyIgnoreUnhandledErrors > "/tmp/$mode-$i.log" 2>&1) & pids+=($!)
  done
  for p in "${pids[@]}"; do wait "$p" || bad=1; done
  for ((i = from; i < to; i++)); do grep -aE -A5 '^(RESULT|DIFF)|Duration|Tests ' "/tmp/$mode-$i.log" | grep -aE '^(RESULT|DIFF| 상태|  \[)|Duration|Tests ' | cut -c1-1800 || true; grep -aq "^RESULT $mode" "/tmp/$mode-$i.log" || { bad=1; tail -40 "/tmp/$mode-$i.log"; }; done
  return $bad
}
