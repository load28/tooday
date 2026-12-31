#!/usr/bin/env bash
set -o pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH REPO=$PWD
ulimit -n 200000 || ulimit -n $(ulimit -Hn)
kind=$1; shift
case $kind in
sse) psql "$PG_TEST_URL" -Atc 'show max_connections' ; cp tmp123/sse.ts apps/bff/src/tmp-sse.ts; cd apps/bff; env "$@" bun --no-env-file src/tmp-sse.ts 2>&1 | tail -60;;
esac
exit 0
