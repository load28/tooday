set -uo pipefail
git fetch -q origin main
bunx biome check apps/bff; echo "RESULT biome $?"
bun run typecheck 2>&1 | tail -30; echo "RESULT typecheck ${PIPESTATUS[0]}"
bun run lint:deps 2>&1 | tail -5; echo "RESULT deps ${PIPESTATUS[0]}"
(cd apps/bff && NO_COLOR=1 bun test src/platform/db/audit-retention.test.ts src/platform/delete-in-batches.test.ts src/modules/auth/refresh-token-sweeper.test.ts src/modules/task/tombstone-sweeper.test.ts src/modules/task/adapters/tombstone.test.ts); echo "RESULT 다섯 파일 $?"
python3 tmp94/mutations.py
mkdir -p apps/bff/src/old94
git show origin/main:apps/bff/src/modules/auth/refresh-token-sweeper.ts > apps/bff/src/old94/refresh-token-sweeper.ts
git show origin/main:apps/bff/src/modules/task/tombstone-sweeper.ts > apps/bff/src/old94/tombstone-sweeper.ts
git show origin/main:apps/bff/src/platform/db/audit-retention.ts > apps/bff/src/old94/audit-retention.ts
cp tmp94/compare.test.ts apps/bff/src/old94/compare.test.ts
(cd apps/bff && NO_COLOR=1 bun test src/old94/compare.test.ts) 2>&1 | tail -150; echo "RESULT compare ${PIPESTATUS[0]}"
rm -rf apps/bff/src/old94
NO_COLOR=1 scripts/ci/bff-test-no-skip.sh 2>&1 | tail -15; echo "RESULT bff ${PIPESTATUS[0]}"
