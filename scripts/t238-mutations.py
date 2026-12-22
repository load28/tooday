import re
import subprocess
import sys

A = 'apps/bff/src/modules/auth/'
SQL, MEM, CACHE, ROUTER = A + 'adapters/sql.ts', A + 'adapters/memory.ts', A + 'session-cutoff-cache.ts', A + 'router.ts'
CONTRACT = 'src/modules/auth/adapters/adapters.test.ts'
SQLT = 'src/modules/auth/adapters/sql.test.ts'
CACHET = 'src/modules/auth/session-cutoff-cache.test.ts'
APP = 'src/change-password.test.ts'
MULTI = 'src/multi-instance.test.ts'

UPDATE = """    const updated = await this.db
      .updateTable('users')
      .set({ password_hash: passwordHash, sessions_valid_after: new Date(validAfterSeconds * 1000) })
      .where('id', '=', userId)
      .returning('id')
      .executeTakeFirst();
"""
SET = "{ password_hash: passwordHash, sessions_valid_after: new Date(validAfterSeconds * 1000) }"


def two(first, second):
    one = "    await this.db.updateTable('users').set({ %s }).where('id', '=', userId).execute();\n" % first
    return one + UPDATE.replace(SET, '{ %s }' % second)


PW, CUT = 'password_hash: passwordHash', 'sessions_valid_after: new Date(validAfterSeconds * 1000)'
SQL_HASH = "    const passwordHash = await this.hasher.hash(newPassword);\n    const validAfterSeconds = currentSessionCutoffSeconds();\n    const updated"
SQL_HASH_REV = "    const validAfterSeconds = currentSessionCutoffSeconds();\n    const passwordHash = await this.hasher.hash(newPassword);\n    const updated"
MEM_HASH = SQL_HASH.replace('const updated', 'const record')
MEM_HASH_REV = SQL_HASH_REV.replace('const updated', 'const record')
NOW_SEC = 'const validAfterSeconds = currentSessionCutoffSeconds();'
REPLACE = '        await users.replacePassword({ userId: ctx.userId, newPassword: input.newPassword });\n'
REVOKE = '        await refreshTokens.revokeAllForUser(ctx.userId);\n        ctx.sseConnections'
ISSUE = '        const tokens = await issueTokens(ctx.userId);\n        ctx.setAuthCookies(tokens);\n        ctx.securityEvent(\'auth_password_changed\''
DECO = "    const cutoff = await this.inner.replacePassword(input);\n    await this.writeThrough(input.userId, cutoff);\n    return cutoff;"

M = [
    ('SQL 두 문장, 비밀번호 먼저 (저장소)', SQL, UPDATE, two(PW, CUT), [SQLT]),
    ('SQL 두 문장, 비밀번호 먼저 (앱)', SQL, UPDATE, two(PW, CUT), [APP]),
    ('SQL 두 문장, 무효화 시각 먼저 (저장소)', SQL, UPDATE, two(CUT, PW), [SQLT]),
    ('SQL 무효화 시각 빠뜨림', SQL, SET, '{ %s }' % PW, [CONTRACT]),
    ('SQL 비밀번호 빠뜨림', SQL, SET, '{ %s }' % CUT, [CONTRACT]),
    ('SQL 시각을 해시 전에', SQL, SQL_HASH, SQL_HASH_REV, [CONTRACT]),
    ('SQL DB 시계 now()', SQL, 'sessions_valid_after: new Date(validAfterSeconds * 1000) })\n      .where(\'id\', \'=\', userId)\n      .returning', 'sessions_valid_after: sql<Date>`now()` })\n      .where(\'id\', \'=\', userId)\n      .returning', [CONTRACT]),
    ('SQL where 빠뜨림', SQL, UPDATE, UPDATE.replace("      .where('id', '=', userId)\n", ''), [CONTRACT]),
    ('SQL 없는 사용자도 exists true', SQL, 'return updated ? { exists: true, validAfterSeconds } : { exists: false, validAfterSeconds: null };', 'return { exists: true, validAfterSeconds };', [CONTRACT]),
    ('SQL 있는 사용자도 exists false', SQL, 'return updated ? { exists: true, validAfterSeconds } : { exists: false, validAfterSeconds: null };', 'return { exists: false, validAfterSeconds: null };', [CONTRACT]),
    ('SQL 1초 더함', SQL, NOW_SEC, 'const validAfterSeconds = currentSessionCutoffSeconds() + 1;', [CONTRACT]),
    ('SQL 1초 더함 (앱)', SQL, NOW_SEC, 'const validAfterSeconds = currentSessionCutoffSeconds() + 1;', [APP]),
    ('SQL 1초 뺌', SQL, NOW_SEC, 'const validAfterSeconds = currentSessionCutoffSeconds() - 1;', [CONTRACT]),
    ('SQL 올림', SQL, NOW_SEC, 'const validAfterSeconds = Math.ceil(Date.now() / 1000);', [CONTRACT]),
    ('SQL 오류 삼킴', SQL, '      .returning(\'id\')\n      .executeTakeFirst();\n    return updated ?', '      .returning(\'id\')\n      .executeTakeFirst()\n      .catch(() => undefined);\n    return updated ?', [SQLT]),
    ('메모리 무효화 시각 빠뜨림', MEM, '    record.passwordHash = passwordHash;\n    record.sessionsValidAfter = validAfterSeconds;\n', '    record.passwordHash = passwordHash;\n', [CONTRACT]),
    ('메모리 비밀번호 빠뜨림', MEM, '    record.passwordHash = passwordHash;\n', '', [CONTRACT]),
    ('메모리 시각을 해시 전에', MEM, MEM_HASH, MEM_HASH_REV, [CONTRACT]),
    ('메모리 레코드를 해시 전에 찾음', MEM, MEM_HASH + ' = this.byId.get(userId);\n', '    const record = this.byId.get(userId);\n' + MEM_HASH.replace('    const record', ''), [CONTRACT]),
    ('메모리 무효화 시각을 해시 전에 씀', MEM, MEM_HASH, '    const early = this.byId.get(userId);\n    if (early) early.sessionsValidAfter = currentSessionCutoffSeconds();\n' + MEM_HASH, [CONTRACT]),
    ('캐시 쓰지 않음', CACHE, DECO, '    return this.inner.replacePassword(input);', [CACHET]),
    ('캐시 시각을 새로 계산', CACHE, DECO, DECO.replace('cutoff);\n    return', '{ exists: true, validAfterSeconds: Math.floor(Date.now() / 1000) });\n    return'), [CACHET]),
    ('캐시를 저장소보다 먼저', CACHE, DECO, '    await this.writeThrough(input.userId, { exists: true, validAfterSeconds: Math.floor(Date.now() / 1000) });\n    return this.inner.replacePassword(input);', [CACHET]),
    ('캐시 실패를 요청 실패로', CACHE, DECO, DECO.replace('this.writeThrough(', 'this.cache.set('), [CACHET]),
    ('라우터 세션 폐기 뺌', ROUTER, REVOKE, '        ctx.sseConnections', [APP]),
    ('라우터 SSE 닫기 뺌', ROUTER, '        await refreshTokens.revokeAllForUser(ctx.userId);\n        ctx.sseConnections.closeAllForUser(ctx.userId);\n', '        await refreshTokens.revokeAllForUser(ctx.userId);\n', [MULTI]),
    ('라우터 폐기를 교체보다 먼저', ROUTER, REPLACE + '        await refreshTokens.revokeAllForUser(ctx.userId);\n', '        await refreshTokens.revokeAllForUser(ctx.userId);\n' + REPLACE, [APP]),
    ('라우터 발급을 폐기보다 먼저', ROUTER, REVOKE, '        const early = await issueTokens(ctx.userId);\n' + REVOKE, None),
    ('라우터 교체 오류 삼킴', ROUTER, 'newPassword: input.newPassword });\n        await refresh', 'newPassword: input.newPassword }).catch(() => undefined);\n        await refresh', [APP]),
    ('라우터 폐기 오류 삼킴', ROUTER, REVOKE, REVOKE.replace('(ctx.userId);', '(ctx.userId).catch(() => undefined);', 1), [APP]),
    ('라우터 이벤트를 폐기보다 먼저', ROUTER, REVOKE, "        ctx.securityEvent('auth_password_changed', { userId: ctx.userId });\n" + REVOKE, [APP]),
]


def read(path):
    with open(path) as handle:
        return handle.read()


def write(path, text):
    with open(path, 'w') as handle:
        handle.write(text)


def test(files):
    result = subprocess.run(['bun', 'test', *files], cwd='apps/bff', capture_output=True, text=True, timeout=300)
    out = result.stdout + result.stderr
    failed = re.findall(r'^\(fail\) (.*)$', out, re.M)
    compiled = 'SyntaxError' not in out and 'error: Cannot find' not in out
    return result.returncode, failed, compiled, out


def issue_early(text):
    text = text.replace(REVOKE, '        const tokens = await issueTokens(ctx.userId);\n' + REVOKE)
    return text.replace("        const tokens = await issueTokens(ctx.userId);\n        ctx.setAuthCookies(tokens);\n        ctx.securityEvent('auth_password_changed'", "        ctx.setAuthCookies(tokens);\n        ctx.securityEvent('auth_password_changed'")


survived = []
if '--check' not in sys.argv:
    code, failed, compiled, out = test([CONTRACT, SQLT, CACHET, APP, MULTI])
    print('기준(변이 없음): exit', code, failed)
    if code != 0:
        print(out[-6000:])
        sys.exit(1)
for name, path, old, new, files in M:
    original = read(path)
    if files is None:
        mutated, files = issue_early(original), [APP]
    else:
        assert original.count(old) == 1, (name, original.count(old))
        mutated = original.replace(old, new)
    assert mutated != original, name
    if '--check' in sys.argv:
        continue
    write(path, mutated)
    try:
        code, failed, compiled, out = test(files)
    finally:
        write(path, original)
    killed = code != 0 and failed and compiled
    if not killed:
        survived.append(name)
    print(f"{'KILLED' if killed else 'SURVIVED'} {name} exit={code} compiled={compiled} fails={failed[:6]}", flush=True)
print('mutations', len(M), 'survived', survived)
if '--check' in sys.argv:
    sys.exit(0)

subprocess.run(['git', 'diff', '--exit-code', '--', 'apps'], check=True)
MAIN = '41e5e0252'
sources = [SQL, MEM, CACHE, ROUTER, A + 'ports.ts', A + 'session-cutoff.ts']
subprocess.run(['git', 'fetch', '--depth=1', 'origin', 'main'], check=True)
subprocess.run(['git', 'checkout', 'FETCH_HEAD', '--', *sources], check=True)
code, failed, compiled, out = test([APP])
print('main 코드 + 새 앱 테스트: exit', code)
print('\n'.join(line for line in out.splitlines() if re.match(r'^\((pass|fail)\)', line)))
print(out[-5000:])
subprocess.run(['git', 'checkout', 'HEAD', '--', *sources], check=True)
sys.exit(1 if survived else 0)
