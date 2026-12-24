#!/usr/bin/env bash
F=apps/web/src/features/tmp344.ts
try() { for p in "$@"; do echo "import * as x from '@/app/$p';export const y = x;" > $F; rm -rf node_modules/.cache/dependency-cruiser; out=$(bun run lint:deps 2>&1); c=$?; echo "@@ $W $p exit=$c $(echo "$out" | grep -oE 'error [a-z-]+' | sort | uniq -c | tr '\n' ' ')"; done; rm $F; }
W=새코드_새규칙; out=$(bun run lint:deps 2>&1); echo "@@ $W 그대로 exit=$? $(echo "$out" | grep -E 'dependency violations|no dependency|modules')"
try trpc bff-fetch refresh-session ssr-headers task-events
git fetch -q --depth=1 origin 91dc6cf 2>/dev/null; sed -i 's/(trpc|bff-fetch|refresh-session|ssr-headers)/trpc/' .dependency-cruiser.cjs; git diff --stat
W=새코드_옛규칙; try trpc bff-fetch refresh-session ssr-headers
git checkout -q .dependency-cruiser.cjs
sed -i "3a import '@/app/trpc';" apps/web/src/app/bff-fetch.ts; rm -rf node_modules/.cache/dependency-cruiser; bun run lint:deps 2>&1 | grep -E 'no-circular' | head -2 | sed 's/^/@@ 돌게 하면 /'
git checkout -q apps
