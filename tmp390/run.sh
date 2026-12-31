#!/usr/bin/env bash
set -uo pipefail
export NO_COLOR=1 PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH
case $1 in
checks) biome check --write --diagnostic-level=error apps packages docs >/dev/null 2>&1; echo '#FMT'; git diff; echo '#END'; biome check apps packages scripts docs *.json 2>&1 | tail -8; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -5; (cd apps/web && vitest run src/features/insights src/entities/task/insights.fixture.test.ts 2>&1 | grep -aE 'Tests|Test Files|FAIL|Error:' | sort | uniq | head -40) ;;
same) MAIN=$(cat tmp390/main); git fetch -q --depth 1 origin $MAIN
  for v in branch main; do [ $v = main ] && git checkout -q $MAIN -- apps packages
    cp tmp390/html.test.tsx apps/web/src/features/insights/tmp-html.test.tsx; cp tmp390/bff.test.ts apps/bff/src/modules/task/tmp-bff.test.ts
    (cd apps/web && vitest run src/features/insights/tmp-html.test.tsx 2>&1 | grep -aE 'HASH|EMPTY|VIO|Tests|FAIL|rror:' | sed "s/^/$v /"); (cd apps/bff && bun test src/modules/task/tmp-bff.test.ts 2>&1 | grep -aE 'BFFJSON|pass|fail|rror' | sed "s/^/$v /")
  done ;;
bff) (cd apps/bff && bun test src/modules/task src/task-insights.test.ts 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)') ;;
mut) python3 tmp390/mut.py $2 ;;
esac
exit 0
