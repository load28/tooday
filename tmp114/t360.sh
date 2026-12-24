names() { sed -E 's/\x1b\[[0-9;]*m//g; s/ \[[0-9.]+ms\]//' $1 | grep -aE '^\((pass|fail|skip)\)' | sort; }
A="./src/modules/auth ./src/account-deletion-order.test.ts ./src/revoke-user-sessions.test.ts ./src/account-audit.test.ts ./src/auth-session.test.ts ./src/auth-refresh.test.ts"
(cd apps/bff; bun test $A > /tmp/o 2>&1; tail -5 /tmp/o); git apply --index tmp114/T360.diff || exit 1
bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error apps 2>&1 | tail -40; bun run lint:deps 2>&1 | grep -E "✘|error"
(cd apps/bff; bun test $A > /tmp/n 2>&1; tail -5 /tmp/n); names /tmp/o > /tmp/o1; names /tmp/n > /tmp/n1; diff /tmp/o1 /tmp/n1 && echo "## 이름과 결과 같음 $(wc -l < /tmp/o1)"
