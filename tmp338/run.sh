#!/usr/bin/env bash
set -uo pipefail
arm() { case $1 in head) ;; effect) sed -i 's|useLayoutEffect|useEffect|g' apps/web/src/features/tasks/stayed-here.ts ;; main) git apply -R tmp338/mine.diff ;; esac; }
F="src/app/new-task-leave.test.tsx src/app/task-detail-delete.test.tsx src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx"
case $1 in
fuzz) arm $2; cp tmp338/fuzz.test.tsx apps/web/src/app/tmp338.test.tsx; for i in 1 2 3 4; do (cd apps/web && FROM=$((i*1000000+${4:-0})) BUDGET=$3 OUT=/tmp/w$i NO_COLOR=1 timeout 700 bunx --no-install vitest run src/app/tmp338.test.tsx > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do echo "[$2] $i"; cat /tmp/w$i || tail -40 /tmp/l$i; grep -E "Error|Tests " /tmp/l$i | sort | uniq -c | head -5; done ;;
one) for a in $3; do git checkout -q -- apps; arm $a; cp tmp338/fuzz.test.tsx apps/web/src/app/tmp338.test.tsx; echo "[$a]"; (cd apps/web && rm -f /tmp/w; TRACE=1 N=1 FROM=$2 OUT=/tmp/w NO_COLOR=1 timeout 100 bunx --no-install vitest run src/app/tmp338.test.tsx > /tmp/l 2>&1); cat /tmp/w; done ;;
mut) timeout 800 python3 tmp338/mut.py x $2 ;;
s1) cp tmp338/s1.test.tsx apps/web/src/app/new-task-leave.test.tsx; (cd apps/web && NO_COLOR=1 timeout 100 bunx --no-install vitest run src/app/new-task-leave.test.tsx 2>&1 | grep -E 'Tests|FAIL|Error' | head); timeout 300 python3 tmp338/mut.py x 0/1 비움 ;;
stress) for i in 1 2 3 4 5 6; do (while :; do :; done) & done; for round in 1 2 3; do for i in 1 2 3 4; do (cd apps/web && NO_COLOR=1 timeout 240 bunx --no-install vitest run $F > /tmp/s$round$i 2>&1) & w="${w:-} $!"; done; wait $w; w=; done; kill $(jobs -p); grep -hE "Tests|FAIL|AssertionError" /tmp/s?? | sed 's/([0-9.]*m*s)//' | sort | uniq -c ;;
chrome) arm $2; sed -i 's/timeoutMs = 20_000/timeoutMs = 60_000/; s/^    evaluate,$/    evaluate, cpu: (rate: number) => send("Emulation.setCPUThrottlingRate", { rate }), send,/' scripts/chrome.ts; (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); ONLY=$3 timeout 600 bun --no-install tmp338/chrome.ts $2 localhost localhost ;;
esac
exit 0
