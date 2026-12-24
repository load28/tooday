S='apps/bff/src/platform/db/sync.ts'; T='apps/bff/src/modules/task/adapters/sql/tombstones.ts'; A='apps/bff/src/modules/auth/adapters/sql.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/account-deletion-order.test.ts src/modules/task src/modules/auth/adapters src/platform/db/user-write-turns.test.ts 2>&1'
W="where id = ${userId} for key share"
U="limit 1)\n    for key share\n"
R="if (!(await lockSession(tx, sessionId))) return null;\n"
V="if (!(await lockSession(tx, sessionId))) return;\n"
def nk(t): return "for no key update of u skip locked\n        for update of "+t+" skip"
MUTANTS=[
('쓰기: 사용자 행을 안 잠금',S,W,"where id = ${userId}"),
('쓰기: for share',S,W,"where id = ${userId} for share"),
('쓰기: for no key update',S,W,"where id = ${userId} for no key update"),
('쓰기: for update',S,W,"where id = ${userId} for update"),
('쓰기: advisory를 뺌',S,"select pg_advisory_xact_lock(hashtext(${userId})) from","select id from"),
('쓰기: 사라진 사용자를 안 막음',S,"if (rows.length === 0)","if (rows.length < 0)"),
('쓰기: 번호를 먼저 올리고 사용자 행을 잠금',S,"      const { rows } = await sql`\n        select pg_adv","      await nextSyncSeq(trx, userId);\n      const { rows } = await sql`\n        select pg_adv"),
('정리: 업무가 사용자 행을 안 잠금',T,nk('t'),"for update of t skip"),
('정리: 프로젝트가 사용자 행을 안 잠금',T,nk('p'),"for update of p skip"),
('정리: 업무가 사용자 행을 기다림',T,nk('t'),"for no key update of u\n        for update of t skip"),
('정리: 프로젝트가 사용자 행을 기다림',T,nk('p'),"for no key update of u\n        for update of p skip"),
('정리: 업무의 사용자 행을 for update',T,nk('t'),"for update of u skip locked\n        for update of t skip"),
('정리: 프로젝트의 사용자 행을 for update',T,nk('p'),"for update of u skip locked\n        for update of p skip"),
('정리: 업무의 사용자 행을 for key share',T,nk('t'),"for key share of u skip locked\n        for update of t skip"),
('정리: 프로젝트의 사용자 행을 for key share',T,nk('p'),"for key share of u skip locked\n        for update of p skip"),
('세션: 사용자 행을 안 잠금',A,U,"limit 1)\n"),
('세션: for share',A,U,"limit 1)\n    for share\n"),
('세션: for no key update',A,U,"limit 1)\n    for no key update\n"),
('세션: for update',A,U,"limit 1)\n    for update\n"),
('세션: advisory를 뺌',A,"select pg_advisory_xact_lock(${SESSION_LOCK_NAMESPACE}, hashtext(${sessionId})) from users","select ${SESSION_LOCK_NAMESPACE}::int from users"),
('세션: 갱신만 안 잠금',A,R,""),
('세션: 폐기만 안 잠금',A,V,""),
('세션: 잠그지 못해도 이어 감',A,"return rows.length > 0;","return rows.length >= 0;"),
]
