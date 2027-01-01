#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH NO_COLOR=1
case $1 in
all) biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -30; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -5; (cd apps/web && vitest run 2>&1 | grep -E 'Tests |Test Files|FAIL|Error:' | sort | uniq | head -40) ;;
mut) timeout 1500 python3 tmp403/mut.py ;;
esac
exit 0
