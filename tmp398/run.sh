#!/usr/bin/env bash
set -o pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
S=apps/web/src/features/tasks/task-detail-screen.tsx
case $1 in
check) (biome check apps packages scripts 2>&1 | grep -vE '^$' | tail -3); bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -2; (cd apps/web; vitest run 2>&1 | grep -E 'Tests  |Test Files|FAIL|Unhandled' | head -60);;
probe) cp tmp398/probe.test.tsx apps/web/src/features/tasks/; (cd apps/web; vitest run src/features/tasks/probe.test.tsx 2>&1 | grep -E 'M\||rror|Tests|FAIL' | head -80);;
main) git show origin/main:$S > $S; (cd apps/web; vitest run src/features/tasks/task-detail-screen.test.tsx 2>&1 | grep -E 'Tests|FAIL' | sort -u | head -40);;
mut) python3 tmp398/mut.py $2;;
chrome) [ $2 = main ] && git show origin/main:$S > $S; (cd apps/web; NODE_ENV=production bun run build >/dev/null 2>&1); VARIANT=$2 bun test ./tmp398/title.test.ts ${3:+-t $3} 2>&1 | grep -E 'M\||rror|pass|fail' | head -60;;
fuzz) git show origin/main:$S > apps/web/src/features/tasks/main.tsx; cp tmp398/fuzz.test.tsx apps/web/src/features/tasks/; cd apps/web; env SEED=$2 N=$3 $4 vitest run src/features/tasks/fuzz.test.tsx 2>&1 | grep -E 'M\||rror|Tests' | head -40;;
esac
exit 0
