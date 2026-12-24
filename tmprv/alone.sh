#!/usr/bin/env bash
cd apps/web
one() { NO_COLOR=1 bun run vitest run src/app/$1.test.ts --sequence.shuffle.tests=true --sequence.seed=$2 > /tmp/o.$1.$2 2>&1; c=$?; echo "@@ 혼자·섞어서 $1 seed=$2 exit=$c $(sed 's/\x1b\[[0-9;]*m//g' /tmp/o.$1.$2 | grep -E 'Tests|FAIL|rror' | sort -u | head -6 | tr '\n' ';')"; }
for f in trpc refresh-session session-cookies task-events create-replay response-free-errors; do [ -f src/app/$f.test.ts ] && for s in 1 7 42; do one $f $s & done; wait; done
cd ../..; if [ -f apps/web/src/app/bff-fetch.ts ]; then sed -i "3a import '@/app/refresh-session';" apps/web/src/app/bff-fetch.ts; bun run lint:deps 2>&1 | grep -A3 no-circular | head -8 | sed 's/^/@@ 돎 /'; fi
