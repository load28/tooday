import re
import subprocess
import sys

ROUTER = 'apps/bff/src/modules/auth/router.ts'
VERIFY = "      const verified = await reauthenticate(ctx, input.password, 'auth.deleteAccount');\n"
END = '      await endAllSessions(ctx);\n'
DELETE = '      if (!(await users.deleteAccount(verified))) throw new DomainError(DOMAIN_ERROR_CODES.INVALID_PASSWORD);\n'
GUARD = '      if (!(await users.isPasswordCurrent(verified))) throw new DomainError(DOMAIN_ERROR_CODES.INVALID_PASSWORD);\n'
OLD = VERIFY + END + DELETE
M = [('S1a 삭제를 세션 폐기보다 먼저', VERIFY + DELETE + END), ('S1b 세션을 끝내기 전에 먼저 거절', VERIFY + GUARD + END + DELETE)]

original = open(ROUTER).read()
assert original.count(OLD) == 1
if sys.argv[1:] == ['check']:
    sys.exit(0)


def test():
    result = subprocess.run(['bun', 'test', 'src/change-password.test.ts'], cwd='apps/bff', capture_output=True, text=True, timeout=120)
    out = result.stdout + result.stderr
    return result.returncode, sorted(set(re.findall(r'^\(fail\) (.*?) \[', out, re.M))), 'SyntaxError' not in out, out


code, failed, compiled, out = test()
print('기준(변이 없음): exit', code, failed)
ok = code == 0
for name, new in M:
    open(ROUTER, 'w').write(original.replace(OLD, new))
    code, failed, compiled, out = test()
    open(ROUTER, 'w').write(original)
    killed = code != 0 and bool(failed) and compiled
    ok = ok and killed
    print('KILLED' if killed else 'SURVIVED', name, failed)
    print('\n'.join(re.findall(r'^[-+] +"(?:sessions|status)".*$', out, re.M)))
sys.exit(0 if ok else 1)
