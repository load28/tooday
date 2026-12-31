#!/usr/bin/env bash
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
T=apps/web/src/features/tasks
cp tmp122/{main,design,mine,derived}.tsx tmp122/fuzz.test.tsx $T/
cd apps/web
tsc --noEmit 2>&1 | grep derived.tsx
if [ $1 = cases ]; then vitest run src/features/tasks/fuzz.test.tsx -t cases 2>&1 | grep -E 'M\||rror|Tests' | head -60; else PAIR=$1 SEED=$2 N=900 vitest run src/features/tasks/fuzz.test.tsx -t fuzz 2>&1 | grep -E 'M\||rror|Tests' | head -60; fi
exit 0
