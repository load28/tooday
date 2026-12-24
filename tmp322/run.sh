#!/usr/bin/env bash
set -uo pipefail
arm() { case $1 in mine) ;; effect) sed -i 's|useLayoutEffect|useEffect|g' apps/web/src/features/tasks/stayed-here.ts ;; main) git apply -R tmp322/mine.diff ;; draft) git apply -R tmp322/mine.diff && git apply tmp322/draft.diff ;; arch) arm draft; sed -i 's/loading={isSubmitting}/loading={isSubmitting || createTask.isSuccess}/' apps/web/src/features/tasks/new-task-screen.tsx; grep -c 'createTask.isSuccess' apps/web/src/features/tasks/new-task-screen.tsx ;; esac; }
vt() { (cd apps/web && NO_COLOR=1 timeout 300 bunx --no-install vitest run "$@" 2>&1 | grep -vE 'Live Query|^$|stderr' | tail -${TAIL:-120}); }
case $1 in
checks) bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -60; bun run lint:deps 2>&1 | tail -5 ;;
web) vt --shard=$2/3 ;;
tests) vt src/app/new-task-leave.test.tsx src/app/task-detail-delete.test.tsx src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx ;;
old) cp apps/web/src/app/{new-task-leave,task-detail-delete}.test.tsx /tmp/; arm $2; cp /tmp/{new-task-leave,task-detail-delete}.test.tsx apps/web/src/app/; TAIL=400 vt src/app/new-task-leave.test.tsx src/app/task-detail-delete.test.tsx | grep -E "×|✗|FAIL|Tests|AssertionError" | sort -u ;;
mut) timeout 700 python3 tmp322/mut.py T322 $2 ;;
stress) for i in 1 2 3 4 5 6 7 8; do (cd apps/web && NO_COLOR=1 timeout 200 bunx --no-install vitest run src/app/new-task-leave.test.tsx src/app/task-detail-delete.test.tsx > /tmp/s$i 2>&1) & done; wait; grep -hE "Tests|FAIL|AssertionError" /tmp/s[1-8] | sort | uniq -c ;;
chrome) arm $2; sed -i 's/timeoutMs = 20_000/timeoutMs = 60_000/; s/^    evaluate,$/    evaluate, cpu: (rate: number) => send("Emulation.setCPUThrottlingRate", { rate }), send,/' scripts/chrome.ts; (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); if [ $3 = same ]; then H="localhost localhost"; else H="app.tooday.test api.tooday.test"; fi; CPU=$4 timeout 400 bun --no-install tmp322/chrome.ts $2 $H leave ;;
esac
exit 0
