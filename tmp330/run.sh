#!/usr/bin/env bash
set -uo pipefail
T=apps/web/src/entities/task
old() { git fetch -q --depth=1 origin 5fe5a81b11735459a72ed74530d159667cc1d244; git checkout -q FETCH_HEAD -- $T/synced-rows.ts $T/commands.ts $T/server-cache.ts; }
one() { cp tmp330/$1 $T/tmp330.test.ts; rm -f /tmp/o; (cd apps/web; OUT=/tmp/o timeout ${2:-900} bunx --no-install vitest run src/entities/task/tmp330.test.ts 2>&1 | tail -25); head -c 60000 /tmp/o; rm $T/tmp330.test.ts; }
case $1 in
src) cd $(readlink -f apps/web/node_modules/@tanstack/react-db)/../db; pwd; grep '"version"' package.json; tar cJ --dereference src | base64 -w 200 > /tmp/s; echo SRC-BEGIN; cat /tmp/s; echo SRC-END ;;
new) one $2 ;;
main) old; one $2 ;;
esac
exit 0
