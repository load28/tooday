#!/usr/bin/env bash
set -uo pipefail
case $1 in
checks) bun run typecheck 2>&1 | tail -15; bunx --no-install biome check . 2>&1 | tail -60; bun run lint:deps 2>&1 | tail -5 ;;
bff) scripts/ci/bff-test-no-skip.sh 2>&1 | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|Expected|Received' | tail -40 ;;
mut) timeout 780 python3 tmp337/mut.py T337 $2 ;;
rerun) cp tmp337/rerun.ts apps/bff/src/tmp337.ts; (cd apps/bff && bun src/tmp337.ts) ;;
doc) bash tmp337/doc.sh ;;
old) (cd apps/bff && cp ../../tmp337/doc.sh /tmp/ && sed -n "/^cat > src/,/^bun src/p" /tmp/doc.sh > /tmp/up.sh && bash /tmp/up.sh); rm apps/bff/src/tmp337.ts; git fetch -q --depth=1 origin main && git checkout -q FETCH_HEAD -- apps/bff && rm -f apps/bff/src/modules/task/adapters/sql/project-owner.test.ts; grep -c 0018 apps/bff/src/platform/db/migrations.ts; (cd apps/bff; NO_COLOR=1 bun test src/modules src/app.test.ts src/change-password.test.ts 2>&1 | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail)'; ); docker exec $(docker ps -qf ancestor=$(docker ps --format '{{.Image}}' | grep postgres)) psql -U postgres -d tooday_test -Atc "select conname from pg_constraint where conrelid='tasks'::regclass and contype='f'" ;;
esac
