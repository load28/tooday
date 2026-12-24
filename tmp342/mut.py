import subprocess, sys
A = 'apps/bff/src/modules/auth/adapters/'
W = 'apps/web/src/app/trpc.ts'
BFF = 'cd apps/bff && NO_COLOR=1 bun test src/modules/auth src/platform/retry-idempotent.test.ts src/app.test.ts src/session-store-outage.test.ts'
WEB = 'cd apps/web && NO_COLOR=1 ./node_modules/.bin/vitest run --bail 1 src/app/trpc.test.ts src/app/session-cookies.test.ts'
S = 'throw new DomainError(DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED);'
SQLGRACE = '        if (now - row.superseded_at.getTime() < this.reuseGraceMs) {\n'
MEMGRACE = '      if (now - current.supersededAt < this.reuseGraceMs) '
LIVE = "if redis.call('EXISTS', sessKey) == 0 then return { 'revoked', raw, '0' } end\n"
sides = {
 'bff': [
  ('sql: null when old token expired in grace', A + 'sql.ts', SQLGRACE, '        if (expired) return null;\n' + SQLGRACE),
  ('memory: null when old token expired in grace', A + 'memory.ts', MEMGRACE, '      if (isRefreshTokenExpired(current, now)) return null;\n' + MEMGRACE),
  ('sql: 409 before same-key lookup', A + 'sql.ts', '        const successor = await this.findUnusedSuccessor(tx,', SQLGRACE + '          ' + S + '\n        }\n        const successor = await this.findUnusedSuccessor(tx,'),
  ('sql: notifies in grace', A + 'sql.ts', '          ' + S, '          onReuseDetected?.({ userId: row.user_id, sessionId: row.session_id });\n          ' + S),
  ('renewSession swallows', 'apps/bff/src/modules/auth/renew-session.ts', '{ refreshKey, onReuseDetected });', '{ refreshKey, onReuseDetected }).catch(() => null);'),
  ('redis: session check first', A + 'redis.ts', None, None),
 ],
 'web': [
  ('no cap growth limit', W, 'capMs: 2_000', 'capMs: 60_000'),
  ('success after 409 not marked', W, '    if (res.status !== 409) return', '    if (superseded > 0 && res.ok) return true;\n    if (res.status !== 409) return'),
  ('error after 409 is loss', W, '    if (res.status !== 409) return', '    if (superseded > 0 && res.status >= 500) return false;\n    if (res.status !== 409) return'),
  ('within 6s', W, 'withinMs: 5_000', 'withinMs: 6_000'),
  ('within 4s', W, 'withinMs: 5_000', 'withinMs: 4_000'),
  ('new requestedAt after wait', W, 'cookiesRenewedAt() < requestedAt', 'cookiesRenewedAt() < (superseded ? Date.now() : requestedAt)'),
 ],
}
side = sys.argv[1]
for name, file, old, new in [('unchanged', W, 'x', 'x')] + sides[side]:
    src = open(file).read()
    if old is None:
        out = src.replace(LIVE, '').replace('if st.superseded then\n', LIVE + 'if st.superseded then\n')
        assert out != src and out.count(LIVE) == 1
    else:
        assert name == 'unchanged' or src.count(old) == 1, name
        out = src.replace(old, new) if name != 'unchanged' else src
    open(file, 'w').write(out)
    r = subprocess.run(['timeout', '-k', '5', '120', 'bash', '-c', BFF if side == 'bff' else WEB], capture_output=True, text=True)
    open(file, 'w').write(src)
    text = r.stdout + r.stderr
    bad = [l.strip()[:150] for l in text.splitlines() if ' FAIL ' in l or '(fail)' in l]
    print(f'## [{side}] exit {r.returncode}: {name} | {len(bad)}', *bad[:3], sep='\n     ', flush=True)
    if name == 'unchanged' and r.returncode: print(text[-4000:]); sys.exit(1)
