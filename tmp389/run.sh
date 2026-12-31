#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
old() { git fetch -q --depth=1 origin main && git checkout -q FETCH_HEAD -- apps/web/src/shared/ui; }
case $1 in
all) rm -rf tmp389 .github/workflows/tmp389.yml; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -4; biome check . 2>&1 | tail -40; (cd apps/web && vitest run 2>&1 | tail -40) ;;
mut) python3 tmp389/mut.py ;;
screens) bun test ./scripts/chrome.test.ts ./scripts/signed-in-screens.test.ts 2>&1 | grep -E 'pass$|fail|rror|xpected|eceived' | head -40 ;;
half) for i in 1 2 3; do echo "== fix $i"; bun test ./scripts/signed-in-screens.test.ts -t 'T389|T383' 2>&1 | grep -E ' pass| fail|\(fail|ubmits'; done; sed -i 's/ignoreHeldEnter(onKeyDown)/onKeyDown/' apps/web/src/shared/ui/input.tsx; git diff --stat; for i in 1 2 3; do echo "== half $i"; bun test ./scripts/signed-in-screens.test.ts -t 'T389|T383' 2>&1 | grep -E ' pass| fail|\(fail|ubmits'; done ;;
chrome) [ $2 = fix ] || old; git status --short; (cd apps/web && NODE_ENV=production bun run build >/tmp/b 2>&1 || tail -20 /tmp/b); for t in enter ime; do VARIANT=$2 timeout 500 bun test ./tmp389/$t.test.ts 2>&1 | grep -E 'M\||rror|fail'; done ;;
esac
exit 0
