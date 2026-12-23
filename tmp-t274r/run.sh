set -u
E=apps/web/src/entities/task
git show fb86800:$E/server-cache.ts > $E/old-server-cache.ts
cp tmp-t274r/cmp.test.ts.txt $E/cmp.test.ts
many() { # 이름 ORDERS LEN TICKS
  for i in 1 2 3 4; do (cd apps/web && VERBOSE=1 ORDERS=$2 LEN=$3 TICKS=$4 RSEED=$((i * 131 + $5)) bun test src/entities/task/cmp.test.ts > "/tmp/$1-$i" 2>&1; echo "exit $?" >> "/tmp/$1-$i") & done
  wait
  for i in 1 2 3 4; do echo "== $1 $i"; grep -vE '^(bun test|$)' "/tmp/$1-$i" | cut -c1-2600 | head -30; done
}
case "$1" in
  compare) many len40 1500 40 60 7; many len80 700 80 60 1009; many race 1500 40 6 5003 ;;
  controls)
    cp $E/held-scopes.ts /tmp/h
    sed -i 's/      markLoaded(entry.scope);/      entry.loaded = true;/' $E/held-scopes.ts; git diff --stat; many draft 1500 40 60 7
    cp /tmp/h $E/held-scopes.ts
    cp $E/server-cache.ts /tmp/s; cp $E/old-server-cache.ts $E/server-cache.ts; many oldold 300 40 60 7; many oldoldrace 1500 40 6 5003
    (cd apps/web && node_modules/.bin/vitest run src/entities/task/server-cache.test.ts 2>&1 | tail -8) ;;
  mutations) rm $E/cmp.test.ts; python3 tmp-t274r/mutate.py ;;
  source)
    f=$(find -L node_modules apps/web/node_modules -path '*@tanstack/db/src/collection/subscription.ts' 2>/dev/null | head -1); d=$(dirname "$f"); cat "$d/../../package.json" | grep '"version"'
    grep -n -i 'release\|unloadSubset\|acquisition' "$f"; grep -rn 'unloadSubset' "$d/.." | grep -v '^.*:\s*\*' | cut -c1-220 | head -40
    n=$(grep -n 'releaseAttempted' "$f" | head -1 | cut -d: -f1); sed -n "$((n>15?n-15:1)),$((n+20))p" "$f"
    grep -n 'releaseAcquisition' "$f" | cut -d: -f1 | while read l; do echo "--- $l"; sed -n "$((l-12)),$((l+30))p" "$f"; done | head -330
    grep -n -B3 -A25 'unloadSubset\b' "$d/sync.ts" | head -200 ;;
esac
