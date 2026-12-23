set -uo pipefail
case "$1" in
source)
  Q=$(dirname "$(find node_modules apps/web/node_modules -path '*@tanstack/query-core/package.json' | head -1)")
  echo "##Q $Q"; grep '"version"' $Q/package.json
  echo '=====query'; cat $Q/src/query.ts
  echo '=====removable'; cat $Q/src/removable.ts
  echo '=====client'; grep -n -A45 'setQueryData<' $Q/src/queryClient.ts
  D=$(dirname "$(find -L node_modules apps/web/node_modules -maxdepth 6 -path '*@tanstack/query-db-collection/package.json' | head -1)")
  echo "##D $D"; grep '"version"' $D/package.json; echo '=====dbc'; cat $D/src/query.ts
  R=$(dirname "$(find -L node_modules apps/web/node_modules -maxdepth 6 -path '*@tanstack/router-core/package.json' | head -1)")
  echo "##R $R"; grep '"version"' $R/package.json; echo '=====ssrclient'; cat $R/src/ssr/ssr-client.ts;;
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
compare)
  bash tmp301/prep.sh
  cd apps/web
  for i in 0 1 2 3; do PART=$i/4 bunx --no-install vitest run --environment jsdom src/tmp301/compare.test.ts > /tmp/p$i.log 2>&1 & done; wait
  for i in 0 1 2 3; do echo "=== $i"; grep '^##' /tmp/p$i.log; tail -25 /tmp/p$i.log; done;;
esac
exit 0
