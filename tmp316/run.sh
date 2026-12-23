#!/usr/bin/env bash
set -uo pipefail
T=apps/web/src/entities/task
main() { git fetch -q --depth=1 origin d89185b632e5147d38b35f37e857846ba2d387ef; git checkout -q FETCH_HEAD -- $T/server-cache.ts $T/summaries.ts $T/synced-rows.ts; }
back() { git checkout -q HEAD -- $T; }
probe() { rm -f /tmp/out.txt; cp tmp316/$1.test.ts $T/tmp316.test.ts; [ "$2" = jsdom ] && sed -i '1i // @vitest-environment jsdom' $T/tmp316.test.ts; (cd apps/web && bunx --no-install vitest run src/entities/task/tmp316.test.ts 2>&1 | grep -E 'Tests|FAIL|Error:|❯ src|Unhandled' | head -20); rm $T/tmp316.test.ts; cat /tmp/out.txt; }
case $1 in
probe) for v in main new; do echo "######## $v"; [ $v = new ] || main; probe stale jsdom; PRUNE=0 probe fuzz jsdom; probe fuzz jsdom; back; done
  echo '######## trace'; ONLY=584 KIND='짧게(요청 하나의 종류만)' probe fuzz jsdom; ONLY=48 KIND='연결 끊김' probe fuzz jsdom; main; echo main; ONLY=584 KIND='짧게(요청 하나의 종류만)' probe fuzz jsdom; back ;;
mut) python3 -I tmp316/mut.py ;;
chrome) for v in main new; do echo "######## $v"; [ $v = new ] || main; (cd apps/web && bun run build > /tmp/b.log 2>&1) || tail /tmp/b.log; timeout 240 bun --no-install tmp316/chrome.ts; back; done ;;
esac
exit 0
