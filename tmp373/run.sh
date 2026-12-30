#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH
T=src/platform/db/migrate.test.ts
case $1 in
fmt) biome check --write apps/bff/src/platform/db 2>&1 | tail -30; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | tail -3; git diff ;;
time) cd apps/bff; for i in 1 2 3; do for v in new main; do [ $v = main ] && git show ad4fc9a:apps/bff/$T > $T; echo "== $v"; NO_COLOR=1 bun test $T 2>&1 | grep -E 'T373|^ *[0-9]+ (pass|fail)|^Ran|CREATE INDEX CONC|T357\)|\(fail'; git checkout -q -- $T; done; done ;;
full) cd apps/bff; for v in new main; do [ $v = main ] && git show ad4fc9a:apps/bff/$T > $T; echo "== $v"; NO_COLOR=1 bun test src 2>&1 | grep -aE '^\(fail\)|^ *[0-9]+ (pass|fail|skip)|^Ran'; done ;;
rep) cd apps/bff; N=$2; load=$3; for i in $(seq $((load * $(nproc)))); do (while :; do :; done) & done
  for i in $(seq $N); do NO_COLOR=1 bun test $T -t T373 2>&1 | grep -aE '\(fail\)|\((pass|fail)\).*down이 있고|error:|^Ran'; done; kill $(jobs -p) ;;
old) git show ad4fc9a:apps/bff/$T > apps/bff/$T; python3 tmp373/mut.py 0/1 1 '바꾸지|트랜잭션 안에서|잠그며 (만듦|지움) tasks_user_id_position|잠그며 지움 0022' ;;
mut) python3 tmp373/mut.py $2 ${3:-1} "${4:-}" ;;
esac
exit 0
