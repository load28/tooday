import subprocess
R='apps/bff/src/modules/auth/router.ts'; S='apps/bff/src/modules/auth/renew-session.ts'; D='apps/bff/src/modules/auth/adapters/redis.ts'; Q='apps/bff/src/modules/auth/adapters/sql.ts'; Y='apps/bff/src/modules/auth/adapters/memory.ts'; I='apps/bff/src/platform/retry-idempotent.ts'
CALL='renewSession({ users, refreshTokens, presented, refreshKey, onReuseDetected })'; W='await retryIdempotent(() => '+CALL+', retryWindow)'
M=[
('기다리는 시간을 두 배로',R,W,W.replace('retryWindow)','{ ...retryWindow, withinMs: retryWindow.withinMs * 2 })')),
('쉬지 않고 다시 물음',R,W,W.replace('retryWindow)','{ ...retryWindow, everyMs: 0 })')),
('두 번만 물음',R,W,'await '+CALL+'.catch(() => '+CALL+')'),
('첫 물음에만 알림',R,W,"await (() => { let first = true; return retryIdempotent(() => { const tell = first ? onReuseDetected : undefined; first = false; return renewSession({ users, refreshTokens, presented, refreshKey, onReuseDetected: tell }); }, retryWindow); })()"),
('실패하면 쿠키를 지움',R,W,'await retryIdempotent(() => '+CALL+', retryWindow).catch((error) => { ctx.clearAuthCookies(); throw error; })'),
('실패하면 세션을 끝냄',R,W,'await retryIdempotent(() => '+CALL+', retryWindow).catch(async (error) => { await refreshTokens.revoke(presented); throw error; })'),
('한도도 물을 때마다 셈',R,'retryIdempotent(() => renewSession({','retryIdempotent(async () => { await ctx.rateLimit(\'refreshIp\', rateLimitIpSubject(ctx.clientIp), \'auth.refresh\'); return renewSession({'),
('빈 키',R,'input.refreshKey ?? crypto.randomUUID()',"input.refreshKey ?? ''"),
('키를 토큰에서 만듦(해시)',R,'input.refreshKey ?? crypto.randomUUID()',"input.refreshKey ?? new Bun.CryptoHasher('sha256').update(presented ?? '').digest('hex')"),
('키를 프로세스마다 하나',R,'export function createAuthRouter(',"const processKey = crypto.randomUUID();\nexport function createAuthRouter("),
('마지막 물음에서는 키를 버림',R,W,"await (() => { let n = 0; return retryIdempotent(() => renewSession({ users, refreshTokens, presented, refreshKey: n++ > 2 ? crypto.randomUUID() : refreshKey, onReuseDetected }), retryWindow); })()"),
('네이티브만 다시 물음',R,W,'await (ctx.isNativeClient ? retryIdempotent(() => '+CALL+', retryWindow) : '+CALL+')'),
('웹만 다시 물음',R,W,'await (!ctx.isNativeClient ? retryIdempotent(() => '+CALL+', retryWindow) : '+CALL+')'),
('쿠키로 온 토큰만 다시 물음',R,W,'await (input.refreshToken ? '+CALL+' : retryIdempotent(() => '+CALL+', retryWindow))'),
('폐기를 늘 건너뜀',S,'await refreshTokens.revoke(rotated.token);',''),
('폐기를 옛 토큰으로',S,'refreshTokens.revoke(rotated.token)','refreshTokens.revoke(presented)'),
('무효화 시각을 바꾼 뒤에 읽음',S,None,None),
('Redis: 같은 키면 쓴 새 토큰도 다시 줌',D,'if nextRaw and not cjson.decode(nextRaw).superseded then','if nextRaw then'),
('Redis: 키를 견주지 않음',D,'if successor and successor.refreshKeyHash == ARGV[9] and','if successor and'),
('SQL: 쓴 새 토큰도 다시 줌',Q,"if (!row || row.superseded_at !== null) return null;\n    return {","if (!row) return null;\n    return {"),
('메모리: 키를 견주지 않음',Y,'successor && successor.refreshKey === refreshKey','successor'),
]
def sub(name,src,old,new):
    if name=='무효화 시각을 바꾼 뒤에 읽음':
        a="  const cutoff = userId === null ? null : await users.getSessionCutoff(userId);\n"; b="  if (!rotated) return null;\n"
        assert src.count(a)==1 and src.count(b)==1; return src.replace(a,'').replace(b,b+a)
    if name=='한도도 물을 때마다 셈':
        assert src.count(old)==1; return src.replace(old,new).replace('onReuseDetected }), retryWindow)','onReuseDetected }); }, retryWindow)')
    if name=='키를 프로세스마다 하나': src=src.replace('input.refreshKey ?? crypto.randomUUID()','input.refreshKey ?? processKey')
    assert src.count(old)==1,name; return src.replace(old,new)
import sys
q=int(sys.argv[1])
for name,f,old,new in [('변이 없음',R,W,W)]+[m for m in M if m[0] in ('첫 물음에만 알림','네이티브만 다시 물음','웹만 다시 물음','다시 묻지 않음')]:
    src=open(f).read()
    try: out=sub(name,src,old,new)
    except AssertionError as e: print('## [mut] 못 찾음:',name,flush=True); continue
    open(f,'w').write(out)
    r=subprocess.run('cd apps/bff && NO_COLOR=1 bun test src/session-store-outage.test.ts src/modules/auth/renew-session.test.ts src/modules/auth/adapters src/app.test.ts src/multi-instance.test.ts',shell=True,capture_output=True,text=True)
    bad=sorted({l.strip()[:150] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l})
    mine=[b for b in bad if 'T311' in b]
    print(f"## [mut] {'잡음' if r.returncode else '살아남음'}: {name} | 실패 {len(bad)}, T311 {len(mine)} | {' // '.join((mine or bad)[:2])}",flush=True)
    open(f,'w').write(src)
