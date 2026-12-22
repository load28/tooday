import os
import re
import subprocess
import sys

A = 'apps/bff/src/modules/auth/'
SQL, MEM, CACHE, ROUTER, ISSUE = (
    A + 'adapters/sql.ts', A + 'adapters/memory.ts', A + 'session-cutoff-cache.ts', A + 'router.ts', A + 'issue-verified-session.ts')
TESTS = ['src/change-password.test.ts', 'src/modules/auth/adapters/adapters.test.ts',
         'src/modules/auth/adapters/sql.test.ts', 'src/modules/auth/session-cutoff-cache.test.ts']

COND = "      .where('id', '=', userId)\n      .where(passwordVersion, '=', version)\n"
ID_ONLY = "      .where('id', '=', userId)\n"
VERSION_ONLY = "      .where(passwordVersion, '=', version)\n"
S_CURRENT = COND + "      .executeTakeFirst();\n    return row !== undefined;"
S_REPLACE = COND + "      .returning(passwordVersion.as('version'))"
S_DELETE = COND + "      .returning('id')\n      .executeTakeFirst();\n    return deleted"
S_HASH = '    const passwordHash = await this.hasher.hash(newPassword);\n    const validAfterSeconds = currentSessionCutoffSeconds();\n    const updated'
S_GUARD = '    if (!(await this.isPasswordCurrent({ userId, version }))) return null;\n'
S_VERIFY = '    return { userId, version: row.version };'
S_CRED = '    return { user: { id: row.id, email: row.email, name: row.name }, verified: { userId: row.id, version: row.version } };'
S_REREAD = "    const again = await this.db.selectFrom('users').select(passwordVersion.as('version')).where('id', '=', %s).executeTakeFirstOrThrow();\n"
S_EXPR = "sql<string>`encode(sha256(convert_to(password_hash, 'UTF8')), 'hex')`"

M_HASH = '    const passwordHash = await this.hasher.hash(newPassword);\n    const validAfterSeconds = currentSessionCutoffSeconds();\n    const record = this.findVerified(verified);\n'
M_DELETE = 'deleteAccount(verified: VerifiedPassword): Promise<boolean> {\n    const record = this.findVerified(verified);'
M_VERSION = "return new Bun.CryptoHasher('sha256').update(passwordHash).digest('hex');"

LOGIN = 'credentials && (await issueVerifiedSession({ users, refreshTokens, verified: credentials.verified }));'
THROW = '        if (!replaced) throw new DomainError(DOMAIN_ERROR_CODES.INVALID_PASSWORD);\n'
REVOKE = '        await refreshTokens.revokeAllForUser(ctx.userId);\n'
CLOSE = '        ctx.sseConnections.closeAllForUser(ctx.userId);\n'
CHANGED = "        ctx.securityEvent('auth_password_changed', { userId: ctx.userId });\n"
SESSION = '        const session = await issueVerifiedSession({ users, refreshTokens, verified: replaced.verified });\n'
SET = '        ctx.setAuthCookies(tokens);\n        return ctx.isNativeClient ? { ok: true, tokens }'
DEL = '      if (!(await users.deleteAccount(verified))) throw new DomainError(DOMAIN_ERROR_CODES.INVALID_PASSWORD);\n'

RECHECK = '  if (await users.isPasswordCurrent(verified)) return session;\n'
DROP = '  await refreshTokens.revoke(session.token);\n'
BODY = '  const session = await refreshTokens.issue(verified.userId);\n' + RECHECK + DROP + '  return null;\n'

D_REPLACE = """    if (replaced) {
      await this.writeThrough(replaced.verified.userId, { exists: true, validAfterSeconds: replaced.validAfterSeconds });
    }
"""
D_DELETE = '    if (deleted) await this.writeThrough('

M = [
    ('1 로그인 다시 읽기 뺌', ROUTER, [(LOGIN, 'credentials && (await refreshTokens.issue(credentials.user.id));')]),
    ('2 다시 읽기를 발급 앞으로', ISSUE, [(BODY, '  if (!(await users.isPasswordCurrent(verified))) return null;\n  return refreshTokens.issue(verified.userId);\n')]),
    ('3a 달라도 토큰을 내줌', ISSUE, [(RECHECK + DROP + '  return null;\n', '  await users.isPasswordCurrent(verified);\n  return session;\n')]),
    ('3b 폐기하고도 토큰을 내줌', ISSUE, [(DROP + '  return null;', DROP + '  return session;')]),
    ('4 달라도 세션을 폐기하지 않음', ISSUE, [(DROP, '')]),
    ('5a SQL 교체 버전 조건 뺌', SQL, [(S_REPLACE, S_REPLACE.replace(COND, ID_ONLY))]),
    ('5b 메모리 교체 버전 조건 뺌', MEM, [(M_HASH, M_HASH.replace('this.findVerified(verified)', 'this.byId.get(verified.userId)'))]),
    ('6a SQL 교체 조건을 해시 전에만', SQL, [(S_HASH, S_GUARD + S_HASH), (S_REPLACE, S_REPLACE.replace(COND, ID_ONLY))]),
    ('6b 메모리 교체 조건을 해시 전에만', MEM, [(M_HASH, '    const record = this.findVerified(verified);\n' + M_HASH.replace('    const record = this.findVerified(verified);\n', ''))]),
    ('7a SQL 교체 읽고 조건 없이 쓰기', SQL, [(S_HASH, S_HASH.replace('    const updated', S_GUARD + '    const updated')), (S_REPLACE, S_REPLACE.replace(COND, ID_ONLY))]),
    ('7b SQL 삭제 읽고 조건 없이 쓰기', SQL, [('    const deleted = await', '    if (!(await this.isPasswordCurrent({ userId, version }))) return false;\n    const deleted = await'), (S_DELETE, S_DELETE.replace(COND, ID_ONLY))]),
    ('8a SQL 삭제 버전 조건 뺌', SQL, [(S_DELETE, S_DELETE.replace(COND, ID_ONLY))]),
    ('8b 메모리 삭제 버전 조건 뺌', MEM, [(M_DELETE, M_DELETE.replace('this.findVerified(verified)', 'this.byId.get(verified.userId)'))]),
    ('9 캐시 못 지웠을 때도 삭제 표시', CACHE, [(D_DELETE, D_DELETE.replace('if (deleted) ', ''))]),
    ('10 캐시 null에도 cutoff', CACHE, [(D_REPLACE, '    await this.writeThrough(input.verified.userId, { exists: true, validAfterSeconds: replaced?.validAfterSeconds ?? Math.floor(Date.now() / 1000) });\n')]),
    ('11 캐시 지웠을 때 삭제 표시 안 씀', CACHE, [("    if (deleted) await this.writeThrough(verified.userId, { exists: false, validAfterSeconds: null });\n", '')]),
    ('11b 캐시 교체했을 때 cutoff 안 씀', CACHE, [(D_REPLACE, '')]),
    ('12a SQL 버전 상수', SQL, [(S_EXPR, "sql<string>`'same'`")]),
    ('12b SQL 버전 사용자 id', SQL, [(S_EXPR, 'sql<string>`id::text`')]),
    ('12c 메모리 버전 상수', MEM, [(M_VERSION, "return passwordHash && 'same';")]),
    ('13a SQL 옛 버전을 돌려줌', SQL, [('version: updated.version', 'version')]),
    ('13b 메모리 옛 버전을 돌려줌', MEM, [('return { verified: { userId: record.id, version: passwordVersion(passwordHash) }, validAfterSeconds };', 'return { verified, validAfterSeconds };')]),
    ('14 변경의 발급에서 다시 읽기 뺌', ROUTER, [(SESSION, '        const session = await refreshTokens.issue(ctx.userId);\n')]),
    ('15 로그인 성공 이벤트를 발급 앞에', ROUTER, [('      const session = credentials', "      if (credentials) ctx.securityEvent('auth_login_succeeded', { userId: credentials.user.id, emailHash });\n      const session = credentials")]),
    ('16a 교체 거절인데 세션 폐기', ROUTER, [(THROW, '        if (!replaced) await refreshTokens.revokeAllForUser(ctx.userId);\n' + THROW)]),
    ('16b 교체 거절인데 SSE 닫기', ROUTER, [(THROW, '        if (!replaced) ctx.sseConnections.closeAllForUser(ctx.userId);\n' + THROW)]),
    ('16c 교체 거절인데 쿠키 삭제', ROUTER, [(THROW, '        if (!replaced) ctx.clearAuthCookies();\n' + THROW)]),
    ('17 삭제 거절인데 성공 응답', ROUTER, [(DEL, '      await users.deleteAccount(verified);\n')]),
    ('18 다시 읽기 오류를 true로', ISSUE, [('await users.isPasswordCurrent(verified)', 'await users.isPasswordCurrent(verified).catch(() => true)')]),
    ('19 로그인을 cutoff로도 거절', ROUTER, [('      if (!credentials || !session) {', '      const cutoff = credentials && (await users.getSessionCutoff(credentials.user.id));\n      if (!credentials || !session || (cutoff?.validAfterSeconds ?? 0) >= Math.floor(session.sessionCreatedAt / 1000)) {')]),
    ('20a SQL 다시 읽기 where id 뺌', SQL, [(S_CURRENT, S_CURRENT.replace(COND, VERSION_ONLY))]),
    ('20b SQL 교체 where id 뺌', SQL, [(S_REPLACE, S_REPLACE.replace(COND, VERSION_ONLY))]),
    ('20c SQL 삭제 where id 뺌', SQL, [(S_DELETE, S_DELETE.replace(COND, VERSION_ONLY))]),
    ('21a SQL 다시 읽기 버전 조건 뺌', SQL, [(S_CURRENT, S_CURRENT.replace(COND, ID_ONLY))]),
    ('21b 메모리 다시 읽기 버전 조건 뺌', MEM, [('return this.findVerified(verified) !== undefined;', 'return this.byId.has(verified.userId);')]),
    ('22a 메모리 재확인 버전을 확인 뒤에 계산', MEM, [('return { userId, version: passwordVersion(passwordHash) };', "return { userId, version: passwordVersion(this.byId.get(userId)?.passwordHash ?? '') };")]),
    ('22b 메모리 로그인 버전을 확인 뒤에 계산', MEM, [('verified: { userId: record.id, version: passwordVersion(passwordHash) } };', 'verified: { userId: record.id, version: passwordVersion(record.passwordHash) } };')]),
    ('22c SQL 재확인 버전을 확인 뒤에 읽음', SQL, [(S_VERIFY, S_REREAD % 'userId' + S_VERIFY.replace('row.version', 'again.version'))]),
    ('22d SQL 로그인 버전을 확인 뒤에 읽음', SQL, [(S_CRED, S_REREAD % 'row.id' + S_CRED.replace('row.version', 'again.version'))]),
    ('23 변경의 발급 거절에 쿠키를 지우지 않음', ROUTER, [('        if (!session) {\n          ctx.clearAuthCookies();\n', '        if (!session) {\n')]),
    ('24 변경 이벤트를 발급 뒤로', ROUTER, [(CHANGED, ''), (SET, CHANGED + SET)]),
    ('25 변경에서 세션 폐기 뺌', ROUTER, [(REVOKE + CLOSE, CLOSE)]),
    ('26 캐시가 다시 읽기를 true로', CACHE, [('return this.inner.isPasswordCurrent(verified);', 'return Promise.resolve(verified !== undefined);')]),
    ('27 버전을 로그에 남김', ROUTER, [(CHANGED, CHANGED.replace('{ userId: ctx.userId }', '{ userId: ctx.userId, version: replaced.verified.version }'))]),
]


def read(path):
    with open(path) as handle:
        return handle.read()


def write(path, text):
    with open(path, 'w') as handle:
        handle.write(text)


def test(files=TESTS):
    result = subprocess.run(['bun', 'test', *files], cwd='apps/bff', capture_output=True, text=True, timeout=240)
    out = result.stdout + result.stderr
    failed = re.findall(r'^\(fail\) (.*)$', out, re.M)
    compiled = 'SyntaxError' not in out and 'error: Cannot find' not in out
    return result.returncode, failed, compiled, out


def mutated(path, pairs, name):
    text = read(path)
    for old, new in pairs:
        assert text.count(old) == 1, (name, text.count(old), old)
        text = text.replace(old, new)
    return text


mode = sys.argv[1]
if mode == 'check':
    for name, path, pairs in M:
        assert mutated(path, pairs, name) != read(path), name
    print('mutations', len(M))
elif mode == 'main':
    sources = [SQL, MEM, CACHE, ROUTER, A + 'ports.ts']
    subprocess.run(['git', 'fetch', '--depth=1', 'origin', 'main'], check=True)
    subprocess.run(['git', 'checkout', 'FETCH_HEAD', '--', *sources], check=True)
    code, failed, compiled, out = test(TESTS[:1])
    print('main 코드 + 새 앱 테스트: exit', code)
    print(out[-30000:])
else:
    shard, total = int(mode), int(sys.argv[2])
    code, failed, compiled, out = test()
    print('기준(변이 없음): exit', code, failed)
    if code != 0:
        print(out[-12000:])
        sys.exit(1)
    survived = []
    for name, path, pairs in M[shard::total]:
        original = read(path)
        write(path, mutated(path, pairs, name))
        try:
            code, failed, compiled, out = test()
        finally:
            write(path, original)
        killed = code != 0 and bool(failed) and compiled
        if not killed:
            survived.append(name)
            print(out[-1500:])
        print(f"{'KILLED' if killed else 'SURVIVED'} {name} compiled={compiled} fails={len(failed)}", flush=True)
        for line in failed[:8]:
            print('    ', line)
    print('shard', shard, 'mutations', len(M[shard::total]), 'survived', survived)
    sys.exit(1 if survived else 0)
