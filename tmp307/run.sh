#!/usr/bin/env bash
set -uo pipefail
bun run typecheck 2>&1 | grep -E "error|Tasks:"
bunx --no-install biome check --diagnostic-level=error apps 2>&1 | tail -60
python3 tmp307/mut.py
exit 0
