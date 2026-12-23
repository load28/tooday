set -u
E=apps/web/src/entities/task
git show fb86800:$E/server-cache.ts > $E/old-server-cache.ts
cp tmp-t274r/cmp.test.ts.txt $E/cmp.test.ts
many() { # 이름 ORDERS LEN TICKS
  for i in 1 2 3 4; do (cd apps/web && VERBOSE=1 ORDERS=$2 LEN=$3 TICKS=$4 RSEED=$((i * 131 + $5)) bun test src/entities/task/cmp.test.ts > "/tmp/$1-$i" 2>&1; echo "exit $?" >> "/tmp/$1-$i") & done
  wait
  for i in 1 2 3 4; do echo "== $1 $i"; grep -E '^(무작위|DIFF|  옛|  새|exit|[{]|error)' "/tmp/$1-$i" | cut -c1-2400 | head -16; done
}
case "$1" in
  len40) many len40 1500 40 60 7 ;;
  len80) many len80 700 80 60 1009 ;;
  race) many race 1500 40 6 5003 ;;
  draft) sed -i 's/      markLoaded(entry.scope);/      entry.loaded = true;/' $E/held-scopes.ts; git diff --stat; many draft 1500 40 60 7 ;;
  oldold) cp $E/old-server-cache.ts $E/server-cache.ts; many oldold 300 40 60 7; many oldoldrace 1500 40 6 5003
    (cd apps/web && node_modules/.bin/vitest run src/entities/task/server-cache.test.ts 2>&1 | tail -8) ;;
  mutations) rm $E/cmp.test.ts; python3 tmp-t274r/mutate.py ;;
  render) cp tmp-t274r/render.test.tsx.txt $E/probe.test.tsx; (cd apps/web && node_modules/.bin/vitest run src/entities/task/probe.test.tsx 2>&1 | grep -E 'RENDER|Error|Tests' | cut -c1-600)
    bash tmp-t274r/fix.sh; (cd apps/web && node_modules/.bin/vitest run src/entities/task/probe.test.tsx 2>&1 | grep -E 'RENDER 새|Tests' | cut -c1-600) ;;
  fixed) bash tmp-t274r/fix.sh; git diff $E/server-cache.ts; many fixed 1500 40 60 7; (cd apps/web && node_modules/.bin/vitest run src/entities/task 2>&1 | tail -6) ;;
  fixed80) bash tmp-t274r/fix.sh; many fixed80 700 80 60 1009 ;;
  fixedrace) bash tmp-t274r/fix.sh; many fixedrace 1500 40 6 5003 ;;
  source)
    f=$(find -L node_modules apps/web/node_modules -path '*@tanstack/db/src/collection/subscription.ts' 2>/dev/null | head -1); d=$(dirname "$f"); cat "$d/../../package.json" | grep '"version"'
    grep -n -i 'release\|unloadSubset\|acquisition' "$f"; grep -rn 'unloadSubset' "$d/.." | grep -v '^.*:\s*\*' | cut -c1-220 | head -40
    n=$(grep -n 'releaseAttempted' "$f" | head -1 | cut -d: -f1); sed -n 1136,1175p "$f"; sed -n 1055,1090p "$d/sync.ts"; exit 0
    grep -n 'releaseAcquisition' "$f" | cut -d: -f1 | while read l; do echo "--- $l"; sed -n "$((l-12)),$((l+30))p" "$f"; done | head -330
    grep -n -B3 -A25 'unloadSubset\b' "$d/sync.ts" | head -200 ;;
esac
