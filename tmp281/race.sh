set -uo pipefail
cp tmp281/race.txt apps/bff/src/race.test.ts
cd apps/bff
echo '새 코드'; bun test src/race.test.ts 2>&1 | grep -E 'RESULT|pass|fail'
sed -i '/onConflict((conflict) => conflict.column/d' src/modules/task/adapters/sql.ts
echo '옛 코드'; bun test src/race.test.ts 2>&1 | grep -E 'RESULT|pass|fail'
