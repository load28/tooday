#!/usr/bin/env bash
set -uo pipefail
sed -n 1,200p apps/bff/node_modules/hono/dist/utils/stream.js
sed -n 1,80p apps/bff/node_modules/hono/dist/helper/streaming/sse.js
(cd apps/bff; for i in 1 2 3 4 5 6 7 8 9 10; do NO_COLOR=1 bun test src/sse-shutdown.test.ts 2>&1 | grep -E "^\((fail|pass)\)|error|Expected|Received"; done)
(cd apps/bff; bun run typecheck 2>&1 | tail -5); node_modules/.bin/biome check --diagnostic-level=error apps 2>&1 | tail -40
echo '## M1'; sed -i '/this.closed = true;/d' apps/bff/src/platform/connection-limiter.ts; (cd apps/bff; NO_COLOR=1 timeout 60 bun test src/sse-shutdown.test.ts 2>&1 | grep -E "^\((fail|pass)\)|error|Expected|Received")
exit 0
