#!/usr/bin/env bash
set -uo pipefail
ap() { for d in ${1//+/ }; do [ $d = main ] || git apply --index tmp114/$d.diff || exit 1; done; }
case $1 in
bundle) ap ${2:-main}; (cd apps/web; NODE_ENV=production bunx --no-install vite build --sourcemap > /tmp/b 2>&1 || tail -30 /tmp/b); node tmp114/bundle.mjs ${3:-1} ;;
login) m=$2; shift 2; cat /opt/google/chrome/* >/dev/null 2>&1; for l in "$@"; do git reset -q --hard; ap $l; (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); rm -rf /tmp/out-$l; cp -r apps/web/.output /tmp/out-$l; done; git reset -q --hard; (cd apps/bff; DATABASE_URL=$PG_TEST_URL bun src/migrate.ts > /tmp/mg 2>&1 || tail /tmp/mg); timeout 600 bun tmp114/login.ts $m "$@" ;;
fail) for x in $2; do [ $x = pr ] || ap $x; done; (cd apps/web; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); cp -r apps/web/.output /tmp/out-$2; (cd apps/bff; DATABASE_URL=$PG_TEST_URL bun src/migrate.ts > /tmp/mg 2>&1); timeout 120 bun tmp114/fail.ts slow-now $2 ;;
split) names() { sed -E 's/\x1b\[[0-9;]*m//g; s/ \[[0-9.]+ms\]//' $1 | grep -aE '^\((pass|fail|skip)\)' | sed -E 's/^(\((pass|fail|skip)\)).* > /\1 /' | sort; }
 A=src/modules/task/adapters; (cd apps/bff; bun test ./$A > /tmp/o 2>&1; tail -4 /tmp/o); python3 tmp114/split.py; bunx --no-install biome check --write apps/bff/src 2>&1 | tail -30; (cd apps/bff; bunx --no-install tsc --noEmit | head -20); python3 tmp114/cmp.py | cut -c1-3000; wc -l apps/bff/$A/*.ts apps/bff/$A/sql/*.test.ts
 (cd apps/bff; bun test ./$A > /tmp/n 2>&1; tail -4 /tmp/n); names /tmp/o > /tmp/o1; names /tmp/n > /tmp/n1; diff /tmp/o1 /tmp/n1 && echo "## 이름 같음 $(wc -l < /tmp/o1)"; git add -A apps; echo "@@B64"; git diff --cached | xz -9 | base64 -w 200; echo "@@END" ;;
chk) ap $2; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -60; bun run lint:deps 2>&1 | grep -E "✘|error" ;;
bff) ap $2; shift 2; (cd apps/bff && NO_COLOR=1 timeout 600 bun test "$@" 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received' | head -80) ;;
web) ap $2; shift 2; (cd apps/web && timeout 400 bunx --no-install vitest run "$@" 2>&1 | grep -E 'Tests|FAIL|Error:|❯ src' | sort | uniq | head -60) ;;
mut) ap $2; timeout 780 python3 tmp114/mut.py ${4:-$2} ${3:-0/1} ;;
fmt) ap $2; bunx --no-install biome check --write --diagnostic-level=error apps packages scripts 2>&1 | tail -40; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | grep -E "✘|error"; git add -A apps docs scripts packages deploy; echo "@@B64"; git diff --cached | xz -9 | base64 -w 200; echo "@@END" ;;
screens) ap $2; NO_COLOR=1 timeout 400 bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -aE '^\((pass|fail)\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received' ;;
src) cd $(readlink -f apps/$2/node_modules/$3); shift 3; bash -c "$*" ;;
sh) shift; bash tmp114/"$@" ;;
esac
exit 0
