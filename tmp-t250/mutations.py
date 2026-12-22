import re, subprocess
P = 'apps/bff/src/revoke-user-sessions.ts'
SRC = open(P).read()
CALL = "    await endUserSessions({ users, refreshTokens, userId: user.id, event: 'auth_sessions_revoked_by_operator', requestId: null });\n"
LOG = "logSecurityEvent(logger, 'auth_sessions_revoked_by_operator', { userId: user.id });"
UUID = 'v.pipe(v.string(), v.uuid())'
NF = "      logger.error('revoke_user_sessions_user_not_found', { userId: targetId });\n      process.exitCode = 1;\n"
def split(cut, revoke):
    return ("    await users.setSessionsValidAfter({ userId: %s, validAfterSeconds: Math.floor(Date.now() / 1000), event: 'auth_sessions_revoked_by_operator', requestId: null });\n"
            "    await refreshTokens.revokeAllForUser(%s);\n") % (cut, revoke)
def typed(s): return s.replace('user.id', 'targetId')
LOWER = [(UUID, 'v.pipe(v.string(), v.uuid(), v.toLowerCase())'), (CALL, typed(CALL)), (LOG, typed(LOG))]
M = [
  ('0 고친 코드', []),
  ('0 고친 코드, 두 호출로 나눔', [(CALL, split('user.id', 'user.id'))]),
  ('1 전부 targetId', [(CALL, typed(CALL)), (LOG, typed(LOG))]),
  ('2 로그만 user.id', [(CALL, typed(CALL))]),
  ('3 endUserSessions만 user.id', [(LOG, typed(LOG))]),
  ('4 무효화 시각만 user.id', [(CALL, split('user.id', 'targetId'))]),
  ('5 폐기만 user.id', [(CALL, split('targetId', 'user.id'))]),
  ('6 대문자를 거부', [(UUID, 'v.pipe(v.string(), v.uuid(), v.check((id) => id === id.toLowerCase()))')]),
  ('7 못 찾아도 0', [(NF, NF.replace('      process.exitCode = 1;\n', ''))]),
  ('8 인자를 소문자로 바꿔 그대로 씀', LOWER),
  ('9 아무 id나 받음', [(UUID, 'v.string()')]),
]
def run(name, src):
    open(P, 'w').write(src)
    r = subprocess.run(['bun', 'test', 'src/revoke-user-sessions.test.ts'], cwd='apps/bff', capture_output=True, text=True)
    out = r.stdout + r.stderr
    fails = sorted(set(re.sub(r' \[[\d.]+m?s\]$', '', l) for l in out.split('\n') if l.startswith('(fail)')))
    count = {k: (re.findall(r'^\s*(\d+) %s$' % k, out, re.M) or ['0'])[-1] for k in ('pass', 'fail', 'skip')}
    print('T250M %s | exit %s | %s' % (name, r.returncode, count), flush=True)
    for f in fails: print('T250M     ' + f, flush=True)
    if name.startswith('main'):
        for l in out.split('\n'):
            if re.match(r'\s*(error:|Expected|Received)', l): print('T250M       ' + l, flush=True)
subprocess.run(['git', 'fetch', '-q', '--depth=1', 'origin', 'main'], check=True)
run('main의 코드 + 새 테스트', subprocess.run(['git', 'show', 'FETCH_HEAD:' + P], check=True, capture_output=True, text=True).stdout)
for name, edits in M:
    s = SRC
    for a, b in edits:
        assert s.count(a) == 1, (name, s.count(a), a)
        s = s.replace(a, b)
    run(name, s)
open(P, 'w').write(SRC)
