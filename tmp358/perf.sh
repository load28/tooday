build() { (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); cp -r apps/web/.output /tmp/out-$1; }
cat /opt/google/chrome/* >/dev/null 2>&1
build t358
git fetch -q --depth=1 origin main && git checkout -q FETCH_HEAD -- apps/web packages && (git diff --cached --diff-filter=A --name-only >/dev/null)
rm -f apps/web/src/shared/today.ts apps/web/src/shared/today.test.tsx apps/web/src/app/day-change.test.tsx
build main
(cd apps/bff; DATABASE_URL=$PG_TEST_URL bun src/migrate.ts > /tmp/mg 2>&1 || tail /tmp/mg)
timeout 500 bun tmp358/perf.ts "$1" "$2"
