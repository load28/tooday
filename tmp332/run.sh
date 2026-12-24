#!/usr/bin/env bash
set -uo pipefail
BASE=6e78b1f
E=apps/web/src/entities
SC=$E/task/server-cache.ts
VT="bunx --no-install vitest run"
old() { git archive "$BASE" $E/task | tar x -C /tmp; cp -r /tmp/$E/task $E/task-main; rm $E/task-main/*.test.ts*; sed -i 's#@/entities/task/#@/entities/task-main/#g' $E/task-main/*; }
inter() { local i=0; for a in rename,known knownOut,createIn createOut,project remove,failed; do i=$((i+1)); (cd apps/web; ACTS=$a OUT=/tmp/w$i timeout 1200 $VT src/entities/tmp332.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do cat /tmp/w$i 2>/dev/null || tail -30 /tmp/l$i; rm -f /tmp/w$i; done; }
case $1 in
inter) old; cp tmp332/inter.test.ts $E/tmp332.test.ts; inter ;;
sens) old; cp tmp332/inter.test.ts $E/tmp332.test.ts; export QUIET=1 K=12; for m in kept late-unsub late-end no-prune delta-not-awaited seq; do git checkout -q HEAD -- $E/task; python3 tmp332/mut.py $m; echo "### $m"; inter; done ;;
turn) old; cp tmp332/turn.test.ts $E/tmp332.test.ts; for i in 1 2 3 4; do (cd apps/web; BUDGET=100 FROM=$((i*1000000+$2)) OUT=/tmp/w$i timeout 800 $VT src/entities/tmp332.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do cat /tmp/w$i || tail -30 /tmp/l$i; done ;;
frames) cp tmp332/frames.ts apps/web/src/tmp332-frames.ts
  T="src/app/task-detail-delete.test.tsx src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx src/entities/task/server-cache-render.test.tsx src/entities/task/server-summaries.test.tsx"
  for t in $T; do sed -i "0,/^import /s//import '@\/tmp332-frames';\nimport /" apps/web/$t; head -3 apps/web/$t; done
  for v in old1 new1 old2 new2; do case $v in old*) git show $BASE:$SC > $SC ;; new*) git show HEAD:$SC > $SC ;; esac
    (cd apps/web; FRAMES=/tmp/f-$v timeout 300 $VT $T 2>&1 | grep -E 'Tests |FAIL|Error:' | head); done
  python3 -I tmp332/frames.py /tmp/f-old1 /tmp/f-old2 /tmp/f-new1 /tmp/f-new2 ;;
tests) python3 tmp332/tests.py; git diff -- $E/task/server-cache.test.ts; cp $E/task/server-cache.test.ts /tmp/t.ts
  t() { echo "### $1"; (cd apps/web; timeout 300 $VT src/entities/task/server-cache.test.ts 2>&1 | grep -E 'Tests |FAIL|AssertionError' | sort | uniq | head -20); }
  t NEW; bunx --no-install biome check --diagnostic-level=error $E/task | tail -5
  for m in kept null-open; do git show HEAD:$SC > $SC; python3 tmp332/mut.py $m; t "NEW $m"; done
  git show $BASE:$SC > $SC; t MAIN
  for m in kept null-open-old; do git show $BASE:$SC > $SC; python3 tmp332/mut.py $m; t "MAIN $m"; done
  git show HEAD:$SC > $SC; git show HEAD:$E/task/server-cache.test.ts > $E/task/server-cache.test.ts
  for m in kept null-open; do git show HEAD:$SC > $SC; python3 tmp332/mut.py $m; t "지금 테스트, NEW $m"; done ;;
dep) for f in task-sync source-rows server-cache; do for k in "import '@/entities/task/$f';" "import type * as x from '@/entities/task/$f'; export type Y = typeof x;"; do printf '%s\n' "$k" > apps/web/src/features/tasks/tmp332.ts; echo "### $k"; bun run lint:deps 2>&1 | grep -E 'error|violation|no dep' | head -3; done; done; rm apps/web/src/features/tasks/tmp332.ts; echo '### 그대로'; bun run lint:deps 2>&1 | tail -4 ;;
esac
exit 0
