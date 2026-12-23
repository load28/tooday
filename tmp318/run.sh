#!/usr/bin/env bash
set -uo pipefail
new=$PWD; old=$PWD/../old
case $1 in
compare)
  for t in old new; do cp tmp318/gen.ts ${!t}/apps/bff/src/tmp303.ts; cp tmp318/accept.ts ${!t}/apps/bff/src/tmp303accept.ts; cp tmp318/web.test.tsx ${!t}/apps/web/src/features/insights/tmp303.test.tsx; echo "== BFF $t"; (cd ${!t}/apps/bff && bun src/tmp303.ts /tmp/$t); done
  cmp /tmp/old.all /tmp/new.all && cmp /tmp/old.full /tmp/new.full && echo 'BFF 답이 같다'
  for t in old new; do for s in old new; do echo "== $s BFF의 답을 $t 스키마가"; (cd ${!t}/apps/bff && bun src/tmp303accept.ts /tmp/$s.full /tmp/$s.all); done; done
  for t in old new; do for s in old new; do echo "== $s BFF의 답을 $t 웹이"; (cd ${!t}/apps/web && TMP_IN=/tmp/$s TMP_OUT=/tmp/web-$t-$s bunx --no-install vitest run src/features/insights/tmp303.test.tsx 2>&1 | grep -E '문구 줄|어긋난|Tests|Error|FAIL' | sort -u); done; done
  sha256sum /tmp/web-*.texts /tmp/web-*.pages; wc -l /tmp/web-new-new.*; grep -c 'data-\|style=' /tmp/web-new-new.pages ;;
mut) cd ${!2}; for p in ${@:3}; do echo "== $2 $p"; python3 $new/tmp318/mut.py $2 $p; done ;;
esac
exit 0
