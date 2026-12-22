set -uo pipefail
image='postgres:16@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a'
for m in $(python3 .t249/mutate.py); do
  docker rm -f pg >/dev/null 2>&1
  docker run -d --name pg -e POSTGRES_PASSWORD=postgres -p 5433:5432 "$image" >/dev/null
  until docker exec pg pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; do sleep 0.3; done
  python3 .t249/mutate.py "$m" || exit 1
  (cd apps/bff && PG_TEST_URL=postgres://postgres:postgres@localhost:5433/tooday_test timeout 240 bun test src/platform/db/migrate.test.ts src/platform/db/migrations.test.ts) > out.txt 2>&1; code=$?
  types=-
  case "$m" in 30*|00*) (cd apps/bff && bunx tsc --noEmit) > types.txt 2>&1; types=$?;; esac
  echo "RESULT $m exit=$code types=$types $(grep -E '^ *[0-9]+ (pass|fail)$' out.txt | tr -s ' \n' ' ')"
  grep -E '^\(fail\)' out.txt | sort -u | sed 's/^/    /'
  [ "$types" != - ] && grep 'error TS' types.txt | cut -c1-200 | sed 's/^/    /'
  [ "$m" = 00-none ] && [ "$code" != 0 ] && cat out.txt
  git checkout -q -- apps
done
