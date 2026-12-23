set -u
cd apps/bff
S=src/platform/db/sync.ts; T=src/platform/db/user-write-turns.ts; P=src/platform/db/postgres.ts
run() { # 이름 파일 sed식 : 기존 테스트가 잡는지
  cp "$2" /tmp/keep; sed -i "$3" "$2"
  if cmp -s "$2" /tmp/keep; then echo "RESULT mut $1 NOT-APPLIED"; return; fi
  if timeout 60 bun test ./src/platform/db/user-write-turns.test.ts >/tmp/o 2>&1; then echo "RESULT mut $1 SURVIVED"; else echo "RESULT mut $1 caught: $(grep -c '(fail)' /tmp/o)"; fi
  [ -n "${4:-}" ] && TAG="mut-$1" PART=order timeout 60 bun test ./src/tmp303.test.ts 2>&1 | grep RESULT
  cp /tmp/keep "$2"
}
timeout 60 bun test ./src/platform/db/user-write-turns.test.ts 2>&1 | tail -4
run identity-check "$T" 's/if (turn.activeCount === 0)/if (turns.get(userId) === turn \&\& turn.activeCount === 0)/'
run always-delete "$T" 's/if (turn.activeCount === 0) //'
run never-delete "$T" 's/if (turn.activeCount === 0) turns.delete(userId);//'
run delete-before-release "$T" 's/if (turn.activeCount === 0)/if (turn.queuedCount === 0)/'
run no-db-lock "$S" '/pg_advisory_xact_lock/d' order
run lock-after-write "$S" 's/^      await sql`select pg_advisory_xact_lock(hashtext(${userId}))`.execute(trx);$/      const r = await fn(trx, () => nextSyncSeq(trx, userId)); await sql`select pg_advisory_xact_lock(hashtext(${userId}))`.execute(trx); return r;/' order
run wait-is-connect-timeout "$P" 's/maxWaitMs: options.timeouts.statementTimeoutMs/maxWaitMs: options.timeouts.connectTimeoutMs/'
run wait-is-response-timeout "$P" 's/maxWaitMs: options.timeouts.statementTimeoutMs/maxWaitMs: options.timeouts.queryResponseTimeoutMs/'
run wait-is-idle-tx "$P" 's/maxWaitMs: options.timeouts.statementTimeoutMs/maxWaitMs: options.timeouts.idleInTransactionTimeoutMs/'
run one-queue-for-all "$T" 's/turns.get(userId)/turns.get("all")/;s/turns.set(userId, turn)/turns.set("all", turn)/;s/turns.delete(userId)/turns.delete("all")/'
run concurrency-2 "$T" 's/concurrency: 1/concurrency: 2/'
