#!/usr/bin/env bash
set -uo pipefail
root=$PWD
idx() { (cd apps/bff && bun test src/index.test.ts "$@" 2>&1) | grep -E '^\((pass|fail|skip)\)|^ *[0-9]+ (pass|fail|skip)|^[-+] +"' ; }
echo "=== A. .env 없음"; idx
echo 'REDIS_URL=redis://localhost:6379' > apps/bff/.env
echo "=== B. apps/bff/.env에 REDIS_URL, main의 index.test.ts"
git show origin/main:apps/bff/src/index.test.ts > apps/bff/src/index.test.ts; idx; git checkout -q apps/bff/src/index.test.ts
echo "=== C. 같은 .env, PR의 index.test.ts"; idx
echo "=== D. 같은 .env, 자식 env에 REDIS_URL 빈 값"; python3 tmp95r/patch.py redis; idx
rm apps/bff/.env
echo "=== E. .env 없음, 빈 값 넣은 테스트로 반복 30번(그중 뒤 15번은 CPU 경쟁)"
ok=0; for i in $(seq 15); do (cd apps/bff && bun test src/index.test.ts -t T282 >/dev/null 2>&1) && ok=$((ok+1)); done; echo "RESULT 한가함 $ok/15"
pids=(); for i in $(seq 16); do (while :; do :; done) & pids+=($!); done
ok=0; for i in $(seq 15); do (cd apps/bff && bun test src/index.test.ts -t T282 >/dev/null 2>&1) && ok=$((ok+1)); done; echo "RESULT CPU 경쟁 $ok/15"
kill "${pids[@]}"; wait 2>/dev/null
git checkout -q apps/bff
echo "=== F. PR 그대로, 직접 만든 변이"; PYTHONPATH=tmp95r python3 tmp95r/mutations.py
echo "=== G. PR 그대로, 이름 맞바꾸기"; ONLY=swap PYTHONPATH=tmp95r python3 tmp95r/mutations.py
echo "=== H. 이름을 보는 테스트를 더한 뒤, 이름 맞바꾸기"; python3 tmp95r/patch.py names
(cd apps/bff && bun test src/modules/auth/refresh-token-sweeper.test.ts src/modules/task/tombstone-sweeper.test.ts src/platform/db/audit-retention.test.ts 2>&1 | tail -6; bun run typecheck; echo "typecheck $?")
ONLY=swap PYTHONPATH=tmp95r python3 tmp95r/mutations.py
git checkout -q apps/bff
echo "=== I. main에서도 이름을 맞바꾼 변이가 살아남는가는 G로 갈음, 의존 규칙이 runWithoutLock 가져오기를 막는가"
sed -i "s#^import { startAuditRetention }#import { runWithoutLock } from '\#bff/platform/testing';\nimport { startAuditRetention }#" apps/bff/src/index.ts; sed -i 's/, runJob })\.stop;$/, runJob: runWithoutLock }).stop;/' apps/bff/src/index.ts; git diff --stat; bun run lint:deps >/tmp/d.log 2>&1; echo "lint:deps $?"; tail -3 /tmp/d.log
git checkout -q apps/bff
