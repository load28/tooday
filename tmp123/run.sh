#!/usr/bin/env bash
set -o pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH REPO=$PWD
ulimit -n 200000 || ulimit -n $(ulimit -Hn)
kind=$1; shift
case $kind in
sse) psql "$PG_TEST_URL" -Atc 'show max_connections' ; cp tmp123/sse.ts apps/bff/src/tmp-sse.ts; cd apps/bff; env "$@" bun --no-env-file src/tmp-sse.ts 2>&1 | tail -60;;
check) git apply tmp123/$1.diff; (biome check apps packages scripts 2>&1 | tail -40) ; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -2
  if [ $2 = web ]; then (cd apps/web; vitest run 2>&1 | grep -E 'Tests|FAIL|rror:' | head -30); else (cd apps/bff; bun test 2>&1 | grep -E '^ *[0-9]+ (pass|fail|skip)|\(fail\)|error:' | head -40); fi;;
chrome) [ $1 = main ] || git apply tmp123/$1.diff; (cd apps/web; NODE_ENV=production bun run build >/dev/null 2>&1); VARIANT=$1 bun test ./tmp123/$2.test.ts 2>&1 | grep -E 'M\||rror|pass|fail' | head -60;;
fuzz) cp apps/web/src/features/tasks/task-detail-screen.tsx apps/web/src/features/tasks/main.tsx; git apply tmp123/$1.diff; cp tmp123/fuzz.test.tsx apps/web/src/features/tasks/; cd apps/web; env SEED=$2 N=$3 $4 vitest run src/features/tasks/fuzz.test.tsx 2>&1 | grep -E 'M\||rror|Tests' | head -40;;
esac
exit 0
