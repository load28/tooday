#!/usr/bin/env bash
set -uo pipefail
T=apps/web/src/entities/task
BASE=ed2bfdc4b13277a5f68339690cd565840523d6a6
web() { (cd apps/web && timeout ${LIMIT:-800} bunx --no-install vitest run "$@" 2>&1); }
brief() { sed 's/\x1b\[[0-9;]*m//g' | grep -E 'Tests|FAIL|Error:|❯ src' | sort -u | head -${1:-20}; }
use() { case $1 in new) ;; one) git apply tmp324/one-rule.patch || exit 1 ;; main) git checkout -q $BASE -- $T; git rm -qf --cached $T/sync-cursor.ts $T/sync-cursor.test.ts; rm $T/sync-cursor* ;; *) python3 - "$1" <<'P'
import sys
T='apps/web/src/entities/task/'
E={'onlyone':('held-scopes.ts','if (entry.pending) entry.outdated = true;','if (entry.pending) { entry.outdated = true; break; }'),'noagain':('server-cache.ts','    scopes.readPendingAgain();\n',''),'norewind':('server-cache.ts','    if (rewinds && realtime) feed.pullOrRetry();\n',''),'ahead':('sync-cursor.ts','cursor = Math.min(pulled.cursor, earliestInstalled);','cursor = pulled.cursor;'),'known':('server-cache.ts','{ ...held, tasks: held.tasks.filter(({ id }) => onlyHere.has(id)) }','held')}
p,a,b=E[sys.argv[1]]; s=open(T+p).read(); assert s.count(a)==1; open(T+p,'w').write(s.replace(a,b))
P
esac; }
four() { for i in 1 2 3 4; do env OUT=/tmp/r$i FROM=$((i * 10000000 + ${SEED:-0})) $2 bash -c "cd apps/web && timeout 800 bunx --no-install vitest run src/entities/task/tmp324.$1.test.ts" > /tmp/l$i 2>&1 & done; wait; for i in 1 2 3 4; do brief < /tmp/l$i; cut -c1-1500 /tmp/r$i; done; }
probe() { cp tmp324/$1.test.ts $T/tmp324.$1.test.ts; }
case $1 in
review) use $2; probe review; [ -n "${4:-}" ] && export QUIET=1; four review BUDGET=$3 ;;
trace) use $2; probe review; [ -n "${4:-}" ] && export QUIET=1; OUT=/tmp/t TRACE=$3 web src/entities/task/tmp324.review.test.ts | brief; cut -c1-300 /tmp/t ;;
storm) use $2; probe timed; export TRACE=1; [ "$3" = prune ] && export PRUNE=1; four timed "N=$4 BUDGET=700" ;;
tests) use $2; web src/entities/task src/app src/features | brief 40 ;;
line) use $2; probe line; OUT=/tmp/ln web src/entities/task/tmp324.line.test.ts | brief; cat /tmp/ln ;;
mut) python3 tmp324/mut.py $2 ;;
mut2) python3 tmp324/mut2.py $2 ;;
oldtests) # 전의 테스트를 새 코드에, 새 테스트를 전의 코드에
  mkdir /tmp/keep; cp $T/server-cache.test.ts /tmp/keep/; git checkout -q $BASE -- $T/server-cache.test.ts; echo "== 전의 server-cache.test를 새 코드에"; web src/entities/task src/app | brief 40; git checkout -q HEAD -- $T/server-cache.test.ts
  use main; cp /tmp/keep/server-cache.test.ts $T/; echo "== 새 server-cache.test를 전의 코드에"; web src/entities/task/server-cache.test.ts --testTimeout=3000 | brief 60 ;;
chrome) use $2; python3 - <<'Q'
p='apps/bff/src/platform/user-turns.ts'; s=open(p).read(); a='turn.run(work, signal)'; assert s.count(a)==1
open(p,'w').write(s.replace(a,"turn.run(async () => { if (concurrency > 1) await Bun.sleep(Number(await Bun.file('/tmp/slow').text())); return work(); }, signal)"))
Q
  (cd apps/web && bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }
  timeout 600 bun tmp324/chrome.ts $2 app.tooday.test api.tooday.test $3 ${4:-} || echo FAILED ;;
esac
exit 0
