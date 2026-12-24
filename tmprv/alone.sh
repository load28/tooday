#!/usr/bin/env bash
cd apps/web
for f in trpc refresh-session session-cookies task-events create-replay response-free-errors; do [ -f src/app/$f.test.ts ] && bun run vitest run src/app/$f.test.ts --sequence.shuffle.tests --sequence.seed=7 2>&1 | grep -E '^ *(Tests|FAIL)' | sed "s#^#@@ 혼자·섞어서 $f #"; done
rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -30 /tmp/b
cd .output; for s in x-amzn-trace-id x-forwarded-for getRequestHeader 'refresh unavailable' 'refresh throttled' 'tooday:refresh-key' 'BFF_INTERNAL_URL'; do echo "@@ '$s' 브라우저 $(grep -rlF "$s" public --include=*.js | wc -l) 서버 $(grep -rlF "$s" server --include=*.mjs | wc -l) 서버횟수 $(grep -rhoF "$s" server --include=*.mjs | wc -l)"; done
