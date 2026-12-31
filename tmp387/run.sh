#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
[ "$2" = main ] || git apply "tmp387/$2.diff" || exit 1
case $1 in
chrome) sed -i 's|    setTimeZone:|    emulate: async (ms: number) => { await send("Network.enable"); await send("Network.emulateNetworkConditions", { offline: false, latency: ms, downloadThroughput: -1, uploadThroughput: -1 }); },\n    setTimeZone:|' scripts/chrome.ts
  (cd apps/web && NODE_ENV=production bun run build >/tmp/b 2>&1 || tail -30 /tmp/b)
  VARIANT=$2 timeout 900 bun ./tmp387/$3.ts 2>&1 | grep -aE '^M\||rror' | head -120 ;;
web) (cd apps/web && timeout 700 vitest run 2>&1 | grep -aE 'Tests|FAIL|Error:|❯ src' | sort | uniq | head -80); bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -3; biome check apps packages scripts 2>&1 | tail -30 ;;
esac
exit 0
