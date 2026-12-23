#!/usr/bin/env bash
set -uo pipefail
sed -i "/BackForwardCache/d" scripts/chrome.ts
(cd apps/web && NODE_ENV=production bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }
timeout 300 bun tmp297/scenes.ts "$1" 2>&1 | grep -E '^(localhost|app)|rror'
exit 0
