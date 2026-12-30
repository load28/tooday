#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH
T=apps/bff/src/platform/db/migrate.test.ts
v=$1; shift
case $v in pr) ;; main) cp tmp396/main.txt $T ;; file) cp tmp396/file.txt $T ;; probe) cp tmp396/probe.txt $T ;; named) cp tmp396/named.txt $T; biome check --write $T | tail -20; (cd apps/bff; tsc --noEmit | head) ;; relay) cp tmp396/relay.txt $T; biome check --write $T | tail -20; (cd apps/bff; tsc --noEmit | head) ;; esac
case $1 in
rep) cd apps/bff; for i in $(seq $(($3 * $(nproc)))); do (while :; do :; done) & done; echo "nproc $(nproc)"
  for i in $(seq $2); do NO_COLOR=1 bun test src/platform/db/migrate.test.ts -t T373 2>&1 | grep -aE '^\((fail|pass)\)|error:|^Ran'; done | sed -E 's/^\(pass\) .*(T373\)|> )(.*)\[/ok \2[/'; kill $(jobs -p) ;;
slow) cd apps/bff; for i in $(seq $(($3 * $(nproc)))); do (while :; do :; done) & done
  for i in $(seq $2); do NO_COLOR=1 bun test src/platform/db/migrate.test.ts -t '끝날 때까지' 2>&1 | grep -aE 'SLOW|\(fail\)|error:|^\(pass\).*\[[0-9]{4}\.' | cut -c1-900; done; echo done; kill $(jobs -p) ;;
*) python3 tmp396/mut.py "$@" ;;
esac
exit 0
