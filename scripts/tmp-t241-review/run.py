import os
import re
import subprocess
import sys

A = 'apps/bff/src/modules/auth/'
SQL, MEM, CACHE, ROUTER, ISSUE = (
    A + 'adapters/sql.ts', A + 'adapters/memory.ts', A + 'session-cutoff-cache.ts', A + 'router.ts', A + 'issue-verified-session.ts')
COND = "      .where('id', '=', userId)\n      .where(passwordVersion, '=', version)\n"
SUB = "      .where('id', 'in', this.db.selectFrom('users').select('id').where('id', '=', userId).where(passwordVersion, '=', version))\n"
S_REPLACE = COND + "      .returning(passwordVersion.as('version'))"
S_DELETE = COND + "      .returning('id')\n      .executeTakeFirst();\n    return deleted"
S_HASHED = "    const validAfterSeconds = currentSessionCutoffSeconds();\n    const updated"
ISSUED = '  const session = await refreshTokens.issue(verified.userId);\n'
RECHECK = '  if (await users.isPasswordCurrent(verified)) return session;\n'
DROP = '  await refreshTokens.revoke(session.token);\n'
END = '      await endAllSessions(ctx);\n      if (!(await users.deleteAccount(verified)))'
THROW_DEL = ' throw new DomainError(DOMAIN_ERROR_CODES.INVALID_PASSWORD);\n'
CHANGED = "        ctx.securityEvent('auth_password_changed', { userId: ctx.userId });\n"
REVOKE = '        await refreshTokens.revokeAllForUser(ctx.userId);\n'
CLOSE = '        ctx.sseConnections.closeAllForUser(ctx.userId);\n'
NO_SESSION = '        if (!session) {\n          ctx.clearAuthCookies();\n'
FAILED = "        ctx.securityEvent('auth_login_failed', { emailHash });\n"

M = [
    ('r1 SQL 교체 조건을 하위 조회로', SQL, [(S_REPLACE, S_REPLACE.replace(COND, SUB))]),
    ('r2 SQL 삭제 조건을 하위 조회로', SQL, [(S_DELETE, S_DELETE.replace(COND, SUB))]),
    ('r3 발급과 다시 읽기를 동시에', ISSUE, [(ISSUED + RECHECK, '  const [session, current] = await Promise.all([refreshTokens.issue(verified.userId), users.isPasswordCurrent(verified)]);\n  if (current) return session;\n')]),
    ('r4 폐기를 기다리지 않음', ISSUE, [(DROP, '  void refreshTokens.revoke(session.token);\n')]),
    ('r5 거절할 때 모든 세션 폐기', ISSUE, [(DROP, '  await refreshTokens.revokeAllForUser(verified.userId);\n')]),
    ('r6 다시 읽기 오류를 거절로 삼킴', ISSUE, [('await users.isPasswordCurrent(verified)', 'await users.isPasswordCurrent(verified).catch(() => false)')]),
    ('r7 폐기 오류를 삼킴', ISSUE, [(DROP, '  await refreshTokens.revoke(session.token).catch(() => {});\n')]),
    ('r8 삭제를 세션 폐기보다 먼저', ROUTER, [(END + THROW_DEL, '      if (!(await users.deleteAccount(verified)))' + THROW_DEL + '      await endAllSessions(ctx);\n')]),
    ('r9 삭제 거절이면 세션을 끝내지 않음', ROUTER, [(END, '      if (!(await users.isPasswordCurrent(verified)))' + THROW_DEL + END)]),
    ('r10 변경 이벤트를 세션 폐기 앞에', ROUTER, [(CHANGED, ''), (REVOKE, CHANGED + REVOKE)]),
    ('r11 변경에서 SSE 닫기 뺌', ROUTER, [(CLOSE + CHANGED, CHANGED)]),
    ('r12 변경의 발급 거절에 모든 세션 폐기', ROUTER, [(NO_SESSION, NO_SESSION + '          await refreshTokens.revokeAllForUser(ctx.userId);\n')]),
    ('r13 겹쳐 거절된 로그인에 이벤트 없음', ROUTER, [(FAILED, "        if (!credentials) ctx.securityEvent('auth_login_failed', { emailHash });\n")]),
    ('r14 SQL 교체 무효화 시각만 조건 없이 먼저 씀', SQL, [(S_HASHED, "    const validAfterSeconds = currentSessionCutoffSeconds();\n    await this.setSessionsValidAfter(userId, validAfterSeconds);\n    const updated")]),
    ('r15 버전을 오류 문구에 남김', ROUTER, [('        if (!replaced) throw new DomainError(DOMAIN_ERROR_CODES.INVALID_PASSWORD);', '        if (!replaced) throw new DomainError(DOMAIN_ERROR_CODES.INVALID_PASSWORD, verified.version);')]),
    ('r16 SQL 버전을 앞 8글자만', SQL, [("'hex')`", "'hex')`"), ('encode(sha256(convert_to(password_hash, \'UTF8\')), \'hex\')', 'left(encode(sha256(convert_to(password_hash, \'UTF8\')), \'hex\'), 8)')]),
    ('r17 SQL 로그인 없는 사용자는 바로 돌려줌', SQL, [('    // 사용자가 없어도 더미 해시로', '    if (!row) return null;\n    // 사용자가 없어도 더미 해시로')]),
    ('r18 로그인에 SSE·다른 세션까지 끝냄', ROUTER, [("      const { user } = credentials;\n", "      const { user } = credentials;\n      ctx.sseConnections.closeAllForUser(user.id);\n")]),
]


def read(path):
    with open(path) as handle:
        return handle.read()


def write(path, text):
    with open(path, 'w') as handle:
        handle.write(text)


def test():
    result = subprocess.run(['bun', 'test', 'src'], cwd='apps/bff', capture_output=True, text=True, timeout=400)
    out = result.stdout + result.stderr
    failed = sorted(set(re.sub(r' \[[\d.]+ms\]$', '', line) for line in re.findall(r'^\(fail\) (.*)$', out, re.M)))
    compiled = 'SyntaxError' not in out and 'error: Cannot find' not in out
    return result.returncode, failed, compiled, out


def mutated(path, pairs, name):
    text = read(path)
    for old, new in pairs:
        assert text.count(old) == 1, (name, text.count(old), old)
        text = text.replace(old, new)
    return text


if sys.argv[1] == 'check':
    for name, path, pairs in M:
        assert mutated(path, pairs, name) != read(path), name
    print('mutations', len(M))
    sys.exit()

shard, total = int(sys.argv[1]), int(sys.argv[2])
if shard == 0:
    code, failed, compiled, out = test()
    print('BASE exit', code, failed)
for name, path, pairs in M[shard::total]:
    original = read(path)
    write(path, mutated(path, pairs, name))
    try:
        code, failed, compiled, out = test()
    finally:
        write(path, original)
    killed = code != 0 and bool(failed) and compiled
    print(f"{'KILLED' if killed else 'SURVIVED'} {name} exit={code} compiled={compiled} fails={len(failed)}", flush=True)
    for line in failed[:6]:
        print('     ', line)
