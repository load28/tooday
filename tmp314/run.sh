#!/usr/bin/env bash
set -uo pipefail
grep -v BackForwardCache scripts/chrome.ts > tmp314/chrome.ts
(cd "${WEB_REPO:-.}/apps/web" && NODE_ENV=production bun --no-install run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }
timeout 1500 bun --no-install tmp314/scenes.ts "$1" 2>&1 | grep -E '^@@|rror' | head -80
exit 0
