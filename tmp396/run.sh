#!/usr/bin/env bash
set -uo pipefail
R=$PWD; export PATH=$PWD/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH
kind() { sed -i "s/  v.object({ kind: v.literal('projects') }),/&\n  v.object({ kind: v.literal('unfinished') }),/" $1/packages/shared/src/sync.ts; git -C $1 diff --stat packages; }
case $1 in
check) bun run typecheck 2>&1 | grep -E 'error|Tasks:|Failed'; bun run lint:deps 2>&1 | tail -4; biome check apps packages scripts docs 2>&1 | tail -30 ;;
bff) scripts/ci/bff-test-no-skip.sh 2>&1 | grep -aE '^\(fail\)|^ *[0-9]+ (pass|fail|skip)|skip' | tail -20 ;;
main) git worktree add -q /tmp/main 97461f56 && cd /tmp/main && bun install --frozen-lockfile | tail -1 ;;
compare) bash tmp396/run.sh main
  for d in /tmp/main $R; do o=/tmp/$(basename $d).out; cp tmp396/compare.test.ts $d/apps/bff/src/tmp396.test.ts; (cd $d/apps/bff && OUT=$o NO_COLOR=1 bun test src/tmp396.test.ts 2>&1 | grep -vE '^\s*$' | tail -25); wc -l $o; done
  a=/tmp/main.out; b=/tmp/$(basename $R).out
  cmp $a $b && echo "M| main과 T396의 답·SQL·계획이 같다"; diff $a $b | head -20 | cut -c1-400
  echo "M| 답 $(grep -cE '^(memory|sql) ' $b), SQL $(grep -c '^  SQL' $b), 계획 $(grep -c '^  PLAN' $b)"
  echo "M| 상태: $(grep -E '^(memory|sql) ' $b | awk -F' \\| ' '{print $2}' | sort | uniq -c | tr '\n' ' ')"
  for n in 'range#0' 'snapshot(range)#0' 'project#0' 'task#1' projects; do echo "M|== $n"; grep -F -A14 "sql $n |" $b | awk 'NR>1 && !/^  /{exit} {print}' | cut -c1-420; done
  echo "M| 업무가 있는 답: $(grep -E '^(memory|sql) ' $b | grep -c '"tasks":\[{')"
  python3 - $b <<'P'
import sys
m={};s={}
for l in open(sys.argv[1]):
    for k,d in (('memory ',m),('sql ',s)):
        if l.startswith(k): n,r=l[len(k):].split(' | ',1); d[n]=r
print('M| 두 저장소의 답이 다른 범위', [n for n in m if m[n]!=s[n]])
P
  ;;
kind) bash tmp396/run.sh main
  for d in /tmp/main $R; do kind $d; for p in bff web; do echo "M| $d $p"; (cd $d/apps/$p && tsc --noEmit 2>&1 | grep 'error TS' | cut -c1-200); done
  cp $R/tmp396/kind.test.ts $d/apps/bff/src/tmp396k.test.ts; (cd $d/apps/bff && NO_COLOR=1 bun test src/tmp396k.test.ts 2>&1 | grep -E 'M\||fail|rror'); done ;;
mut) python3 tmp396/mut.py ;;
esac
exit 0
