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
  end) cp tmp-t274r/end.test.tsx.txt $E/probe.test.tsx; (cd apps/web && node_modules/.bin/vitest run src/entities/task/probe.test.tsx 2>&1 | grep -E 'END|   옛|   새|AssertionError|Tests' | cut -c1-500) ;;
  oldtests) cp $E/old-server-cache.ts $E/server-cache.ts; (cd apps/web && node_modules/.bin/vitest run src/entities/task/server-cache.test.ts 2>&1 | tail -6) ;;
  mut) rm $E/cmp.test.ts; export ONLY='R1|비우지 않음|시안|받는 중인 범위는 다시|타이머만|덮지 않음|읽기 순서 밖|다시 잡힌 항목|넣은 뒤 버려'; python3 tmp-t274r/mutate.py ;;
  dispose) cp tmp-t274r/dispose.test.ts.txt $E/probe.test.ts; (cd apps/web && node_modules/.bin/vitest run src/entities/task/probe.test.ts 2>&1 | grep -E 'DISPOSE|Tests' | cut -c1-400)
    bash tmp-t274r/fix.sh; echo FIXED; (cd apps/web && node_modules/.bin/vitest run src/entities/task/probe.test.ts 2>&1 | grep -E 'DISPOSE|Tests' | cut -c1-400) ;;
  shift) bash tmp-t274r/fix.sh; many fixedrace 1500 40 6 5003; git checkout $E/server-cache.ts; cp $E/old-server-cache.ts $E/server-cache.ts
    sed -i 's/^      const snapshot = await transport.snapshot(entry.scope, abort.signal);/&\n      await null;/; s/^              const snapshot = await transport.snapshot(.*/&\n              await null;/; s/^    await applySnapshot(snapshot);/&\n    await null;/' $E/server-cache.ts; diff $E/old-server-cache.ts $E/server-cache.ts; many shift 1500 40 6 5003 ;;
  nosignal) bash tmp-t274r/fix.sh; sed -i 's/!signal.aborted \&\& //' $E/held-scopes.ts; git diff --stat; many nosignal 1500 40 60 7 ;;
  ghost) rm $E/cmp.test.ts; python3 - <<'PY'
p='apps/web/src/entities/task/server-cache.test.ts'; s=open(p).read()
a="    expect(back.toArray.map(({ id }) => id)).toEqual([task.id]);\n    await back.cleanup();\n    keep.unsubscribe();"
assert s.count(a)==1
open(p,'w').write(s.replace(a,"    await data.pull(); await data.pull(); await vi.advanceTimersByTimeAsync(50);\n    console.log('GHOST', back.toArray.map(({ id }) => id), '요청', vi.mocked(remote.transport.snapshot).mock.calls.length, '커서', data.dehydrate().cursor, '범위', JSON.stringify(data.dehydrate().scopes));\n"+a))
PY
    g() { (cd apps/web && node_modules/.bin/vitest run src/entities/task/server-cache.test.ts -t '넣는 사이에' 2>&1 | grep -E 'GHOST|Tests'); }
    echo 새; g; sed -i 's/      markLoaded(entry.scope);/      entry.loaded = true;/' $E/held-scopes.ts; echo 시안; g; git checkout $E/held-scopes.ts; cp $E/old-server-cache.ts $E/server-cache.ts; echo 옛; g ;;
  tests) rm $E/cmp.test.ts; export ONLY='받는 중인 범위는 다시|타이머만|덮지 않음|읽기 순서 밖|실패한 범위를|버릴 때만'; cat tmp-t274r/extra.test.ts.txt >> $E/held-scopes.test.ts; python3 tmp-t274r/mutate.py ;;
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
