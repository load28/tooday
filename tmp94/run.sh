set -uo pipefail
git fetch -q origin main
if [ "$1" != rest ]; then PART=$1 python3 tmp94/mutations.py; exit; fi
mkdir -p apps/bff/src/old94
git show origin/main:apps/bff/src/modules/auth/refresh-token-sweeper.ts > apps/bff/src/old94/refresh-token-sweeper.ts
cp tmp94/token.test.ts apps/bff/src/old94/token.test.ts
(cd apps/bff && NO_COLOR=1 bun test src/old94/token.test.ts) 2>&1 | tail -40; echo "RESULT token ${PIPESTATUS[0]}"
rm -rf apps/bff/src/old94
sed -i 's/^            limit batch_size$/            limit least(batch_size, 1000)/' apps/bff/src/platform/db/migrations.ts
sed -i "s/LIMIT prune_audit_events.batch_size)))/LIMIT LEAST(prune_audit_events.batch_size, 1000))))/" apps/bff/src/platform/db/migrations.test.ts
git diff --stat
T="src/platform/db/migrations.test.ts src/platform/db/audit-retention.test.ts src/platform/delete-in-batches.test.ts"
(cd apps/bff && NO_COLOR=1 bun test $T) 2>&1 | grep -E "\(fail\)|pass$|fail$"; echo "RESULT 정의까지 고친 새 테스트 ${PIPESTATUS[0]}"
git show d622be7:apps/bff/src/platform/db/audit-retention.ts > apps/bff/src/platform/db/audit-retention.ts
git show d622be7:apps/bff/src/platform/db/audit-retention.test.ts > apps/bff/src/platform/db/audit-retention.test.ts
(cd apps/bff && NO_COLOR=1 bun test $T) 2>&1 | grep -E "\(fail\)|pass$|fail$"; echo "RESULT 정의까지 고친 옛 테스트 ${PIPESTATUS[0]}"
