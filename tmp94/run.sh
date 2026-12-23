set -uo pipefail
M=apps/bff/src/platform/db/migrations.ts; P=apps/bff/src/platform/db
if [ "$1" = order ]; then sed -i '/^            order by occurred_at$/d' $M; else sed -i 's/^            limit batch_size$/            limit least(batch_size, 1000)/' $M; fi
case "$1" in capdef|capold) sed -i "s/LIMIT prune_audit_events.batch_size)))/LIMIT LEAST(prune_audit_events.batch_size, 1000))))/" $P/migrations.test.ts;; esac
if [ "$1" = capold ]; then for f in audit-retention audit-retention.test; do git show d622be7:$P/$f.ts > $P/$f.ts; done; fi
git diff --stat
(cd apps/bff && NO_COLOR=1 bun test src/platform/db/migrations.test.ts src/platform/db/audit-retention.test.ts src/platform/delete-in-batches.test.ts) 2>&1 | grep -E "\(fail\)|^ *[0-9]+ (pass|fail)$|^[+-] "; echo "RESULT $1 ${PIPESTATUS[0]}"
