#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH
P=apps/web/src/shared/ui/press-button.tsx
variant() { git checkout -q HEAD -- apps .dependency-cruiser.cjs; case $1 in
  main) git checkout -q 86d2780b5e210751fe0982c591f258ad6e9c84d8 -- apps/web/src/shared/ui ;;
  pr) ;;
  entry) sed -i "s#'framer-motion/dom'#'framer-motion'#" $P ;;
  motion) sed -i "s#'framer-motion/dom'#'framer-motion'#; s#import { animate,#import { animate, motion,#; s#<button#<motion.button#; s#{...props}#{...(props as object)}#" $P ;;
  esac; }
build() { (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -30 /tmp/b); }
BASE=86d2780b5e210751fe0982c591f258ad6e9c84d8; git fetch -q --depth=1 origin $BASE && git cat-file -e $BASE || exit 9
case $1 in
cases) only=$2; shift 2; for v in "$@"; do variant $v; build; rm -rf /tmp/out-$v; cp -r apps/web/.output /tmp/out-$v; done; variant pr; (cd apps/bff; DATABASE_URL=$PG_TEST_URL bun src/migrate.ts > /tmp/mg 2>&1 || tail /tmp/mg); timeout 420 bun tmp381/cases.ts $only "$@" > /tmp/cases.log 2>&1; echo "exit $?"; cut -c1-1500 /tmp/cases.log ;;
board) export SIZES=$2; shift 2; (cd apps/bff; DATABASE_URL=$PG_TEST_URL bun src/migrate.ts > /tmp/mg 2>&1); for v in "$@"; do variant $v; build; VARIANT=$v timeout 300 bun test ./tmp381/board.test.ts 2>&1 | grep -E 'BENCH |rror|fail' | head -40; done ;;
mut) timeout 1000 python3 tmp381/mut.py $2 $3 ;;
guard) for v in pr entry motion; do variant $v; echo "## $v"; bun run lint:deps 2>&1 | grep -aE "press-button|violations|✔|Error" | head -6; done; variant pr; bun test ./scripts/lint-deps.test.ts 2>&1 | grep -aE "^ *[0-9]+ (pass|fail)|^.fail|Expected|Received" | head -30 ;;
esac
exit 0
