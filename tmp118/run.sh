#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH
ap() { for d in ${1//+/ }; do [ $d = main ] || git apply --index tmp118/$d.diff || exit 1; done; }
case $1 in
fmt) ap $2; biome check --write --diagnostic-level=error apps packages scripts 2>&1 | tail -40; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | grep -E "✘|error"; git diff ;;
bff) ap $2; shift 2; (cd apps/bff && NO_COLOR=1 timeout 700 bun test "$@" 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received' | head -80) ;;
web) ap $2; shift 2; (cd apps/web && timeout 500 vitest run "$@" 2>&1 | grep -E 'Tests|FAIL|Error:|❯ src' | sort | uniq | head -60) ;;
mut) ap $2; timeout 1000 python3 tmp118/mut.py $2 ${3:-0/1} ;;
repro) cp tmp118/repro.test.tsx apps/web/src/app/; (cd apps/web && timeout 300 vitest run src/app/repro.test.tsx 2>&1 | grep -vE '^\s*$' | tail -60) ;;
bench) for v in main T374 main T374; do git reset -q --hard; ap $v; cp tmp118/bench.ts apps/bff/src/bench.test.ts; echo "== $v"; (cd apps/bff; bun test src/bench.test.ts 2>&1 | grep -E 'BENCH|error'); rm apps/bff/src/bench.test.ts; done ;;
gap) python3 tmp118/$2.py || exit 1; git diff --stat; (cd apps/bff && NO_COLOR=1 timeout 700 bun test 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|Expected|Received' | head -60) ;;
esac
exit 0
