import os
import re
import subprocess
import sys

B = 'apps/bff/src/'
A = B + 'modules/auth/'
SQL, MEM, CACHE, ROUTER = A + 'adapters/sql.ts', A + 'adapters/memory.ts', A + 'session-cutoff-cache.ts', A + 'router.ts'
AUDIT, MIG, CTX, OP = B + 'platform/db/audit.ts', B + 'platform/db/migrations.ts', B + 'trpc/context.ts', B + 'revoke-user-sessions.ts'
CONTRACT, SQLT = 'src/modules/auth/adapters/adapters.test.ts', 'src/modules/auth/adapters/sql.test.ts'
CACHET, AUDITT = 'src/modules/auth/session-cutoff-cache.test.ts', 'src/platform/db/audit.test.ts'
MIGT, APP, OPT, ABUSE = 'src/platform/db/migrations.test.ts', 'src/app.test.ts', 'src/revoke-user-sessions.test.ts', 'src/auth-abuse.test.ts'

WRAP = {
    'create': "withAuditEvent(this.db, { event: 'auth_signup', userId: user.id, requestId }, (tx) =>",
    'replacePassword': "withAuditEvent(this.db, { event: 'auth_password_changed', userId, requestId }, (tx) =>",
    'deleteAccount': "withAuditEvent(this.db, { event: 'auth_account_deleted', userId, requestId }, (tx) =>",
    'setSessionsValidAfter': "withAuditEvent(this.db, { event, userId, requestId }, (tx) =>",
}
BARE = '((change: any) => change(this.db))((tx: any) =>'
INSERT = "      await tx.insertInto('audit_events').values({ id: newId(), event, user_id: userId, request_id: requestId }).execute();\n"
CHANGE = '    const changed = await change(tx);\n'
IF = '    if (changed !== undefined) {\n' + INSERT + '    }\n'
PUSH = {
    'create': "    this.auditEvents.push({ event: 'auth_signup', userId: record.id, requestId });\n",
    'replacePassword': "    this.auditEvents.push({ event: 'auth_password_changed', userId: record.id, requestId });\n",
    'deleteAccount': "    this.auditEvents.push({ event: 'auth_account_deleted', userId: record.id, requestId });\n",
    'setSessionsValidAfter': "    this.auditEvents.push({ event, userId, requestId });\n",
}
USERCOL = ".addColumn('user_id', 'uuid', (col) => col.notNull())\n      .addColumn('request_id', 'text')"
CTXID = '      requestId: requestId ?? null,\n'
RECORD = '    const record = this.findVerified(verified);\n'

M = []
for name, old in WRAP.items():
    M.append((f'1-4 SQL {name} 기록 빼기', [(SQL, old, BARE)], [CONTRACT]))
for name in ('replacePassword', 'setSessionsValidAfter'):
    M.append((f'17 SQL {name} 기록 빼기 (앱, 폐기 실패 500)', [(SQL, WRAP[name], BARE)], [APP]))
for name, old in WRAP.items():
    M.append((f'5-8 SQL {name}의 기록만 트랜잭션 밖', [
        (SQL, old, old.replace('withAuditEvent(', 'recordOutside(')),
        (SQL, "import { withAuditEvent } from '#bff/platform/db/audit';", "import { recordOutside, withAuditEvent } from '#bff/platform/db/audit';"),
        (AUDIT, 'export async function withAuditEvent<T>(', '''export async function recordOutside(db: any, { event, userId, requestId }: any, change: any): Promise<any> {
  return db.transaction().execute(async (tx: any) => {
    const changed = await change(tx);
    if (changed !== undefined) {
      await db.insertInto('audit_events').values({ id: newId(), event, user_id: userId, request_id: requestId }).execute();
    }
    return changed;
  });
}

export async function withAuditEvent<T>('''),
    ], [SQLT]))
M += [
    ('5b 변경만 트랜잭션 밖', [(AUDIT, 'await change(tx)', 'await change(db as never)')], [SQLT]),
    ('9 감사 INSERT 오류 삼키기', [(AUDIT, 'request_id: requestId }).execute();', 'request_id: requestId }).execute().catch(() => undefined);')], [SQLT]),
    ('10 0행이어도 기록 (SQL)', [(AUDIT, 'if (changed !== undefined)', 'if (changed !== null)')], [CONTRACT]),
    ('10 0행이어도 기록 (메모리 교체)', [(MEM, RECORD + '    if (!record) return null;\n', RECORD + "    if (!record) {\n      this.auditEvents.push({ event: 'auth_password_changed', userId: verified.userId, requestId });\n      return null;\n    }\n")], [CONTRACT]),
    ('10 0행이어도 기록 (메모리 삭제)', [(MEM, RECORD + '    if (!record) return false;\n', RECORD + "    if (!record) {\n      this.auditEvents.push({ event: 'auth_account_deleted', userId: verified.userId, requestId });\n      return false;\n    }\n")], [CONTRACT]),
    ('10 0행이어도 기록 (메모리 무효화)', [(MEM, '    if (!record) return;\n', '    if (!record) return void this.auditEvents.push({ event, userId, requestId });\n')], [CONTRACT]),
    ('11 바꾸기 전에 기록', [(AUDIT, CHANGE + IF, INSERT + CHANGE)], [AUDITT]),
    ('12 기본값 now()', [(MIG, 'sql`clock_timestamp()`', 'sql`now()`')], [AUDITT]),
    ('13 create의 해시를 트랜잭션 안으로', [
        (SQL, '    const passwordHash = await this.hasher.hash(password);\n', ''),
        (SQL, WRAP['create'], WRAP['create'].replace('(tx) =>', 'async (tx) =>')),
        (SQL, 'password_hash: passwordHash, sessions_valid_after: null', 'password_hash: await this.hasher.hash(password), sessions_valid_after: null'),
    ], [SQLT]),
    ('13 replacePassword의 해시를 트랜잭션 안으로', [
        (SQL, '    const passwordHash = await this.hasher.hash(newPassword);\n', ''),
        (SQL, WRAP['replacePassword'], WRAP['replacePassword'].replace('(tx) =>', 'async (tx) =>')),
        (SQL, 'password_hash: passwordHash, sessions_valid_after: new', 'password_hash: await this.hasher.hash(newPassword), sessions_valid_after: new'),
    ], [SQLT]),
    ('14 user_id에 cascade FK (계약)', [(MIG, USERCOL, USERCOL.replace('col.notNull()', "col.notNull().references('users.id').onDelete('cascade')"))], [CONTRACT]),
    ('14 user_id에 cascade FK (스키마)', [(MIG, USERCOL, USERCOL.replace('col.notNull()', "col.notNull().references('users.id').onDelete('cascade')"))], [MIGT]),
    ('15 로그아웃 이름을 삭제 시작으로', [(ROUTER, "endAllSessions(ctx, 'auth_logout_all')", "endAllSessions(ctx, 'auth_account_delete_started')")], [APP]),
    ('15 삭제 시작 이름을 로그아웃으로', [(ROUTER, "endAllSessions(ctx, 'auth_account_delete_started')", "endAllSessions(ctx, 'auth_logout_all')")], [APP]),
    ('15 운영자 이름을 로그아웃으로', [(OP, "event: 'auth_sessions_revoked_by_operator'", "event: 'auth_logout_all'")], [OPT]),
    ('16 문맥의 요청 id를 언제나 null', [(CTX, CTXID, '      requestId: null,\n')], [APP]),
    ('16 문맥의 요청 id를 새 UUID', [(CTX, CTXID, '      requestId: crypto.randomUUID(),\n')], [APP]),
    ('16 가입만 null', [(ROUTER, '{ ...input, requestId: ctx.requestId }', '{ ...input, requestId: null }')], [APP]),
    ('16 비밀번호 변경만 null', [(ROUTER, 'newPassword: input.newPassword, requestId: ctx.requestId', 'newPassword: input.newPassword, requestId: null')], [APP]),
    ('16 세션 무효화만 null', [(ROUTER, 'event, requestId: ctx.requestId', 'event, requestId: null')], [APP]),
    ('16 삭제만 null', [(ROUTER, 'deleteAccount({ verified, requestId: ctx.requestId })', 'deleteAccount({ verified, requestId: null })')], [APP]),
    ('16 운영자가 요청 id를 지어냄', [(OP, 'requestId: null', "requestId: 'operator'")], [OPT]),
    ('16b 로그의 요청 id도 null', [(CTX, 'ip: clientIp, requestId }', 'ip: clientIp, requestId: (requestId ?? null) as never }')], [APP]),
]
for name, old in PUSH.items():
    M.append((f'18 메모리 {name} 기록 빼기', [(MEM, old, '')], [CONTRACT]))
M += [
    ('19 캐시가 event를 고정', [(CACHE, 'this.inner.setSessionsValidAfter(input)', "this.inner.setSessionsValidAfter({ ...input, event: 'auth_logout_all' })")], [CACHET]),
    ('19 캐시가 무효화의 요청 id를 버림', [(CACHE, 'this.inner.setSessionsValidAfter(input)', 'this.inner.setSessionsValidAfter({ ...input, requestId: null })')], [CACHET]),
    ('19 캐시가 삭제의 요청 id를 버림', [(CACHE, 'this.inner.deleteAccount(input)', 'this.inner.deleteAccount({ ...input, requestId: null })')], [CACHET]),
    ('20 표에 IP 칸', [(MIG, USERCOL, USERCOL + "\n      .addColumn('ip', 'text')")], [MIGT]),
    ('21 가입 로그 지우기', [(ROUTER, "      ctx.securityEvent('auth_signup', { userId: user.id, emailHash: hashEmail(input.email) });\n", '')], [ABUSE]),
    ('21 비밀번호 변경 로그 지우기', [(ROUTER, "        ctx.securityEvent('auth_password_changed', { userId: ctx.userId });\n", '')], [APP]),
    ('21 로그아웃 로그 지우기', [(ROUTER, "      ctx.securityEvent('auth_logout_all', { userId: ctx.userId });\n", '')], [APP]),
    ('21 삭제 로그 지우기', [(ROUTER, "      ctx.securityEvent('auth_account_deleted', { userId: ctx.userId });\n", '')], [APP]),
    ('21 운영자 로그 지우기', [(OP, "    logSecurityEvent(logger, 'auth_sessions_revoked_by_operator', { userId });\n", '')], [OPT]),
    ('22 유일 제약 오류를 트랜잭션 안에서 삼키기', [(SQL, "          .returning('id')\n          .executeTakeFirst(),\n      );\n    } catch", "          .returning('id')\n          .executeTakeFirst()\n          .catch(() => undefined),\n      );\n    } catch")], [CONTRACT]),
    ('22 유일 제약 오류를 바꾸지 않기', [(SQL, '      if (isUniqueViolation(error)) throw new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN);\n', '')], [CONTRACT]),
    ('23 TRUNCATE 목록에서 빼기', [(B + 'platform/db/testing.ts', 'users, audit_events cascade', 'users cascade')], [CONTRACT]),
]


M = [m for m in M if m[0].startswith('13 ')]


def read(path):
    with open(path) as handle:
        return handle.read()


def write(path, text):
    with open(path, 'w') as handle:
        handle.write(text)


def test(files, database):
    env = {**os.environ}
    if 'PG_TEST_URL' in env:
        env['PG_TEST_URL'] = env['PG_TEST_URL'].rsplit('/', 1)[0] + '/' + database
    result = subprocess.run(['bun', 'test', *files], cwd='apps/bff', capture_output=True, text=True, timeout=300, env=env)
    out = result.stdout + result.stderr
    failed = re.findall(r'^\(fail\) (.*?)(?: \[[\d.]+ms\])?$', out, re.M)
    compiled = 'SyntaxError' not in out and 'Cannot find' not in out and 'ReferenceError' not in out
    return result.returncode, failed, compiled, out


def mutate(name, edits):
    texts = {}
    for path, old, new in edits:
        text = texts.get(path) or read(path)
        assert text.count(old) == 1, (name, path, text.count(old), old)
        texts[path] = text.replace(old, new)
    return texts


if '--check' in sys.argv:
    for name, edits, _ in M:
        mutate(name, edits)
    print('mutations', len(M))
    sys.exit(0)

shard, shards = int(sys.argv[1]), int(sys.argv[2])
mine = [m for i, m in enumerate(M) if i % shards == shard]
files = sorted({f for _, _, fs in mine for f in fs})
code, failed, compiled, out = test(files, 'tooday_test_base')
print('기준(변이 없음): exit', code, failed, flush=True)
if code != 0:
    print(out[-8000:])
    sys.exit(1)
survived = []
for index, (name, edits, files) in enumerate(mine):
    texts = mutate(name, edits)
    originals = {path: read(path) for path in texts}
    for path, text in texts.items():
        write(path, text)
    try:
        code, failed, compiled, out = test(files, f'tooday_test_m{index}')
    finally:
        for path, text in originals.items():
            write(path, text)
    killed = code != 0 and failed and compiled
    if not killed:
        survived.append(name)
        print(out[-1500:])
    print(f"{'KILLED' if killed else 'SURVIVED'} | {name} | compiled={compiled} | {len(failed)} fail | {failed[:3]}", flush=True)
print('mutations', len(mine), 'survived', survived)
