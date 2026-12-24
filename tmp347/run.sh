#!/usr/bin/env bash
set -uo pipefail
case $1 in
chk) bun run typecheck 2>&1 | grep -E "error|Tasks:"; node_modules/.bin/biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -90; bun run lint:deps 2>&1 | tail -5 ;;
bff) cd apps/bff && NO_COLOR=1 timeout 700 bun test src 2>&1 | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|Expected|Received|^Ran' | head -80 ;;
repeat) cd apps/bff; for i in $(seq 30); do NO_COLOR=1 bun test src/sse-shutdown.test.ts src/platform/shutdown.test.ts src/platform/connection-limiter.test.ts 2>&1 | grep -E '^\(fail\)|error:|^ *[1-9][0-9]* fail|^Ran'; done | sed -E 's/ \[.*//' | sort | uniq -c; NO_COLOR=1 bun test src/sse-shutdown.test.ts 2>&1 | tail -30 ;;
mut) timeout 780 python3 tmp347/mut.py $2 ;;
herd) cp tmp347/herd.ts apps/bff/src/tmp347-herd.ts; ulimit -n 65000; cd apps/bff; for w in ${3//,/ }; do LABEL="나눔${w}ms" SPREAD=$w N=$2 BUN_CONFIG_MAX_HTTP_REQUESTS=20000 timeout 150 bun src/tmp347-herd.ts 2>&1 | tail -20; done ;;
esac
exit 0
