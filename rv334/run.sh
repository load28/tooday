#!/usr/bin/env bash
set -uo pipefail
R=rv334; T=apps/web/src/entities/task; arm=$2
[ $arm != main ] || for f in held-scopes task-sync; do cp $R/main/$f.ts.txt $T/$f.ts; done
case $1 in
overlap) cp $R/world.ts.txt $T/rv-world.ts; cp $R/overlap.test.ts.txt $T/rv334.test.ts; (cd apps/web; OUT=/tmp/o NO_COLOR=1 timeout 400 ./node_modules/.bin/vitest run rv334 2>&1 | grep -E 'Tests|FAIL|Error' | sort | uniq -c | sort -rn | head -20); sed "s/^##/## [$arm]/" /tmp/o ;;
fuzz) cp $R/world.ts.txt $T/rv-world.ts; cp $R/fuzz.test.ts.txt $T/rv334.test.ts; for i in 1 2 3 4; do (cd apps/web; N=9000 BUDGET=$4 FROM=$((i*10000000+$3)) OUT=/tmp/w$i NO_COLOR=1 timeout 700 ./node_modules/.bin/vitest run rv334 > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do sed "s/^##/## [$arm] $i/" /tmp/w$i | cut -c1-900; grep -E 'Tests|Error' /tmp/l$i | sort | uniq -c | head -5; done ;;
mut) python3 $R/mut.py ;;
chrome) sed -i 's/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts; (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -2); timeout 700 bun --no-install $R/chrome.ts $arm localhost localhost $3 ;;
esac
exit 0
