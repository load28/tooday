#!/usr/bin/env bash
set -uo pipefail
cp tmp297/extra.txt apps/bff/src/extra297.test.ts
cat apps/bff/src/app.test.ts tmp297/http.txt > apps/bff/src/http297.test.ts
cd apps/bff
echo "=== new code"; bun test src/extra297.test.ts 2>&1 | grep -E 'RESULT|^\(fail|error'
bun test src/http297.test.ts -t review297 2>&1 | grep -E 'RESULT|^\(fail|error'
rm src/extra297.test.ts src/http297.test.ts
echo "=== repeat under load"
pids=(); for _ in 1 2 3 4 5 6 7 8; do (while :; do :; done) & pids+=($!); done
bun test src/modules/task/adapters/adapters.test.ts --rerun-each 60 -t '두 사용자가 같은 ID로' 2>&1 | grep -E '^\(fail|^ *[0-9]+ (pass|fail)'
bun test src/modules/auth/adapters/sql.test.ts --rerun-each 20 2>&1 | grep -E '^\(fail|^ *[0-9]+ (pass|fail)'
kill "${pids[@]}"
cd ../..
echo "=== mutations"; python3 tmp297/mutations.py
git status --short
