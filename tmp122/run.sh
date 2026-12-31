#!/usr/bin/env bash
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
T=apps/web/src/features/tasks
cp tmp122/{main,design,mine,both,keep}.tsx tmp122/fuzz.test.tsx $T/
biome check $T/keep.tsx 2>&1 | tail -30
if [ $1 = devtest ]; then rm $T/{main,design,mine,both,fuzz.test}.tsx; mv $T/keep.tsx $T/task-detail-screen.tsx; cp tmp122/devtest.tsx $T/task-detail-screen.test.tsx; biome check apps packages scripts 2>&1 | tail -3; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -2; (cd apps/web; vitest run 2>&1 | grep -E 'Tests|FAIL|rror:' | head -30); exit 0; fi
cd apps/web
tsc --noEmit 2>&1 | grep -E 'keep.tsx|both.tsx'
if [ $1 = cases ]; then vitest run src/features/tasks/fuzz.test.tsx -t cases 2>&1 | grep -E 'M\||rror|Tests' | head -60; else DENSE=$3 PAIR=$1 SEED=$2 N=900 vitest run src/features/tasks/fuzz.test.tsx -t fuzz 2>&1 | grep -E 'M\||rror|Tests' | head -60; fi
exit 0
