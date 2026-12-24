sed -i 's/    evaluate,$/    evaluate, send,/' tmp114/chrome.ts
build() { (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); rm -rf /tmp/out-$1; cp -r apps/web/.output /tmp/out-$1; }
build a; git apply tmp114/T358.diff; build b; git apply -R tmp114/T358.diff
(cd apps/bff; DATABASE_URL=$PG_TEST_URL bun src/migrate.ts > /tmp/mg 2>&1 || tail /tmp/mg)
timeout 400 bun tmp114/skew.ts
