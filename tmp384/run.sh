set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH NO_COLOR=1
build() { (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); rm -rf /tmp/out-$1; cp -r apps/web/.output /tmp/out-$1; }
case $1 in
mut) python3 tmp384/mut.py ;;
repeat) for i in 1 2 3 4 5; do bun test ./scripts/signed-in-screens.test.ts -t '진입 스크립트를|두 스크립트는' 2>&1 | grep -aE '^\((pass|fail)' | sed 's/^/## /' ; done ;;
measure) build new; sed -i 's/ + RELOAD_ON_MISSING_ENTRY_SCRIPT//' apps/web/src/routes/__root.tsx; build main
 timeout 900 bun tmp384/entry.ts $2 main new ;;
esac
exit 0
