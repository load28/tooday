#!/usr/bin/env bash
set -uo pipefail
filter() { sed 's/\x1b\[[0-9;]*m//g' | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|Expected|Received' | head -60; }
case $1 in
checks) bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bunx --no-install biome check apps packages scripts 2>&1 | tail -30; bun run lint:deps 2>&1 | tail -3 ;;
bff) cd apps/bff; NO_COLOR=1 bun test 2>&1 | filter ;;
mut) python3 tmp338/mut.py $2 ;;
stress) cd apps/bff; for i in $(seq 8); do (while :; do :; done) & done; for i in $(seq 25); do NO_COLOR=1 bun test src/platform/db/migrate.test.ts -t 'T338' 2>&1 | filter; done | sort | uniq -c; kill $(jobs -p) ;;
doc) (cd apps/bff; cat > src/tmp338.ts <<'Q'
import { migrateToLatest } from '#bff/platform/db/migrate';
import { ensureAppLogin } from '#bff/platform/db/app-login';
import { createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import * as t from '#bff/platform/db/testing';
const db = await t.testDatabase();
await db.selectFrom('users').select('id').execute();
console.log('URL', t.pgAppTestUrl);
process.exit(0);
Q
NODE_ENV=test bun test --timeout 60000 src/platform/db/migrations.test.ts > /dev/null 2>&1
cat > src/tmp338.test.ts <<'Q'
import { it } from 'bun:test';
import { pgAppTestUrl, testDatabase } from '#bff/platform/db/testing';
it('문서의 SQL을 앱의 계정으로', async () => {
  await testDatabase();
  const doc = await Bun.file('../../docs/operations/database.md').text();
  const section = doc.slice(doc.indexOf('에서 멈췄을 때 (T338)'));
  const js = /bun -e '\n([\s\S]*?)' <<'SQL'/.exec(section)?.[1] ?? '';
  const queries = [...section.slice(0, section.indexOf('### 어긋난')).matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1] ?? '');
  for (const query of queries) {
    const child = Bun.spawnSync(['bun', '-e', js], { stdin: Buffer.from(query), env: { ...process.env, DATABASE_URL: pgAppTestUrl } });
    console.log('##', new URL(pgAppTestUrl).username, child.exitCode, child.stdout.toString(), child.stderr.toString().slice(0, 400));
  }
});
Q
rm src/tmp338.ts; bun test src/tmp338.test.ts 2>&1 | tail -40; rm src/tmp338.test.ts) ;;
esac
exit 0
