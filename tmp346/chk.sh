bunx --no-install biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -80
bun run typecheck 2>&1 | grep -E 'error|Tasks:'
bun run lint:deps 2>&1 | tail -3
(cd apps/web; DEPLOY_TARGET=github-pages bun run build > /tmp/b 2>&1 || tail /tmp/b; echo "## pages html $(find .output/public -name '*.html*' | wc -l) br $(find .output/public -name '*.br' | wc -l)")
