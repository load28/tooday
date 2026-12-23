#!/usr/bin/env bash
set -uo pipefail
show() { echo "=== $1 (exit $2)"; }
git apply tmp97/T290.diff || exit 1
bunx biome check --write apps/web > /tmp/b.log 2>&1; show biome-write $?; tail -30 /tmp/b.log
echo DIFFSTART; git add -A apps; git diff --cached HEAD -- apps | gzip -9 | base64 -w0; echo; echo DIFFEND
(cd apps/web && bunx tsc --noEmit); show typecheck $?
bun run lint:deps > /tmp/deps.log 2>&1; c=$?; tail -5 /tmp/deps.log; show deps $c
(cd apps/web && bunx vitest run) > /tmp/web.log 2>&1; c=$?; grep -E "FAIL|Tests|Test Files" /tmp/web.log; show web $c
(cd apps/web && bunx vite build) > /tmp/vb.log 2>&1; c=$?; tail -3 /tmp/vb.log; show build $c
PYTHONPATH=tmp97 timeout 800 python3 tmp97/T290-mutations.py
exit 0
