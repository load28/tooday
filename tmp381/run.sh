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
cases) shift; for v in "$@"; do variant $v; build; rm -rf /tmp/out-$v; cp -r apps/web/.output /tmp/out-$v; done; variant pr; (cd apps/bff; DATABASE_URL=$PG_TEST_URL bun src/migrate.ts > /tmp/mg 2>&1 || tail /tmp/mg); timeout 900 bun tmp381/cases.ts "$@" 2>&1 | cut -c1-1500 ;;
board) export SIZES=$2; shift 2; (cd apps/bff; DATABASE_URL=$PG_TEST_URL bun src/migrate.ts > /tmp/mg 2>&1); for v in "$@"; do variant $v; build; VARIANT=$v timeout 300 bun test ./tmp381/board.test.ts 2>&1 | grep -E 'BENCH |rror|fail' | head -40; done ;;
mut) timeout 1000 python3 tmp381/mut.py $2 $3 ;;
guard) for v in main pr entry motion; do variant $v; build; echo "SIZE $v all=$(cat apps/web/.output/public/assets/*.js | wc -c) br=$(cat apps/web/.output/public/assets/*.js.br | wc -c)"; done
  python3 - <<'PY'
f='.dependency-cruiser.cjs'; s=open(f).read(); a="    {\n      name: 'no-circular',"; assert a in s
open('/tmp/rule.cjs','w').write(s.replace(a,"    {\n      name: 'web-press-button-only-dom-entry',\n      severity: 'error',\n      comment: 'x',\n      from: { path: '^apps/web/src/shared/ui/press-button\\\\.tsx$' },\n      to: { path: '(^|/)framer-motion(/|$)', pathNot: '(^|/)framer-motion/(dom$|dist/(.+/)?dom\\\\.)' },\n    },\n"+a,1))
PY
  for v in pr entry motion; do for r in 지금 후보; do variant $v; [ $r = 지금 ] || cp /tmp/rule.cjs .dependency-cruiser.cjs; echo "## $v 규칙=$r"; bun run lint:deps 2>&1 | grep -aE "press-button|violations|✔" | head -5; done; variant $v; (cd apps/web; tsc --noEmit -p . 2>&1 | head -5; vitest run src/shared/ui 2>&1 | grep -E 'Tests|FAIL' | head -8); done ;;
esac
exit 0
