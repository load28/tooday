#!/usr/bin/env bash
set -uo pipefail
T=apps/web/src/entities/task
if [ "$1" = main ]; then cp tmp333/main-synced-rows.txt $T/synced-rows.ts; cp tmp333/main-source-rows.txt $T/source-rows.ts; fi
cp tmp333/fuzz.test.ts.txt $T/tmp333.test.ts
export STEPS=25 MID=1 BUDGET=$3
for i in 1 2 3 4; do (cd apps/web; [ $i -gt 2 ] && export VARY=1; [ $((i%2)) = 0 ] && export INIT=1; FROM=$((i*10000000+$2)) OUT=/tmp/w$i timeout 700 bunx --no-install vitest run src/entities/task/tmp333.test.ts > /tmp/l$i 2>&1) & done; wait
python3 - "$1" <<'Q'
import json,sys
t={}; ex={}
for i in range(1,5):
    a=open(f'/tmp/w{i}').read().split('\n')
    for k,v in json.loads(a[0]).items(): t[k]=t.get(k,0)+v
    for k,v in json.loads(a[1]).items(): ex.setdefault(k,[]).extend(v[:4])
print('##',sys.argv[1],{k:v for k,v in t.items() if v}); print('##',{k:v for k,v in ex.items() if v})
Q
