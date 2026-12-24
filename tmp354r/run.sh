#!/usr/bin/env bash
set -uo pipefail
ap() { for d in ${1//+/ }; do [ $d = main ] || git apply --index tmp354r/$d.diff || exit 1; done; }
builds() { for l in "$@"; do git reset -q --hard; ap $l; (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); cp -r apps/web/.output "/tmp/out-$l"; done; git reset -q --hard; (cd apps/bff; DATABASE_URL=$PG_TEST_URL bun src/migrate.ts > /tmp/mg 2>&1 || tail /tmp/mg); }
case $1 in
fail) h=$2; shift 2; builds "$@"; timeout 900 bun tmp354r/fail.ts $h "$@" ;;
time) shift; builds main pr; timeout 900 bun tmp354r/time.ts 7 main pr ;;
mut) ap pr; timeout 900 python3 tmp354r/mut.py ;;
esac
exit 0
