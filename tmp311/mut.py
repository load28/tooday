import subprocess
R='apps/bff/src/modules/auth/router.ts'
S='apps/bff/src/modules/auth/renew-session.ts'
I='apps/bff/src/platform/retry-idempotent.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/session-store-outage.test.ts src/modules/auth/renew-session.test.ts src/app.test.ts'
CALL='renewSession({ users, refreshTokens, presented, refreshKey, onReuseDetected })'
W='await retryIdempotent(() => '+CALL+', retryWindow)'
M=[
('네이티브만 다시 물음',R,W,'await (ctx.isNativeClient ? '+W[6:]+' : '+CALL+')'),
('브라우저만 다시 물음',R,W,'await (ctx.isNativeClient ? '+CALL+' : '+W[6:]+')'),
('첫 물음에만 알림',R,W,"await (() => { let asked = 0; return retryIdempotent(() => { asked += 1; const first = asked === 1; return renewSession({ users, refreshTokens, presented, refreshKey, onReuseDetected: (s) => { if (first) onReuseDetected(s); } }); }, retryWindow); })()"),
('다시 묻지 않음',R,W,'await '+CALL),
('키를 보낸 요청만 다시 물음',R,W,'await (input.refreshKey ? '+W[6:]+' : '+CALL+')'),
('키를 안 보낸 요청만 다시 물음',R,W,'await (input.refreshKey ? '+CALL+' : '+W[6:]+')'),
('물을 때마다 새 키',R,W,W.replace('refreshKey, on','refreshKey: input.refreshKey ?? crypto.randomUUID(), on')),
('클라이언트의 키를 버림',R,'input.refreshKey ?? crypto.randomUUID()','crypto.randomUUID()'),
('고정된 키',R,'input.refreshKey ?? crypto.randomUUID()',"input.refreshKey ?? 'none'"),
('키를 토큰에서 만듦',R,'input.refreshKey ?? crypto.randomUUID()',"input.refreshKey ?? `${presented}`"),
('알리지 않음',R,"ctx.securityEvent('auth_refresh_reuse_detected', { userId });",'void userId;'),
('실패를 거절로 봄',R,W,W+'.catch(() => null)'),
('거절도 다시 물음',R,W,'await retryIdempotent(async () => { const got = await '+CALL+"; if (!got) throw new Error('x'); return got; }, retryWindow).catch(() => null)"),
('무효화 시각을 한 번만 읽음',R,W,"await (() => { let once: ReturnType<typeof users.getSessionCutoff> | undefined; const u = { getSessionCutoff: (id: string) => (once ??= users.getSessionCutoff(id)) }; return retryIdempotent(() => renewSession({ users: u, refreshTokens, presented, refreshKey, onReuseDetected }), retryWindow); })()"),
('폐기를 기다리지 않음',S,'await refreshTokens.revoke(rotated.token);','void refreshTokens.revoke(rotated.token).catch(() => {});'),
('폐기의 실패를 삼킴',S,'await refreshTokens.revoke(rotated.token);','await refreshTokens.revoke(rotated.token).catch(() => {});'),
('찾을 때 키를 안 씀',S,'findRenewableUserId(presented, refreshKey)','findRenewableUserId(presented)'),
('바꿀 때 키를 안 씀',S,'rotate(presented, { refreshKey, onReuseDetected })','rotate(presented, { onReuseDetected })'),
('찾기만 다시 물음',R,W,"await renewSession({ users, refreshTokens: { rotate: (t, o) => refreshTokens.rotate(t, o), revoke: (t) => refreshTokens.revoke(t), findRenewableUserId: (t, k) => retryIdempotent(() => refreshTokens.findRenewableUserId(t, k), retryWindow) }, presented, refreshKey, onReuseDetected })"),
('바꾸기 앞까지만 다시 물음',R,W,"await renewSession({ users: { getSessionCutoff: (id) => retryIdempotent(() => users.getSessionCutoff(id), retryWindow) }, refreshTokens: { rotate: (t, o) => refreshTokens.rotate(t, o), revoke: (t) => refreshTokens.revoke(t), findRenewableUserId: (t, k) => retryIdempotent(() => refreshTokens.findRenewableUserId(t, k), retryWindow) }, presented, refreshKey, onReuseDetected })"),
('폐기 빼고 다시 물음',R,W,"await renewSession({ users: { getSessionCutoff: (id) => retryIdempotent(() => users.getSessionCutoff(id), retryWindow) }, refreshTokens: { rotate: (t, o) => retryIdempotent(() => refreshTokens.rotate(t, o), retryWindow), revoke: (t) => refreshTokens.revoke(t), findRenewableUserId: (t, k) => retryIdempotent(() => refreshTokens.findRenewableUserId(t, k), retryWindow) }, presented, refreshKey, onReuseDetected })"),
('단계마다 따로 다시 물음',R,W,"await renewSession({ users: { getSessionCutoff: (id) => retryIdempotent(() => users.getSessionCutoff(id), retryWindow) }, refreshTokens: { rotate: (t, o) => retryIdempotent(() => refreshTokens.rotate(t, o), retryWindow), revoke: (t) => retryIdempotent(() => refreshTokens.revoke(t), retryWindow), findRenewableUserId: (t, k) => retryIdempotent(() => refreshTokens.findRenewableUserId(t, k), retryWindow) }, presented, refreshKey, onReuseDetected })"),
]
import sys
k=int(sys.argv[1])
for name,f,old,new in [('변이 없음',R,'','')]+M[k::3]:
    src=open(f).read()
    if old and src.count(old)!=1: print('## [mut] 못 찾음:',name,flush=True); continue
    if old: open(f,'w').write(src.replace(old,new))
    r=subprocess.run(TEST,shell=True,capture_output=True,text=True)
    bad=sorted({l.strip()[:170] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l})
    print(f"## [mut] {'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
    open(f,'w').write(src)
