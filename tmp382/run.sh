#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PWD/apps/bff/node_modules/.bin:$PATH NO_COLOR=1
D=tmp382/fix.diff
case $1 in
check) biome check --diagnostic-level=error apps packages scripts 2>&1 | tail -60; bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -4 ;;
bff) (cd apps/bff && timeout 900 bun test src 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail|skip)|Expected|Received' | head -60) ;;
web) (cd apps/web && timeout 700 vitest run 2>&1 | grep -E 'Tests|FAIL|Error:' | sort | uniq | head -40) ;;
mut) timeout 1000 python3 tmp382/mut_run.py run $2 ;;
mixed) git fetch -q --depth=1 origin main; mkdir -p apps/bff/old; git archive FETCH_HEAD apps/bff/src apps/bff/package.json | tar x -C apps/bff/old --strip-components=2; bun test ./tmp382/mixed.test.ts 2>&1 | grep -E 'MIXED|pass|fail|rror|xpected|eceived|^[+-]' ;;
http) export MODE=http LIMIT=60 VARIANT=$2 TABS=1 INSECURE=1
  python3 tmp382/own.py $2; (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b)
  timeout 300 bun test ./tmp382/sse.test.ts 2>&1 | grep -E 'SSE|rror|fail' | head -40 ;;
size) for v in raw lib own; do git checkout -q apps; python3 tmp382/own.py $v; (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b)
  cd apps/web/.output/public/assets; echo "SIZE $v all=$(cat ./*.js | wc -c) br=$(cat ./*.js.br | wc -c)"; ls -S ./*.js | head -6 | while read f; do echo "SIZE $v $f $(wc -c < $f) br=$([ -f $f.br ] && wc -c < $f.br)"; done
  (cd ../..; PORT=4100 BFF_PUBLIC_URL=http://x.test BFF_INTERNAL_URL=http://localhost:1 node server/index.mjs > /tmp/s 2>&1 & echo $! > /tmp/pid; sleep 4); curl -s localhost:4100/login | grep -oE 'assets/[A-Za-z0-9_.-]+\.js' | sort -u | while read f; do echo "$(wc -c < ${f#assets/}) $([ -f ${f#assets/}.br ] && wc -c < ${f#assets/}.br || wc -c < ${f#assets/}) $f"; done | awk -v v=$v '{a+=$1;b+=$2;n++} END{print "FIRST",v,n,a,"br="b}'; kill $(cat /tmp/pid); cd - >/dev/null; done ;;
webmut) (cd apps/web && for m in "safeRandomUUID() });|crypto.randomUUID() });" "new EventSource(address,|new EventSource(accountUrl(SYNC_EVENTS_PATH, userId, { [SYNC_CONNECTION_PARAM]: safeRandomUUID() })," ", { [SYNC_CONNECTION_PARAM]: safeRandomUUID() }|" "safeRandomUUID() });|'0b9f0f0e-7c1f-4c5e-9d43-0d5c7f1f2a10' });" "x|x"; do python3 - "$m" <<'P'
import sys
a,b=sys.argv[1].split('|'); p='src/app/task-events.ts'; s=open(p).read(); assert a in s; open(p,'w').write(s.replace(a,b,1))
P
  echo "## $m"; vitest run src/app/task-events.test.ts 2>&1 | grep -E 'FAIL|Tests' | sort -u; git checkout -q src; done) ;;
sse) export MODE=$2 LIMIT=$3 VARIANT=$4 TABS=$5
  case $4 in main|newbff) git apply -R $D ;; esac
  (cd apps/web && NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b)
  case $4 in newbff) git apply $D ;; newweb) git apply -R $D ;; esac
  timeout 900 bun test ./tmp382/sse.test.ts 2>&1 | grep -E 'SSE|rror|fail' | head -40 ;;
esac
exit 0
