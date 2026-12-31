#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
case $1 in
base) git fetch -q --depth=1 origin ba4a87c 2>/dev/null; ;;
mut) git fetch -q --depth=1 origin ba4a87c87 2>/dev/null || git fetch -q --unshallow; timeout 1200 python3 tmp387/mut.py $2 ;;
mut392) timeout 1200 python3 tmp387/mut392.py $2 ;;
fuzz) if [ "$2" = main ]; then git fetch -q --unshallow; git checkout -q ba4a87c -- apps/web/src/entities/task; rm -f apps/web/src/entities/task/known-task.test.ts; fi
  cp tmp387/fuzz.test.ts apps/web/src/entities/task/; cd apps/web && FUZZ=$4 FUZZ_FROM=$3 timeout 1200 vitest run src/entities/task/fuzz.test.ts 2>&1 | grep -aE 'FUZZ|      Tests' | cut -c1-900 | head -20 ;;
chrome) sed -i 's|    setTimeZone:|    emulate: async (ms: number) => { await send("Network.enable"); await send("Network.emulateNetworkConditions", { offline: false, latency: ms, downloadThroughput: -1, uploadThroughput: -1 }); },\n    setTimeZone:|' scripts/chrome.ts
  if [ "$2" = main ]; then git fetch -q --unshallow; git checkout -q ba4a87c -- apps/web/src; rm -f apps/web/src/entities/task/known-task.test.ts; fi
  if [ "$2" = S ]; then git fetch -q --unshallow; git checkout -q ba4a87c -- apps/web/src/entities; rm -f apps/web/src/entities/task/known-task.test.ts; git checkout -q HEAD -- apps/web/src/entities/task/commands.ts; fi
  (cd apps/web && NODE_ENV=production bun run build >/tmp/b 2>&1 || tail -30 /tmp/b)
  VARIANT=$2 timeout 900 bun ./tmp387/$3.ts 2>&1 | grep -aE '^M\||rror' | head -120 ;;
all) biome check --write apps packages scripts >/tmp/f 2>&1; echo '#FMT'; git diff -- apps packages scripts docs; echo '#END'; tail -5 /tmp/f
  (cd apps/web && timeout 700 vitest run 2>&1 | grep -aE 'Tests|Test Files|FAIL|AssertionError' | sort | uniq | head -60); bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -2 ;;
screens) bun test ./scripts/chrome.test.ts ./scripts/signed-in-screens.test.ts 2>&1 | grep -E '[0-9]+ (pass|fail)|\(fail\)' ;;
esac
exit 0
