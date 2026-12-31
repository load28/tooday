#!/usr/bin/env bash
set -uo pipefail
R=$PWD; export PATH=$PWD/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH
kind() { sed -i "s/  v.object({ kind: v.literal('projects') }),/&\n  v.object({ kind: v.literal('unfinished') }),/" $1/packages/shared/src/sync.ts; git -C $1 diff --stat packages; }
case $1 in
check) bun run typecheck 2>&1 | grep -E 'error|Tasks:|Failed'; bun run lint:deps 2>&1 | tail -4; biome check apps packages scripts docs 2>&1 | tail -30 ;;
bff) scripts/ci/bff-test-no-skip.sh 2>&1 | grep -aE '^\(fail\)|^ *[0-9]+ (pass|fail|skip)|skip' | tail -20 ;;
main) git worktree add -q /tmp/main 97461f56 && cd /tmp/main && bun install --frozen-lockfile | tail -1 ;;
compare) bash tmp396/run.sh main
  cp tmp396/compare.test.ts apps/bff/src/tmp396.test.ts; cd apps/bff; NO_COLOR=1 bun test src/tmp396.test.ts 2>&1 | tail -40 | cut -c1-900 ;;
kind) bash tmp396/run.sh main
  for d in /tmp/main $R; do kind $d; for p in bff web; do echo "M| $d $p"; (cd $d/apps/$p && tsc --noEmit 2>&1 | grep 'error TS' | cut -c1-200); done
  cp $R/tmp396/kind.test.ts $d/apps/bff/src/tmp396k.test.ts; (cd $d/apps/bff && NO_COLOR=1 bun test src/tmp396k.test.ts 2>&1 | grep -E 'M\||fail|rror'); done ;;
mut) python3 tmp396/mut.py ;;
esac
exit 0
