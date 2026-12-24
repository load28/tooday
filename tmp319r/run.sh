set -euo pipefail
A=apps/bff/src/modules/auth/adapters
git show origin/main:$A/redis.ts > $A/redis-main.ts
sed "s/if redis.call('EXISTS', memberPrefix .. member) == 0 then/if redis.call('EXISTS', memberPrefix .. member) == 1 then/" $A/redis.ts > $A/redis-bad.ts
cp tmp319r/$1.test.ts.txt apps/bff/src/tmp319r-$1.test.ts
cd apps/bff && bun test src/tmp319r-$1.test.ts 2>&1 | grep -E '^##|pass|fail|error' 
