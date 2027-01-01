#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH NO_COLOR=1
W=apps/web/src/entities/task
vt() { (cd apps/web && vitest run src/entities src/app/account-changed.test.ts 2>&1 | grep -E '^\s*(Tests|Test Files)|FAIL|×' | sed -E 's/ [0-9]+m?s$//' | sort -u | head -40 | sed 's/^/## /'); }
case $1 in
mut) timeout 1500 python3 tmp409/mut.py $2 ;;
cross)
  git fetch -q --depth=1 origin main
  echo "## [1] PR 코드 + main의 테스트·가짜 서버(첫 신호 없음)"
  git checkout -q FETCH_HEAD -- $W/change-feed.test.ts $W/server-cache.fixture.ts $W/task-sync.test.ts apps/web/src/app/account-changed.test.ts; vt; git checkout -q HEAD -- apps/web
  echo "## [2] main 코드 + PR의 테스트"
  git checkout -q FETCH_HEAD -- $W/change-feed.ts $W/task-sync.ts; vt; git checkout -q HEAD -- apps/web
  echo "## [3] PR 코드 + PR 테스트, 가짜 서버 둘만 첫 신호 없이(main 것)"
  git checkout -q FETCH_HEAD -- $W/server-cache.fixture.ts; python3 - <<'PY'
p='apps/web/src/app/account-changed.test.ts'; s=open(p).read(); s=s.replace("        queueMicrotask(() => this.dispatchEvent(new Event(SYNC_CHANGE_EVENT)));\n","        void SYNC_CHANGE_EVENT;\n"); open(p,'w').write(s)
PY
  vt; git checkout -q HEAD -- apps/web
  echo "## [4] 원래 그대로"; vt ;;
chrome)
  [ $2 = main ] && git fetch -q --depth=1 origin main && git checkout -q FETCH_HEAD -- $W/change-feed.ts $W/task-sync.ts
  git diff --stat | sed 's/^/## diff /'
  (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b)
  cp tmp409/count.test.ts scripts/count409.test.ts; cp tmp409/chrome409.ts scripts/chrome409.ts
  VARIANT=$2 timeout 600 bun test ./scripts/count409.test.ts 2>&1 | grep -E 'COUNT|rror|fail|pass' | head -80 ;;
esac
exit 0
