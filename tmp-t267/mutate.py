import subprocess,re,sys
A='apps/bff/src/modules/auth/'
BFF="cd apps/bff && bun test src/modules/auth src/app.test.ts src/auth-abuse.test.ts src/platform/db/migrations.test.ts src/trpc/request-text.test.ts"
WEB="cd apps/web && bunx vitest run src/app/trpc.test.ts"
SH="cd packages/shared && bun test src"
R=A+'adapters/redis.ts';S=A+'adapters/sql.ts';M=A+'adapters/memory.ts';N=A+'renew-session.ts';T0=A+'refresh-token.ts';K='apps/web/src/app/refresh-key.ts';T='apps/web/src/app/trpc.ts';P='packages/shared/src/auth.ts'
ms=[
('redis 회전: 새 토큰이 쓰였어도 다시 준다',R,"if nextRaw and not cjson.decode(nextRaw).superseded then","if nextRaw then",BFF),
('redis 찾기: 새 토큰이 쓰였어도 찾는다',R,"return successor && !successor.superseded ? stored.userId : null;","return successor ? stored.userId : null;",BFF),
('sql: 새 토큰이 쓰였어도 다시 준다',S,"if (!row || row.superseded_at !== null) return null;","if (!row) return null;",BFF),
('memory: 새 토큰이 쓰였어도 다시 준다',M,"return next && next.supersededAt === null ? next : null;","return next ?? null;",BFF),
('redis 회전: 키를 비교하지 않는다',R,"successor and successor.refreshKeyHash == ARGV[9] and","successor and",BFF),
('redis 찾기: 키를 비교하지 않는다',R,"if (refreshKey === undefined || stored.successor?.refreshKeyHash !== hashRefreshToken(refreshKey)) return null;","if (refreshKey === undefined || !stored.successor) return null;",BFF),
('memory: 키를 비교하지 않는다',M,"successor && successor.refreshKey === refreshKey ?","successor ?",BFF),
('redis: 세션 키를 보지 않는다',R," and redis.call('EXISTS', sessKey) == 1 then\n    local nextKey"," then\n    local nextKey",BFF),
('redis: 재료를 적지 않는다',R,"if ARGV[9] ~= '' then st.successor","if false then st.successor",BFF),
('sql: 재료를 적지 않는다',S,"successor_seed: next.seed }","successor_seed: null }",BFF),
('memory: 재료를 적지 않는다',M,"current.successor = refreshKey === undefined ? null : { token: next.token, refreshKey };","current.successor = null;",BFF),
('redis 찾기: 옛 규칙',R,"    if (refreshKey === undefined || stored.successor?","    return null;\n    if (refreshKey === undefined || stored.successor?",BFF),
('sql 찾기: 옛 규칙',S,"return successor ? row.user_id : null;","return null;",BFF),
('memory 찾기: 옛 규칙',M,"stored.supersededAt === null || this.unusedSuccessorOf(stored, refreshKey) ?","stored.supersededAt === null ?",BFF),
('sql: 옛 토큰이 만료돼도 다시 준다',S,"if (successor) return expired ? null : successor;","if (successor) return successor;",BFF),
('memory: 옛 토큰이 만료돼도 다시 준다',M,"if (successor) return isRefreshTokenExpired(current, now) ? null : successor;","if (successor) return successor;",BFF),
('sql: 만료된 옛 토큰의 재시도를 재사용으로 본다',S,"if (successor) return expired ? null : successor;","if (successor && !expired) return successor;",BFF),
('memory: 만료된 옛 토큰의 재시도를 재사용으로 본다',M,"if (successor) return isRefreshTokenExpired(current, now) ? null : successor;","if (successor && !isRefreshTokenExpired(current, now)) return successor;",BFF),
('redis: 유예를 재시도보다 먼저 본다',R,"  local successor = st.successor\n","  if st.supersededAt and (now - tonumber(st.supersededAt)) < grace then return { 'grace', raw, '0' } end\n  local successor = st.successor\n",BFF),
('sql: 유예를 재시도보다 먼저 본다',S,"        const successor = await this.findUnusedSuccessor(tx,","        if (now - row.superseded_at.getTime() < this.reuseGraceMs) return null;\n        const successor = await this.findUnusedSuccessor(tx,",BFF),
('memory: 유예를 재시도보다 먼저 본다',M,"      const successor = this.unusedSuccessorOf(current, refreshKey);","      if (now - current.supersededAt < this.reuseGraceMs) return null;\n      const successor = this.unusedSuccessorOf(current, refreshKey);",BFF),
('redis: 키 원문을 저장한다',R,"refreshKey === undefined ? '' : hashRefreshToken(refreshKey),","refreshKey ?? '',",BFF),
('redis: 다시 줄 때 남은 시간을 0으로',R,"tostring(redis.call('PTTL', nextKey))","'0'",BFF),
('redis: 다시 줄 때 새로 만든 토큰을 준다',R,"return renewed(deriveSuccessorToken({ token, refreshKey, seed: stored.successor.seed }));","return renewed(next.token);",BFF),
('sql: 잠금 밖 연결에서 새 토큰을 찾는다',S,"await this.findUnusedSuccessor(tx,","await this.findUnusedSuccessor(this.db,",BFF),
('파생에 갱신 키를 넣지 않는다',T0,"update(`${token}:${refreshKey}`)","update(token)",BFF),
('파생에 옛 토큰을 넣지 않는다',T0,"update(`${token}:${refreshKey}`)","update(refreshKey)",BFF),
('파생에 seed를 쓰지 않는다',T0,"CryptoHasher('sha256', seed)","CryptoHasher('sha256', 'fixed')",BFF),
('키가 없어도 재료를 남긴다',T0,"? { token: random, seed: null }","? { token: random, seed: random }",BFF),
('라우터가 키를 넘기지 않는다',A+'router.ts',"            refreshKey: input.refreshKey,\n","",BFF),
('renew: 찾기에만 키',N,"rotate(presented, { refreshKey, onReuseDetected })","rotate(presented, { onReuseDetected })",BFF),
('renew: 회전에만 키',N,"findRenewableUserId(presented, refreshKey)","findRenewableUserId(presented)",BFF),
('renew: 폐기를 기다리지 않는다',N,"await refreshTokens.revoke(","void refreshTokens.revoke(",BFF),
('renew: 폐기의 실패를 삼킨다',N,"await refreshTokens.revoke(rotated.token)","await refreshTokens.revoke(rotated.token).catch(() => {})",BFF),
('로그인: 폐기를 기다리지 않는다',A+'issue-verified-session.ts',"await refreshTokens.revoke(","void refreshTokens.revoke(",BFF),
('계약: 짧은 키도 받는다',P,"{43,128}","{1,128}",SH),
('계약: 긴 키도 받는다',P,"{43,128}","{43,}",SH),
('계약: 아무 글자나 받는다',P,"[A-Za-z0-9._~-]{43","[^]{43",SH),
('계약: 키를 꼭 요구한다',P,"refreshKey: v.optional(refreshKeySchema)","refreshKey: refreshKeySchema",SH),
('web: 매번 새 키',K,"if (v.is(refreshKeySchema, stored)) return stored;","",WEB),
('web: 형식을 보지 않는다',K,"if (v.is(refreshKeySchema, stored)) return stored;","if (stored !== null) return stored;",WEB),
('web: 저장하지 않는다',K,"    window.localStorage.setItem(STORAGE_KEY, created);\n","",WEB),
('web: 저장소가 없으면 매번 새 키',K,"keyWithoutStorage ??= newRefreshKey();","keyWithoutStorage = newRefreshKey();",WEB),
('web: 탭의 키를 버리지 않는다',K,"  keyWithoutStorage = null;\n  try","  try",WEB),
('web: 저장한 키를 버리지 않는다',K,"    window.localStorage.removeItem(STORAGE_KEY);\n","",WEB),
('web: 답을 받아도 버리지 않는다',T,"    discardRefreshKey();\n","",WEB),
('web: 네트워크 오류에도 버린다',T,"    } catch (error) {\n      throw new RefreshUnavailableError({ cause: error });","    } catch (error) {\n      discardRefreshKey();\n      throw new RefreshUnavailableError({ cause: error });",WEB),
('web: 429에도 버린다',T,"    if (res.status === 429) throw","    discardRefreshKey();\n    if (res.status === 429) throw",WEB),
('web: 5xx에도 버린다',T,"    if (res.status >= 500) throw","    discardRefreshKey();\n    if (res.status >= 500) throw",WEB),
('web: 성공에만 버린다',T,"    discardRefreshKey();\n    if (res.ok) {\n","    if (res.ok) {\n      discardRefreshKey();\n",WEB),
('web: 키를 싣지 않는다',T,"JSON.stringify({ refreshKey: pendingRefreshKey() })","JSON.stringify({})",WEB),
]
base=[('기준 bff','package.json','','',BFF),('기준 web','package.json','','',WEB),('기준 shared','package.json','','',SH)]
i,m=int(sys.argv[1]),int(sys.argv[2])
caught=missed=0
for n,f,a,b,cmd in base+ms[i::m]:
    s=open(f).read()
    if a:
        if s.count(a)!=1: print('MISS',n,s.count(a),flush=True); missed+=1; continue
        open(f,'w').write(s.replace(a,b))
    try: r=subprocess.run(cmd,shell=True,capture_output=True,text=True,timeout=240); code=r.returncode; o=r.stdout+r.stderr
    except subprocess.TimeoutExpired: code='timeout'; o=''
    open(f,'w').write(s)
    o=re.sub(r'\x1b\[[0-9;]*m','',o)
    fails=list(dict.fromkeys(re.findall(r'(?:FAIL|\(fail\)|×)\s+(.{0,150})',o)))
    if a:
        if code: caught+=1
        else: missed+=1
    print(f"{'BASE' if not a else 'CAUGHT' if code else 'SURVIVED'} [{n}] exit {code} {re.findall(r'(Tests .*|[0-9]+ (?:pass|fail|skip)$)',o,re.M)} {len(fails)} {fails[:2]}",flush=True)
    if not a and code: print(o[-7000:],flush=True)
print(f'caught {caught} missed {missed}')
