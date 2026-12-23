#!/usr/bin/env bash
set -uo pipefail
T=apps/web/src/entities/task
web() { (cd apps/web && bunx --no-install vitest run "$@" 2>&1 | grep -vE '^\s*$' | grep -E 'Tests|Test Files|FAIL|Error:|Errors|expected|received|❯ src' | uniq | head -${LINES_MAX:-60}); }
probe() { rm -f /tmp/out.txt; cp tmp300/$1.test.ts $T/tmp300.test.ts; LINES_MAX=12 web src/entities/task/tmp300.test.ts; rm $T/tmp300.test.ts; cat /tmp/out.txt; }
main() { git fetch -q --depth=1 origin main; git checkout -q FETCH_HEAD -- $T/server-cache.ts $T/summaries.ts $T/synced-rows.ts $T/aggregate-reads.ts; }
draft() { git fetch -q --depth=1 origin main; git checkout -q FETCH_HEAD -- $T/aggregate-reads.ts; }
back() { git checkout -q HEAD -- $T; }
case $1 in
check)
  bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check apps packages scripts 2>&1 | tail -60; bun run lint:deps 2>&1 | tail -3; web
  echo "== 새 테스트를 옛 코드로"; main; web src/entities/task; back
  echo "== 새 테스트를 시안(aggregate-reads만 main)으로"; draft; web src/entities/task; back ;;
probe)
  for v in main draft new; do echo "######## $v"; [ $v = new ] || $v; for p in reopen recover; do probe $p; done; back; done ;;
mut) python3 tmp300/mut.py ;;
chrome)
  for v in main new; do echo "######## $v"; [ $v = new ] || $v; (cd apps/web && bun run build > /tmp/b.log 2>&1) || tail /tmp/b.log; timeout 240 bun --no-install tmp300/chrome.ts; back; done ;;
esac
exit 0
