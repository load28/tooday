set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH NO_COLOR=1
F=apps/web/src/app/reload-on-missing-entry.ts
build() { (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); rm -rf /tmp/out-$1; cp -r apps/web/.output /tmp/out-$1; }
case $1 in
check) biome check apps scripts packages 2>&1 | tail -40; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -5; (cd apps/web; vitest run 2>&1 | grep -E 'Tests|Test Files|FAIL|Error:' | sort -u | head -30); python3 tmp368/mut.py unit ;;
screens) bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -aE '^\(fail|pass$|fail$|error|T368' ;;
chrome) shift; python3 tmp368/mut.py chrome "$@" ;;
measure) build new; sed -i 's/ + RELOAD_ON_MISSING_ENTRY_SCRIPT//' apps/web/src/routes/__root.tsx; build main
 timeout 700 bun tmp368/entry.ts $2 main new ;;
slow) build load; sed -i "s/addEventListener('load', () => reloadOnce(target.src))/reloadOnce(target.src)/" $F; git diff --stat; build once
 sed -i 's/^    evaluate,$/    evaluate, send,/' scripts/chrome.ts; git diff --stat scripts; timeout 700 bun tmp368/slow.ts once load ;;
esac
exit 0
