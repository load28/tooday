#!/usr/bin/env bash
set -uo pipefail
new=$PWD; old=$PWD/../old
case $1 in
compare)
  echo '== valibot'; f=$(cd packages/shared && bun -e 'console.log(require.resolve("valibot"))'); d=$(dirname "$f"); grep '"version"' $d/../package.json; grep -n '/\* @__NO_SIDE_EFFECTS__ \*/' /dev/null; awk '/^function variant\(/{p=1} p{print} /^}/{if(p){exit}}' $d/index.mjs; grep -n 'function literal<\|function variant<' $d/index.d.mts | head
  echo '== 검사'; bun run typecheck 2>&1 | tail -8; bunx --no-install biome check apps packages docs scripts 2>&1 | tail -15; bun run lint:deps 2>&1 | tail -5
  echo '== 공용'; (cd packages/shared && bun test src 2>&1 | tail -6)
  echo '== 웹(새)'; (cd apps/web && bunx --no-install vitest run 2>&1 | tail -12)
  echo '== 새 문구 테스트를 옛 웹에서'; cp apps/web/src/features/insights/insight-text.test.ts $old/apps/web/src/features/insights/; (cd $old/apps/web && bunx --no-install vitest run src/features/insights/insight-text.test.ts 2>&1 | tail -30)
  for t in old new; do cp tmp303/gen.ts ${!t}/apps/bff/src/tmp303.ts; cp tmp303/accept.ts ${!t}/apps/bff/src/tmp303accept.ts; cp tmp303/web.test.tsx ${!t}/apps/web/src/features/insights/tmp303.test.tsx; echo "== BFF $t"; (cd ${!t}/apps/bff && bun src/tmp303.ts /tmp/$t); done
  cmp /tmp/old.all /tmp/new.all && cmp /tmp/old.full /tmp/new.full && echo 'BFF 답이 같다'
  for t in old new; do for s in old new; do echo "== $s BFF의 답을 $t 스키마가"; (cd ${!t}/apps/bff && bun src/tmp303accept.ts /tmp/$s.full /tmp/$s.all); done; done
  for t in old new; do for s in old new; do echo "== $s BFF의 답을 $t 웹이"; (cd ${!t}/apps/web && TMP_IN=/tmp/$s TMP_OUT=/tmp/web-$t-$s bunx --no-install vitest run src/features/insights/tmp303.test.tsx 2>&1 | grep -E '문구 줄|어긋난|Tests|Error|FAIL' | sort -u); done; done
  sha256sum /tmp/web-*.texts /tmp/web-*.pages; wc -l /tmp/web-new-new.*; grep -c 'data-\|style=' /tmp/web-new-new.pages ;;
fmt)
  bunx --no-install biome check --diagnostic-level=error apps packages docs scripts 2>&1 | tail -80
  bunx --no-install biome check --write apps packages docs scripts >/dev/null 2>&1; git status --short; echo FMT-BEGIN; git diff apps packages | base64 -w 200; echo FMT-END
  bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bunx --no-install biome check . --diagnostic-level=error 2>&1 | tail -30 ;;
mut) cd ${!2}; for p in ${@:3}; do echo "== $2 $p"; python3 $new/tmp303/mut.py $2 $p; done ;;
esac
exit 0
