case $1 in
checks) bun run typecheck 2>&1 | grep -E "error|Tasks:|Failed"; bunx --no-install biome check --diagnostic-level=error apps/bff/src docs 2>&1 | tail -40; bun run lint:deps 2>&1 | grep -E "✘|error"; cd apps/bff && NO_COLOR=1 bun test src/session-store-outage.test.ts 2>&1 | grep -E "\(fail\)|error:|Expected|Received|^ *[0-9]+ (pass|fail|skip)" ;;
mut) python3 tmp311/mut.py $2 ;;
esac
exit 0
