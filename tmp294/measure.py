import os, subprocess, sys, time, xml.etree.ElementTree as ET
from collections import Counter
OLD, NEW = 'ba7861a', os.environ['NEW_SHA']
B = 'apps/bff/'
S = B + 'src/'
def sh(c, **k): return subprocess.run(c, shell=True, capture_output=True, text=True, **k)
def use(sha):
    r = sh(f'git checkout {sha} -- apps/bff/src'); assert r.returncode == 0, r.stderr
def tsc():
    r = sh('bun run typecheck', cwd=B); return r.returncode, ' ## '.join(r.stdout.splitlines()[:2])[:230]
def tests(files):
    out = '/tmp/junit.xml'
    if os.path.exists(out): os.remove(out)
    r = sh(f'timeout 400 bun test {files} --reporter=junit --reporter-outfile={out}', cwd=B)
    if not os.path.exists(out): return None, Counter({'(결과 파일 없음) ' + r.stderr[-300:]: 1})
    allc, bad = Counter(), Counter()
    for t in ET.parse(out).getroot().iter('testcase'):
        n = f"{t.get('file')} | {t.get('classname')} | {t.get('name')}"
        allc[n] += 1
        if t.find('failure') is not None or t.find('error') is not None: bad[n] += 1
        if t.find('skipped') is not None: bad['(건너뜀) ' + n] += 1
    if r.returncode and not bad: bad['(종료 코드) ' + str(r.returncode) + r.stderr[-300:]] = 1
    return allc, bad
def p(*a): print(*a, flush=True)
def edit(path, old, new, nth=0, count=None):
    s = open(path).read()
    if old not in s: return False
    at = -1
    for _ in range(nth + 1): at = s.index(old, at + 1)
    open(path, 'w').write(s[:at] + new + s[at + len(old):]); return True

part = sys.argv[1]
if part == 'types':
    for label, sha in (('옛', OLD), ('새', NEW)):
        use(sha)
        listed = set(sh('../../node_modules/.bin/tsc --listFilesOnly -p .', cwd=B).stdout.split())
        files = [os.path.abspath(f) for f in sh('git ls-files apps/bff').stdout.split() if f.endswith('.ts')]
        p(label, 'BFF의 ts 파일', len(files), '타입 검사가 보지 않는 파일', [f for f in files if f not in listed], 'index.ts', os.path.abspath(S + 'index.ts') in listed)
        p(label, '기준 타입 검사', tsc())
        for line in ['  revocations: sync,\n', '  logger,\n', '  sseConnections,\n', '  sseSlots,\n', '  readiness,\n']:
            s = open(S + 'index.ts').read(); at = s.index('const app = createApp({'); k = s.index(line, at)
            open(S + 'index.ts', 'w').write(s[:k] + s[k + len(line):])
            code, out = tsc()
            extra = '' if code else ('index.test ' + ('실패' if tests('src/index.test.ts')[1] else '통과'))
            open(S + 'index.ts', 'w').write(s)
            p(label, 'index에서 지움', line.strip(), '잡음' if code else '못 잡음', extra, out)
    app = open(S + 'app.ts').read()
    for f in ['logger: Logger', 'sseConnections: ConnectionLimiter', 'revocations: SessionRevocationBus;', 'sseSlots: SseSlotStore | null', 'readiness: Readiness;']:
        assert f in app, f
        open(S + 'app.ts', 'w').write(app.replace(f, f.replace(':', '?:', 1), 1)); code, out = tsc()
        p('새 AppDeps에서 선택으로', f, '잡음' if code else '못 잡음', out)
    open(S + 'app.ts', 'w').write(app)
    t = open(S + 'testing.ts').read()
    for f in ['    logger: silentLogger,\n', '    sseConnections: new ConnectionLimiter(config.sseMaxConnectionsPerUser),\n', '    revocations: new InMemorySyncBroker(),\n', '    sseSlots: null,\n', '    readiness: createReadiness([]),\n']:
        assert f in t, f
        open(S + 'testing.ts', 'w').write(t.replace(f, '', 1)); code, out = tsc()
        p('새 testApp에서 지움', f.strip(), '잡음' if code else '못 잡음', out)
    open(S + 'testing.ts', 'w').write(t)

if part == 'names':
    got = {}
    for label, sha in (('옛', OLD), ('새', NEW)):
        use(sha); t0 = time.time(); allc, bad = tests('src'); got[label] = allc
        p(label, '전체', sum(allc.values()), '실패·건너뜀', dict(bad), f'{time.time()-t0:.0f}초')
    gone, more = got['옛'] - got['새'], got['새'] - got['옛']
    p('사라진 테스트', sum(gone.values()))
    for n in gone.elements(): p('  -', n)
    p('더해진 테스트', sum(more.values()))
    for n in more.elements(): p('  +', n)

HTTP = 'src/app.test.ts src/app.security.test.ts src/auth-abuse.test.ts src/auth-cookie-prefix.test.ts src/change-password.test.ts src/multi-instance.test.ts src/password-policy.test.ts src/resource-protection.test.ts src/user-read-turns.test.ts'
ENTRY = 'src/index.test.ts src/revoke-user-sessions.test.ts src/migrate.test.ts src/platform/log-format.test.ts src/platform/config.test.ts'
A, R = S + 'app.ts', S + 'modules/auth/router.ts'
IMP = "import type { AppDeps } from '#bff/app';"
M = [
 ('인스턴스 상한 없음', HTTP, [(S+'platform/connection-limiter.ts', 'if (current >= this.maxPerKey) return null;', '')]),
 ('공유 자리를 언제나 건너뜀', HTTP, [(S+'platform/sse-seat.ts', 'if (!slots) return', 'if (true) return')]),
 ('createApp이 공유 자리를 넘기지 않음', HTTP, [(A, 'slots: deps.sseSlots,', 'slots: null,')]),
 ('createApp이 받은 레지스트리를 쓰지 않음', HTTP, [(A, 'const app = new Hono();', 'const app = new Hono();\n  const ownConnections = new (require("#bff/platform/connection-limiter").ConnectionLimiter)(deps.config.sseMaxConnectionsPerUser);'), (A, 'connections: sseConnections,', 'connections: ownConnections,')]),
 ('폐기를 다른 인스턴스에 알리지 않음', HTTP, [(A, '      revocations.publishSessionsRevoked(userId);\n', '')]),
 ('폐기 알림을 듣지 않음', HTTP, [(A, '    local.closeAllForUser(userId);\n  });', '  });')]),
 ('폐기 때 이 인스턴스를 바로 끊지 않음', HTTP, [(A, 'const closed = local.closeAllForUser(userId);', 'const closed = 0;')]),
 ('라우터에 넓힌 레지스트리를 주지 않음', HTTP, [(A, 'sseConnections: sessionRevocations', 'sseConnections')]),
 ('logoutAll·탈퇴가 SSE를 끊지 않음', HTTP, [(R, 'ctx.sseConnections.closeAllForUser(ctx.userId);', '', 0)]),
 ('비밀번호 변경이 SSE를 끊지 않음', HTTP, [(R, 'ctx.sseConnections.closeAllForUser(ctx.userId);', '', 1)]),
 ('/ready가 점검하지 않음', HTTP, [(A, 'await deps.readiness.check()', '{ ready: true, draining: false, checks: {} }')]),
 ('/ready가 언제나 200', HTTP, [(A, 'report.ready ? 200 : 503', '200')]),
 ('/ready에 no-store 없음', HTTP, [(A, "c.header('Cache-Control', 'no-store');", '')]),
 ('시작할 때 로그 형식을 검사하지 않음', ENTRY, [(S+'platform/process-start.ts', '  loadLogFormat(env);\n', '')]),
 ('빈 형식을 기본값으로 읽음', ENTRY, [(S+'platform/log-format.ts', 'if (raw === undefined)', 'if (!raw)')]),
 ('대소문자를 고쳐 읽음', ENTRY, [(S+'platform/log-format.ts', 'value === raw)', 'value === raw.toLowerCase())')]),
 ('프로덕션 기본이 pretty', ENTRY, [(S+'platform/log-format.ts', "isProductionLike(env) ? 'json' : 'pretty'", "'pretty'")]),
 ('NODE_ENV가 없을 때만 빈 형식을 받음', ENTRY, [(S+'platform/log-format.ts', '?? null;', "?? (raw === '' && env.NODE_ENV === undefined ? 'pretty' : null);")]),
 ('NODE_ENV가 없을 때만 대문자 JSON을 받음', ENTRY, [(S+'platform/log-format.ts', '?? null;', "?? (raw === 'JSON' && env.NODE_ENV === undefined ? 'json' : null);")]),
 ('로그 형식을 언제나 json으로', ENTRY, [(S+'platform/process-start.ts', "createLogger(readLogFormat(env) ?? 'json')", "createLogger('json')")]),
]
if part == 'mutants':
    for name, files, edits in M[int(sys.argv[2])::5]:
        res = {}
        for label, sha in (('옛', OLD), ('새', NEW)):
            use(sha)
            for e in edits:
                assert edit(e[0], e[1], e[2], e[3] if len(e) > 3 else 0), (label, name)
            res[label] = tests(files)[1]
        use(NEW)
        o, n = res['옛'], res['새']
        p(f'[{name}] 옛 {sum(o.values())} 새 {sum(n.values())}', '같음' if o == n else '다름')
        for x in (o - n).elements(): p('   옛만', x[:260])
        for x in (n - o).elements(): p('   새만', x[:260])
        if o == n:
            for x in list(n)[:3]: p('   ', x[:200])
if part == 'defaults':
    T = S + 'testing.ts'
    P = [
     ('기본 폐기 버스를 아무 일도 안 하는 것으로(옛 동작)', 'revocations: new InMemorySyncBroker()', 'revocations: { publishSessionsRevoked: () => {}, onSessionsRevoked: () => () => {} }'),
     ('기본 readiness를 부르면 실패하게', 'readiness: createReadiness([])', "readiness: { markDraining: () => {}, draining: false, check: () => Promise.reject(new Error('기본 readiness')) }"),
     ('기본 공유 자리를 언제나 꽉 찬 것으로', 'sseSlots: null', 'sseSlots: { acquire: async () => false, renew: async () => {}, release: async () => {} }'),
     ('기본 상한을 0으로', 'new ConnectionLimiter(config.sseMaxConnectionsPerUser)', 'new ConnectionLimiter(0)'),
    ]
    for name, a, b in P:
        use(NEW); assert edit(T, a, b), name
        bad = tests(HTTP)[1]
        p(f'[{name}] 실패 {sum(bad.values())}')
        for x in bad.elements(): p('   ', x[:220])
    use(NEW)
