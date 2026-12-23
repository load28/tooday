#!/usr/bin/env bash
set -uo pipefail
T=apps/web/src/entities/task
use() { case $1 in
  main) git fetch -q --depth 200 origin main; git checkout -q 640bb33 -- $T ;;
  arch) use main; git apply tmp305/arch.diff --include="$T/*" ;;
  mine) ;; esac; }
web() { (cd apps/web && timeout ${LIMIT:-300} bunx --no-install vitest run "$@" 2>&1); }
brief() { grep -E 'Tests|FAIL|Error:|❯ src' | sort -u | head -60; }
case $1 in
check)
  bun run typecheck 2>&1 | grep -E "error|Tasks:"
  bunx --no-install biome check --diagnostic-level=error apps packages scripts docs 2>&1 | tail -60
  bun run lint:deps 2>&1 | grep -E "✘|error|no dep"
  web | brief
  echo '## 새 테스트를 main과 시안의 제품 코드로'
  for v in main arch; do
    cp $T/*.test.ts* /tmp/ ; use $v; cp /tmp/server-cache.test.ts /tmp/held-scopes.test.ts $T/
    [ $v = arch ] && cp /tmp/synced-rows.test.ts $T/
    echo "== $v"; web $T/server-cache.test.ts src/entities/task | brief; git checkout -q HEAD -- $T; done ;;
walk)
  use $2; cp tmp305/walk.test.ts $T/tmp305.walk.test.ts; cp tmp305/fuzz.test.ts $T/tmp305.fuzz.test.ts
  export BUDGET=${3:-200} DEPTH=${4:-5} LIMIT=900
  for i in 0 1; do OUT=/tmp/w$i PART=$i/2 web src/entities/task/tmp305.walk.test.ts > /tmp/lw$i & done
  for i in 1 2; do OUT=/tmp/f$i FROM=$((i * 10000000)) STEPS=25 web src/entities/task/tmp305.fuzz.test.ts > /tmp/lf$i & done
  wait; for f in w0 w1 f1 f2; do echo "--- $f"; brief < /tmp/l$f; cut -c1-1500 /tmp/$f; done ;;
exh)
  use $2; cp tmp305/walk.test.ts $T/tmp305.walk.test.ts; export BUDGET=${4:-420} DEPTH=${3:-5} LIMIT=900
  for i in 0 1 2 3; do OUT=/tmp/w$i PART=$i/4 web src/entities/task/tmp305.walk.test.ts > /tmp/lw$i & done
  wait; for i in 0 1 2 3; do echo "--- $i"; brief < /tmp/lw$i; cut -c1-1200 /tmp/w$i; done ;;
rand)
  use $2; cp tmp305/walk.test.ts $T/tmp305.walk.test.ts; export BUDGET=${3:-120} LIMIT=900
  for i in 1 2 3 4; do OUT=/tmp/w$i RAND=$((i * 7919 + ${SEED:-0})) web src/entities/task/tmp305.walk.test.ts > /tmp/lw$i & done
  wait; for i in 1 2 3 4; do brief < /tmp/lw$i; cut -c1-1600 /tmp/w$i; done ;;
recover) use $2; cp tmp305/recover.test.ts $T/tmp305.recover.test.ts; OUT=/tmp/w web src/entities/task/tmp305.recover.test.ts | brief; cat /tmp/w ;;
trace) use $2; cp tmp305/walk.test.ts $T/tmp305.walk.test.ts; cp tmp305/fuzz.test.ts $T/tmp305.fuzz.test.ts
  [ -n "${PATHS:-}" ] && { OUT=/tmp/w web src/entities/task/tmp305.walk.test.ts | brief; cat /tmp/w; }
  [ -n "${TRACE:-}" ] && { OUT=/tmp/f web src/entities/task/tmp305.fuzz.test.ts | brief; cut -c1-400 /tmp/f; } ;;
chrome) use $2; (cd apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }
  timeout 200 bun tmp305/chrome.ts localhost localhost || echo FAILED; pkill -f src/index.ts; pkill -f server/index.mjs; pkill chrome; sleep 1
  timeout 200 bun tmp305/chrome.ts app.tooday.test api.tooday.test || echo FAILED ;;
hang) python3 - <<'P'
p='apps/web/src/entities/task/server-cache.ts'; s=open(p).read(); assert s.count('    cursor = Math.min(')==1; open(p,'w').write(s.replace('    cursor = Math.min(','    cursor ??= Math.min('))
P
  LIMIT=100 web src/entities/task/server-cache.test.ts | tail -25; echo "exit ${PIPESTATUS[0]}" ;;
mut) python3 tmp305/mut.py $2 ;;
esac
exit 0
