#!/usr/bin/env bash
# 테스트 DB에서 옛 스냅샷과 ANALYZE를 쉬지 않고 돌리며 새 테스트를 되풀이한다
cd apps/bff; T=./src/modules/task/adapters/sql/tasks.test.ts
NO_COLOR=1 bun test $T 2>&1 | tail -30
for w in 1 2; do (while :; do psql $PG_TEST_URL -qAtc "begin isolation level repeatable read; select 1; select pg_sleep(0.7); commit" >/dev/null; done) & done
(while :; do psql $PG_TEST_URL -qAtc "analyze" >/dev/null 2>&1; sleep 0.05; done) &
f=0; for i in $(seq 30); do NO_COLOR=1 bun test $T > /tmp/o 2>&1 || { f=$((f+1)); grep -A15 "(fail)\|error" /tmp/o | head -30; }; done
echo "## 소음 속 30번 중 실패 $f"; kill $(jobs -p) 2>/dev/null; exit 0
