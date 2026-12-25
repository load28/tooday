#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PATH NO_COLOR=1
case $1 in
checks) biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -20; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | tail -4 ;;
bff) (cd apps/bff && bun test src 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|^Ran' | head -60) ;;
mut) timeout 1000 python3 tmp371/mut.py T371 $2 ;;
use) (cd apps/bff && PGPASSWORD=postgres createdb -h localhost -U postgres scratch371 && export DATABASE_URL=$(echo $PG_TEST_URL | sed 's/tooday_test/scratch371/') && bun src/migrate.ts 2>&1 | tail -3 | cut -c1-300 && cp ../../tmp371/use.ts src/use371.ts && bun src/use371.ts)
  C=$(docker ps -q --filter ancestor=postgres:16 | head -1); [ -n "$C" ] || C=$(docker ps --format '{{.ID}} {{.Image}}' | awk '/postgres/{print $1}' | head -1)
  docker exec $C pg_dump -U postgres -s -x -O -t users -t projects -t tasks -t sync_counters scratch371 | grep -vE '^(--|SET|SELECT|$)' | sed 's/^/[ddl] /' ;;
esac
exit 0
