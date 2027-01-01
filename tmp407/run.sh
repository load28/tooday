#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH NO_COLOR=1
case $1 in
all) biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -40; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun test ./scripts/typecheck.test.ts 2>&1 | tail -5; bun run lint:deps 2>&1 | tail -5; (cd apps/web && vitest run 2>&1 | grep -E 'Tests|Test Files|FAIL|Error:' | sort | uniq | head -40) ;;
mut) timeout 1500 python3 tmp407/mut.py ;;
chrome)
  [ $2 = main ] && git checkout b7fba93 -- apps/web/src
  export CHROME_VERSION="$(google-chrome --version)"
  python3 - <<'PY'
p='scripts/chrome.ts'; s=open(p).read()
s=s.replace("    setTimeZone:","    insertText: (text: string) => send('Input.insertText', { text }),\n    setTimeZone:",1)
open(p,'w').write(s)
p='scripts/signed-in-screens.test.ts'; s=open(p).read()
anchor="    test('모든 기기에서 로그아웃하면 다시 로그인 화면으로 간다'"
s=s.replace(anchor, open('tmp407/measure.ts.txt').read()+anchor,1)
open(p,'w').write(s)
PY
  VARIANT=$2 timeout 600 bun test -t T407 ./scripts/signed-in-screens.test.ts 2>&1 | grep -E 'T407MEASURE|rror|fail|pass' | head -40 ;;
esac
exit 0
