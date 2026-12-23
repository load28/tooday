set -uo pipefail
case "$1" in
source)
  R=$(dirname "$(find -L node_modules/.bun -maxdepth 6 -path '*@tanstack/router-core/package.json' | head -1)")
  find -L node_modules/.bun -maxdepth 6 -path '*@tanstack/router-core/package.json' | grep -o 'router-core@[^/]*' | sort | uniq -c
  echo "##R $R"; grep '"version"' $R/package.json; ls $R/src $R/src/ssr; echo '=====loadclient'; cat $R/src/load-client.ts;;
test)
  bun run typecheck 2>&1 | tail -15; echo "##typecheck ${PIPESTATUS[0]}"
  bunx --no-install biome check apps docs 2>&1 | tail -60; echo "##biome ${PIPESTATUS[0]}"
  (cd apps/web && bunx --no-install vitest run 2>&1 | tail -60)
  echo '##jsdom'; (cd apps/web && bunx --no-install vitest run --environment jsdom src/entities/task 2>&1 | tail -40)
  python3 tmp301/mut.py;;
main)
  sed -i '/if (initial) queryClient.setQueryData/d; s/^        schema: projectSummarySchema,/        initialData: initial,\n&/' apps/web/src/entities/task/summaries.ts
  git diff apps
  (cd apps/web && bunx --no-install vitest run src/entities/task 2>&1 | tail -150);;
trace)
  bash tmp301/prep.sh > /dev/null; cd apps/web; bunx --no-install vitest run --environment jsdom src/tmp301/compare.test.ts -t trace 2>&1 | grep -E '^##|Error|Tests';;
compare)
  bash tmp301/prep.sh
  cd apps/web
  export BASE_MS=${2:-0}
  for i in 0 1 2 3; do LEN=5 LONG_MS=60000 PART=$i/4 bunx --no-install vitest run --environment jsdom src/tmp301/compare.test.ts -t 'short|long' > /tmp/p$i.log 2>&1 & done; wait
  for i in 0 1 2 3; do echo "=== $i"; grep '^##' /tmp/p$i.log; tail -25 /tmp/p$i.log; done;;
esac
exit 0
