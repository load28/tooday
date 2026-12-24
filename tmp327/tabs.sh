#!/usr/bin/env bash
set -uo pipefail
arm=$1; part=$2; reps=$3
base=$4
[ "$arm" = oldbff ] && git checkout -q "$base" -- apps/bff/src
[ "$arm" = oldweb ] && git checkout -q "$base" -- apps/web/src
[ "$arm" = main ] && git checkout -q "$base" -- apps packages
sed -i 's/^    evaluate,$/    evaluate, send,/; s/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts
(cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2)
docker update --restart=no $(docker ps -q) > /dev/null
timeout 780 bun --no-install tmp327/tabs.ts "$arm" "$part" "$reps"
