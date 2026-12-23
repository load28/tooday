import re, subprocess
BASE = '58c9c93'
T = 'apps/bff/src/platform/config/testing.ts'
FILES = ['app', 'app.security', 'auth-abuse', 'auth-cookie-prefix', 'multi-instance', 'password-policy', 'resource-protection']
def sh(cmd, cwd='.'):
    p = subprocess.run(['bash', '-c', cmd], cwd=cwd, capture_output=True, text=True)
    return p.returncode, p.stdout + p.stderr
def one(f):
    code, out = sh(f'bun test src/{f}.test.ts', 'apps/bff')
    m = re.search(r'^\s*(\d+) pass', out, re.M)
    return code, int(m[1]) if m else 0, [l[6:130] for l in out.splitlines() if l.startswith('(fail)')]
def total(name):
    r = {f: one(f) for f in FILES}
    print('TOTAL', name, sum(v[1] for v in r.values()), {f: (v[0], v[1], len(v[2])) for f, v in r.items()}, flush=True)
total('new')
for f in FILES:
    sh(f'git show {BASE}:apps/bff/src/{f}.test.ts > apps/bff/src/{f}.test.ts')
total('old')
def errors(name):
    src = open('apps/bff/src/platform/config/http.ts').read()
    open('apps/bff/src/platform/config/http.ts', 'w').write(src.replace('export interface HttpConfig {', 'export interface HttpConfig {\n  addedField: number;', 1))
    _, out = sh('bunx tsc --noEmit', 'apps/bff')
    print('TYPE', name, sorted({l.split('(')[0] for l in out.splitlines() if 'error TS' in l}), flush=True)
    open('apps/bff/src/platform/config/http.ts', 'w').write(src)
errors('old')
sh('git checkout -q -- apps/bff')
errors('new')
sh('git checkout -q -- apps/bff')
SRC = open(T).read()
MUTS = [
    ('jwtSecret', [("'test-only-not-a-secret-jwt'", "'changed'")]),
    ('emailHashSecret', [("'test-only-not-a-secret-email-hash'", "'changed-too'")]),
    ('logFormat', [("'pretty'", "'json'")]),
    ('allowedOrigins', [('http://localhost:3000', 'http://localhost:3999')]),
    ('cookie names', [('accessCookieName: DEVELOPMENT_ACCESS_COOKIE', "accessCookieName: 'other_a'"), ('refreshCookieName: DEVELOPMENT_REFRESH_COOKIE', "refreshCookieName: 'other_r'")]),
    ('cookieSecure', [('cookieSecure: false', 'cookieSecure: true')]),
    ('trustedProxyHops', [('trustedProxyHops: 0', 'trustedProxyHops: 1')]),
    ('accessTtlMs', [('accessTtlMs: 60_000', 'accessTtlMs: 90_000')]),
    ('refreshIdleTtlMs', [('refreshIdleTtlMs: 60_000', 'refreshIdleTtlMs: 90_000')]),
    ('refreshAbsoluteTtlMs', [('refreshAbsoluteTtlMs: 120_000', 'refreshAbsoluteTtlMs: 180_000')]),
    ('logRequests', [('logRequests: false', 'logRequests: true')]),
    ('isProduction', [('isProduction: false', 'isProduction: true')]),
    ('bodyLimitBytes', [('100 * 1024', '200 * 1024')]),
    ('sseMaxConnectionsPerUser', [(': DEFAULT_SSE_MAX_CONNECTIONS_PER_USER', ': 3')]),
    ('unused by createApp', [('port: 0', 'port: 1'), ("databaseUrl: ''", "databaseUrl: 'x'"), ('pgPoolSize: 1', 'pgPoolSize: 2'), ('redisUrl: null', "redisUrl: 'x'"), ('10_000', '11_000')]),
]
for name, edits in MUTS:
    s = SRC
    for a, b in edits:
        assert a in s, (name, a)
        s = s.replace(a, b, 1)
    open(T, 'w').write(s)
    r = {f: one(f) for f in FILES}
    open(T, 'w').write(SRC)
    print('DEFAULT', name, {f: len(v[2]) for f, v in r.items() if v[0]}, flush=True)
    for f, v in r.items():
        for l in v[2][:4]:
            print('   ', f, '|', l, flush=True)
