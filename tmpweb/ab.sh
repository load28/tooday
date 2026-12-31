#!/usr/bin/env bash
cp tmpweb/watch.tsx.txt apps/web/src/features/tasks/task-detail-screen.test.tsx
cd apps/web
[ $1 = fix ] && printf "Math.random = () => 0.5;\n\nconst at = performance.now();\nnew Intl.DateTimeFormat('ko', { month: 'long', day: 'numeric', weekday: 'long' }).format();\nif (performance.now() - at > 40) console.log('G|준비 ' + (performance.now() - at).toFixed(0));\n" > vitest.setup.ts
for i in 1 2; do bun run test > /tmp/o.txt 2>&1; sed -E "s/\x1b\[[0-9;]*m//g" /tmp/o.txt | grep -E "^ *[GM]\||FAIL |Tests " | sed "s/^/A|$1|$i|/"; done
exit 0
