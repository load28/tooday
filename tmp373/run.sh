#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH
T=src/platform/db/migrate.test.ts
case $1 in
fmt) biome check --write apps/bff/src/platform/db 2>&1 | tail -30; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | tail -3; git diff ;;
time) cd apps/bff; [ $2 = main ] && cp ../../tmp373/main.txt $T; for i in 1 2 3; do NO_COLOR=1 bun test $T 2>&1 | grep -E 'CREATE INDEX CONC|T357\)|\(fail|^ *[0-9]+ (pass|fail)|^Ran'; done ;;
full) cd apps/bff; [ $2 = main ] && cp ../../tmp373/main.txt $T; NO_COLOR=1 bun test src 2>&1 | grep -aE '^\(fail\)|^ *[0-9]+ (pass|fail|skip)|^Ran' ;;
rep) cd apps/bff; N=$2; load=$3; for i in $(seq $((load * $(nproc)))); do (while :; do :; done) & done
  for i in $(seq $N); do NO_COLOR=1 bun test $T -t T373 2>&1 | grep -aE '\(fail\)|^\(pass\).*\[[0-9.]{7,}ms\]|error:|^Ran'; done; kill $(jobs -p) ;;
old) cp tmp373/main.txt apps/bff/$T; python3 tmp373/mut.py 0/1 1 '바꾸지|트랜잭션 안에서|잠그며 (만듦|지움) tasks_user_id_position|잠그며 지움 0022' ;;
load) for i in $(seq $((3 * $(nproc)))); do (while :; do :; done) & done; FILTER='-t T373' python3 tmp373/mut.py $2 3 '^(잠그며|바꾸지|새 0024: .맞음. 트|S 틀림: 인덱스 (바|둘)|S 맞음: (열 더하고, 나|인덱스 바))'; kill $(jobs -p) ;;
mut) python3 tmp373/mut.py $2 ${3:-1} "${4:-}" ;;
esac
exit 0
