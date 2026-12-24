case $1 in
wapp) shift; ap $1; cp tmp109/$2.test.tsx apps/web/src/app/tmp109.test.tsx; for i in 1 2 3 4; do (cd apps/web; FROM=$((i*1000000+${3:-0})) BUDGET=${4:-60} OUT=/tmp/w$i timeout 300 bunx --no-install vitest run src/app/tmp109.test.tsx > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do cat /tmp/w$i 2>/dev/null || tail -25 /tmp/l$i; done ;;
rsrc) cd $(readlink -f apps/web/node_modules/@tanstack/react-router); grep \"version package.json; cat src/Transitioner.tsx | sed "s/^/@@T /"; cd ../router-core; grep version package.json; ls src; grep -rn "onResolved" src/*.ts ../react-router/src/*.tsx; cat $(grep -l "loadClientRoute = \|function loadClientRoute" src/*.ts | head -1) | sed "s/^/@@L /"; exit 0; awk "/isLoading/{print FILENAME\":\"FNR\": \"\$0}" src/*.ts; n=$(grep -n "  load: LoadFn" src/router.ts | head -1 | cut -d: -f1); sed -n "$((n-60)),$((n+260))p" src/router.ts | sed "s/^/@@R /" ;;
src) cd $(readlink -f apps/web/node_modules/@tanstack/react-db)/../db; pwd; tar cJ --dereference --exclude=*.test.ts src/collection src/query/live src/types.ts src/query/live-query-collection.ts | base64 -w 200 > /tmp/s; echo SRC-BEGIN; cat /tmp/s; echo; echo SRC-END; grep version package.json ;;
bcmp) l=$2; P=apps/bff/src/platform; cp $P/sync-broker.ts $P/old-sync-broker.ts; sed "s#platform/sync-broker'#platform/old-sync-broker'#" $P/redis-sync-broker.ts > $P/old-redis-sync-broker.ts; ap $l; cp tmp109/fake-subscriber.ts apps/bff/src/; cp tmp109/brokercmp.test.ts apps/bff/src/tmp109.test.ts; (cd apps/bff && MICRO=$3 FROM=$4 N=$5 CONTROL=${6:-0} NO_COLOR=1 timeout 300 bun test src/tmp109.test.ts 2>&1 | grep -E "##|error|pass|fail" | head -40) ;;
hydr) sed -i 's/^    evaluate,$/    evaluate, cpu: (rate: number) => send("Emulation.setCPUThrottlingRate", { rate }),/' scripts/chrome.ts; if [ $4 = dev ]; then (cd apps/web && NODE_ENV=development timeout 200 bunx --no-install vite build --mode development 2>&1 | tail -2); else buildweb; fi; if [ $3 = same ]; then H="localhost localhost"; else H="app.tooday.test api.tooday.test"; fi; sed -i 's/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts; timeout 300 bun --no-install tmp109/chrome.ts $2-$4 $H ${5:-hydrate} 2>&1 | grep "##" ;;
one) shift; ap $1; cp tmp109/$2.test.ts apps/bff/src/tmp109.test.ts; (cd apps/bff && NO_COLOR=1 timeout 400 bun test src/tmp109.test.ts 2>&1 | grep -vE '^\s*$|"level"|TimeoutOverflow|Timeout duration' | tail -${3:-80}) ;;
left) shift; ap $1; cp tmp109/left.test.tsx apps/web/src/app/tmp109.test.tsx; (cd apps/web; OUT=/tmp/o timeout 200 bunx --no-install vitest run src/app/tmp109.test.tsx 2>&1 | grep -E "Tests|FAIL|Error" | head -20); cat /tmp/o ;;
wfile) shift; ap $1; web $2 ;;
wone) shift; ap $1; cp tmp109/$2.test.ts apps/web/src/entities/task/tmp109.test.ts; (cd apps/web; OUT=/tmp/o timeout 400 bunx --no-install vitest run src/entities/task/tmp109.test.ts 2>&1 | tail -${3:-60} | grep -vE 'Live Query Error|stderr|^$'); head -c 50000 /tmp/o ;;
cookies) ap $2; sed -i 's/^    evaluate,$/    evaluate, send,/' scripts/chrome.ts; buildweb; timeout 420 bun --no-install tmp109/cookies.ts $2 $3 ;;
chk) shift; ap "$@"; checks ;;
web) shift; ap "$@"; web ;;
bff) shift; ap "$1"; shift; (cd apps/bff && NO_COLOR=1 timeout 400 bun test "$@" 2>&1 | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received' | head -60) ;;
mut) l=$2; ap $l; timeout 660 python3 tmp109/mut.py $l ${3:-0/1} ;;
order) probe order ;;
refresh) l=$2; ap $l; (cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_REFRESH_IP=100000 bun src/index.ts > /tmp/b.log 2>&1) & for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done; docker update --restart=no $(docker ps -q) > /dev/null; timeout 400 bun --no-install tmp109/refresh.ts $l; tail -c 600 /tmp/b.log ;;
overlap) ap ${2:-main}; (cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_REFRESH_IP=100000 bun src/index.ts > /tmp/b.log 2>&1) & for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done; docker update --restart=no $(docker ps -q) > /dev/null; timeout 400 bun --no-install tmp109/overlap.ts; grep -c reuse_detected /tmp/b.log | sed 's/^/## 재사용 알림 /' ;;
sqlcmp) for a in main $2; do ap $a; cp tmp109/sqlcmp.test.ts apps/bff/src/tmp109.test.ts; rm -f /tmp/$a.txt; (cd apps/bff && OUT=/tmp/$a.txt bun test src/tmp109.test.ts 2>&1 | grep -E "pass|fail|error"); done; wc -l /tmp/main.txt /tmp/$2.txt; diff /tmp/main.txt /tmp/$2.txt | cut -c1-400 | head -80; echo "##"; grep -A6 "^# 프로젝트$" /tmp/main.txt | cut -c1-300 ;;
fuzz) l=$2; ap $l; cp tmp109/fuzz.test.ts apps/web/src/entities/task/tmp109.test.ts; export STEPS=25 MID=1 BUDGET=${4:-90}; for i in 1 2 3 4; do (cd apps/web; [ $i -gt 2 ] && export VARY=1; [ $((i%2)) = 0 ] && export INIT=1; FROM=$((i*10000000+$3)) OUT=/tmp/w$i timeout 400 bunx --no-install vitest run src/entities/task/tmp109.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do echo "## [$l] $i $(cut -c1-700 /tmp/w$i | tr '\n' ' ')"; done ;;
seed) for l in main $2; do git checkout -q -- apps docs; ap $l; cp tmp109/fuzz.test.ts apps/web/src/entities/task/tmp109.test.ts; (cd apps/web; STEPS=25 MID=1 VARY=1 FROM=$3 N=1 OUT=/tmp/s$l bunx --no-install vitest run src/entities/task/tmp109.test.ts > /dev/null 2>&1); echo "## [$l] $(tr '\n' ' ' < /tmp/s$l)"; git reset -q; done ;;
dig) l=$2; ap $l; cp tmp109/fuzz.test.ts apps/web/src/entities/task/tmp109.test.ts; export STEPS=25 MID=1 STUCK=${5:-} DIGEST=1 N=${4:-300} BUDGET=400; for i in 1 2 3 4; do (cd apps/web; [ $i -gt 2 ] && export VARY=1; [ $((i%2)) = 0 ] && export INIT=1; FROM=$((i*10000000+$3)) OUT=/tmp/w$i timeout 600 bunx --no-install vitest run src/entities/task/tmp109.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do grep -c '^d ' /tmp/w$i; grep '^d ' /tmp/w$i | sha256sum | sed "s/^/## [$l] $i /"; grep '^d ' /tmp/w$i | awk 'NR%'${6:-50}'==0' | cut -c1-60; done ;;
fz) l=$2; ap $l; cp tmp109/fuzz.test.ts apps/web/src/entities/task/tmp109.test.ts; export STEPS=25 MID=1 STUCK=${5:-} BUDGET=${4:-100}; for i in 1 2 3 4; do (cd apps/web; [ $i -gt 2 ] && export VARY=1; [ $((i%2)) = 0 ] && export INIT=1; FROM=$((i*10000000+$3)) OUT=/tmp/w$i timeout 500 bunx --no-install vitest run src/entities/task/tmp109.test.ts > /tmp/l$i 2>&1) & done; wait; for i in 1 2 3 4; do echo "## [$l stuck=$STUCK] $i $(cut -c1-900 /tmp/w$i | tr '\n' ' ')"; tail -3 /tmp/l$i | grep -i error; done ;;
time) l=$2; ap $l; for t in limit open; do probe $t | sed "s/^/## [$l $t] /" | cut -c1-330; done ;;
chrome) l=$2; ap $l; case ${4:-all} in bf*) sed -i "/disable-features=BackForwardCache/d" scripts/chrome.ts ;; esac; sed -i 's/timeoutMs = 20_000/timeoutMs = 60_000/' scripts/chrome.ts; python3 - <<'Q'
p='apps/bff/src/platform/user-turns.ts'; s=open(p).read(); a='turn.run(work, signal)'; assert s.count(a)==1
open(p,'w').write(s.replace(a,"turn.run(async () => { if (concurrency > 1) await Bun.sleep(Number(await Bun.file('/tmp/slow').text())); return work(); }, signal)"))
Q
buildweb; if [ $3 = same ]; then H="localhost localhost"; else H="app.tooday.test api.tooday.test"; fi; timeout 500 bun --no-install tmp109/chrome.ts $l $H ${4:-all} ${5:-} ;;
esac
case ${1:-} in
pool) ap $2; (cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://localhost:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_TRPC_ANON=100000 BFF_RATE_LIMIT_TRPC_USER=100000 bun src/index.ts > /tmp/b.log 2>&1) & for i in $(seq 60); do curl -sf localhost:3002/ready > /dev/null && break; sleep 0.5; done; timeout 120 bun --no-install tmp109/pool.ts $2 $3; grep -o '"message":"[a-z_]*"' /tmp/b.log | sort | uniq -c | sed 's/^/## /' ;;
scripts) ap $2; NO_COLOR=1 timeout 300 bun test $3 2>&1 | grep -E "\(fail\)|error:|^ *[0-9]+ (pass|fail)|Expected|Received" | head -40 ;;
esac
case ${1:-} in
trace) ap $2; cp tmp109/fuzz.test.ts apps/web/src/entities/task/tmp109.test.ts; (cd apps/web; [ $4 -gt 2 ] && export VARY=1; [ $(($4%2)) = 0 ] && export INIT=1; STEPS=25 MID=1 TRACE=$3 OUT=/tmp/o timeout 200 bunx --no-install vitest run src/entities/task/tmp109.test.ts > /tmp/l 2>&1); python3 - <<'Q'
import re
L=open('/tmp/o').read().split('\n')
for i,l in enumerate(L):
    if l.startswith('== '): print('##',l)
hits=[i for i,l in enumerate(L) if '들은 것보다' in l or '빠졌다고' in l]
seen=set()
for h in hits:
    m=re.search(r' (t\d+) ',L[h]); t=m.group(1)
    seed=[l for l in L[:h] if l.startswith('== ')][-1]
    if (seed,t) in seen: continue
    seen.add((seed,t)); start=max(i for i in range(h) if L[i].startswith('== '))
    print('###',seed,t)
    for l in L[max(start,h-60):h+3]:
        if t in l or 'PRUNE' in l or 'OPEN' in l or 'CLOSE' in l:
            s=re.sub(r'\{"id":"(?!%s")t\d+"[^}]*\},?'%t,'',l); s=re.sub(r'"projects":\[[^\]]*\],?','',s); print('  ',s[:420])
Q
;;
esac
case ${1:-} in
fzc) l=$2; ap $l; cp tmp109/fuzz.test.ts apps/web/src/entities/task/tmp109.test.ts; export STEPS=${5:-25} MID=1 BUDGET=${4:-100}; for i in 1 2 3 4; do (cd apps/web; [ $i -gt 2 ] && export VARY=1; [ $((i%2)) = 0 ] && export INIT=1; FROM=$((i*10000000+$3)) OUT=/tmp/w$i timeout 500 bunx --no-install vitest run src/entities/task/tmp109.test.ts > /tmp/l$i 2>&1) & done; wait; python3 - $l <<'Q'
import json,sys
t={}; ex={}
for i in range(1,5):
    a=open(f'/tmp/w{i}').read().split('\n'); 
    for k,v in json.loads(a[0]).items(): t[k]=t.get(k,0)+v
    for k,v in json.loads(a[1]).items(): ex.setdefault(k,[]).extend(x.split('@')[0]+' '+x.split(' ')[-1] for x in v[:6])
print('##',sys.argv[1],{k:v for k,v in t.items() if v}); print('##',sys.argv[1],{k:v for k,v in ex.items() if v})
Q
;;
esac
case ${1:-} in
sse) ap $2; buildweb; docker update --restart=no $(docker ps -q) > /dev/null; (cd apps/bff && exec env NODE_ENV=development BFF_LOG_FORMAT=json DATABASE_URL=$PG_TEST_URL REDIS_URL=$REDIS_TEST_URL BFF_ALLOWED_ORIGINS=http://app.tooday.test:3000 BFF_RATE_LIMIT_SIGNUP_IP=100000 BFF_RATE_LIMIT_TRPC_ANON=100000 BFF_RATE_LIMIT_REFRESH_IP=100000 bun src/index.ts > /tmp/b.log 2>&1) & for i in $(seq 400); do curl -sf localhost:3002/ready > /dev/null && [ -f apps/web/.output/server/index.mjs ] && break; sleep 0.5; done; sleep 2; (cd apps/web/.output && PORT=3000 BFF_PUBLIC_URL=http://api.tooday.test:3002 BFF_INTERNAL_URL=http://localhost:3002 exec node server/index.mjs > /tmp/web.log 2>&1) & sleep 3; timeout 500 bun --no-install tmp109/sse.ts $2 http://app.tooday.test:3000 http://api.tooday.test:3002 $3 $4 ;;
esac
case ${1:-} in
names) ap $2; timeout 780 python3 tmp109/names.py $2 ;;
esac

case ${1:-} in
doc) ap $2; (cd apps/bff; bun -e 'import {createPostgresMigrationDatabase as c} from "#bff/platform/db/postgres"; import {migrateToLatest as m} from "#bff/platform/db/migrate"; const d=c({url:process.env.PG_TEST_URL,timeouts:{statementTimeoutMs:0,idleInTransactionTimeoutMs:60000,connectTimeoutMs:5000},logger:{info(){},warn(){},error(){}}}); console.log(await m(d)); await d.destroy()'; export DATABASE_URL=$PG_TEST_URL
python3 - <<'Q'
import re
s=open('/home/runner/work/tooday/tooday/docs/operations/database.md').read(); s=s[s.index('T337)'):]
b=re.search(r"bun -e '(.*?)' <<'SQL'\n(.*?)\nSQL",s,re.S); open('/tmp/js','w').write(b[1]); open('/tmp/find.sql','w').write(b[2])
f=re.search(r"```sql\n(.*?)```",s,re.S)[1].replace('<USER_ID>','00000000-0000-7000-8000-00000000000a').replace('<TASK_ID>','00000000-0000-7000-8000-0000000000c1'); open('/tmp/fix.sql','w').write(f)
Q
cat > /tmp/seed.sql <<'Q'
insert into users (id,email,name,password_hash) values ('00000000-0000-7000-8000-00000000000a','a@x','a','x'),('00000000-0000-7000-8000-00000000000b','b@x','b','x');
insert into projects (id,user_id,name,color,position) values ('00000000-0000-7000-8000-0000000000b1','00000000-0000-7000-8000-00000000000b','p','blue','a0');
set session_replication_role=replica;
insert into tasks (id,user_id,project_id,title,date,start_at,duration_min,status,position) values ('00000000-0000-7000-8000-0000000000c1','00000000-0000-7000-8000-00000000000a','00000000-0000-7000-8000-0000000000b1','t','2026-01-01','09:00',30,'todo','a0');
Q
echo 'select project_id, version, sync_seq from tasks; ' > /tmp/see.sql
for q in find seed find fix see find; do echo "## $q"; bun -e "$(cat /tmp/js)" < /tmp/$q.sql; done) 2>&1 | tail -60 ;;
esac

case ${1:-} in
mut2) ap T337 T338; timeout 660 python3 tmp109/mut.py T338 $2 ;;
back) ap T337 T338; (cd apps/bff; cat > src/tmp109.ts <<'Q'
import {createPostgresMigrationDatabase as c} from "#bff/platform/db/postgres"; import {migrateToLatest as m, pendingMigrations as pe} from "#bff/platform/db/migrate"; import {StaticMigrationProvider as S} from "#bff/platform/db/migrations";
const url=process.env.PG_TEST_URL as string; const d=c({url,timeouts:{statementTimeoutMs:0,idleInTransactionTimeoutMs:60000,connectTimeoutMs:5000},logger:{info(){},warn(){},error(){}} as never});
console.log('## 새 배포', (await m(d)).applied.slice(-4)); const all=await new S().getMigrations(); const old=Object.fromEntries(Object.entries(all).filter(([n])=>n<='0016_user_signup_key'));
console.log('## 되돌린 배포의 Job', await m(d,{provider:{getMigrations:async()=>old}}).catch((e)=>String(e))); console.log('## 빠진 것', await pe(d)); await d.destroy();
Q
bun src/tmp109.ts; cd /home/runner/work/tooday/tooday; git show HEAD:apps/bff/src/platform/db/migrations.ts > /dev/null; git stash -q; echo "## 옛 앱(main)의 테스트를 새 스키마에서"; cd apps/bff; NO_COLOR=1 timeout 300 bun test src/modules/task src/app.test.ts src/modules/auth/adapters src/change-password.test.ts 2>&1 | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail)' | head -20) ;;
esac
case ${1:-} in
bff2) ap $2; cd apps/bff; timeout 480 bun test 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)' | head -40 ;;
bffs) shift; ap "$@"; cd apps/bff; timeout 480 bun test 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)' | head -40 ;;
esac
case ${1:-} in
rec) ap $2; cp tmp109/rec.setup.ts apps/web/; cp tmp109/vitest.rec.ts apps/web/; cd apps/web; export RV=$3 REC=/tmp/rec; [ "${4:-}" = all ] && export ALL=1; timeout 400 bunx --no-install vitest run --config vitest.rec.ts 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "^ *(Tests|Test Files)| FAIL |AssertionError" | sort | uniq -c | head -60; echo "## 고정하지 않고 지연을 뽑은 테스트"; [ "$3" = real ] && sort /tmp/rec | uniq -c ;;
wmut) l=$2; ap $l; if grep -q "409 뒤" tmp109/$l.mut.py; then sed -i 's/function settleRefresh(res: Response, requestedAt: number): boolean {/function settleRefresh(res: Response, requestedAt: number, retried = false): boolean {/; s/return settleRefresh(res, requestedAt);/return settleRefresh(res, requestedAt, superseded > 0);/' apps/web/src/app/trpc.ts; grep -c retried apps/web/src/app/trpc.ts; fi; timeout 780 python3 tmp109/mut.py $l $3 ;;
esac
case ${1:-} in
webs) shift; ap "$@"; cd apps/web; timeout 400 bunx --no-install vitest run 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "^ *(Tests|Test Files)| FAIL |AssertionError" | sort | uniq -c | head -40 ;;
wbuild) shift; ap "$@"; (cd apps/web && NODE_ENV=production bun run build 2>&1 | tail -3); grep -rl "Math.random = " apps/web/.output | head -3; echo "## 산출물에 고정값 없음 위가 비면" ;;
esac
case ${1:-} in
keys) ap $2; cat > apps/web/src/app/tmp109.test.ts <<'T'
import { createMemoryHistory } from '@tanstack/react-router';
import { it } from 'vitest';
it('keys', async () => { const h = createMemoryHistory(); const k: unknown[] = []; for (const p of ['/a', '/b', '/a']) { h.push(p); k.push(h.location.state.__TSR_key); } console.log('## 키', JSON.stringify(k)); });
T
(cd apps/web && bunx --no-install vitest run src/app/tmp109.test.ts 2>&1 | grep "##"); rm apps/web/src/app/tmp109.test.ts; web ;;
esac
