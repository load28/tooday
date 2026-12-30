#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH
case $1 in
fmt) biome check --write --diagnostic-level=error apps packages scripts 2>&1 | tail -40; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | tail -5; git diff ;;
bff) (cd apps/bff && NO_COLOR=1 timeout 700 bun test 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail)' | head -80) ;;
web) (cd apps/web && timeout 500 vitest run 2>&1 | grep -E 'Tests|FAIL|Error:|❯ src' | sort | uniq | head -60) ;;
mut) timeout 1000 python3 tmp379/mut.py $2 ${3:-0/1} ;;
sse) # 웹 BFF 프로토콜 모드 제한 유휴ms
  [ $2 = new ] || cp tmp379/main/web.ts.txt apps/web/src/app/task-events.ts; [ $3 = new ] || cp tmp379/main/bff.ts.txt apps/bff/src/sync-events.ts
  sed -i "s#    const { userId, isSessionStillLive } = c.get('auth');#&\n    console.error('SSE 처리', Date.now() % 1e6, c.req.raw.signal.aborted);#" apps/bff/src/sync-events.ts; grep -c 'SSE 처리' apps/bff/src/sync-events.ts
  (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b)
  google-chrome --version; LABEL="웹=$2,TABS=${8:-1},LIFE=${9:-}" TABS=${8:-1} LIFE=${9:-} STOP=${10:-80000} PROTO=$4 MODE=$5 LIMIT=${6:-400} IDLE=${7:-0} timeout 1000 bun test ./tmp379/sse.test.ts 2>&1 | grep -E 'SSE|rror|fail|front' | head -80 ;;
esac
exit 0
