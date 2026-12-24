#!/usr/bin/env bash
set -uo pipefail
filter() { sed 's/\x1b\[[0-9;]*m//g' | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|Expected|Received' | head -60; }
case $1 in
checks) bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bunx --no-install biome check apps packages scripts 2>&1 | tail -30; bun run lint:deps 2>&1 | tail -3 ;;
bff) cd apps/bff; NO_COLOR=1 bun test 2>&1 | filter ;;
mut) python3 tmp338/mut.py $2 ;;
stress) cd apps/bff; for i in $(seq 8); do (while :; do :; done) & done; for i in $(seq 25); do NO_COLOR=1 bun test src/platform/db/migrate.test.ts -t 'T338' 2>&1 | filter; done | sort | uniq -c; kill $(jobs -p) ;;
old) (cd apps/bff; cat > src/tmp338.ts <<'Q'
import { sql } from 'kysely';
import { migrateToLatest, pendingMigrations } from '#bff/platform/db/migrate';
import { StaticMigrationProvider } from '#bff/platform/db/migrations';
import { Migrator } from 'kysely/migration';
import { createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
const logger = { info() {}, warn() {}, error() {} } as never;
const db = createPostgresMigrationDatabase({ url: process.env.PG_TEST_URL as string, timeouts: { statementTimeoutMs: 0, idleInTransactionTimeoutMs: 60000, connectTimeoutMs: 5000 }, logger });
const fks = async () => (await sql`select conname, convalidated from pg_constraint where conrelid='tasks'::regclass and confrelid='projects'::regclass order by 1`.execute(db)).rows;
console.log('## 적용', (await migrateToLatest(db)).applied.slice(-4), await fks());
const all = await new StaticMigrationProvider().getMigrations();
const old = Object.fromEntries(Object.entries(all).filter(([n]) => n <= '0018_tasks_own_project'));
console.log('## 되돌린 배포(0018까지 아는 코드)의 Job', await migrateToLatest(db, { provider: { getMigrations: async () => old } }).catch(String));
const m = new Migrator({ db, provider: new StaticMigrationProvider() });
for (const i of [1, 2, 3]) { const r = await m.migrateDown(); console.log('## down', i, r.error ?? r.results, await fks()); }
console.log('## 다시 적용', (await migrateToLatest(db)).applied, await fks(), await pendingMigrations(db));
await db.destroy();
Q
bun src/tmp338.ts; rm src/tmp338.ts)
git fetch -q --depth=1 origin main; git checkout -q FETCH_HEAD -- apps/bff packages; git diff --cached --stat | tail -8
echo '## main의 앱과 테스트를 새 스키마에서'; cd apps/bff; NO_COLOR=1 bun test src/modules src/app.test.ts src/change-password.test.ts 2>&1 | filter ;;
esac
exit 0
