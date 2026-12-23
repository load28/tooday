#!/usr/bin/env bash
set -uo pipefail
MAIN=316a0ea MOVE=a36eb20 TEST=d7a696d MERGE=32b04cf
cp -r tmp312 /tmp/t; T=/tmp/t; job=$1; shift
at() { git checkout -qf "$1" && git clean -fdq apps; }
case $job in
checks) for c in $MOVE $TEST $MERGE; do at $c; echo "## $c"; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check . 2>&1 | tail -30; bun run lint:deps 2>&1 | tail -5; done ;;
bff) for c in $MOVE $MERGE; do at $c; echo "## $c"; NO_COLOR=1 scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E '^\(fail\)|error:|^bff:'; done ;;
mut) at $MERGE; python3 $T/mut.py "$@" ;;
mutold) at $MERGE; git checkout -q $MAIN -- apps/bff/src/modules/task/adapters/adapters.test.ts; python3 $T/mut.py 0/1 자리 ;;
cmp) one() { cp $T/sqlcmp.test.ts apps/bff/src/tmp312.test.ts; (cd apps/bff && OUT=/tmp/$1.txt NO_COLOR=1 bun test src/tmp312.test.ts 2>&1 | grep -E '^ *[0-9]+ (pass|fail)|error:' | tr '\n' ' '); rm apps/bff/src/tmp312.test.ts; echo "$1 $(wc -l < /tmp/$1.txt)"; }
  at $MAIN; one main; at $MAIN; one main2; at $MOVE; one move; at $MERGE; one merge
  for w in w1 w2 w3 w4 w5 w6; do at $MERGE; python3 $T/cmpmut.py $w; one $w; done
  grep -c '^# ' /tmp/main.txt
  for x in main2 move merge; do echo "## main - $x"; diff /tmp/main.txt /tmp/$x.txt | cut -c1-420; done
  for w in w1 w2 w3 w4 w5 w6; do echo "## merge - $w 다른 줄 $(diff /tmp/merge.txt /tmp/$w.txt | grep -c '^[<>]')"; diff /tmp/merge.txt /tmp/$w.txt | head -3 | cut -c1-200; done
  echo "## 겹친 id"; grep -A12 '^# 겹친 id' /tmp/merge.txt | cut -c1-260 ;;
esac
exit 0
