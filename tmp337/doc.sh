set -uo pipefail
cd apps/bff
cat > src/tmp337.ts <<'Q'
import { migrateToLatest } from '#bff/platform/db/migrate';
import { createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import { ensureAppLogin } from '#bff/platform/db/app-login';
const db = createPostgresMigrationDatabase({ url: process.env.PG_TEST_URL as string, timeouts: { statementTimeoutMs: 0, idleInTransactionTimeoutMs: 60000, connectTimeoutMs: 5000 }, logger: { info() {}, warn() {}, error() {} } as never });
await migrateToLatest(db);
await ensureAppLogin(db, { user: 'tooday_app_test', password: 'postgres' });
await db.destroy();
Q
bun src/tmp337.ts
python3 - <<'Q'
import re
s=open('../../docs/operations/database.md').read(); s=s[s.index('## 업무가 가리키는 프로젝트 (T337)'):]
b=re.search(r"bun -e '(.*?)' <<'SQL'\n(.*?)\nSQL",s,re.S); open('/tmp/js','w').write(b[1]); open('/tmp/find.sql','w').write(b[2])
f=re.search(r"```sql\n(.*?)```",s,re.S)[1].replace('<USER_ID>','00000000-0000-7000-8000-00000000000a').replace('<TASK_ID>','00000000-0000-7000-8000-0000000000c1')
open('/tmp/fix.sql','w').write(f)
open('/tmp/own.sql','w').write(f.replace('project_id = null',"project_id = '00000000-0000-7000-8000-0000000000a1'"))
open('/tmp/others.sql','w').write(f.replace('project_id = null',"project_id = '00000000-0000-7000-8000-0000000000b2'"))
Q
cat > /tmp/seed.sql <<'Q'
insert into users (id,email,name,password_hash) values ('00000000-0000-7000-8000-00000000000a','a@x','a','x'),('00000000-0000-7000-8000-00000000000b','b@x','b','x');
insert into projects (id,user_id,name,color,position) values ('00000000-0000-7000-8000-0000000000a1','00000000-0000-7000-8000-00000000000a','p','blue','a0'),('00000000-0000-7000-8000-0000000000b1','00000000-0000-7000-8000-00000000000b','p','blue','a0'),('00000000-0000-7000-8000-0000000000b2','00000000-0000-7000-8000-00000000000b','q','blue','a1');
insert into tasks (id,user_id,title,date,start_at,duration_min,status,position) values ('00000000-0000-7000-8000-0000000000c1','00000000-0000-7000-8000-00000000000a','t','2026-01-01','09:00',30,'todo','a0');
Q
echo "set session_replication_role=replica; update tasks set project_id='00000000-0000-7000-8000-0000000000b1';" > /tmp/spoil.sql
echo 'select project_id, version, sync_seq from tasks; select seq from sync_counters;' > /tmp/see.sql
APP=${PG_TEST_URL/postgres:postgres@/tooday_app_test:postgres@}
for q in find seed spoil find others see fix see find spoil own see find; do
  url=$APP; case $q in seed|spoil) url=$PG_TEST_URL ;; esac
  echo "## $q"; DATABASE_URL=$url bun -e "$(cat /tmp/js)" < /tmp/$q.sql 2>&1 | grep -vE '^\s*$|^\s+at ' | tail -12
done
