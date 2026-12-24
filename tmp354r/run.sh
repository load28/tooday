#!/usr/bin/env bash
set -uo pipefail
ap() { for d in ${1//+/ }; do [ $d = main ] || git apply --index tmp354r/$d.diff || exit 1; done; }
builds() { for l in "$@"; do git reset -q --hard; ap $l; (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); cp -r apps/web/.output "/tmp/out-$l"; done; git reset -q --hard; (cd apps/bff; DATABASE_URL=$PG_TEST_URL bun src/migrate.ts > /tmp/mg 2>&1 || tail /tmp/mg); }
case $1 in
fail) h=$2; shift 2; builds "$@"; ONLY=1 timeout 900 bun tmp354r/fail.ts $h "$@" ;;
time) shift; builds main pr2; timeout 900 bun tmp354r/time.ts 7 main pr2 ;;
mut) ap pr2; timeout 900 python3 tmp354r/mut.py $2 ;;
screens) ap $2; python3 - $2 <<'P'
import sys
p='apps/web/src/router.tsx';s=open(p).read()
a,b=('        () => true,\n','        () => false,\n') if sys.argv[1]=='pr2' else ('      if (parsed.taskData) taskCacheSession.hydrate(parsed.taskData);\n','')
assert s.count(a)==1;open(p,'w').write(s.replace(a,b))
P
(cd apps/web && NO_COLOR=1 timeout 300 bunx --no-install vitest run 2>&1 | grep -E 'FAIL|Tests ' | sed 's/^/## web /')
NO_COLOR=1 timeout 400 bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -aE '^\((pass|fail)\).*T354|^\(fail\)|error:|^ *[0-9]+ (pass|fail)' | sed 's/^/## /' ;;
esac
exit 0
