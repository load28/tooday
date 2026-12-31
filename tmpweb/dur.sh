#!/usr/bin/env bash
cd apps/web
cp vitest.setup.ts /tmp/main.ts
printf "Math.random = () => 0.5;\n\nnew Intl.DateTimeFormat('ko', { month: 'long', day: 'numeric', weekday: 'long' }).format();\n" > /tmp/fix.ts
for i in 0 1 2 3 4 5; do
  if [ $(( (i + $1) % 2 )) = 0 ]; then w=main; else w=fix; fi
  cp /tmp/$w.ts vitest.setup.ts
  bun run test > /tmp/o.txt 2>&1
  sed -E "s/\x1b\[[0-9;]*m//g" /tmp/o.txt | grep -E "Duration|Tests " | sed "s/^/D|$i|$w|/"
done
exit 0
