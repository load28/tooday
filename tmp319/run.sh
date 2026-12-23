set -uo pipefail
S=apps/web/src/entities/task/summaries.ts
T=apps/web/src/entities/task/server-summaries.test.tsx
vt() { (cd apps/web && bunx --no-install vitest run "$@" 2>&1); }
case $1 in
unit)
  cp tmp319/outage.test.tsx.txt apps/web/src/entities/task/tmp319.test.tsx
  LABEL=PR vt --environment jsdom src/entities/task/tmp319.test.tsx | grep -E '^##|Tests|FAIL|Error'
  git show 3236026:$S > $S
  LABEL=main vt --environment jsdom src/entities/task/tmp319.test.tsx | grep -E '^##|Tests|FAIL|Error'
  rm apps/web/src/entities/task/tmp319.test.tsx
  echo '##새 테스트를 T300 뒤의 main에서'; vt src/entities/task/server-summaries.test.tsx | grep -E 'FAIL|Tests' | sort -u
  git checkout -q HEAD -- $S
  for f in open-collection server-cache summaries synced-rows; do git show d89185b:apps/web/src/entities/task/$f.ts > apps/web/src/entities/task/$f.ts 2>/dev/null || rm apps/web/src/entities/task/$f.ts; done
  echo '##새 테스트를 T300 전의 main에서'; vt src/entities/task/server-summaries.test.tsx | grep -E 'FAIL|Tests' | sort -u
  git checkout -q HEAD -- apps
  python3 tmp319/mut.py ;;
order)
  git show 3426110:tmp301/prep.sh > /tmp/prep.sh
  mkdir -p tmp301; for f in world.ts.txt compare.test.ts.txt; do git show 3426110:tmp301/$f > tmp301/$f; done
  bash /tmp/prep.sh > /dev/null
  W=apps/web/src/tmp301/world.ts
  go() { for i in 0 1 2 3; do (cd apps/web; LEN=$2 LONG_MS=$3 BASE_MS=0 PART=$i/4 timeout 560 bunx --no-install vitest run --environment jsdom src/tmp301/compare.test.ts -t 'short|long' > /tmp/p$i.log 2>&1) & done; wait; for i in 0 1 2 3; do echo "=== $1 $i"; grep '^##' /tmp/p$i.log | grep -vE 'MORE-READS|FEWER|DROPS|ONLY-MAIN|PR-FAILED'; tail -4 /tmp/p$i.log; done; }
  go '답 0초(마이크로태스크)' 4 20000
  sed -i "s/if (ms === 0) queueMicrotask(end);/if (ms === 0) setTimeout(end, 0);/; s/if (s.saveMs) await new Promise((r) => setTimeout(r, s.saveMs));/await new Promise((r) => setTimeout(r, s.saveMs));/" $W
  grep -c 'setTimeout(end, 0)' $W; grep -c 'await new Promise((r) => setTimeout(r, s.saveMs));' $W
  go '답 0초(따로 온 답)' 5 60000 ;;
esac
exit 0
