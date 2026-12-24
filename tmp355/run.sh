#!/usr/bin/env bash
set -uo pipefail
BASE=04d4285f
oldsrc() { git fetch -q --depth=1 origin main; git rm -rq --cached apps/bff/src; rm -rf apps/bff/src; git checkout -q FETCH_HEAD -- apps/bff/src; echo "base $(git rev-parse FETCH_HEAD)"; }
case $1 in
fmt) bunx --no-install biome check --write --diagnostic-level=error apps/bff packages 2>&1 | tail -40; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | tail -4; echo "@@B64"; git diff | xz -9 | base64 -w 200; echo "@@END" ;;
full) bash scripts/ci/bff-test-no-skip.sh 2>&1 | grep -aE '^\(fail\)|error:|Expected|Received|^bff:' | head -60 ;;
names) n() { (cd apps/bff; NO_COLOR=1 bun test src 2>&1 | grep -aE '^\((pass|fail|skip)\)' | sed -E 's/ \[[0-9.]+ms\]//' | sort); }; n > /tmp/new; oldsrc; n > /tmp/old; wc -l /tmp/old /tmp/new; diff /tmp/old /tmp/new ;;
values) (cd apps/bff; DATABASE_URL=$PG_TEST_URL bun src/migrate.ts | tail -1 | cut -c1-200)
 v() { cp -r apps/bff/src /tmp/keep; python3 tmp355/probe.py && docker exec "$(docker ps -qf name=redis)" redis-cli flushall > /dev/null; docker exec "$(docker ps -qf name=postgres)" psql -qU postgres tooday_test -c 'truncate users cascade' ; cp tmp355/values.ts apps/bff/values.ts; bun apps/bff/values.ts > "$1" 2>&1; rm apps/bff/values.ts; rm -rf apps/bff/src; mv /tmp/keep apps/bff/src; }
 v /tmp/new; oldsrc; v /tmp/old; echo "lines $(wc -l < /tmp/old) $(wc -l < /tmp/new)"; diff /tmp/old /tmp/new && echo SAME; grep -aE '^## |rror' /tmp/new | cut -c1-600 | head -40; grep -aE '@@P' /tmp/new | sort | uniq -c ;;
mut) [ "$2" = old ] && oldsrc; python3 tmp355/mut.py "$2" "$3" ;;
esac
exit 0
