#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
build() { (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); }
case $1 in
wd) shift; b=$1; shift; for s in ${@:-100}; do bun tmp384/wd.ts $b $s 2>&1 | tail -20; done ;;
css) build; grep -ohE '@supports[^{]*lh[^{]*\{[^}]*\}+' -r apps/web/.output/public --include=*.css | sort | uniq -c; grep -ohE '[^{}]*\{[^}]*(content-visibility|contain-intrinsic)[^}]*\}' -r apps/web/.output/public --include=*.css | sort | uniq -c ;;
names) google-chrome --version; timeout 120 bun tmp384/names.ts ;;
board) shift; export SIZES=$1; shift; for v in "$@"; do git reset -q --hard; python3 tmp384/v.py $v || exit 1; build; VARIANT=$v timeout 300 bun test ./tmp384/board.test.ts 2>&1 | grep -E 'BENCH|rror|fail' | head -60; done ;;
prop) f=$2; shift 2; for v in "$@"; do git reset -q --hard; python3 tmp384/v.py $v || exit 1; build; SIZES=1 VARIANT=$v timeout 300 bun test ./tmp384/$f.test.ts 2>&1 | grep -E 'PROP|rror|fail|xpected|eceived' | head -60; done ;;
mut) timeout 1000 python3 tmp384/mut.py T384 ${2:-0/1} ;;
all) biome check --write --diagnostic-level=error apps packages scripts >/dev/null 2>&1; git diff; biome check apps packages scripts 2>&1 | tail -20; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -5 ;;
web) (cd apps/web && timeout 500 vitest run 2>&1 | grep -E 'Tests|FAIL|Error:' | head -40) ;;
screens) bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -E 'pass|fail|rror|xpected|eceived' | grep -E 'T384|[0-9]+ (pass|fail)|\(fail|rror|xpected|eceived' | tail -80 ;;
esac
exit 0
