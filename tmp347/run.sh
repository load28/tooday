#!/usr/bin/env bash
set -uo pipefail
t() { (cd apps/bff; NO_COLOR=1 timeout 60 bun test src/sse-shutdown.test.ts 2>&1 | grep -E "^\((fail|pass)\)|error|Expected|Received"); }
for i in $(seq 20); do t; done | sed -E 's/ \[.*//' | sort | uniq -c
(cd apps/bff; bun run typecheck 2>&1 | tail -5); node_modules/.bin/biome check --diagnostic-level=error apps 2>&1 | tail -40
echo '## M1'; sed -i '/this.closed = true;/d' apps/bff/src/platform/connection-limiter.ts; t
exit 0
