S='apps/bff/src/platform/db/sync.ts'; T='apps/bff/src/modules/task/adapters/sql/tombstones.ts'; A='apps/bff/src/modules/auth/adapters/sql.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/account-deletion-order.test.ts src/modules/task src/modules/auth/adapters src/platform/db/user-write-turns.test.ts src/platform/db/sync.test.ts 2>&1'
L="for no key update of u skip locked\n        for update of "
MUTANTS=[
('쓰기가 사용자 행을 안 잠금',S," for key share",""),
('쓰기가 for share',S,"for key share","for share"),
('쓰기가 for no key update',S,"for key share","for no key update"),
('쓰기가 for update',S,"for key share","for update"),
('advisory를 뺌',S,"select pg_advisory_xact_lock(hashtext(${userId})) from","select id from"),
('사라진 사용자를 안 막음',S,"if (rows.length === 0)","if (rows.length < 0)"),
('정리: 업무가 사용자 행을 안 잠금',T,L+"t skip","for update of t skip"),
('정리: 프로젝트가 사용자 행을 안 잠금',T,L+"p skip","for update of p skip"),
('정리: 업무가 사용자 행을 기다림',T,"of u skip locked\n        for update of t","of u\n        for update of t"),
('정리: 프로젝트가 사용자 행을 기다림',T,"of u skip locked\n        for update of p","of u\n        for update of p"),
('정리: 업무의 사용자 행을 for update',T,"for no key update of u skip locked\n        for update of t","for update of u skip locked\n        for update of t"),
('정리: 프로젝트의 사용자 행을 for update',T,"for no key update of u skip locked\n        for update of p","for update of u skip locked\n        for update of p"),
('정리: 업무의 사용자 행을 for key share',T,"for no key update of u skip locked\n        for update of t","for key share of u skip locked\n        for update of t"),
('정리: 프로젝트의 사용자 행을 for key share',T,"for no key update of u skip locked\n        for update of p","for key share of u skip locked\n        for update of p"),
('갱신이 사용자 행을 안 잠금',A,"      .forKeyShare('users')\n",""),
('갱신이 forUpdate',A,".forKeyShare('users')",".forUpdate('users')"),
('갱신이 토큰을 잠금',A,".forKeyShare('users')",".forKeyShare('refresh_tokens')"),
]
