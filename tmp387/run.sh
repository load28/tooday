#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
case $1 in
mut) timeout 1200 python3 tmp387/mut392.py $2 ;;
chrome) if [ "$2" = main ]; then git fetch -q --unshallow; git checkout -q ba4a87c -- apps/web/src; fi
  (cd apps/web && NODE_ENV=production bun run build >/tmp/b 2>&1 || tail -30 /tmp/b)
  VARIANT=$2 timeout 900 bun ./tmp387/review.ts 2>&1 | grep -aE '^M\||rror' | head -120 ;;
esac
exit 0
