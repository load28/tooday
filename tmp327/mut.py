import subprocess, sys
R = 'apps/bff/src/'
A = R + 'modules/auth/adapters/'
W = 'apps/web/src/app/trpc.ts'
BFF = 'cd apps/bff && NO_COLOR=1 bun test src/modules/auth src/platform/retry-idempotent.test.ts src/app.test.ts src/session-store-outage.test.ts'
WEB = 'cd apps/web && NO_COLOR=1 ./node_modules/.bin/vitest run --bail 1 src/app/trpc.test.ts src/app/session-cookies.test.ts'
S = 'throw new DomainError(DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED);'
LOOP = 'cookiesRenewedAt() < requestedAt'
WAIT = 'fullJitterDelayMs(superseded, SUPERSEDED_RETRY)'
bff = [
 ('메모리만 옛 답', A + 'memory.ts', S, 'return null;'),
 ('SQL만 옛 답', A + 'sql.ts', S, 'return null;'),
 ('Redis만 옛 답', A + 'redis.ts', "if (status === 'grace') " + S, "if (status === 'grace') return null;"),
 ('Redis: 유예 뒤에도 409', A + 'redis.ts', "if (status === 'grace')", "if (status === 'grace' || status === 'reuse')"),
 ('SQL: 유예 뒤에도 409', A + 'sql.ts', 'if (now - row.superseded_at.getTime() < this.reuseGraceMs) {', 'if (now >= 0) {'),
 ('메모리: 유예 뒤에도 409', A + 'memory.ts', 'if (now - current.supersededAt < this.reuseGraceMs)', 'if (now >= 0)'),
 ('Redis: 폐기된 세션도 409', A + 'redis.ts', "if (status === 'missing' || status === 'revoked' ||", "if (status === 'revoked' || status === 'missing') " + S + "\n    if ("),
 ('다른 코드로 던짐', A + 'redis.ts', "if (status === 'grace') " + S, "if (status === 'grace') throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);"),
 ('도메인 오류도 다시 물음', R + 'platform/retry-idempotent.ts', '      if (error instanceof DomainError) throw error;\n', ''),
 ('모든 오류를 다시 묻지 않음', R + 'platform/retry-idempotent.ts', 'if (error instanceof DomainError) throw error;', 'if (error instanceof Error) throw error;'),
 ('401로 답함', R + 'trpc/init.ts', "[DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED]: 'CONFLICT'", "[DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED]: 'UNAUTHORIZED'"),
 ('409에도 쿠키를 지움', R + 'modules/auth/router.ts', 'const onReuseDetected = ({ userId }', 'ctx.clearAuthCookies();\n      const onReuseDetected = ({ userId }'),
]
web = [
 ('409를 세션 상실로', W, 'if (res.status !== 409) return', 'return'),
 ('409를 성공으로', W, 'if (res.status !== 409) return settleRefresh(res, requestedAt);', 'if (res.status === 409) return true;\n    if (res.status !== 409) return settleRefresh(res, requestedAt);'),
 ('다시 보내지 않음', W, 'if (performance.now() >= giveUpAt) throw', 'if (superseded >= 0) throw'),
 ('한 번만 다시 보냄', W, 'if (performance.now() >= giveUpAt) throw', 'if (superseded >= 1) throw'),
 ('끝없이 다시 보냄', W, '    if (performance.now() >= giveUpAt) throw new RefreshUnavailableError();\n', ''),
 ('409마다 5초를 새로 셈', W, 'if (superseded === 0) giveUpAt', 'if (superseded >= 0) giveUpAt'),
 ('보내기 시작한 때부터 5초', W, 'if (superseded === 0) giveUpAt = performance.now() + SUPERSEDED_RETRY.withinMs;', 'giveUpAt = Math.min(giveUpAt, startedAt + SUPERSEDED_RETRY.withinMs);'),
 ('쉬지 않고 보냄', W, WAIT, '0'),
 ('간격을 늘리지 않음', W, WAIT, 'fullJitterDelayMs(0, SUPERSEDED_RETRY)'),
 ('흩어 놓지 않음', W, WAIT, 'Math.min(2_000, 200 * 2 ** superseded)'),
 ('5초를 넘겨 끝내면 세션 상실', W, 'if (performance.now() >= giveUpAt) throw new RefreshUnavailableError();', 'if (performance.now() >= giveUpAt) return false;'),
 ('5xx도 다시 보냄', W, 'if (res.status !== 409) return', 'if (res.status !== 409 && res.status < 500) return'),
 ('401도 다시 보냄', W, 'if (res.status !== 409) return', 'if (res.status !== 409 && res.status !== 401) return'),
 ('429도 다시 보냄', W, 'if (res.status !== 409) return', 'if (res.status !== 409 && res.status !== 429) return'),
 ('처음에만 다른 탭을 봄', W, LOOP, '(superseded > 0 || cookiesRenewedAt() < requestedAt)'),
 ('처음에는 다른 탭을 보지 않음', W, LOOP, '(superseded === 0 || cookiesRenewedAt() < requestedAt)'),
 ('401 뒤에 다른 탭을 보지 않음', W, 'return cookiesRenewedAt() >= requestedAt;', 'return false;'),
 ('409면 갱신 키를 버림', W, '    if (superseded === 0) giveUpAt', '    discardRefreshKey();\n    if (superseded === 0) giveUpAt'),
 ('빼앗긴 것을 모르고 보냄', W, 'const res = await postRefresh(taken);', 'const res = await postRefresh(superseded ? new AbortController().signal : taken);'),
]
side, part = sys.argv[1], sys.argv[2]
k, n = map(int, part.split('/'))
mutants, test = (bff, BFF) if side == 'bff' else (web, WEB)
for i, (name, file, old, new) in enumerate([('고치지 않은 것', W, 'xx', 'xx')] + mutants):
    if i and i % n != k: continue
    src = open(file).read()
    if i and src.count(old) != 1: print(f'## [{side}] 못 찾음({src.count(old)}): {name}', flush=True); continue
    if i: open(file, 'w').write(src.replace(old, new).replace('  let giveUpAt = Number.POSITIVE_INFINITY;', '  const startedAt = performance.now();\n  let giveUpAt = Number.POSITIVE_INFINITY;'))
    try: r = subprocess.run(['timeout', '-k', '5', '100', 'bash', '-c', test], capture_output=True, text=True)
    finally: open(file, 'w').write(src)
    out = r.stdout + r.stderr
    bad = sorted({l.strip()[:170] for l in out.splitlines() if ' FAIL ' in l or '(fail)' in l})
    end = '시간 초과' if r.returncode in (124, 137) else '실패함' if r.returncode else '통과함'
    print(f'## [{side}] {end}: {name} | {len(bad)}' + ''.join(f'\n      {b}' for b in bad[:3]), flush=True)
    if not i and r.returncode: print(out[-5000:]); sys.exit(1)
